import { dateProposee } from '#lib/domaine/operations/lecture.ts';
import { application } from '#lib/server/composition.ts';
import { accesRequis, exiger } from '#lib/server/http.ts';

export async function load({ locals, parent }) {
	const { exercice } = await parent();
	const app = application();
	const ctx = app.ctx(accesRequis(locals.acces));
	return {
		...exiger(app.factures.references(ctx)),
		tiers: exiger(app.factures.tiers(ctx)),
		mentions: app.parametrage.association()?.mentionsFacture !== '',
		dateParDefaut: dateProposee(ctx.aujourdhui, exercice)
	};
}
