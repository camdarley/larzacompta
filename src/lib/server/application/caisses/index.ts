/** Seul module qui écrit dans `session_caisse`, `comptage` et `comptage_coupure` (AD-7, AD-10). */
import { peut } from '#lib/domaine/droits.ts';
import {
	comparerAuSoldeAttendu,
	comptageDe,
	controlerDateComptage,
	controlerReleve,
	dernierComptageSession,
	phasesARecaler,
	prefillOuverture,
	sessionDe,
	sessionOuverte,
	soldeAttendu,
	termesRecette,
	totalComptage,
	totalSeul,
	deciderReouverture
} from '#lib/domaine/caisse/index.ts';
import {
	cartesCaisses,
	detailCaisse,
	rangeeMesCaisses,
	sessionsDeLAction,
	vueSession,
	type EcranComptage
} from '#lib/domaine/caisse/vues.ts';
import { exerciceFigeant } from '#lib/domaine/operations/corrections.ts';
import { parametrageDe } from '../etats/index.ts';
import { choixNatureRecette, naturesOffertes } from '#lib/domaine/caisse/nature-recette.ts';
import type { DateCivile } from '#lib/domaine/dates.ts';
import type { Exercice } from '#lib/domaine/exercices.ts';
import { cotesARattacher, rattachementsARevoir } from '#lib/domaine/caisse/saisie.ts';
import type { ComptageJ, CoupureJ, GrandJournal, SessionJ } from '#lib/domaine/journal.ts';
import { centimes, formaterMontant, type Centimes } from '#lib/domaine/montant.ts';
import { familleDe, listeActions, type Compte } from '#lib/domaine/parametrage.ts';
import { echec, succes, type Resultat } from '#lib/domaine/resultat.ts';
import type { CasUsage, Ctx, Executer, Lire, Outils, Socle } from '../executer.ts';
import {
	annulerOperation,
	brouillonDe,
	ecrireModification,
	ecrireOperation
} from '../operations/index.ts';
import { brouillonCaisse, ecrireEcart } from './ecart.ts';

type SaisieComptage = {
	coupures: CoupureJ[];
	/** Total seul, sans coupures (FR-17). */
	totalSaisi?: Centimes | null;
	date: DateCivile;
	confirmation: Centimes | null;
};

export type EntreeComptageCaisse = SaisieComptage & {
	compteId: number;
	actionId?: number | null;
	/** Caisse ordinaire comptée sans Session : un Comptage de contrôle, réservé à la trésorerie. */
	inventaire?: boolean;
};
export type EntreeComptageSession = SaisieComptage & { sessionId: number; corriger?: boolean };

/** Absente : la Nature proposée. `null` : l'écran ne l'a pas demandée, il croyait la recette nulle. */
export type EntreeCloture = { id: number; natureId?: number | null };
/** `actuelle` : la Nature que l'écran affichait. */
export type EntreeNatureRecette = {
	id: number;
	natureId: number | null;
	actuelle: number | null;
};

export type ComptageEnregistre = { sessionId: number | null; ecart: Centimes };

const acteur = (o: Outils) => (o.ctx.acces as NonNullable<Ctx['acces']>).id;

function caisseDe(j: Pick<GrandJournal, 'comptes'>, id: number): Compte | undefined {
	const c = j.comptes.find((x) => x.id === id);
	return c?.type === 'caisse' ? c : undefined;
}

/** A3 : un·e compteur·se n'atteint que ses `acces_caisse`. Filtré ici, jamais dans l'interface. */
function autorisee(depots: Socle['depots'], ctx: Ctx, compteId: number): boolean {
	if (ctx.acces === null) return false;
	return ctx.acces.role !== 'compteur' || depots.acces.caissesDe(ctx.acces.id).includes(compteId);
}

function debutAncre(j: Pick<GrandJournal, 'ancres' | 'exercices'>, compteId: number) {
	const ancre = j.ancres.find((a) => a.compteId === compteId);
	return j.exercices.find((e) => e.id === ancre?.exerciceId)?.debut ?? null;
}

