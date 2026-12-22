import { error, redirect } from '@sveltejs/kit';
import { message } from '#lib/messages.ts';
import { application } from '#lib/server/composition.ts';
import { exiger } from '#lib/server/http.ts';

export async function load({ locals, params, parent }) {
	const { exercice } = await parent();
	// Sans Exercice, il n'y a encore rien à suivre : le Tableau de contrôle accueille.
	if (!exercice) redirect(307, '/');
	const app = application();
	const r = app.etats.compteBanque(app.ctx(locals.acces), exercice, Number(params.compte));
	if (!r.ok && r.erreur.code === 'element_introuvable') {
		error(404, { code: 'element_introuvable', message: message('element_introuvable') });
	}
	return { banque: exiger(r) };
}
