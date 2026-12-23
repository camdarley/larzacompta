/** Une somme née dans l'outil suit son Opération d'origine, dans la même transaction (O7, F2, F8). */
import { controlerDateDesSommes, deciderAnnulationSommes } from '#lib/domaine/creances/sommes.ts';
import type { DateCivile } from '#lib/domaine/dates.ts';
import { succes, type Resultat } from '#lib/domaine/resultat.ts';
import type { Ctx, Outils } from '../executer.ts';

const neeDe = (o: Outils, operationId: number) =>
	o.depots.operations.journal().creancesDettes.find((c) => c.operationId === operationId);

export function redaterSomme(o: Outils, operationId: number, date: DateCivile): Resultat<true> {
	const permis = controlerDateDesSommes(operationId, date, o.depots.operations.journal());
	if (!permis.ok) return permis;
	const c = neeDe(o, operationId);
	if (c !== undefined && c.date !== date) {
		o.depots.creances.redater(c.id, date);
		o.noter({
			evenement: 'creance.modifiee',
			entiteType: 'creance_dette',
			entiteId: c.id,
			resume: `a déplacé « ${c.tiers}, ${c.motif} » avec son Opération.`,
			avant: { date: c.date },
			apres: { date }
		});
	}
	return succes(true);
}

export function annulerSomme(o: Outils, operationId: number): Resultat<true> {
	const permis = deciderAnnulationSommes(operationId, o.depots.operations.journal());
	if (!permis.ok) return permis;
	const c = neeDe(o, operationId);
	if (c !== undefined) {
		const acces = o.ctx.acces as NonNullable<Ctx['acces']>;
		o.depots.creances.annuler(c.id, o.ctx.maintenant, acces.id);
		o.noter({
			evenement: 'creance.annulee',
			entiteType: 'creance_dette',
			entiteId: c.id,
			resume: `a annulé « ${c.tiers}, ${c.motif} » avec son Opération.`
		});
	}
	return succes(true);
}
