/** Formes de lecture des biens durables, partagées par l'application et l'interface (AD-1). */
import { ajouterJours, type DateCivile } from '../dates.ts';
import type { Exercice } from '../exercices.ts';
import type { BienJ, GrandJournal } from '../journal.ts';
import { centimes, sommeCentimes, type Centimes } from '../montant.ts';
import type { AnneeDuPlan } from './amortissement.ts';
import { lignesCalculees, montantSubvention, planDuBien, positionsDe } from './amortissement.ts';
import { clotureQuiCompte, resteAAffecter, resteAFinancer, retenuDe } from './subventions.ts';
import type { Nature } from '../parametrage.ts';
import { bilanSortie, debutDeLaSortie, recettesDeVente } from './sortie.ts';
import type { BilanSortie, MotifSortie, RecetteDeVente } from './sortie.ts';
import { achatsDuBien, coutDuBien, exerciceQuiFige, type AchatDuBien } from './index.ts';

export type RangeeBien = {
	id: number;
	libelle: string;
	action: string | null;
	miseEnService: DateCivile | null;
	dureeAnnees: number;
	cout: Centimes;
	/** Part comptée dans l'Exercice regardé, dont l'année entière compte. */
	part: Centimes;
	amorti: Centimes;
	reste: Centimes;
	sansAchat: boolean;
};

export type TotauxBiens = Pick<RangeeBien, 'cout' | 'part' | 'amorti' | 'reste'>;
export type RangeeSortie = {
	id: number;
	libelle: string;
	le: DateCivile;
	motif: MotifSortie;
	part: Centimes;
	/** Valeur restante, comptée en dépense l'année de la sortie. */
	restant: Centimes;
};

export type RangeeSubvention = {
	id: number;
	libelle: string;
	montant: Centimes;
	affecte: Centimes;
	reste: Centimes;
	/** Jamais saisie, ou sa recette est annulée. */
	sansRecette: boolean;
	/** Aucune recette ne la désigne, aucun bien ne la reçoit. */
	supprimable: boolean;
};
export type SuiviBiens = {
	rangees: RangeeBien[];
	totaux: TotauxBiens;
	sortis: RangeeSortie[];
	subventions: RangeeSubvention[];
};

type Noms = readonly { id: number; libelle: string }[];
const nomDe = (liste: Noms, id: number | null) =>
	id === null ? null : (liste.find((x) => x.id === id)?.libelle ?? null);

/** À la fin de l'Exercice regardé. Un bien acheté plus tard n'y est pas encore. */
export function suiviBiens(
	j: GrandJournal,
	e: Exercice,
	actions: Noms,
	subventionUtilisee: (id: number) => boolean
): SuiviBiens {
	const fin = e.fin as DateCivile;
	const comptes = new Set(lignesCalculees(j, e).map((l) => l.bienId));
	const sortis: RangeeSortie[] = [];
	const rangees = j.biens
		.flatMap((b): RangeeBien[] => {
			const achats = achatsDuBien(j, b.id);
			const [premier] = achats;
			const p = positionsDe(j, b, e);
			if (p === null || (premier !== undefined && premier.date > fin)) return [];
			// Sorti avant cet Exercice, il n'y figure que si une somme tardive y compte encore.
			if (p.avant.sorti && !comptes.has(b.id)) return [];
			const part = sommeCentimes([p.apres.amorti, -p.avant.amorti as Centimes]);
			if (p.apres.sorti && b.sortie !== null) {
				const { le, motif } = b.sortie;
				sortis.push({
					id: b.id,
					libelle: b.libelle,
					le,
					motif,
					part,
					restant: sommeCentimes([p.apres.perdu, -p.avant.perdu as Centimes])
				});
				return [];
			}
			const cout = coutDuBien(j, b.id, fin);
			return [
				{
					id: b.id,
					libelle: b.libelle,
					action: nomDe(actions, b.actionId),
					miseEnService: b.miseEnService,
					dureeAnnees: b.dureeAnnees,
					cout,
					part,
					amorti: p.apres.amorti,
					reste: sommeCentimes([cout, -p.apres.amorti as Centimes]),
					sansAchat: premier === undefined
				}
			];
		})
		.sort((a, b) => a.libelle.localeCompare(b.libelle, 'fr'));
	const total = (cle: keyof TotauxBiens) => sommeCentimes(rangees.map((r) => r[cle]));
	return {
		rangees,
		totaux: {
			cout: total('cout'),
			part: total('part'),
			amorti: total('amorti'),
			reste: total('reste')
		},
		sortis: sortis.sort((a, b) => (a.le < b.le ? -1 : a.le > b.le ? 1 : a.id - b.id)),
		subventions: suiviSubventions(j, fin, subventionUtilisee)
	};
}

