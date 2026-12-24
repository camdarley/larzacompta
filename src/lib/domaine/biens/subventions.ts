/** Subventions d'investissement (FR-48) : ce qu'elles financent, et ce qui reste à affecter (B3). */
import type { DateCivile } from '../dates.ts';
import type { Exercice } from '../exercices.ts';
import type { AffectationJ, BienJ, GrandJournal, LigneJ, SubventionJ } from '../journal.ts';
import { formaterMontant, sommeCentimes, type Centimes } from '../montant.ts';
import { echec, succes, type Resultat } from '../resultat.ts';
import { financementAvant, montantSubvention } from './amortissement.ts';
import { achatsDuBien, coutDuBien } from './index.ts';

type J = Pick<GrandJournal, 'operations' | 'subventions'>;

export const affecteDe = (s: SubventionJ): Centimes =>
	sommeCentimes(s.affectations.map((a) => a.montant));

export const financementDuBien = (j: Pick<GrandJournal, 'subventions'>, bienId: number) =>
	sommeCentimes(
		j.subventions
			.flatMap((s) => s.affectations)
			.filter((a) => a.immobilisationId === bienId)
			.map((a) => a.montant)
	);

const moins = (a: Centimes, b: Centimes) => sommeCentimes([a, -b as Centimes]);
const JAMAIS = '9999-12-31';

/** Ce que ses biens lui prennent vraiment : leur coût a pu baisser depuis l'affectation. */
export const retenuDe = (j: J, s: SubventionJ): Centimes =>
	sommeCentimes(
		[...new Set(s.affectations.map((a) => a.immobilisationId))].flatMap((id) => {
			const parts = financementAvant(j, id, JAMAIS);
			return s.affectations
				.filter((a) => a.immobilisationId === id)
				.map((a) => parts.get(a.id) ?? a.montant);
		})
	);

/** Ce qu'une part finance aujourd'hui, coût du bien plafonné. */
export const partRetenue = (j: J, a: SubventionJ['affectations'][number]): Centimes =>
	financementAvant(j, a.immobilisationId, JAMAIS).get(a.id) ?? a.montant;

export const resteAAffecter = (j: J, s: SubventionJ) =>
	moins(montantSubvention(j, s.id), retenuDe(j, s));
export const resteAFinancer = (j: J, bienId: number) =>
	moins(coutDuBien(j, bienId), financementDuBien(j, bienId));

export const subventionsTouchees = (lignes: readonly Pick<LigneJ, 'subventionId'>[]): number[] => [
	...new Set(lignes.flatMap((l) => (l.subventionId == null ? [] : [l.subventionId])))
];

type JGel = J & Pick<GrandJournal, 'biens' | 'exercices'>;

/** L'Exercice clôturé qui a déjà compté cette part. Même règle que le trigger `affectation_verrou_suppr`. */
export function clotureQuiCompte(j: JGel, s: SubventionJ, a: AffectationJ): Exercice | null {
	const bien = j.biens.find((b) => b.id === a.immobilisationId);
	const accordee = j.operations
		.filter((o) => o.annuleeLe === null && o.lignes.some((l) => l.subventionId === s.id))
		.map((o) => o.date)
		.sort()[0];
	const achat = achatsDuBien(j, a.immobilisationId)[0]?.date;
	return (
		j.exercices.findLast((e) => {
			const avant = (d: DateCivile | null | undefined) => d != null && e.fin !== null && d <= e.fin;
			return (
				e.statut === 'cloture' &&
				avant(a.depuis) &&
				avant(accordee) &&
				avant(achat) &&
				(avant(bien?.miseEnService) || avant(bien?.sortie?.le))
			);
		}) ?? null
	);
}

/**
 * Le jour où une part peut commencer à compter : le début du plus ancien Exercice encore ouvert, qui
 * rattrape alors les années closes. Elle ne compte de toute façon pas avant d'être accordée.
 */
export const debutDAffectation = (exercices: readonly Exercice[]): DateCivile | null =>
	exercices
		.filter((e) => e.statut === 'ouvert' && e.debut !== null)
		.sort((a, b) => a.anneeDebut - b.anneeDebut)[0]?.debut ?? null;

/** B3, avant d'écrire : ni plus que la subvention, ni plus que le coût du bien. */
export function deciderAffectation(
	j: J & { exercices: readonly Exercice[] },
	s: SubventionJ,
	bien: BienJ,
	montant: Centimes
): Resultat<DateCivile> {
	const reste = resteAAffecter(j, s);
	if (montant > reste) {
		return echec('affectation_subvention', {
			champ: 'montant',
			subvention: s.libelle,
			montant: formaterMontant(sommeCentimes([Math.max(reste, 0) as Centimes]))
		});
	}
	const finance = resteAFinancer(j, bien.id);
	if (montant > finance) {
		return echec('affectation_cout', {
			champ: 'montant',
			bien: bien.libelle,
			montant: formaterMontant(sommeCentimes([Math.max(finance, 0) as Centimes]))
		});
	}
	const depuis = debutDAffectation(j.exercices);
	return depuis === null ? echec('exercice_cloture') : succes(depuis);
}

/** B3 : trop affecté, alors qu'une part se retire encore. */
const enTrop = (j: JGel, s: SubventionJ) =>
	resteAAffecter(j, s) < 0 && s.affectations.some((a) => clotureQuiCompte(j, s, a) === null);
const tropFinance = (j: JGel, bienId: number) =>
	financementDuBien(j, bienId) > 0 &&
	resteAFinancer(j, bienId) < 0 &&
	j.subventions.some((s) =>
		s.affectations.some((a) => a.immobilisationId === bienId && clotureQuiCompte(j, s, a) === null)
	);

/**
 * B3, une fois une Opération écrite : elle a pu réduire la subvention ou le coût d'un bien. Une part déjà
 * close ne se retire plus : la baisse s'accepte, et l'Exercice ouvert la compte.
 */
export function controlerFinancement(
	j: JGel,
	bienIds: readonly number[],
	subventionIds: readonly number[]
): Resultat<true> {
	for (const id of subventionIds) {
		const s = j.subventions.find((x) => x.id === id);
		if (s === undefined) return echec('element_introuvable');
		if (montantSubvention(j, id) < 0) {
			return echec('subvention_negative', { subvention: s.libelle });
		}
		if (enTrop(j, s)) {
			return echec('subvention_affectee', {
				subvention: s.libelle,
				montant: formaterMontant(affecteDe(s))
			});
		}
	}
	for (const id of bienIds) {
		if (tropFinance(j, id)) {
			return echec('bien_finance', {
				bien: j.biens.find((b) => b.id === id)?.libelle ?? '',
				montant: formaterMontant(financementDuBien(j, id))
			});
		}
	}
	return succes(true);
}

/** B3, sur la base telle qu'elle est. */
export const excesDeFinancement = (j: JGel): string[] => [
	...j.biens
		.filter((b) => tropFinance(j, b.id))
		.map((b) => `Bien ${b.id} : ses subventions dépassent son coût.`),
	...j.subventions
		.filter((s) => enTrop(j, s))
		.map((s) => `Subvention ${s.id} : affectée au-delà de son montant.`)
];
