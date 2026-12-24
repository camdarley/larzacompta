import { listeActions } from '#lib/domaine/parametrage.ts';
import { dateDeReprise } from '#lib/domaine/creances/index.ts';
import { natureDeCompletion } from '#lib/domaine/creances/completer.ts';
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
	const natures = saisir ? exiger(app.operations.contexteSaisie(ctx)).natures : [];
	const option = (n: (typeof natures)[number]) => ({ valeur: String(n.id), libelle: n.libelle });
	return {
		suivi: exiger(app.creances.suivi(ctx, exercice)),
		emprunts: exiger(app.creances.emprunts(ctx, exercice)),
		reprise: saisir ? reprise(exiger(app.exercices.lister(ctx))) : null,
		// Saisir exige le droit : un·e lecteur·rice n'a pas besoin de cette liste.
		actions: saisir
			? listeActions(exiger(app.operations.contexteSaisie(ctx)).actions.filter((a) => a.actif))
			: [],
		natures: natures.filter(natureCourante).map(option),
		naturesCompletion: natures
			.filter((n) => natureDeCompletion(n, { sens: 'dette' }))
			.map((n) => ({
				...option(n),
				neutre: n.neutre,
				// « Somme à rendre » ne se dit que d'une Dette.
				dette: n.codeSysteme !== null
			})),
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
