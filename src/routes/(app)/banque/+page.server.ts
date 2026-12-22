import { redirect } from '@sveltejs/kit';
import { application } from '#lib/server/composition.ts';
import { exiger } from '#lib/server/http.ts';

/** `/banque` mène au premier Compte banque ou épargne. */
export async function load({ locals, url, parent }) {
	const { exercice } = await parent();
	const app = application();
	const [compte] = exiger(app.etats.comptesBanque(app.ctx(locals.acces), exercice));
	if (compte) redirect(307, `/banque/${compte.id}${url.search}`);
	return {};
}
