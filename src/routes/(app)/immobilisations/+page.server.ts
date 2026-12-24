import { schemaIdBien, schemaSubventionExistante } from '#lib/schemas/biens.ts';
import { action } from '#lib/server/action.ts';
import { application } from '#lib/server/composition.ts';
import { accesRequis, exiger } from '#lib/server/http.ts';

export async function load({ locals, parent }) {
	const { exercice } = await parent();
	const app = application();
	const ctx = app.ctx(accesRequis(locals.acces));
	return { suivi: exercice ? exiger(app.biens.liste(ctx, exercice)) : null };
}

export const actions = {
	renommer: action(schemaSubventionExistante, (app, ctx, e) =>
		app.biens.renommerSubvention(ctx, e)
	),
	supprimer: action(schemaIdBien, (app, ctx, e) => app.biens.retirerSubvention(ctx, e.id))
};
