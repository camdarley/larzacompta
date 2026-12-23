/** Nature d'une Recette d'espèces, choisie à la clôture de la Session (FR-20, C6). */
import type { GrandJournal, OperationJ } from '../journal.ts';
import type { Nature } from '../parametrage.ts';
import { sessionDe } from './index.ts';

export type ChoixNatureRecette = {
	natures: { id: number; libelle: string }[];
	/** Nulle : rien à reprendre, la personne choisit. */
	proposee: number | null;
};

const natureDe = (op: OperationJ | undefined) => op?.lignes[0]?.natureId ?? null;

/**
 * La réouverture a annulé la recette et retiré son lien. Seule la dernière Session d'une caisse se
 * rouvre : une recette annulée, créée sur cette caisse après l'ouverture, est donc la sienne.
 */
function naturePrecedente(
	j: Pick<GrandJournal, 'sessions' | 'operationsAnnulees'>,
	sessionId: number
): number | null {
	const session = sessionDe(j, sessionId);
	if (session === undefined) return null;
	const recettes = j.operationsAnnulees.filter(
		(op) =>
			op.origine === 'recette_especes' &&
			op.creeLe > session.ouverteLe &&
			op.cotes.some((c) => c.compteId === session.compteId)
	);
	return natureDe(recettes.sort((a, b) => a.id - b.id).at(-1));
}

/**
 * Natures des Sessions de l'Action, la plus récente d'abord, quelle que soit la caisse. L'ouverture
 * fait l'ordre : reclôturer une vieille Session pour la corriger ne la rend pas plus récente.
 */
function naturesDeLAction(
	j: Pick<GrandJournal, 'sessions' | 'operations'>,
	actionIds: readonly number[]
): (number | null)[] {
	return j.sessions
		.filter(
			(s) => s.actionId !== null && actionIds.includes(s.actionId) && s.operationRecetteId !== null
		)
		.sort((a, b) => b.ouverteLe.localeCompare(a.ouverteLe) || b.id - a.id)
		.map((s) => natureDe(j.operations.find((op) => op.id === s.operationRecetteId)));
}

/**
 * Une vraie Nature, jamais « Recette d'espèces » : le compte dépend de ce qui a été vendu, pas du
 * moyen d'encaissement. Neutre, elle sortirait les ventes du résultat. `gardee`, désactivée depuis,
 * reste à la Session qui la portait : ce n'est pas un nouvel emploi.
 */
export const naturesOffertes = (natures: readonly Nature[], gardee: number | null) =>
	natures
		.filter((n) => n.codeSysteme === null && !n.neutre && (n.actif || n.id === gardee))
		.map(({ id, libelle }) => ({ id, libelle }));

export function choixNatureRecette(
	j: Pick<GrandJournal, 'sessions' | 'operations' | 'operationsAnnulees'>,
	sessionId: number,
	natures: readonly Nature[],
	/** L'Action et ses sous-actions : une édition nouvelle suit la précédente (FR-46). */
	famille: readonly number[] = []
): ChoixNatureRecette {
	const precedente = naturePrecedente(j, sessionId);
	const offertes = naturesOffertes(natures, precedente);
	const actionId = sessionDe(j, sessionId)?.actionId ?? null;
	/** La première encore offerte : une recette restée sans vraie Nature ne cache pas les autres. */
	const premiere = (ids: readonly (number | null)[]) =>
		ids.find((id) => offertes.some((n) => n.id === id));
	return {
		natures: offertes,
		proposee:
			premiere([precedente]) ??
			premiere(naturesDeLAction(j, actionId === null ? [] : [actionId])) ??
			premiere(naturesDeLAction(j, famille)) ??
			null
	};
}
