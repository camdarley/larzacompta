/** Abandonner une somme née dans l'outil (F10) : son reste dû sort du résultat, sans mouvement. */
import type { DateCivile } from '../dates.ts';
import { exerciceDeDate } from '../etats/soldes.ts';
import type { Exercice } from '../exercices.ts';
import type { CreanceDetteJ, Genre, GrandJournal, OperationJ } from '../journal.ts';
import { centimes, sommeCentimes, type Centimes } from '../montant.ts';
import type { Nature } from '../parametrage.ts';
import type { Brouillon, LigneSaisie } from '../operations/validation.ts';
import type { EffetExercice } from './index.ts';
import { estNee, signer } from './sommes.ts';

/** Aujourd'hui, ramené dans le dernier Exercice ouvert, et jamais avant la somme (F9, F10). */
export function dateAbandon(
	exercices: readonly Exercice[],
	aujourdhui: DateCivile,
	dateSomme: DateCivile
): { date: DateCivile; exercice: Exercice } | null {
	const voulue = dateSomme > aujourdhui ? dateSomme : aujourdhui;
	const ouvert = (d: DateCivile) => {
		const e = exerciceDeDate(exercices, d);
		return e?.statut === 'ouvert' ? { date: d, exercice: e } : null;
	};
	const dernier = exercices
		.filter((e) => e.statut === 'ouvert' && e.fin !== null)
		.sort((a, b) => a.anneeDebut - b.anneeDebut)
		.at(-1);
	return ouvert(voulue) ?? (dernier && voulue > dernier.fin! ? ouvert(dernier.fin!) : null);
}

/** Les Exercices ouverts après celui de l'abandon : des Lignes peuvent y compter d'avance. */
export const exercicesAVenir =
	(exercices: readonly Exercice[], de: Pick<Exercice, 'anneeDebut'>) => (id: number) =>
		exercices.some((e) => e.id === id && e.anneeDebut > de.anneeDebut && e.statut === 'ouvert');

/** Répartit `cible` comme `montants` : l'arrondi va au plus grand, la somme tombe juste. */
function auProrata(montants: readonly number[], cible: number): number[] {
	const total = montants.reduce((t, m) => t + m, 0);
	if (total === 0) return montants.map(() => 0);
	const parts = montants.map((m) => Math.round(m * (cible / total)));
	const plusGrand = montants.reduce((p, m, i) => (Math.abs(m) > Math.abs(montants[p]!) ? i : p), 0);
	parts[plusGrand]! += cible - parts.reduce((t, p) => t + p, 0);
	return parts;
}

/** Les Créances qu'un chèque rejeté a fait renaître après avoir réglé `c`. */
export function creancesRenees(
	c: CreanceDetteJ,
	j: Pick<GrandJournal, 'operations' | 'creancesDettes' | 'chequesRecus'>
): CreanceDetteJ[] {
	const rejets = j.chequesRecus
		.filter((x) => c.reglements.some((r) => r.operationId === x.operationId))
		.map((x) => x.operationRejetId);
	return j.creancesDettes.filter(
		(x) => x.id !== c.id && estNee(x) && x.annuleeLe === null && rejets.includes(x.operationId!)
	);
}

/** Les sommes d'où vient `c` : elle-même, ou celles qu'un chèque rejeté avait réglées. */
export function sommesDOrigine(
	c: CreanceDetteJ,
	j: Pick<GrandJournal, 'creancesDettes' | 'chequesRecus'>
): CreanceDetteJ[] {
	const cheque = j.chequesRecus.find(
		(x) => x.operationRejetId !== null && x.operationRejetId === c.operationId
	);
	if (cheque === undefined) return [c];
	return j.creancesDettes
		.filter((s) => s.id !== c.id && s.reglements.some((r) => r.operationId === cheque.operationId))
		.flatMap((s) => sommesDOrigine(s, j));
}

type LigneSource = Pick<
	OperationJ['lignes'][number],
	'montant' | 'estReduction' | 'natureId' | 'actionId'
> & {
	exerciceRattachementId?: number | null;
	immobilisationId?: number | null;
	subventionId?: number | null;
	/** Rattachée à un Exercice d'avant : elle n'a jamais compté, son abandon non plus. */
	anterieure?: boolean;
};

/**
 * Les Lignes qui ont fait compter la somme. Renée d'un chèque rejeté, elle n'en a pas : ce sont
 * celles des sommes que ce chèque réglait, chacune à hauteur de sa part.
 */
