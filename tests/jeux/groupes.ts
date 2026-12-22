import { GROUPES_TYPE } from '#lib/domaine/liste-type.ts';
import type { Depots } from '#lib/server/application/ports.ts';

/** Tous les Groupes de la liste type, sans Nature ni Action : les jeux créent les leurs. */
export const GROUPES_SEULS = { groupes: [...GROUPES_TYPE], natures: [], actions: [] };

/**
 * Groupes d'une instance installée avant la 1.2.0 : les sept, posés d'office avant les Natures de l'outil.
 * À appeler avant de décrire l'association.
 */
export function poserGroupesAvant12(depot: Depots['parametrage']) {
	GROUPES_TYPE.forEach((libelle, i) => depot.creerGroupe({ libelle, ordre: i + 1 }));
}
