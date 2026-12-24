/** Vente ou mise au rebut d'un bien durable (B5) : ce qui reste de son coût compte en une fois. */
import { formaterDateLongue, type DateCivile } from '../dates.ts';
import type { Exercice } from '../exercices.ts';
import { colonneDe, exerciceDeDate } from '#lib/domaine/etats/soldes.ts';
import type { BienJ, GrandJournal, OperationJ } from '../journal.ts';
import { centimes, sommeCentimes, type Centimes } from '../montant.ts';
import type { Nature } from '../parametrage.ts';
import { echec, succes, type Resultat } from '../resultat.ts';
import { partAvant, perduAvant, repriseAvant } from './amortissement.ts';
import { achatsDuBien } from './index.ts';

export const MOTIFS_SORTIE = ['vente', 'rebut'] as const;
export type MotifSortie = (typeof MOTIFS_SORTIE)[number];
export type Sortie = NonNullable<BienJ['sortie']>;

const JAMAIS = '9999-12-31';

const clos = (exercices: readonly Exercice[], le: DateCivile) =>
	exercices.findLast((e) => e.statut === 'cloture' && e.fin !== null && le <= e.fin) ?? null;

export const clotureDeLaSortie = (exercices: readonly Exercice[], b: BienJ) =>
	b.sortie === null ? null : clos(exercices, b.sortie.le);

/** Ce que l'Opération rapporte : toute sa colonne Recettes, réductions comprises, hors sommes neutres. */
export function prixDeVente(op: OperationJ, natures: readonly Pick<Nature, 'id' | 'neutre'>[]) {
	const neutres = new Set(natures.flatMap((n) => (n.neutre ? [n.id] : [])));
	return sommeCentimes(
		op.lignes
			.filter((l) => colonneDe(l) === 'recette' && !neutres.has(l.natureId))
			.map((l) => l.montant)
	);
}

/** Une recette donne le prix d'un seul bien : sinon le gain se lirait deux fois. */
const venteDUnAutre = (biens: readonly BienJ[], id: number, operationId: number) =>
	biens.find((x) => x.id !== id && x.sortie?.venteOperationId === operationId);

/** Une sortie déjà close ne change que sa note et la recette de sa vente. */
export function deciderSortie(
	j: Pick<GrandJournal, 'operations' | 'exercices' | 'biens'>,
	natures: readonly Pick<Nature, 'id' | 'neutre'>[],
	b: BienJ,
	s: Sortie,
	aujourdhui: DateCivile
): Resultat<true> {
	const change = b.sortie?.le !== s.le || b.sortie.motif !== s.motif;
	if (change) {
		const deja = clotureDeLaSortie(j.exercices, b);
		if (deja !== null) return echec('sortie_close', { exercice: deja.libelle });
		const vise = clos(j.exercices, s.le);
		if (vise !== null) {
			return echec('sortie_exercice_clos', { champ: 'le', exercice: vise.libelle });
		}
		if (s.le > aujourdhui) return echec('sortie_future', { champ: 'le' });
		if (exerciceDeDate(j.exercices, s.le) === undefined) {
			return echec('sortie_hors_exercice', { champ: 'le' });
		}
		if (b.miseEnService !== null && s.le < b.miseEnService) {
			return echec('sortie_avant_service', {
				champ: 'le',
				date: formaterDateLongue(b.miseEnService)
			});
		}
		const dernier = achatsDuBien(j, b.id).findLast((a) => a.montant > 0);
		if (dernier === undefined) return echec('sortie_sans_achat');
		if (dernier.date > s.le) {
			return echec('sortie_avant_achat', { champ: 'le', date: formaterDateLongue(dernier.date) });
		}
	}
	if (s.venteOperationId !== null) {
		const op = j.operations.find((o) => o.id === s.venteOperationId);
		if (s.motif !== 'vente' || !op || op.annuleeLe !== null || prixDeVente(op, natures) <= 0) {
			return echec('vente_invalide', { champ: 'venteOperationId' });
		}
		const autre = venteDUnAutre(j.biens, b.id, s.venteOperationId);
		if (autre !== undefined) {
			return echec('vente_deja_choisie', { champ: 'venteOperationId', bien: autre.libelle });
		}
	}
	return succes(true);
}

export type BilanSortie = {
	/** Ce qui n'était pas encore amorti, compté en dépense à la sortie. */
	restant: Centimes;
	/** Ce que les subventions n'avaient pas encore rendu, compté en recette. */
	subvention: Centimes;
	vente: { operationId: number; libelle: string; prix: Centimes; ecart: Centimes } | null;
	/** L'Exercice clôturé qui la compte : elle ne s'annule plus. */
	figeePar: string | null;
};

export function bilanSortie(
	j: GrandJournal,
	natures: readonly Pick<Nature, 'id' | 'neutre'>[],
	b: BienJ
): BilanSortie | null {
	if (b.sortie === null) return null;
	const { le, venteOperationId } = b.sortie;
	const restant = perduAvant(j, b, JAMAIS);
	const subvention = sommeCentimes(
		j.subventions.map((s) => centimes(partAvant(j, s, b, JAMAIS) - repriseAvant(j, s, b, le)))
	);
	const op = j.operations.find((o) => o.id === venteOperationId && o.annuleeLe === null);
	const prix = op ? prixDeVente(op, natures) : centimes(0);
	return {
		restant,
		subvention,
		vente:
			op && prix > 0
				? { operationId: op.id, libelle: op.libelle, prix, ecart: centimes(prix - restant) }
				: null,
		figeePar: clotureDeLaSortie(j.exercices, b)?.libelle ?? null
	};
}

export const debutDeLaSortie = (exercices: readonly Exercice[], b: BienJ): DateCivile =>
	(b.sortie && exerciceDeDate(exercices, b.sortie.le)?.debut) || JAMAIS;

export type RecetteDeVente = { id: number; date: DateCivile; libelle: string; prix: Centimes };

/** Recettes proposées pour la vente : celles des Exercices ouverts, la plus récente d'abord. */
export const recettesDeVente = (
	j: Pick<GrandJournal, 'operations' | 'exercices' | 'biens'>,
	bienId: number,
	natures: readonly Pick<Nature, 'id' | 'neutre'>[],
	gardee: number | null,
	/** Début de l'Exercice de la sortie : sa vente a pu y être saisie avant la clôture. */
	depuis: DateCivile
): RecetteDeVente[] =>
	j.operations
		.filter(
			(o) =>
				o.annuleeLe === null &&
				venteDUnAutre(j.biens, bienId, o.id) === undefined &&
				(o.id === gardee ||
					o.date >= depuis ||
					exerciceDeDate(j.exercices, o.date)?.statut === 'ouvert')
		)
		.map((o) => ({ id: o.id, date: o.date, libelle: o.libelle, prix: prixDeVente(o, natures) }))
		.filter((o) => o.prix > 0)
		.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));
