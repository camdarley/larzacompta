import { schemaCompleter } from '#lib/schemas/creances.ts';
import { application } from '#lib/server/composition.ts';
import { lireJson, reponseJson } from '#lib/server/http.ts';

export async function POST({ request, locals, params }) {
	const entree = await lireJson(schemaCompleter, request);
	if (!entree.ok) return reponseJson(entree);
	const app = application();
	return reponseJson(
		app.creances.completer(app.ctx(locals.acces), Number(params.id), entree.valeur.natureId)
	);
}