export function lignesDOrigine(
	c: CreanceDetteJ,
	j: Pick<GrandJournal, 'operations' | 'creancesDettes' | 'chequesRecus' | 'exercices'>
): LigneSource[] {
	const op = j.operations.find((o) => o.id === c.operationId);
	if (op === undefined) return [];
	if (op.origine !== 'cheque_rejete') {
		const annee = exerciceDeDate(j.exercices, op.date)?.anneeDebut;
		const avant = (id: number) => {
			const vise = j.exercices.find((e) => e.id === id)?.anneeDebut;
			return annee !== undefined && vise !== undefined && vise < annee;
		};
		return op.lignes.map((l) => ({ ...l, anterieure: avant(l.exerciceRattachementId) }));
	}
	const cheque = j.chequesRecus.find((x) => x.operationRejetId === op.id);
	return j.creancesDettes.flatMap((s) =>
		s.id === c.id || !estNee(s)
			? []
			: s.reglements
					.filter((r) => r.operationId === cheque?.operationId)
					.flatMap((r) => {
						const lignes = lignesDOrigine(s, j);
						const parts = auProrata(
							lignes.map((l) => l.montant),
							signer(s.sens, r.montant)
						);
						return lignes.map((l, i) => ({ ...l, montant: centimes(parts[i]!) }));
					})
	);
}

/**
 * Lignes opposées à celles d'origine, au prorata du reste dû. Chacune reste dans sa colonne, recette ou dépense (AD-6).
 */
export function lignesOpposees(
	lignes: readonly LigneSource[],
	reste: Centimes,
	sens: CreanceDetteJ['sens'],
	/** Une somme comptée d'avance se retire de l'Exercice où elle comptera. */
	aVenir: (exerciceId: number) => boolean = () => false
): LigneSaisie[] {
	const parts = auProrata(
		lignes.map((l) => l.montant),
		-signer(sens, reste)
	);
	return lignes.flatMap((l, i) =>
		parts[i] === 0
			? []
			: [
					{
						montant: centimes(parts[i]!),
						estReduction: !l.estReduction,
						natureId: l.natureId,
						actionId: l.actionId,
						exerciceRattachementId:
							l.exerciceRattachementId != null && (l.anterieure || aVenir(l.exerciceRattachementId))
								? l.exerciceRattachementId
								: null,
						note: null,
						immobilisationId: l.immobilisationId ?? null,
						subventionId: l.subventionId ?? null
					}
				]
	);
}

/**
 * Une somme sans Ligne, ou une Dette dite « Somme à rendre » : l'argent est entré sans compter. La garder fait une recette, dont il
 * faut dire la Nature.
 */
export const resteSansNature = (
	c: Pick<CreanceDetteJ, 'sens'>,
	origine: readonly LigneSource[],
	aRendre: number | undefined
) => origine.length === 0 || (c.sens === 'dette' && origine.every((l) => l.natureId === aRendre));

export const natureARendre = (natures: readonly Pick<Nature, 'id' | 'codeSysteme'>[]) =>
	natures.find((n) => n.codeSysteme === 'somme_a_rendre')?.id;

/**
 * Ce que l'abandon change, Exercice par Exercice. Une Nature neutre n'y compte pas, une somme
 * rattachée à un Exercice d'avant non plus.
 */
export function effetsAbandon(
	lignes: readonly LigneSaisie[],
	neutres: ReadonlySet<number>,
	exercices: readonly Exercice[],
	de: Exercice
): EffetExercice[] {
	const comptees = lignes.flatMap((l) => {
		const vise = exercices.find((e) => e.id === l.exerciceRattachementId) ?? de;
		return neutres.has(l.natureId) || vise.anneeDebut < de.anneeDebut
			? []
			: [{ vise, montant: l.montant }];
	});
	const vises = [...new Set(comptees.map((x) => x.vise))].sort(
		(a, b) => a.anneeDebut - b.anneeDebut
	);
	return vises.map((vise) => ({
		exercice: vise.libelle,
		effet: sommeCentimes(comptees.filter((x) => x.vise === vise).map((x) => x.montant))
	}));
}

export function brouillonAbandon(
	c: Pick<CreanceDetteJ, 'sens' | 'tiers' | 'motif'>,
	origine: readonly LigneSource[],
	reste: Centimes,
	date: DateCivile,
	/** Une somme à rendre qu'on garde : une recette, pas une perte. */
	gardee = false,
	aVenir?: (exerciceId: number) => boolean
): Brouillon {
	return {
		genre: 'standard',
		origine: 'saisie',
		date,
		libelle: `${gardee ? 'Somme gardée' : 'Abandon'} : ${c.tiers}, ${c.motif}`.slice(0, 200),
		reference: null,
		modePaiement: null,
		note: null,
		tiers: c.tiers,
		// Elle retire une somme : il n'y a rien à justifier.
		sansPiece: true,
		cotes: [],
		lignes: lignesOpposees(origine, reste, c.sens, aVenir)
	};
}

/** Une Opération sans Compte qui règle une somme, sans en faire naître : un abandon. */
export const estAbandon = (
	op: { genre: Genre; cotes: readonly unknown[] },
	regle: boolean,
	faitNaitre: boolean
) => op.genre === 'standard' && op.cotes.length === 0 && regle && !faitNaitre;
