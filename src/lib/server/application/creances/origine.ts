/** Une somme née dans l'outil suit son Opération d'origine, dans la même transaction (O7, F2, F8). */
import type { EntreeCreance } from '#lib/domaine/creances/index.ts';
import {
	controlerDateDesSommes,
	controlerMontantDeLaSomme,
	deciderAnnulationSommes,
	type Naissance
} from '#lib/domaine/creances/sommes.ts';
import { formaterMontant } from '#lib/domaine/montant.ts';
import type { BrouillonValide } from '#lib/domaine/operations/validation.ts';
import { echec, succes, type Resultat } from '#lib/domaine/resultat.ts';
import type { Ctx, Outils } from '../executer.ts';

const neeDe = (o: Outils, operationId: number) =>
	o.depots.operations.journal().creancesDettes.find((c) => c.operationId === operationId);

/** Une seule Action, ou aucune : une somme n'en porte pas deux. */
export function actionUnique(ids: readonly (number | null)[]): number | null {
	const [seule = null, ...autres] = new Set(ids);
	return autres.length === 0 ? seule : null;
}

/** La somme telle que son Opération la dit : une seule Action, ou aucune si les Lignes en ont plusieurs. */
function sommeDe(b: BrouillonValide, n: Naissance): EntreeCreance {
	const actions = n.actionId === undefined ? b.lignes.map((l) => l.actionId) : [n.actionId];
	return {
		sens: n.sens,
		montant: n.montant,
		tiers: b.tiers as string,
		motif: b.libelle,
		date: b.date,
		actionId: actionUnique(actions),
		note: b.note
	};
}

const sansTiers = (b: Pick<BrouillonValide, 'tiers'>) => !b.tiers?.trim();

/** « Pas encore réglé » : la Créance ou la Dette naît avec son Opération, à sa date (F8). */
export function faireNaitre(
	o: Outils,
	operationId: number,
	b: BrouillonValide,
	n: Naissance
): Resultat<true> {
	if (sansTiers(b)) return echec('champ_requis', { champ: 'tiers' });
	const somme = sommeDe(b, n);
	if (n.creanceId !== undefined) {
		o.depots.creances.lier(n.creanceId, operationId);
		return succes(true);
	}
	const id = o.depots.creances.creer({
		...somme,
		operationId,
		factureId: n.factureId,
		creeLe: o.ctx.maintenant,
		creePar: (o.ctx.acces as NonNullable<Ctx['acces']>).id
	});
	o.noter({
		evenement: 'creance.creee',
		entiteType: 'creance_dette',
		entiteId: id,
		resume: `a enregistré ${n.sens === 'creance' ? 'la Créance' : 'la Dette'} « ${somme.tiers}, ${somme.motif} » de ${formaterMontant(n.montant)}.`,
		apres: { ...somme, operationId }
	});
	return succes(true);
}

/** Corriger l'Opération corrige sa somme. `n` : ce que dit la saisie, null si elle touche un Compte. */
export function suivreSomme(
	o: Outils,
	operationId: number,
	b: BrouillonValide,
	n: Naissance | null
): Resultat<true> {
	const j = o.depots.operations.journal();
	const dates = controlerDateDesSommes(operationId, b.date, j);
	if (!dates.ok) return dates;
	const c = j.creancesDettes.find((x) => x.operationId === operationId);
	if (c === undefined) return succes(true);
	if (n !== null) {
		if (sansTiers(b)) return echec('champ_requis', { champ: 'tiers' });
		const permis = controlerMontantDeLaSomme(c, n, j);
		if (!permis.ok) return permis;
	}
	const { sens, tiers, motif, montant, date, actionId, note } = c;
	const avant: EntreeCreance = { sens, tiers, motif, montant, date, actionId, note };
	// Renée d'un chèque rejeté, elle garde l'Action des sommes que le chèque réglait.
	const rejet = j.operations.find((o) => o.id === operationId)?.origine === 'cheque_rejete';
	const dite = rejet && n !== null ? { ...n, actionId } : n;
	const apres = dite === null ? { ...avant, date: b.date } : sommeDe(b, dite);
	const change = (Object.keys(avant) as (keyof EntreeCreance)[]).some((k) => avant[k] !== apres[k]);
	if (!change) return succes(true);
	o.depots.creances.corriger(c.id, apres);
	o.noter({
		evenement: 'creance.modifiee',
		entiteType: 'creance_dette',
		entiteId: c.id,
		resume: `a modifié « ${apres.tiers}, ${apres.motif} » avec son Opération.`,
		avant,
		apres
	});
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
