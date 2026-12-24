import { redirect } from '@sveltejs/kit';
import { listeActions } from '#lib/domaine/parametrage.ts';
import {
	schemaAffectation,
	schemaBienExistant,
	schemaIdBien,
	schemaSortie
} from '#lib/schemas/biens.ts';
import { action } from '#lib/server/action.ts';
import { application } from '#lib/server/composition.ts';
import { accesRequis, champsDe, exiger, refus } from '#lib/server/http.ts';
import { valider } from '#lib/schemas/valider.ts';
import { peut } from '#lib/domaine/droits.ts';

export function load({ locals, params }) {
	const app = application();
	const acces = accesRequis(locals.acces);
	const ctx = app.ctx(acces);
	const fiche = exiger(app.biens.fiche(ctx, Number(params.id)));
	return {
		fiche,
		actionsPossibles: peut(acces.role, 'saisir')
			? listeActions(
					exiger(app.operations.contexteSaisie(ctx)).actions.filter(
						(a) => a.actif || a.id === fiche.bien.actionId
					)
				)
			: []
	};
}

export const actions = {
	modifier: action(schemaBienExistant, (app, ctx, e) => app.biens.modifier(ctx, e)),
	affecter: action(schemaAffectation, (app, ctx, e) => app.biens.affecter(ctx, e)),
	sortir: action(schemaSortie, (app, ctx, e) => app.biens.sortir(ctx, e)),
	annulerSortie: action(schemaIdBien, (app, ctx, e) => app.biens.annulerSortie(ctx, e.id)),
	desaffecter: action(schemaIdBien, (app, ctx, e) => app.biens.desaffecter(ctx, e.id)),
	async supprimer({ request, locals }) {
		const champs = champsDe(await request.formData());
		const entree = valider(schemaIdBien, champs);
		if (!entree.ok) return refus(entree.erreur, champs);
		const app = application();
		const r = app.biens.retirer(app.ctx(locals.acces), entree.valeur.id);
		if (!r.ok) return refus(r.erreur, champs);
		redirect(303, '/immobilisations');
	}
};
