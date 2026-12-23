import {
	schemaActivation,
	schemaConfirmation,
	schemaId,
	schemaNature,
	schemaNatureExistante
} from '#lib/schemas/parametrage.ts';
import { action } from '#lib/server/action.ts';
import { application } from '#lib/server/composition.ts';
import { exiger } from '#lib/server/http.ts';

export function load({ locals }) {
	const app = application();
	const ctx = app.ctx(locals.acces);
	return {
		// Les Natures de l'outil ne se règlent pas : elles ne se lisent que dans les états.
		natures: exiger(app.parametrage.natures(ctx)).filter((n) => n.codeSysteme === null),
		groupes: exiger(app.parametrage.groupes(ctx)),
		proposes: exiger(app.parametrage.numerosProposes(ctx))
	};
}

export const actions = {
	creer: action(schemaNature, (app, ctx, e) => app.parametrage.creerNature(ctx, e)),
	modifier: action(schemaNatureExistante, (app, ctx, e) => app.parametrage.modifierNature(ctx, e)),
	confirmer: action(schemaConfirmation, (app, ctx, e) =>
		app.parametrage.confirmerNumeros(ctx, e.propositions)
	),
	activer: action(schemaActivation, (app, ctx, e) =>
		app.parametrage.activerNature(ctx, e.id, e.actif)
	),
	supprimer: action(schemaId, (app, ctx, e) => app.parametrage.supprimerNature(ctx, e.id))
};
