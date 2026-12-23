import { dateDeReprise } from '#lib/domaine/creances/index.ts';
import { natureCourante } from '#lib/domaine/parametrage.ts';
import { peut } from '#lib/domaine/droits.ts';
import type { Exercice } from '#lib/domaine/exercices.ts';
import { schemaAnterieure } from '#lib/schemas/creances.ts';
import { action } from '#lib/server/action.ts';
import { application } from '#lib/server/composition.ts';
import { accesRequis, exiger } from '#lib/server/http.ts';
import { echec } from '#lib/domaine/resultat.ts';

/** Date d'une somme d'avant l'outil. Null dès que le premier Exercice est clôturé : il la verrait. */
function reprise(exercices: readonly Exercice[]) {
	return exercices.some((e) => e.statut === 'cloture') ? null : dateDeReprise(exercices);
}

export async function load({ locals, parent }) {
	const { exercice } = await parent();
	const app = application();
	const acces = accesRequis(locals.acces);
	const ctx = app.ctx(acces);
	const saisir = peut(acces.role, 'saisir');
	return {
		suivi: exiger(app.creances.suivi(ctx, exercice)),
		reprise: saisir ? reprise(exiger(app.exercices.lister(ctx))) : null,
		// Saisir exige le droit : un·e lecteur·rice n'a pas besoin de cette liste.
		actions: saisir
			? exiger(app.operations.contexteSaisie(ctx)).actions.filter((a) => a.actif)
			: [],
		natures: saisir
			? exiger(app.operations.contexteSaisie(ctx))
					.natures.filter(natureCourante)
					.map((n) => ({ valeur: String(n.id), libelle: n.libelle }))
			: [],
		aujourdhui: ctx.aujourdhui
	};
}

export const actions = {
	ajouter: action(schemaAnterieure, (app, ctx, e) => {
		const date = reprise(exiger(app.exercices.lister(ctx)));
		if (date === null) return echec('exercice_invalide');
		return app.creances.ajouter(ctx, { ...e, date });
	})
};
