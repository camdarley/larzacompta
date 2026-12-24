/**
 * Clôture d'un Exercice (AD-5) : décision pure, paramétrage figé, sérialisation de l'empreinte.
 * Le SHA-256 se calcule hors du domaine : ici, seulement le texte à empreindre.
 */
import { estNee } from '../creances/sommes.ts';
import type { DateCivile } from '../dates.ts';
import type { Exercice } from '../exercices.ts';
import type { CreanceDetteJ, GrandJournal, OperationJ } from '../journal.ts';
import { NATURES_BIENS } from '../liste-type.ts';
import { echec, succes, type Resultat } from '../resultat.ts';
import {
	compteDeResultat,
	type CompteDeResultat,
	type NoeudGroupe,
	type ParametrageEtats,
	type Totaux
} from './resultat.ts';
import { etatTresorerie } from './tresorerie.ts';

/** Session de caisse vue par E4. */
export type SessionOuverte = { caisse: string; date: DateCivile };

/** E3 : le plus ancien ouvert d'abord. E4 : pas de Session ouverte datée dedans. Rien d'autre. */
export function deciderCloture(
	exercices: readonly Exercice[],
	exerciceId: number,
	sessionsOuvertes: readonly SessionOuverte[]
): Resultat<Exercice> {
	const e = exercices.find((x) => x.id === exerciceId);
	if (e === undefined) return echec('element_introuvable');
	if (e.statut === 'cloture') return echec('exercice_cloture', { exercice: e.libelle });
	if (e.statut !== 'ouvert') return echec('exercice_invalide');
	const plusAncien = exercices
		.filter((x) => x.statut === 'ouvert')
		.sort((a, b) => a.anneeDebut - b.anneeDebut)[0];
	if (plusAncien?.id !== e.id) return echec('cloture_ordre');
	const session = sessionsOuvertes.find(
		(s) => s.date >= (e.debut as DateCivile) && s.date <= (e.fin as DateCivile)
	);
	if (session) return echec('session_a_cloturer', { caisse: session.caisse });
	return succes(e);
}

/** Groupes, ordres, libellés, affectations, numéros, et les Comptes présentés à la clôture. */
export function figerParametrage(p: ParametrageEtats, comptesPresentes: readonly number[]) {
	const figes: ParametrageEtats = {
		groupes: p.groupes.map(({ id, libelle, ordre }) => ({ id, libelle, ordre })),
		natures: p.natures.map((n) => ({
			id: n.id,
			libelle: n.libelle,
			groupeId: n.groupeId,
			neutre: n.neutre,
			numeroDepense: n.numeroDepense,
			numeroRecette: n.numeroRecette,
			...(NATURES_BIENS.some((b) => b.code === n.codeSysteme) ? { codeSysteme: n.codeSysteme } : {})
		})),
		actions: p.actions.map(({ id, libelle, groupeId, parentId }) => ({
			id,
			libelle,
			groupeId,
			...(parentId == null ? {} : { parentId })
		})),
		comptes: p.comptes
			.filter((c) => comptesPresentes.includes(c.id))
			.map(({ id, libelle, type, ordre, numero }) => ({
				id,
				libelle,
				type,
				ordre,
				actif: true,
				numero
			}))
	};
	return figes;
}

const totaux = ({ recettes, depenses, resultat }: Totaux) => [recettes, depenses, resultat];

function serialiserGroupe(g: NoeudGroupe) {
	const natures = (liste: NoeudGroupe['sansAction']) =>
		liste.map((n) => [n.natureId, n.libelle, ...totaux(n)]);
	const action = (a: NoeudGroupe['actions'][number]['sousActions'][number]) => [
		a.actionId,
		a.libelle,
		...totaux(a),
		natures(a.natures)
	];
	return {
		g: [g.groupeId, g.libelle, ...totaux(g)],
		// AD-27 : rien de plus sans sous-action, comme avant la 1.4.0.
		a: g.actions.map((a) => [
			...action(a),
			...(a.sousActions.length > 0 ? [a.sousActions.map(action)] : [])
		]),
		s: natures(g.sansAction)
	};
}