function controlerDate(
	o: Outils,
	compteId: number,
	date: DateCivile,
	auPlusTot: DateCivile | null
) {
	const j = o.depots.operations.journal();
	return controlerDateComptage(date, {
		aujourdhui: o.ctx.aujourdhui,
		exercices: j.exercices,
		auPlusTot,
		debutAncre: debutAncre(j, compteId)
	});
}

/** Un Comptage ne remonte pas avant le précédent : le repère de la caisse perdrait son sens. */
function dernierComptageDate(j: GrandJournal, compteId: number, sauf?: number) {
	const dates = j.comptages
		.filter((c) => c.compteId === compteId && c.id !== sauf)
		.map((c) => c.date);
	return dates.sort().at(-1) ?? null;
}

/** La date du Comptage final vient de changer : la phase des Côtés d'un autre jour la suit. */
function recalerPhases(o: Outils, sessionId: number, dateFinale: DateCivile) {
	const j = o.depots.operations.journal();
	for (const { coteId, phase } of phasesARecaler(j, sessionId, dateFinale)) {
		o.depots.operations.definirPhaseCote(coteId, phase);
	}
}

/** C12 : ce que la Session recouvre suit la date de son ouverture, avant de comparer le total. */
function revoirRattachements(
	o: Outils,
	session: Pick<SessionJ, 'id' | 'compteId' | 'ouverteLe'>,
	dateOuverture: DateCivile
) {
	const j = o.depots.operations.journal();
	for (const r of rattachementsARevoir(j, session, dateOuverture)) {
		o.depots.operations.definirSessionCote(r.coteId, r.sessionCaisseId, r.sessionPhase);
	}
}

function noterComptage(
	o: Outils,
	compte: Compte,
	id: number,
	e: SaisieComptage,
	evenement: 'comptage.enregistre' | 'comptage.corrige'
) {
	const verbe = evenement === 'comptage.corrige' ? 'corrigé' : 'enregistré';
	o.noter({
		evenement,
		entiteType: 'comptage',
		entiteId: id,
		resume: `a ${verbe} le Comptage de ${compte.libelle} : ${formaterMontant(totalComptage(e))}${totalSeul(e) ? ', total seul' : ''}.`
	});
}

