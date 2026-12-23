/** Abandonner une somme née dans l'outil (F10) : son reste dû sort du résultat, sans mouvement. */
import type { DateCivile } from '../dates.ts';
import { exerciceDeDate } from '../etats/soldes.ts';
import type { Exercice } from '../exercices.ts';
import type { CreanceDetteJ, Genre, GrandJournal, OperationJ } from '../journal.ts';
import { centimes, type Centimes } from '../montant.ts';
import type { Nature } from '../parametrage.ts';
import type { Brouillon, LigneSaisie } from '../operations/validation.ts';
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
>;

/**
 * Les Lignes qui ont fait compter la somme. Renée d'un chèque rejeté, elle n'en a pas : ce sont
 * celles des sommes que ce chèque réglait, chacune à hauteur de sa part.
 */
export function lignesDOrigine(
	c: CreanceDetteJ,
	j: Pick<GrandJournal, 'operations' | 'creancesDettes' | 'chequesRecus'>
): LigneSource[] {
	const op = j.operations.find((o) => o.id === c.operationId);
	if (op === undefined) return [];
	if (op.origine !== 'cheque_rejete') return op.lignes;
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
	sens: CreanceDetteJ['sens']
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
						exerciceRattachementId: null,
						note: null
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

/** Ce que l'abandon change au résultat. Une Nature neutre n'y compte pas. */
export function effetAbandon(
	lignes: readonly LigneSaisie[],
	neutres: ReadonlySet<number>
): Centimes {
	return centimes(
		lignes.reduce((t, l) => t + (l.natureId !== null && neutres.has(l.natureId) ? 0 : l.montant), 0)
	);
}

export function brouillonAbandon(
	c: Pick<CreanceDetteJ, 'sens' | 'tiers' | 'motif'>,
	origine: readonly LigneSource[],
	reste: Centimes,
	date: DateCivile,
	/** Une somme à rendre qu'on garde : une recette, pas une perte. */
	gardee = false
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
		lignes: lignesOpposees(origine, reste, c.sens)
	};
}

/** Une Opération sans Compte qui règle une somme, sans en faire naître : un abandon. */
export const estAbandon = (
	op: { genre: Genre; cotes: readonly unknown[] },
	regle: boolean,
	faitNaitre: boolean
) => op.genre === 'standard' && op.cotes.length === 0 && regle && !faitNaitre;
