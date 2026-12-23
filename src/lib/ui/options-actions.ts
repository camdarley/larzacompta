import { actionADire, rangerActions, type Action } from '#lib/domaine/parametrage.ts';
import type { OptionRecherche } from './SelecteurRecherche.svelte';

/** Chaque Action suivie de ses sous-actions. Une désactivée reste si elle sert déjà. */
export function optionsActions(
	actions: readonly Pick<Action, 'id' | 'libelle' | 'actif' | 'parentId'>[],
	gardes: readonly (number | null)[] = []
): OptionRecherche[] {
	return rangerActions(actions)
		.filter((a) => a.actif || gardes.includes(a.id))
		.map((a) => {
			const { id, libelle, parentId } = a;
			const detail = actionADire(actions, a);
			const motCle = actions.find((a) => a.id === parentId)?.libelle;
			return {
				id,
				libelle,
				...(motCle === undefined ? {} : { motCle }),
				...(detail === null ? {} : { detail })
			};
		});
}
