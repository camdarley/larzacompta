import { schemaSubvention } from '#lib/schemas/biens.ts';
import { application } from '#lib/server/composition.ts';
import { lireJson, reponseJson } from '#lib/server/http.ts';

/** « Créer la subvention Mairie » depuis la Ligne d'une recette. */
export async function POST({ request, locals }) {
	const entree = await lireJson(schemaSubvention, request);
	if (!entree.ok) return reponseJson(entree);
	const app = application();
	return reponseJson(app.biens.creerSubvention(app.ctx(locals.acces), entree.valeur.libelle));
}