/** À la fin de l'Exercice regardé. Une subvention accordée plus tard n'y est pas encore. */
function suiviSubventions(
	j: GrandJournal,
	fin: DateCivile,
	utilisee: (id: number) => boolean
): RangeeSubvention[] {
	return j.subventions
		.flatMap((s): RangeeSubvention[] => {
			const montant = montantSubvention(j, s.id, ajouterJours(fin, 1));
			const supprimable = !utilisee(s.id);
			const sansRecette = montantSubvention(j, s.id) === 0;
			if (montant === 0 && !sansRecette) return [];
			const affecte = centimes(Math.min(montant, retenuDe(j, s)));
			const reste = sommeCentimes([montant, -affecte as Centimes]);
			return [{ id: s.id, libelle: s.libelle, montant, affecte, reste, sansRecette, supprimable }];
		})
		.sort((a, b) => a.libelle.localeCompare(b.libelle, 'fr'));
}

/** Ce que la clôture signale : en service sans date, ou une subvention pas entièrement affectée. */
export function biensARegarder(
	j: GrandJournal,
	e: Pick<Exercice, 'fin'>
): { sansService: number; subventions: number } {
	const fin = e.fin as DateCivile;
	return {
		sansService: j.biens.filter(
			(b) =>
				b.miseEnService === null &&
				(b.sortie === null || b.sortie.le > fin) &&
				coutDuBien(j, b.id, fin) > 0
		).length,
		subventions: suiviSubventions(j, fin, () => true).filter((s) => s.reste > 0).length
	};
}

export type PartDeSubvention = {
	id: number;
	libelle: string;
	montant: Centimes;
	/** L'Exercice clôturé qui la compte déjà : elle ne se retire plus. */
	figeePar: string | null;
};

export type FicheBien = {
	financements: PartDeSubvention[];
	/** Ce que son coût laisse à financer. */
	aFinancer: Centimes;
	/** Subventions qui ont encore une part à donner. */
	disponibles: { id: number; libelle: string; reste: Centimes }[];
	bien: BienJ;
	action: string | null;
	cout: Centimes;
	achats: AchatDuBien[];
	plan: AnneeDuPlan[];
	/** L'Exercice clôturé qui fige sa date, sa durée et son Action (B4). */
	figePar: string | null;
	supprimable: boolean;
	sortie: BilanSortie | null;
	recettes: RecetteDeVente[];
};

export const ficheBien = (
	j: GrandJournal,
	bien: BienJ,
	actions: Noms,
	natures: readonly Pick<Nature, 'id' | 'neutre'>[],
	supprimable: boolean
): FicheBien => ({
	financements: j.subventions.flatMap((s) =>
		s.affectations
			.filter((a) => a.immobilisationId === bien.id)
			.map((a) => ({
				id: a.id,
				libelle: s.libelle,
				montant: a.montant,
				figeePar: clotureQuiCompte(j, s, a)?.libelle ?? null
			}))
	),
	aFinancer: resteAFinancer(j, bien.id),
	disponibles: j.subventions
		.map((s) => ({ id: s.id, libelle: s.libelle, reste: resteAAffecter(j, s) }))
		.filter((s) => s.reste > 0),
	bien,
	action: nomDe(actions, bien.actionId),
	cout: coutDuBien(j, bien.id),
	achats: achatsDuBien(j, bien.id),
	plan: planDuBien(j, bien),
	figePar: exerciceQuiFige(j, bien)?.libelle ?? null,
	sortie: bilanSortie(j, natures, bien),
	recettes: recettesDeVente(
		j,
		bien.id,
		natures,
		bien.sortie?.venteOperationId ?? null,
		debutDeLaSortie(j.exercices, bien)
	),
	supprimable
});
