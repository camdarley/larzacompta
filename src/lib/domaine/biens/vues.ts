/** Formes de lecture des biens durables, partagées par l'application et l'interface (AD-1). */
import { ajouterJours, type DateCivile } from '../dates.ts';
import type { Exercice } from '../exercices.ts';
import type { BienJ, GrandJournal } from '../journal.ts';
import { centimes, sommeCentimes, type Centimes } from '../montant.ts';
import type { AnneeDuPlan } from './amortissement.ts';
import { montantSubvention, planDuBien, positionsDe } from './amortissement.ts';
import { clotureQuiCompte, resteAAffecter, resteAFinancer, retenuDe } from './subventions.ts';
import { achatsDuBien, coutDuBien, exerciceQuiFige, type AchatDuBien } from './index.ts';

export type RangeeBien = {
	id: number;
	libelle: string;
	action: string | null;
	miseEnService: DateCivile | null;
	dureeAnnees: number;
	sortieLe: DateCivile | null;
	cout: Centimes;
	/** Part comptée dans l'Exercice regardé, dont l'année entière compte. */
	part: Centimes;
	amorti: Centimes;
	reste: Centimes;
	sansAchat: boolean;
};

export type TotauxBiens = Pick<RangeeBien, 'cout' | 'part' | 'amorti' | 'reste'>;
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
	const rangees = j.biens
		.flatMap((b): RangeeBien[] => {
			const achats = achatsDuBien(j, b.id);
			const [premier] = achats;
			const p = positionsDe(j, b, e);
			if (p === null || (premier !== undefined && premier.date > fin)) return [];
			// Sorti avant cet Exercice, il ne reste rien à y lire.
			if (p.avant.sorti) return [];
			const cout = coutDuBien(j, b.id, fin);
			return [
				{
					id: b.id,
					libelle: b.libelle,
					action: nomDe(actions, b.actionId),
					miseEnService: b.miseEnService,
					dureeAnnees: b.dureeAnnees,
					sortieLe: b.sortie !== null && b.sortie.le <= fin ? b.sortie.le : null,
					cout,
					part: sommeCentimes([p.apres.amorti, -p.avant.amorti as Centimes]),
					amorti: p.apres.amorti,
					reste: p.apres.sorti
						? (0 as Centimes)
						: sommeCentimes([cout, -p.apres.amorti as Centimes]),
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
};

export const ficheBien = (
	j: GrandJournal,
	bien: BienJ,
	actions: Noms,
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
	supprimable
});
