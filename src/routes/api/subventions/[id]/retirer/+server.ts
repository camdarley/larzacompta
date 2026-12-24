import { application } from '#lib/server/composition.ts';
import { reponseJson } from '#lib/server/http.ts';

/** Annuler du `toast` qui suit une création depuis une Ligne. */
export function POST({ locals, params }) {
	const app = application();
	return reponseJson(app.biens.retirerSubvention(app.ctx(locals.acces), Number(params.id)));
}
