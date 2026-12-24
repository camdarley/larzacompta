/** Biens durables (FR-47, B1 à B6). Le coût d'un bien est la somme de ses Lignes, jamais une valeur stockée. */
import { formaterDateLongue, type DateCivile } from '../dates.ts';
import type { Exercice } from '../exercices.ts';
import type { BienJ, GrandJournal, LigneJ } from '../journal.ts';
import { centimes, sommeCentimes, type Centimes } from '../montant.ts';
import { echec, succes, type Resultat } from '../resultat.ts';

type Achats = Pick<GrandJournal, 'operations'>;

export const DUREE_MAX = 50;

/** Au-delà, c'est une faute de frappe : le plan compterait des siècles. */
const ATTENTE_MAX_ANNEES = 10;

export const miseEnServicePlausible = (date: DateCivile, aujourdhui: DateCivile) =>
	Number(date.slice(0, 4)) <= Number(aujourdhui.slice(0, 4)) + ATTENTE_MAX_ANNEES;

export const dureeValide = (annees: number) =>
	Number.isInteger(annees) && annees >= 1 && annees <= DUREE_MAX;

/** Ce qu'une facture ajoute au coût du bien. Un remboursement en retire. */
export type AchatDuBien = {
	operationId: number;
	date: DateCivile;
	libelle: string;
	montant: Centimes;
};

export const achatsDuBien = (j: Achats, bienId: number): AchatDuBien[] =>
	j.operations
		.filter((o) => o.annuleeLe === null)
		.flatMap((o) =>
			o.lignes
				.filter((l) => l.immobilisationId === bienId)
				.map((l) => ({
					operationId: o.id,
					date: o.date,
					libelle: o.libelle,
					montant: centimes(-l.montant)
				}))
		)
		.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.operationId - b.operationId));

/** Le coût connu à une date : une facture plus tardive ne change pas une année déjà close. */
export const coutDuBien = (j: Achats, bienId: number, le?: DateCivile): Centimes =>
	sommeCentimes(
		achatsDuBien(j, bienId)
			.filter((a) => le === undefined || a.date <= le)
			.map((a) => a.montant)
	);

/** B4 : le dernier Exercice clôturé qui connaît le bien en service ou sorti. Même règle que le trigger `immobilisation_figee`. */
export const exerciceQuiFige = (
	j: Achats & { exercices: readonly Exercice[] },
	b: Pick<BienJ, 'id' | 'miseEnService' | 'sortie'>
): Exercice | null =>
	j.exercices.findLast(
		(e) =>
			e.statut === 'cloture' &&
			e.fin !== null &&
			[b.miseEnService, b.sortie?.le].some((d) => d != null && d <= (e.fin as DateCivile)) &&
			achatsDuBien(j, b.id).some((a) => a.date <= (e.fin as DateCivile))
	) ?? null;

export const biensTouches = (lignes: readonly Pick<LigneJ, 'immobilisationId'>[]): number[] => [
	...new Set(lignes.flatMap((l) => (l.immobilisationId == null ? [] : [l.immobilisationId])))
];

/**
 * B2 et B4, une fois l'Opération écrite : ils portent sur toutes les factures du bien. `avant` est le
 * grand journal d'avant l'écriture.
 */
export function controlerCouts(
	avant: Achats,
	apres: Achats & { biens: readonly BienJ[]; exercices: readonly Exercice[] },
	bienIds: readonly number[]
): Resultat<true> {
	for (const id of bienIds) {
		const bien = apres.biens.find((b) => b.id === id);
		if (bien === undefined) return echec('element_introuvable');
		const cout = coutDuBien(apres, id);
		if (cout < 0) return echec('cout_negatif', { bien: bien.libelle });
		// Un remboursement saisi par erreur s'annule encore : le coût revient alors à celui de la clôture.
		const fige = exerciceQuiFige(apres, bien);
		const admis = (e: Exercice) =>
			Math.max(coutDuBien(avant, id), coutDuBien(apres, id, e.fin as DateCivile));
		if (fige !== null && cout > admis(fige)) return echec('bien_fige', { bienId: id });
		const { sortie } = bien;
		if (
			sortie !== null &&
			achatsDuBien(apres, id).some((a) => a.montant > 0 && a.date > sortie.le)
		) {
			return echec('bien_sorti', { bien: bien.libelle, date: formaterDateLongue(sortie.le) });
		}
		const premier = achatsDuBien(apres, id)[0];
		if (premier && bien.miseEnService !== null && bien.miseEnService < premier.date) {
			return echec('mise_en_service_anterieure', {
				bien: bien.libelle,
				date: formaterDateLongue(premier.date)
			});
		}
	}
	return succes(true);
}