export function creerCaisses(socle: Socle, executer: Executer, lire: Lire) {
	const { depots } = socle;

	const noms = () => ({
		comptes: depots.parametrage.comptes(),
		actions: depots.parametrage.actions()
	});

	/** Le nom complet vient de toutes les Actions : celle qui contient peut ne pas tenir de caisse. */
	function actionsDeCaisse() {
		const actions = depots.parametrage.actions();
		const offertes = new Set(actions.filter((a) => a.actif && a.avecCaisse).map((a) => a.id));
		return listeActions(actions).filter((a) => offertes.has(a.id));
	}

	/** L'Action entière d'une édition : la Nature des ventes s'y répète d'une fois à l'autre. */
	function familleEntiere(actionId: number | null): number[] {
		const actions = depots.parametrage.actions();
		const a = actions.find((x) => x.id === actionId);
		return a === undefined ? [] : familleDe(actions, a.parentId ?? a.id);
	}

	/** C1 à C3, C9 : la Session et son Comptage d'ouverture naissent ensemble. */
	function ouvrirSession(
		o: Outils,
		j: GrandJournal,
		compte: Compte,
		e: EntreeComptageCaisse,
		total: Centimes
	): Resultat<ComptageEnregistre> {
		if (sessionOuverte(j, compte.id)) return echec('session_invalide');
		if (e.actionId === undefined) {
			return echec('saisie_invalide', { champs: { actionId: 'champ_requis' } });
		}
		if (e.actionId !== null) {
			const action = o.depots.parametrage.actions().find((a) => a.id === e.actionId);
			if (action === undefined) return echec('element_introuvable');
			if (!action.actif || !action.avecCaisse) return echec('reference_inactive');
		}
		const attendu = soldeAttendu(j, compte.id, { jour: e.date });
		const comparaison = comparerAuSoldeAttendu(total, attendu, e.confirmation);
		if (!comparaison.ok) return comparaison;
		const maintenant = o.ctx.maintenant;
		const sessionId = o.depots.caisses.creerSession({
			compteId: compte.id,
			actionId: e.actionId,
			ouverteLe: maintenant,
			ouvertePar: acteur(o)
		});
		const id = o.depots.caisses.creerComptage({
			compteId: compte.id,
			sessionCaisseId: sessionId,
			type: 'ouverture',
			date: e.date,
			compteLe: maintenant,
			saisiLe: maintenant,
			saisiPar: acteur(o),
			coupures: e.coupures,
			totalSaisi: e.totalSaisi ?? null
		});
		// Une ouverture antidatée recouvre des Côtés déjà saisis : le solde attendu ne les a pas lus.
		revoirRattachements(o, { id: sessionId, compteId: compte.id, ouverteLe: maintenant }, e.date);
		const ecart = ecrireEcart(o, compte, e.date, comparaison.valeur.ecart);
		if (!ecart.ok) return ecart;
		if (ecart.valeur !== null) o.depots.caisses.lierEcart(id, ecart.valeur);
		o.noter({
			evenement: 'session.ouverte',
			entiteType: 'session_caisse',
			entiteId: sessionId,
			resume: `a ouvert une Session sur ${compte.libelle}, avec un Fond de caisse de ${formaterMontant(total)}.`
		});
		return succes({ sessionId, ecart: comparaison.valeur.ecart });
	}

	/** Caisse de réserve : un Comptage sans Session ni Action (FR-16). */
	/** Réserve, ou inventaire d'une caisse ordinaire : comparé à l'attendu, l'Écart enregistré. */
	function compterControle(
		o: Outils,
		j: GrandJournal,
		compte: Compte,
		e: EntreeComptageCaisse,
		total: Centimes
	): Resultat<ComptageEnregistre> {
		const attendu = soldeAttendu(j, compte.id, { jour: e.date });
		const comparaison = comparerAuSoldeAttendu(total, attendu, e.confirmation);
		if (!comparaison.ok) return comparaison;
		const id = o.depots.caisses.creerComptage({
			compteId: compte.id,
			sessionCaisseId: null,
			type: 'controle',
			date: e.date,
			compteLe: o.ctx.maintenant,
			saisiLe: o.ctx.maintenant,
			saisiPar: acteur(o),
			coupures: e.coupures,
			totalSaisi: e.totalSaisi ?? null
		});
		const ecart = ecrireEcart(o, compte, e.date, comparaison.valeur.ecart);
		if (!ecart.ok) return ecart;
		if (ecart.valeur !== null) o.depots.caisses.lierEcart(id, ecart.valeur);
		noterComptage(o, compte, id, e, 'comptage.enregistre');
		return succes({ sessionId: null, ecart: comparaison.valeur.ecart });
	}

	const casComptageCaisse: CasUsage<EntreeComptageCaisse, ComptageEnregistre> = {
		droit: 'compter',
		faire(o, e) {
			const j = o.depots.operations.journal();
			const compte = caisseDe(j, e.compteId);
			if (compte === undefined) return echec('element_introuvable');
			if (!autorisee(o.depots, o.ctx, compte.id)) return echec('acces_refuse');
			if (!compte.actif) return echec('compte_inactif');
			const date = controlerDate(o, compte.id, e.date, dernierComptageDate(j, compte.id));
			if (!date.ok) return date;
			const releve = controlerReleve(e);
			if (!releve.ok) return releve;
			const total = releve.valeur;
			if (e.inventaire && !compte.reserve) {
				if (!peut((o.ctx.acces as NonNullable<Ctx['acces']>).role, 'saisir')) {
					return echec('acces_refuse');
				}
				if (sessionOuverte(j, compte.id)) return echec('session_invalide');
				return compterControle(o, j, compte, e, total);
			}
			return compte.reserve
				? compterControle(o, j, compte, e, total)
				: ouvrirSession(o, j, compte, e, total);
		}
	};

	/** C11 : l'Écart lié s'annule, la comparaison se rejoue, un nouvel Écart naît si besoin. */
	function corrigerOuverture(
		o: Outils,
		compte: Compte,
		session: SessionJ,
		comptage: ComptageJ,
		e: EntreeComptageSession,
		total: Centimes
	): Resultat<Centimes> {
		if (comptage.operationEcartId !== null) {
			const annule = annulerOperation(o, comptage.operationEcartId, { parSonModule: true });
			if (!annule.ok) return annule;
			o.depots.caisses.lierEcart(comptage.id, null);
		}
		if (e.date !== comptage.date) revoirRattachements(o, session, e.date);
		const attendu = soldeAttendu(o.depots.operations.journal(), compte.id, {
			jour: e.date,
			jusqua: comptage.compteLe,
			sauf: comptage.id
		});
		const comparaison = comparerAuSoldeAttendu(total, attendu, e.confirmation);
		if (!comparaison.ok) return comparaison;
		const ecart = ecrireEcart(o, compte, e.date, comparaison.valeur.ecart);
		if (!ecart.ok) return ecart;
		if (ecart.valeur !== null) o.depots.caisses.lierEcart(comptage.id, ecart.valeur);
		return succes(comparaison.valeur.ecart);
	}

	/** C10 : le Comptage final n'est comparé à rien, et ne renvoie aucune recette. */
	const casComptageSession: CasUsage<EntreeComptageSession, ComptageEnregistre> = {
		droit: 'compter',
		faire(o, e) {
			const j = o.depots.operations.journal();
			const session = sessionDe(j, e.sessionId);
			if (session === undefined) return echec('element_introuvable');
			if (!autorisee(o.depots, o.ctx, session.compteId)) return echec('acces_refuse');
			if (session.clotureeLe !== null) return echec('session_invalide');
			const compte = caisseDe(j, session.compteId) as Compte;
			const releve = controlerReleve(e);
			if (!releve.ok) return releve;
			const total = releve.valeur;
			const ouverture = comptageDe(j, session.id, 'ouverture');
			const fin = comptageDe(j, session.id, 'fin');
			const dernier = dernierComptageSession(j, session.id);

			if (e.corriger !== true && fin === undefined) {
				const date = controlerDate(o, compte.id, e.date, ouverture?.date ?? null);
				if (!date.ok) return date;
				const id = o.depots.caisses.creerComptage({
					compteId: compte.id,
					sessionCaisseId: session.id,
					type: 'fin',
					date: e.date,
					compteLe: o.ctx.maintenant,
					saisiLe: o.ctx.maintenant,
					saisiPar: acteur(o),
					coupures: e.coupures,
					totalSaisi: e.totalSaisi ?? null
				});
				recalerPhases(o, session.id, e.date);
				noterComptage(o, compte, id, e, 'comptage.enregistre');
				return succes({ sessionId: session.id, ecart: centimes(0) });
			}

			if (dernier === undefined) return echec('comptage_manquant');
			const auPlusTot =
				dernier.type === 'fin'
					? (ouverture?.date ?? null)
					: dernierComptageDate(j, compte.id, dernier.id);
			const date = controlerDate(o, compte.id, e.date, auPlusTot);
			if (!date.ok) return date;
			let ecart = centimes(0);
			if (dernier.type === 'ouverture') {
				const r = corrigerOuverture(o, compte, session, dernier, e, total);
				if (!r.ok) return r;
				ecart = r.valeur;
			}
			o.depots.caisses.corrigerComptage(dernier.id, {
				date: e.date,
				saisiLe: o.ctx.maintenant,
				saisiPar: acteur(o),
				coupures: e.coupures,
				totalSaisi: e.totalSaisi ?? null
			});
			if (dernier.type === 'fin') recalerPhases(o, session.id, e.date);
			noterComptage(o, compte, dernier.id, e, 'comptage.corrige');
			return succes({ sessionId: session.id, ecart });
		}
	};

	/** C2, C5, C6 : la recette entre dans l'Action sans ressaisie. */
	const casCloture: CasUsage<EntreeCloture, { recette: Centimes; operationId: number | null }> = {
		droit: 'cloturer_session',
		faire(o, { id, natureId }) {
			const j = o.depots.operations.journal();
			const session = sessionDe(j, id);
			if (session === undefined) return echec('element_introuvable');
			if (session.clotureeLe !== null) return echec('session_invalide');
			const termes = termesRecette(j, id);
			const final = comptageDe(j, id, 'fin');
			if (termes === null || final === undefined) return echec('comptage_manquant');
			const compte = caisseDe(j, session.compteId) as Compte;
			const action = o.depots.parametrage.actions().find((a) => a.id === session.actionId);
			let operationId: number | null = null;
			let rangee = '';
			if (termes.recette !== 0) {
				const choix = choixNatureRecette(
					j,
					id,
					o.depots.parametrage.natures(),
					familleEntiere(session.actionId)
				);
				const voulue = natureId === undefined ? choix.proposee : natureId;
				if (voulue === null) {
					return echec('saisie_invalide', { champs: { natureId: 'champ_requis' } });
				}
				const nature = choix.natures.find((n) => n.id === voulue);
				if (nature === undefined) return echec('reference_inactive', { champ: 'natureId' });
				rangee = `, en ${nature.libelle}`;
				const cree = ecrireOperation(
					o,
					brouillonCaisse(compte.id, final.date, termes.recette, {
						origine: 'recette_especes',
						libelle: `Recette d’espèces, ${compte.libelle}`,
						natureId: nature.id,
						actionId: session.actionId
					}),
					// O11 ne vise qu'une Ligne nouvelle : l'Action de la Session, ou la Nature d'une Session
					// rouverte, a pu être désactivée depuis.
					{
						existant: {
							natureIds: [nature.id],
							actionIds: session.actionId === null ? [] : [session.actionId]
						}
					}
				);
				if (!cree.ok) return cree;
				operationId = cree.valeur.id;
			}
			o.depots.caisses.cloturerSession(id, o.ctx.maintenant, acteur(o), operationId);
			const pour = action ? ` pour ${action.libelle}` : '';
			o.noter({
				evenement: 'session.cloturee',
				entiteType: 'session_caisse',
				entiteId: id,
				resume: `a clôturé la Session de ${compte.libelle}${pour}, avec une Recette d’espèces de ${formaterMontant(termes.recette)}${rangee}.`
			});
			return succes({ recette: termes.recette, operationId });
		}
	};

	/**
	 * C7 : l'Opération de recette s'annule, la prochaine clôture la recalcule. Les mouvements datés
	 * dans la Session et saisis après sa clôture y entrent : c'est pour eux qu'on la rouvre.
	 */
	const casReouverture: CasUsage<number, true> = {
		droit: 'cloturer_session',
		faire(o, id) {
			const j = o.depots.operations.journal();
			const decision = deciderReouverture(j, id);
			if (!decision.ok) return decision;
			const { operationRecetteId, compteId } = decision.valeur;
			if (operationRecetteId !== null) {
				const annule = annulerOperation(o, operationRecetteId, { parSonModule: true });
				if (!annule.ok) return annule;
			}
			o.depots.caisses.rouvrirSession(id);
			const rattaches = cotesARattacher(j, decision.valeur);
			for (const { cote } of rattaches) {
				o.depots.operations.definirSessionCote(cote.id, id, 'pendant');
			}
			const suite = rattaches.length > 0 ? `, avec ${rattaches.length} mouvement(s) en plus` : '';
			o.noter({
				evenement: 'session.rouverte',
				entiteType: 'session_caisse',
				entiteId: id,
				resume: `a rouvert la Session de ${caisseDe(j, compteId)?.libelle ?? 'la caisse'}${suite}.`
			});
			return succes(true);
		}
	};

	/** La Nature d'une recette enregistrée, si elle peut encore changer : son Exercice est ouvert. */
	function recetteModifiable(j: GrandJournal, sessionId: number) {
		const recetteId = sessionDe(j, sessionId)?.operationRecetteId ?? null;
		const op = j.operations.find((x) => x.id === recetteId);
		if (op === undefined || exerciceFigeant(op, j.exercices)) return null;
		return { op, actuelle: op.lignes[0]?.natureId ?? null };
	}

	/** Seule la Nature change : ni montant, ni date. La Session reste clôturée, même ancienne. */
	const casNatureRecette: CasUsage<EntreeNatureRecette, true> = {
		droit: 'cloturer_session',
		faire(o, { id, natureId, actuelle: affichee }) {
			const j = o.depots.operations.journal();
			const session = sessionDe(j, id);
			if (session === undefined) return echec('element_introuvable');
			const enregistree = j.operations.find((x) => x.id === session.operationRecetteId);
			if (enregistree === undefined) return echec('recette_absente');
			const fige = exerciceFigeant(enregistree, j.exercices);
			if (fige) return echec('exercice_cloture', { exercice: fige.libelle });
			const recette = recetteModifiable(j, id);
			if (recette === null) return echec('recette_absente');
			if (natureId === null) {
				return echec('saisie_invalide', { champs: { natureId: 'champ_requis' } });
			}
			const { op, actuelle } = recette;
			if (affichee !== actuelle) return echec('modification_concurrente');
			const natures = o.depots.parametrage.natures();
			const nature = naturesOffertes(natures, actuelle).find((n) => n.id === natureId);
			if (nature === undefined) return echec('reference_inactive', { champ: 'natureId' });
			const avant = brouillonDe(op);
			const fait = ecrireModification(
				o,
				{ id: op.id, version: op.version },
				{ ...avant, lignes: avant.lignes.map((l) => ({ ...l, natureId })) },
				{ parSonModule: true, rattachementsDits: true, comptesGardes: true }
			);
			if (!fait.ok) return fait;
			const nom = natures.find((n) => n.id === actuelle)?.libelle ?? 'Nature inconnue';
			o.noter({
				evenement: 'session.nature_changee',
				entiteType: 'session_caisse',
				entiteId: id,
				resume: `a changé la Nature de la recette de ${caisseDe(j, session.compteId)?.libelle ?? 'la caisse'}, de ${nom} à ${nature.libelle}.`
			});
			return succes(true);
		}
	};

	function ecranInventaire(ctx: Ctx, j: GrandJournal, compte: Compte): EcranComptage {
		const dernier = j.comptages
			.filter((c) => c.compteId === compte.id)
			.sort((a, b) => a.compteLe.localeCompare(b.compteLe) || a.id - b.id)
			.at(-1);
		return {
			mode: 'controle',
			inventaire: true,
			correction: false,
			compteId: compte.id,
			sessionId: null,
			caisse: compte.libelle,
			action: null,
			quantites: [],
			totalSaisi: null,
			message: null,
			actions: [],
			date: ctx.aujourdhui,
			aujourdhui: ctx.aujourdhui,
			reprise: dernier
				? {
						source: 'dernier',
						date: dernier.date,
						total: totalComptage(dernier),
						coupures: dernier.coupures,
						totalSaisi: dernier.totalSaisi
					}
				: null
		};
	}

	function ecranOuverture(ctx: Ctx, j: GrandJournal, compte: Compte): EcranComptage {
		const prefill = compte.reserve ? null : prefillOuverture(j, compte.id, ctx.aujourdhui);
		return {
			mode: compte.reserve ? 'controle' : 'ouverture',
			correction: false,
			compteId: compte.id,
			sessionId: null,
			caisse: compte.libelle,
			action: null,
			quantites: prefill?.type === 'repris' ? prefill.coupures : [],
			totalSaisi: prefill?.type === 'repris' ? prefill.totalSaisi : null,
			message:
				prefill?.type === 'repris' ? 'repris' : prefill?.type === 'a_compter' ? 'a_compter' : null,
			actions: compte.reserve ? [] : actionsDeCaisse(),
			date: ctx.aujourdhui,
			aujourdhui: ctx.aujourdhui
		};
	}

	function ecranSession(
		ctx: Ctx,
		j: GrandJournal,
		sessionId: number,
		corriger: boolean
	): EcranComptage | null {
		const session = sessionDe(j, sessionId);
		const compte = session && caisseDe(j, session.compteId);
		if (!session || !compte || session.clotureeLe !== null) return null;
		const fin = comptageDe(j, sessionId, 'fin');
		// Le Comptage final déjà saisi s'ouvre en correction : il n'y en a qu'un.
		const repris = fin ?? (corriger ? comptageDe(j, sessionId, 'ouverture') : undefined);
		const ouverture = comptageDe(j, sessionId, 'ouverture');
		const mode = repris?.type === 'ouverture' ? 'ouverture' : 'fin';
		return {
			mode,
			correction: repris !== undefined,
			compteId: compte.id,
			sessionId,
			caisse: compte.libelle,
			action: depots.parametrage.actions().find((a) => a.id === session.actionId)?.libelle ?? null,
			quantites: repris?.coupures ?? [],
			totalSaisi: repris?.totalSaisi ?? null,
			message: null,
			actions: [],
			date: repris?.date ?? ctx.aujourdhui,
			aujourdhui: ctx.aujourdhui,
			// C10 : la personne qui compte ne voit aucun chiffre ; la reprise reste à la trésorerie.
			reprise:
				mode === 'fin' && ouverture && peut((ctx.acces as NonNullable<Ctx['acces']>).role, 'saisir')
					? {
							source: 'ouverture',
							date: ouverture.date,
							total: totalComptage(ouverture),
							coupures: ouverture.coupures,
							totalSaisi: ouverture.totalSaisi
						}
					: null
		};
	}

	return {
		compterCaisse: (ctx: Ctx, e: EntreeComptageCaisse) => executer(casComptageCaisse, ctx, e),
		compterSession: (ctx: Ctx, e: EntreeComptageSession) => executer(casComptageSession, ctx, e),
		cloturer: (ctx: Ctx, id: number, natureId?: number | null) =>
			executer(casCloture, ctx, { id, natureId }),
		rouvrir: (ctx: Ctx, id: number) => executer(casReouverture, ctx, id),
		changerNatureRecette: (ctx: Ctx, e: EntreeNatureRecette) => executer(casNatureRecette, ctx, e),

		liste(ctx: Ctx) {
			return lire(ctx, 'consulter_suivi', () =>
				cartesCaisses(depots.operations.journal(), noms(), ctx.aujourdhui)
			);
		},

		detail(ctx: Ctx, id: number) {
			const r = lire(ctx, 'consulter_suivi', () => {
				const j = depots.operations.journal();
				const compte = caisseDe(j, id);
				return compte ? detailCaisse(j, noms(), compte, ctx.aujourdhui) : null;
			});
			if (!r.ok) return r;
			return r.valeur === null ? echec('element_introuvable') : succes(r.valeur);
		},

		session(ctx: Ctx, id: number) {
			const r = lire(ctx, 'consulter_suivi', () => {
				const j = depots.operations.journal();
				const vue = vueSession(j, noms(), id);
				if (vue === null) return null;
				const natures = depots.parametrage.natures();
				const demandee = vue.ouverte && vue.termes !== null && vue.termes.recette !== 0;
				const recette = j.operations.find((op) => op.id === vue.recetteOperationId);
				const modifiable = recetteModifiable(j, id);
				return {
					...vue,
					/** Nul : aucune recette à ranger. */
					natureRecette: demandee
						? choixNatureRecette(j, id, natures, familleEntiere(vue.action?.id ?? null))
						: null,
					/** Nul : pas de recette enregistrée, ou son Exercice est clôturé. */
					changement:
						modifiable === null
							? null
							: {
									natures: naturesOffertes(natures, modifiable.actuelle),
									actuelle: modifiable.actuelle
								},
					/** Où la recette enregistrée est allée : le panneau de l'Opération ne le montre pas. */
					recetteEn: natures.find((n) => n.id === recette?.lignes[0]?.natureId)?.libelle ?? null
				};
			});
			if (!r.ok) return r;
			return r.valeur === null ? echec('element_introuvable') : succes(r.valeur);
		},

		/** Compte proposé par « Déposer en banque » : la première banque active. */
		compteDeDepot(ctx: Ctx) {
			return lire(ctx, 'consulter_suivi', () => {
				const comptes = depots.parametrage.comptes().filter((c) => c.actif);
				return (
					(comptes.find((c) => c.type === 'banque') ?? comptes.find((c) => c.type === 'epargne'))
						?.id ?? null
				);
			});
		},

		sessionsDeLAction(ctx: Ctx, actionId: number, e: Exercice) {
			return lire(ctx, 'consulter', () =>
				e.debut === null || e.fin === null
					? []
					: sessionsDeLAction(
							depots.operations.journal(),
							noms(),
							familleDe(parametrageDe(depots, e).actions, actionId),
							e.debut,
							e.fin
						)
			);
		},

		/** Rien d'autre que ce que la personne a le droit de compter (A3). */
		mesCaisses(ctx: Ctx) {
			return lire(ctx, 'compter', () => {
				const j = depots.operations.journal();
				const n = noms();
				return j.comptes
					.filter((c) => c.type === 'caisse' && c.actif && autorisee(depots, ctx, c.id))
					.map((c) => rangeeMesCaisses(j, n, c));
			});
		},

		/** `inventaire` : la caisse ordinaire se compte sans Session, par la trésorerie seule. */
		ecranCaisse(
			ctx: Ctx,
			compteId: number,
			inventaire = false
		): Resultat<EcranComptage | { sessionId: number }> {
			const r = lire(ctx, 'compter', () => {
				if (!autorisee(depots, ctx, compteId)) return 'refus' as const;
				if (inventaire && !peut((ctx.acces as NonNullable<Ctx['acces']>).role, 'saisir')) {
					return 'refus' as const;
				}
				const j = depots.operations.journal();
				const compte = caisseDe(j, compteId);
				if (compte === undefined || !compte.actif) return null;
				const ouverte = sessionOuverte(j, compteId);
				if (ouverte) return { sessionId: ouverte.id };
				return inventaire && !compte.reserve
					? ecranInventaire(ctx, j, compte)
					: ecranOuverture(ctx, j, compte);
			});
			if (!r.ok) return r;
			if (r.valeur === 'refus') return echec('acces_refuse');
			return r.valeur === null ? echec('element_introuvable') : succes(r.valeur);
		},

		ecranSession(ctx: Ctx, sessionId: number, corriger: boolean): Resultat<EcranComptage> {
			const r = lire(ctx, 'compter', () => {
				const j = depots.operations.journal();
				const session = sessionDe(j, sessionId);
				if (session === undefined) return null;
				if (!autorisee(depots, ctx, session.compteId)) return 'refus' as const;
				return ecranSession(ctx, j, sessionId, corriger);
			});
			if (!r.ok) return r;
			if (r.valeur === 'refus') return echec('acces_refuse');
			return r.valeur === null ? echec('element_introuvable') : succes(r.valeur);
		}
	};
}

export type ModuleCaisses = ReturnType<typeof creerCaisses>;
