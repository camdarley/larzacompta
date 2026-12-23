/** Nature d'une Recette d'espèces, choisie à la clôture de la Session (FR-20, C6). */
import type { GrandJournal, OperationJ } from '../journal.ts';
import type { Nature } from '../parametrage.ts';
import { sessionDe } from './index.ts';

export type ChoixNatureRecette = {
	natures: { id: number; libelle: string }[];
	proposee: number;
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
 * Dernière Session de la même Action qui a une recette, quelle que soit la caisse. L'ouverture fait
 * l'ordre : reclôturer une vieille Session pour la corriger ne la rend pas plus récente.
 */
function natureDeLAction(
	j: Pick<GrandJournal, 'sessions' | 'operations'>,
	actionIds: readonly number[]
): number | null {
	const derniere = j.sessions
		.filter(
			(s) => s.actionId !== null && actionIds.includes(s.actionId) && s.operationRecetteId !== null
		)
		.sort((a, b) => a.ouverteLe.localeCompare(b.ouverteLe) || a.id - b.id)
		.at(-1);
	return natureDe(j.operations.find((op) => op.id === derniere?.operationRecetteId));
}

/** `null` seulement si la Nature de l'outil manque : l'association n'est pas encore décrite. */
export function choixNatureRecette(
	j: Pick<GrandJournal, 'sessions' | 'operations' | 'operationsAnnulees'>,
	sessionId: number,
	natures: readonly Nature[],
	/** L'Action et ses sous-actions : une édition nouvelle suit la précédente (FR-46). */
	famille: readonly number[] = []
): ChoixNatureRecette | null {
	const defaut = natures.find((n) => n.codeSysteme === 'recette_especes');
	if (defaut === undefined) return null;
	const precedente = naturePrecedente(j, sessionId);
	// Neutre, elle sortirait les ventes du résultat. Désactivée depuis, elle reste à la Session qui la
	// portait : ce n'est pas un nouvel emploi.
	const offertes = natures.filter(
		(n) =>
			n.id === defaut.id ||
			(n.codeSysteme === null && !n.neutre && (n.actif || n.id === precedente))
	);
	const actionId = sessionDe(j, sessionId)?.actionId ?? null;
	const offerte = (id: number | null) => offertes.find((n) => n.id === id)?.id;
	return {
		natures: offertes.map(({ id, libelle }) => ({ id, libelle })),
		proposee:
			offerte(precedente) ??
			offerte(natureDeLAction(j, actionId === null ? [] : [actionId])) ??
			offerte(natureDeLAction(j, famille)) ??
			defaut.id
	};
}