function serialiserResultat(cr: CompteDeResultat) {
	const bloc = (b: CompteDeResultat['suivants']) => ({
		t: totaux(b),
		g: b.groupes.map(serialiserGroupe)
	});
	return {
		t: totaux(cr),
		g: cr.groupes.map(serialiserGroupe),
		anterieurs: bloc(cr.anterieurs),
		// AD-27 : absent s'il est vide, comme les sommes.
		...(cr.suivants.groupes.length > 0 ? { suivants: bloc(cr.suivants) } : {}),
		neutres: cr.neutres
	};
}

/**
 * AD-27 : absent s'il est vide, pour qu'une clôture d'avant la 1.3.0 garde son empreinte. Un
 * règlement d'une somme sans origine n'y entre pas : il n'y était pas non plus.
 */
function serialiserSommes(op: OperationJ, creances: readonly CreanceDetteJ[]) {
	const nees = creances.filter(estNee).sort((a, b) => a.id - b.id);
	const naissances = nees
		.filter((c) => c.operationId === op.id)
		.map((c) => [c.id, c.sens, c.montant]);
	const regle = nees.flatMap((c) =>
		c.reglements.filter((r) => r.operationId === op.id).map((r) => [c.id, r.montant])
	);
	return {
		...(naissances.length > 0 ? { naissances } : {}),
		...(regle.length > 0 ? { regle } : {})
	};
}

/** Sans `sans_piece`, `liaison_id`, `version`, Pièces ni Pointages : ils restent modifiables. */
function serialiserOperation(op: OperationJ, creances: readonly CreanceDetteJ[]) {
	return {
		id: op.id,
		genre: op.genre,
		origine: op.origine,
		date: op.date,
		libelle: op.libelle,
		reference: op.reference,
		mode: op.modePaiement,
		note: op.note,
		tiers: op.tiers,
		cotes: [...op.cotes]
			.sort((a, b) => a.id - b.id)
			.map((c) => [c.id, c.compteId, c.date, c.montant]),
		lignes: [...op.lignes]
			.sort((a, b) => a.id - b.id)
			.map((l) => [
				l.id,
				l.ordre,
				l.montant,
				l.estReduction,
				l.natureId,
				l.actionId,
				l.exerciceRattachementId,
				l.note,
				// AD-27 : rien de plus sans bien ni subvention, comme avant la 1.5.0.
				...(l.immobilisationId == null && l.subventionId == null
					? []
					: [l.immobilisationId ?? null, l.subventionId ?? null])
			]),
		...serialiserSommes(op, creances)
	};
}

type JournalCloture = Pick<
	GrandJournal,
	'operations' | 'exercices' | 'ancres' | 'comptes' | 'creancesDettes' | 'biens' | 'subventions'
>;

/**
 * Sérialisation canonique : ni horodatage, ni ordre de lecture. Les restes dus à la fin y figurent :
 * une Créance se solde ou s'annule après la clôture sans toucher à l'état clos (F2, FR-3).
 */
export function serialiserCloture(j: JournalCloture, e: Exercice, p: ParametrageEtats): string {
	const dans = (d: DateCivile) => d >= (e.debut as DateCivile) && d <= (e.fin as DateCivile);
	const operations = j.operations
		.filter((op) => dans(op.date) || op.cotes.some((c) => dans(c.date)))
		.sort((a, b) => a.id - b.id)
		.map((op) => serialiserOperation(op, j.creancesDettes));
	const tresorerie = etatTresorerie(j, e, p);
	return JSON.stringify({
		exercice: [e.id, e.libelle, e.debut, e.fin],
		operations,
		resultat: serialiserResultat(compteDeResultat(j, e, p)),
		tresorerie: {
			comptes: tresorerie.comptes.map((c) => [c.compteId, c.libelle, c.depart, c.fin]),
			totaux: [tresorerie.depart, tresorerie.fin, tresorerie.variation],
			restes: [tresorerie.creances, tresorerie.dettes]
		}
	});
}
