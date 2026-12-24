import { schemaBien } from '#lib/schemas/biens.ts';
import { application } from '#lib/server/composition.ts';
import { lireJson, reponseJson } from '#lib/server/http.ts';

/** « Créer le bien Friteuse » depuis la Ligne d'une Dépense. */
export async function POST({ request, locals }) {
	const entree = await lireJson(schemaBien, request);
	if (!entree.ok) return reponseJson(entree);
	const app = application();
	return reponseJson(app.biens.creer(app.ctx(locals.acces), entree.valeur));
}
