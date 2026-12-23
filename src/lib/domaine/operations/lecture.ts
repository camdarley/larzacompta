/** Ce qu'une Opération montre à l'écran. Son montant n'est stocké nulle part (AD-3). */
import type { DateCivile } from '../dates.ts';
import type { GrandJournal, OperationJ } from '../journal.ts';
import { centimes, sommeCentimes, type Centimes } from '../montant.ts';
import type { Intention } from './formes.ts';

type Montants = {
	cotes: readonly { montant: Centimes }[];
	lignes: readonly { montant: Centimes }[];
};

/** Sans Côté, une Opération à régler se lit par ses Lignes : elle n'a touché aucun Compte. */
const mouvement = (op: Montants): Centimes =>
	op.cotes[0]?.montant ?? sommeCentimes(op.lignes.map((l) => l.montant));

/** Signé : `+` entre, `-` sort. Un Mouvement interne se lit sans signe, une compensée par son différentiel. */
export function montantOperation(op: Montants & Pick<OperationJ, 'genre'>): Centimes {
	const montant = mouvement(op);
	return op.genre === 'interne' ? centimes(Math.abs(montant)) : montant;
}

export function intentionDe(op: Montants): Intention {
	return mouvement(op) < 0 ? 'depense' : 'recette';
}

/** Côtés pointés d'une Opération. L'état Pointé se déduit toujours du Pointage (AD-8). */
export function cotesPointes(j: Pick<GrandJournal, 'pointages'>, op: Pick<OperationJ, 'cotes'>) {
	const pointes = new Set(j.pointages.flatMap((p) => p.coteIds));
	return op.cotes.filter((c) => pointes.has(c.id)).map((c) => c.id);
}

export type EtatPointage = 'pointe' | 'partiel' | 'a_pointer';

/**
 * Chaque Côté se pointe séparément (FR-7) : une Opération n'est Pointée que si tous ses Côtés
 * pointables le sont. `compteId` : l'état se lit pour ce Compte seul. Rien à pointer : null.
 */
export function etatPointage(
	j: Pick<GrandJournal, 'pointages' | 'comptes'>,
	op: Pick<OperationJ, 'cotes'>,
	compteId?: number
): EtatPointage | null {
	const pointes = new Set(cotesPointes(j, op));
	const pointables = op.cotes.filter((c) => {
		const type = j.comptes.find((x) => x.id === c.compteId)?.type;
		const regarde = compteId === undefined || c.compteId === compteId;
		return regarde && (type === 'banque' || type === 'epargne');
	});
	if (pointables.length === 0) return null;
	const faits = pointables.filter((c) => pointes.has(c.id)).length;
	if (faits === 0) return 'a_pointer';
	return faits === pointables.length ? 'pointe' : 'partiel';
}

/** Date proposée à l'ouverture du panneau : aujourd'hui, ramené dans l'Exercice regardé. */
export function dateProposee(
	aujourdhui: DateCivile,
	exercice: { debut: DateCivile | null; fin: DateCivile | null } | null
): DateCivile {
	if (exercice?.debut && aujourdhui < exercice.debut) return exercice.debut;
	if (exercice?.fin && aujourdhui > exercice.fin) return exercice.fin;
	return aujourdhui;
}
