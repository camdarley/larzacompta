import type { Exercice } from '#lib/domaine/exercices.ts';
import { deciderAncre } from '#lib/domaine/exercices.ts';
import {
	ACTIONS_TYPE,
	GROUPE_ACTIONS,
	GROUPE_SYSTEME,
	GROUPES_TYPE,
	type GroupeType,
	NATURES_BIENS,
	NATURES_SYSTEME,
	NATURES_TYPE,
	rangGroupe
} from '#lib/domaine/liste-type.ts';
import { soldeCompte } from '#lib/domaine/etats/soldes.ts';
import { formaterMontant, type Centimes } from '#lib/domaine/montant.ts';
import {
	COMPTE_CHEQUES,
	comptesTenus,
	deplacer,
	controlerParent,
	libelleDisponible,
	controlerRole,
	libelleNatureDisponible,
	prochainOrdre,
	soldeAncre,
	type Action,
	type Ancre,
	type Association,
	type Compte,
	type Groupe,
	type Nature,
	type RoleNature,
	type TypeCompte
} from '#lib/domaine/parametrage.ts';
import {
	controlerNumero,
	numerosProposes,
	signature,
	type NumeroPropose,
	type UsageNumero
} from '#lib/domaine/numeros.ts';
import { echec, succes, type Resultat } from '#lib/domaine/resultat.ts';
import { AVANT_TOUT, reajusterEcartOuverture } from '../caisses/ecart.ts';
import type { CasUsage, Ctx, Executer, Lire, Outils, Socle } from '../executer.ts';

const FIN_DES_TEMPS = '9999-12-31';

export type CompteVue = Compte & { utilise: boolean; ancre: Ancre | null };
export type NatureVue = Nature & { utilisee: boolean };
export type ActionVue = Action & { utilisee: boolean };
/** `porteOutil` : porte les Natures de l'outil, donc ne se vide jamais. */
export type GroupeVue = Groupe & { utilise: boolean; porteOutil: boolean };

export type SoldeDepartVue = { compte: Compte; solde: Centimes };

export type EntreeAssociation = Omit<Association, 'etapeAssistant'>;
export type EntreeCompte = {
	libelle: string;
	type: TypeCompte;
	/** Caisse de réserve : sans Session ni Action (FR-16). */
	reserve?: boolean;
	/** Solde de départ : au début d'un Exercice ouvert (E6). */
	ancre?: { exerciceId: number; solde: Centimes };
	/** Au plan de comptes. Absent : inchangé. */
	numero?: string | null;
};
export type EntreeNature = {
	libelle: string;
	groupeId: number;
	neutre: boolean;
	numeroDepense?: string | null;
	numeroRecette?: string | null;
	role?: RoleNature | null;
};
/** Les propositions lues à l'écran, par leur `signature` : une ou plusieurs. */
export type EntreeConfirmation = readonly string[];
export type EntreeAction = Pick<Action, 'libelle' | 'groupeId' | 'avecCaisse' | 'parentId'>;
export type SelectionListeType = { groupes: string[]; natures: string[]; actions: string[] };

/**
 * Natures de l'outil et Groupe qui les porte : présents dès que l'association existe.
 * Complet, le socle ne bouge plus : un Groupe supprimé ou renommé ne revient pas.
 */
function assurerSocle(o: Outils) {
	const depot = o.depots.parametrage;
	const natures = depot.natures();
	const manquantes = NATURES_SYSTEME.filter((n) => !natures.some((x) => x.codeSysteme === n.code));
	if (manquantes.length === 0) return;
	const groupeId =
		natures.find((n) => n.codeSysteme !== null)?.groupeId ??
		depot.groupes().find((g) => g.libelle === GROUPE_SYSTEME)?.id ??
		depot.creerGroupe({ libelle: GROUPE_SYSTEME, ordre: rangGroupe(GROUPE_SYSTEME) });
	for (const n of manquantes) {
		depot.creerNature({
			libelle: n.libelle,
			groupeId,
			neutre: n.neutre,
			codeSysteme: n.code,
			numeroDepense: n.numeroDepense,
			numeroRecette: n.numeroRecette
		});
	}
}

/** Avant le premier bien : les Lignes calculées ont besoin d'une Nature. Un nom déjà pris reste à l'association. */
export function assurerNaturesDesBiens(o: Outils) {
	const depot = o.depots.parametrage;
	for (const { code, ...n } of NATURES_BIENS) {
		const natures = depot.natures();
		if (natures.some((x) => x.codeSysteme === code)) continue;
		const socle = natures.find((x) => x.codeSysteme !== null);
		if (socle === undefined) return;
		const libre = libelleDisponible(n.libelle, natures).ok;
		depot.creerNature({
			...n,
			libelle: libre ? n.libelle : `${n.libelle} (calcul de l’outil)`,
			groupeId: socle.groupeId,
			codeSysteme: code
		});
	}
}

/** Après les Comptes de l'association : une instance qui démarre reçoit aussi celui des chèques. */
export function assurerCompteCheques(o: Outils) {
	const depot = o.depots.parametrage;
	if (!depot.comptes().some((c) => c.type === COMPTE_CHEQUES.type)) {
		depot.creerCompte({ ...COMPTE_CHEQUES });
	}
}

/** Écrit une ancre dans la transaction de l'appelant : seul chemin vers `balance_ouverture` (AD-7). */
export function poserAncre(
	o: Outils,
	compte: { id: number; libelle: string },
	exercices: readonly Exercice[],
	exerciceId: number,
	solde: Centimes
): Resultat<true> {
	const actuelle = o.depots.parametrage.ancres().find((a) => a.compteId === compte.id);
	const j = o.depots.operations.journal();
	const dates = [
		...j.operations.flatMap((op) =>
			op.cotes.filter((c) => c.compteId === compte.id).map((c) => c.date)
		),
		...j.lignesReleve.filter((l) => l.compteId === compte.id).map((l) => l.date)
	].sort();
	const decision = deciderAncre(
		exercices,
		exerciceId,
		actuelle?.exerciceId ?? null,
		dates[0] ?? null
	);
	if (!decision.ok) return decision;
	if (actuelle?.solde === solde && actuelle.exerciceId === exerciceId) return succes(true);
	o.depots.parametrage.ecrireAncre(compte.id, exerciceId, solde);
	o.noter({
		evenement: 'balance.modifiee',
		entiteType: 'compte',
		entiteId: compte.id,
		resume: `a posé le solde de départ de ${compte.libelle} pour ${decision.valeur.libelle}.`,
		avant: actuelle ? { solde: actuelle.solde } : undefined,
		apres: { solde }
	});
	return succes(true);
}

/** Un Compte qui porte encore de l'argent ou des lignes à pointer reste au Tableau de contrôle. */
function refusDesactivation(o: Outils, id: number): Resultat<true> {
	const j = o.depots.operations.journal();
	const solde = soldeCompte(j, id, FIN_DES_TEMPS);
	const pointees = new Set(j.pointages.flatMap((p) => p.ligneReleveIds));
	const aPointer = j.lignesReleve.some((l) => l.compteId === id && !pointees.has(l.id));
	if (solde === 0 && !aPointer) return succes(true);
	return echec('compte_non_vide', { montant: formaterMontant(solde) });
}

function compte(n: number, nom: string) {
	return `${n} ${nom}${n > 1 ? 's' : ''}`;
}

/** Les numéros retenus, ceux d'avant s'ils ne sont pas envoyés. Chacun dans la classe de la Nature (N1). */
function numerosDe(
	e: Pick<EntreeNature, 'neutre' | 'numeroDepense' | 'numeroRecette'>,
	avant?: Nature
): Resultat<{ depense: string | null; recette: string | null }> {
	const usage: UsageNumero = e.neutre ? 'neutre' : 'resultat';
	const voulu = (cle: 'numeroDepense' | 'numeroRecette') =>
		controlerNumero(e[cle] === undefined ? (avant?.[cle] ?? null) : e[cle], usage, cle);
	const depense = voulu('numeroDepense');
	if (!depense.ok) return depense;
	const recette = voulu('numeroRecette');
	return recette.ok ? succes({ depense: depense.valeur, recette: recette.valeur }) : recette;
}

function trouver<T extends { id: number }>(liste: readonly T[], id: number): Resultat<T> {
	const e = liste.find((x) => x.id === id);
	return e ? succes(e) : echec('element_introuvable');
}

export function creerParametrage(socle: Socle, executer: Executer, lire: Lire) {
	const depot = socle.depots.parametrage;

	const casAssociation: CasUsage<EntreeAssociation, true> = {
		droit: 'parametrer',
		faire(o, e) {
			const avant = o.depots.parametrage.association();
			o.depots.parametrage.ecrireAssociation(e);
			assurerSocle(o);
			if (avant === null) o.depots.parametrage.definirEtapeAssistant(2);
			o.noter({
				evenement: avant ? 'association.modifiee' : 'association.creee',
				entiteType: 'association',
				entiteId: 1,
				resume: avant ? 'a modifié l’identité de l’association.' : `a décrit ${e.nom}.`,
				avant: avant ?? undefined,
				apres: e
			});
			return succes(true);
		}
	};

	const casEtape: CasUsage<number, true> = {
		droit: 'parametrer',
		sansJournal: true,
		faire(o, etape) {
			if (o.depots.parametrage.association() === null) return echec('association_absente');
			o.depots.parametrage.definirEtapeAssistant(etape);
			return succes(true);
		}
	};

	const casCreerCompte: CasUsage<EntreeCompte, number> = {
		droit: 'parametrer',
		faire(o, e) {
			const comptes = o.depots.parametrage.comptes();
			const libre = libelleDisponible(e.libelle, comptes);
			if (!libre.ok) return libre;
			const numero = controlerNumero(e.numero ?? null, 'compte', 'numero');
			if (!numero.ok) return numero;
			const id = o.depots.parametrage.creerCompte({
				libelle: e.libelle,
				type: e.type,
				ordre: prochainOrdre(comptesTenus(comptes)),
				reserve: e.type === 'caisse' && e.reserve === true,
				numero: numero.valeur
			});
			o.noter({
				evenement: 'compte.cree',
				entiteType: 'compte',
				entiteId: id,
				resume: `a créé le Compte ${e.libelle}.`,
				apres: { libelle: e.libelle, type: e.type, numero: numero.valeur }
			});
			if (e.ancre) {
				const compte = { id, libelle: e.libelle };
				const exercices = o.depots.exercices.lister();
				const r = poserAncre(o, compte, exercices, e.ancre.exerciceId, e.ancre.solde);
				if (!r.ok) return r;
			}
			return succes(id);
		}
	};

	const casModifierCompte: CasUsage<EntreeCompte & { id: number }, true> = {
		droit: 'parametrer',
		faire(o, { id, ...e }) {
			const comptes = o.depots.parametrage.comptes();
			const compte = trouver(comptes, id);
			if (!compte.ok) return compte;
			const libre = libelleDisponible(e.libelle, comptes, id);
			if (!libre.ok) return libre;
			const numero = controlerNumero(
				e.numero === undefined ? (compte.valeur.numero ?? null) : e.numero,
				'compte',
				'numero'
			);
			if (!numero.ok) return numero;
			// Le type d'un Compte qui porte des mouvements ne change plus.
			const type = o.depots.parametrage.compteUtilise(id) ? compte.valeur.type : e.type;
			const sessions = o.depots.operations.journal().sessions;
			// Une caisse qui a déjà tenu une Session ne devient pas une réserve (C1).
			const reserve =
				type === 'caisse' &&
				(sessions.some((s) => s.compteId === id) ? false : (e.reserve ?? compte.valeur.reserve));
			o.depots.parametrage.modifierCompte(id, { libelle: e.libelle, type, reserve });
			o.depots.parametrage.numeroterCompte(id, numero.valeur);
			o.noter({
				evenement: 'compte.modifie',
				entiteType: 'compte',
				entiteId: id,
				resume:
					compte.valeur.libelle === e.libelle
						? `a modifié le Compte ${e.libelle}.`
						: `a renommé le Compte ${compte.valeur.libelle} en ${e.libelle}.`,
				avant: compte.valeur,
				apres: { libelle: e.libelle, type, reserve, numero: numero.valeur }
			});
			if (e.ancre) {
				const exercices = o.depots.exercices.lister();
				const r = poserAncre(
					o,
					{ id, libelle: e.libelle },
					exercices,
					e.ancre.exerciceId,
					e.ancre.solde
				);
				if (!r.ok) return r;
				const ecart = reajusterEcartOuverture(o, [{ compteId: id, date: AVANT_TOUT }]);
				if (!ecart.ok) return ecart;
			}
			return succes(true);
		}
	};

	const casActiverCompte: CasUsage<{ id: number; actif: boolean }, true> = {
		droit: 'parametrer',
		faire(o, { id, actif }) {
			const compte = trouver(comptesTenus(o.depots.parametrage.comptes()), id);
			if (!compte.ok) return compte;
			if (!actif) {
				const non = refusDesactivation(o, id);
				if (!non.ok) return non;
			}
			o.depots.parametrage.activerCompte(id, actif);
			o.noter({
				evenement: actif ? 'compte.reactive' : 'compte.desactive',
				entiteType: 'compte',
				entiteId: id,
				resume: `a ${actif ? 'réactivé' : 'désactivé'} le Compte ${compte.valeur.libelle}.`
			});
			return succes(true);
		}
	};

	const casSupprimerCompte: CasUsage<number, true> = {
		droit: 'parametrer',
		faire(o, id) {
			const compte = trouver(comptesTenus(o.depots.parametrage.comptes()), id);
			if (!compte.ok) return compte;
			if (o.depots.parametrage.compteUtilise(id)) return echec('element_utilise');
			o.depots.parametrage.supprimerCompte(id);
			o.noter({
				evenement: 'compte.supprime',
				entiteType: 'compte',
				entiteId: id,
				resume: `a supprimé le Compte ${compte.valeur.libelle}.`,
				avant: compte.valeur
			});
			return succes(true);
		}
	};

	const casDeplacerCompte: CasUsage<{ id: number; sens: 'monter' | 'descendre' }, true> = {
		droit: 'parametrer',
		faire(o, { id, sens }) {
			const comptes = comptesTenus(o.depots.parametrage.comptes());
			const compte = trouver(comptes, id);
			if (!compte.ok) return compte;
			for (const m of deplacer(comptes, id, sens)) {
				o.depots.parametrage.definirOrdreCompte(m.id, m.ordre);
			}
			o.noter({
				evenement: 'compte.deplace',
				entiteType: 'compte',
				entiteId: id,
				resume: `a changé l’ordre du Compte ${compte.valeur.libelle}.`
			});
			return succes(true);
		}
	};

	const casCreerGroupe: CasUsage<string, number> = {
		droit: 'parametrer',
		faire(o, libelle) {
			const groupes = o.depots.parametrage.groupes();
			const libre = libelleDisponible(libelle, groupes);
			if (!libre.ok) return libre;
			const id = o.depots.parametrage.creerGroupe({ libelle, ordre: prochainOrdre(groupes) });
			o.noter({
				evenement: 'groupe.cree',
				entiteType: 'groupe',
				entiteId: id,
				resume: `a créé le Groupe ${libelle}.`
			});
			return succes(id);
		}
	};

	const casRenommerGroupe: CasUsage<{ id: number; libelle: string }, true> = {
		droit: 'parametrer',
		faire(o, { id, libelle }) {
			const groupes = o.depots.parametrage.groupes();
			const groupe = trouver(groupes, id);
			if (!groupe.ok) return groupe;
			const libre = libelleDisponible(libelle, groupes, id);
			if (!libre.ok) return libre;
			o.depots.parametrage.renommerGroupe(id, libelle);
			o.noter({
				evenement: 'groupe.renomme',
				entiteType: 'groupe',
				entiteId: id,
				resume: `a renommé le Groupe ${groupe.valeur.libelle} en ${libelle}.`
			});
			return succes(true);
		}
	};

	const casDeplacerGroupe: CasUsage<{ id: number; sens: 'monter' | 'descendre' }, true> = {
		droit: 'parametrer',
		faire(o, { id, sens }) {
			const groupes = o.depots.parametrage.groupes();
			const groupe = trouver(groupes, id);
			if (!groupe.ok) return groupe;
			for (const m of deplacer(groupes, id, sens)) {
				o.depots.parametrage.definirOrdreGroupe(m.id, m.ordre);
			}
			o.noter({
				evenement: 'groupe.deplace',
				entiteType: 'groupe',
				entiteId: id,
				resume: `a changé l’ordre du Groupe ${groupe.valeur.libelle}.`
			});
			return succes(true);
		}
	};

	const casSupprimerGroupe: CasUsage<number, true> = {
		droit: 'parametrer',
		faire(o, id) {
			const groupe = trouver(o.depots.parametrage.groupes(), id);
			if (!groupe.ok) return groupe;
			if (o.depots.parametrage.groupeUtilise(id)) return echec('groupe_utilise');
			o.depots.parametrage.supprimerGroupe(id);
			o.noter({
				evenement: 'groupe.supprime',
				entiteType: 'groupe',
				entiteId: id,
				resume: `a supprimé le Groupe ${groupe.valeur.libelle}.`
			});
			return succes(true);
		}
	};

	function controlerGroupe(o: Outils, groupeId: number) {
		return trouver(o.depots.parametrage.groupes(), groupeId);
	}

	const casCreerNature: CasUsage<EntreeNature, number> = {
		droit: 'parametrer',
		faire(o, e) {
			const libre = libelleNatureDisponible(e.libelle, o.depots.parametrage.natures());
			if (!libre.ok) return libre;
			const groupe = controlerGroupe(o, e.groupeId);
			if (!groupe.ok) return groupe;
			const numeros = numerosDe(e);
			if (!numeros.ok) return numeros;
			const id = o.depots.parametrage.creerNature({ ...e, codeSysteme: null });
			o.noter({
				evenement: 'nature.creee',
				entiteType: 'nature',
				entiteId: id,
				resume: `a créé la Nature ${e.libelle}.`,
				apres: e
			});
			return succes(id);
		}
	};

	const casModifierNature: CasUsage<EntreeNature & { id: number }, true> = {
		droit: 'parametrer',
		faire(o, { id, ...e }) {
			const natures = o.depots.parametrage.natures();
			const nature = trouver(natures, id);
			if (!nature.ok) return nature;
			if (nature.valeur.codeSysteme !== null) return echec('element_systeme');
			const libre = libelleNatureDisponible(e.libelle, natures, id);
			if (!libre.ok) return libre;
			const groupe = controlerGroupe(o, e.groupeId);
			if (!groupe.ok) return groupe;
			const numeros = numerosDe(e, nature.valeur);
			if (!numeros.ok) return numeros;
			const role = controlerRole(
				nature.valeur,
				{ neutre: e.neutre, role: e.role ?? null },
				o.depots.parametrage.natureUtilisee(id)
			);
			if (!role.ok) return role;
			o.depots.parametrage.modifierNature(id, e);
			o.depots.parametrage.numeroterNature(id, numeros.valeur);
			o.noter({
				evenement: 'nature.modifiee',
				entiteType: 'nature',
				entiteId: id,
				resume:
					nature.valeur.libelle === e.libelle
						? `a modifié la Nature ${e.libelle}.`
						: `a renommé la Nature ${nature.valeur.libelle} en ${e.libelle}.`,
				avant: nature.valeur,
				apres: {
					...e,
					numeroDepense: numeros.valeur.depense,
					numeroRecette: numeros.valeur.recette
				}
			});
			return succes(true);
		}
	};

	const casActiverNature: CasUsage<{ id: number; actif: boolean }, true> = {
		droit: 'parametrer',
		faire(o, { id, actif }) {
			const nature = trouver(o.depots.parametrage.natures(), id);
			if (!nature.ok) return nature;
			if (nature.valeur.codeSysteme !== null) return echec('element_systeme');
			o.depots.parametrage.activerNature(id, actif);
			o.noter({
				evenement: actif ? 'nature.reactivee' : 'nature.desactivee',
				entiteType: 'nature',
				entiteId: id,
				resume: `a ${actif ? 'réactivé' : 'désactivé'} la Nature ${nature.valeur.libelle}.`
			});
			return succes(true);
		}
	};

	const casSupprimerNature: CasUsage<number, true> = {
		droit: 'parametrer',
		faire(o, id) {
			const nature = trouver(o.depots.parametrage.natures(), id);
			if (!nature.ok) return nature;
			if (nature.valeur.codeSysteme !== null) return echec('element_systeme');
			if (o.depots.parametrage.natureUtilisee(id)) return echec('element_utilise');
			o.depots.parametrage.supprimerNature(id);
			o.noter({
				evenement: 'nature.supprimee',
				entiteType: 'nature',
				entiteId: id,
				resume: `a supprimé la Nature ${nature.valeur.libelle}.`
			});
			return succes(true);
		}
	};

	const proposesDe = (d: Outils['depots']['parametrage']) =>
		numerosProposes(d.natures(), comptesTenus(d.comptes()));

	/** Rien ne se numérote sans ce geste : une proposition reste une proposition. */
	const casConfirmerNumeros: CasUsage<EntreeConfirmation, number> = {
		droit: 'parametrer',
		faire(o, e) {
			const retenus = proposesDe(o.depots.parametrage).filter((x) => e.includes(signature(x)));
			const [seul] = retenus;
			// Renommée ou numérotée entre-temps : on n'écrit pas ce que personne n'a lu.
			if (seul === undefined || retenus.length !== new Set(e).size) {
				return echec('propositions_changees');
			}
			for (const x of retenus) {
				if (x.type === 'nature') o.depots.parametrage.numeroterNature(x.id, x.numeros);
				else o.depots.parametrage.numeroterCompte(x.id, x.numero);
			}
			const natures = retenus.filter((x) => x.type === 'nature').length;
			const enTout = [
				...(natures > 0 ? [compte(natures, 'Nature')] : []),
				...(retenus.length > natures ? [compte(retenus.length - natures, 'Compte')] : [])
			];
			o.noter({
				evenement: 'numeros.confirmes',
				entiteType: retenus.length === 1 ? seul.type : 'association',
				entiteId: retenus.length === 1 ? seul.id : 1,
				resume:
					retenus.length === 1
						? `a confirmé le numéro proposé pour ${seul.libelle}.`
						: `a confirmé les numéros proposés pour ${enTout.join(' et ')}.`,
				apres: retenus
			});
			return succes(retenus.length);
		}
	};

	/** Une sous-action prend le Groupe de son Action (N2). « Kermesse, » seul n'est pas un nom. */
	function lireAction(
		o: Outils,
		e: EntreeAction,
		avant?: Action
	): Resultat<{ e: EntreeAction; parent: Action | null }> {
		const actions = o.depots.parametrage.actions();
		const parentId = e.parentId === undefined ? (avant?.parentId ?? null) : e.parentId;
		const parent = parentId === null ? null : controlerParent(actions, parentId, avant?.id);
		if (parent !== null && !parent.ok) return parent;
		const libelle = parent === null ? e.libelle : e.libelle.replace(/[\s,]+$/, '');
		if (parent !== null && ['', parent.valeur.libelle].includes(libelle)) {
			return echec('sous_action_sans_nom', { champ: 'libelle' });
		}
		const libre = libelleDisponible(libelle, actions, avant?.id);
		if (!libre.ok) return libre;
		const groupe = controlerGroupe(o, parent?.valeur.groupeId ?? e.groupeId);
		if (!groupe.ok) return groupe;
		return succes({
			e: { ...e, libelle, parentId, groupeId: parent?.valeur.groupeId ?? e.groupeId },
			parent: parent?.valeur ?? null
		});
	}

	const casCreerAction: CasUsage<EntreeAction, number> = {
		droit: 'parametrer',
		faire(o, entree) {
			const lue = lireAction(o, entree);
			if (!lue.ok) return lue;
			const { e, parent } = lue.valeur;
			const id = o.depots.parametrage.creerAction(e);
			o.noter({
				evenement: 'action.creee',
				entiteType: 'action',
				entiteId: id,
				resume: parent
					? `a créé la sous-action ${e.libelle}, dans l’Action ${parent.libelle}.`
					: `a créé l’Action ${e.libelle}.`,
				apres: e
			});
			return succes(id);
		}
	};

	function resumeModification(avant: Action, e: EntreeAction, parent: Action | null) {
		if ((avant.parentId ?? null) !== (parent?.id ?? null)) {
			const nomme = avant.libelle === e.libelle ? '' : `, renommée depuis ${avant.libelle}`;
			return parent
				? `a rangé ${e.libelle}${nomme} dans l’Action ${parent.libelle}, comme sous-action.`
				: `a fait de la sous-action ${e.libelle} une Action à part entière${nomme}.`;
		}
		const nom = parent ? 'la sous-action' : 'l’Action';
		return avant.libelle === e.libelle
			? `a modifié ${nom} ${e.libelle}.`
			: `a renommé ${nom} ${avant.libelle} en ${e.libelle}.`;
	}

	const casModifierAction: CasUsage<EntreeAction & { id: number }, true> = {
		droit: 'parametrer',
		faire(o, { id, ...entree }) {
			const actions = o.depots.parametrage.actions();
			const action = trouver(actions, id);
			if (!action.ok) return action;
			const lue = lireAction(o, entree, action.valeur);
			if (!lue.ok) return lue;
			const { e, parent } = lue.valeur;
			o.depots.parametrage.modifierAction(id, e);
			// Le Groupe suit, et le début du nom s'il répétait celui de l'Action.
			const debut = `${action.valeur.libelle}, `;
			const suivies = actions
				.filter((a) => a.parentId === id)
				.map((s) => {
					const libelle = s.libelle.startsWith(debut)
						? `${e.libelle}, ${s.libelle.slice(debut.length)}`
						: s.libelle;
					const libre = libelleDisponible(libelle, actions, s.id).ok;
					return {
						avant: s,
						apres: { ...s, groupeId: e.groupeId, libelle: libre ? libelle : s.libelle }
					};
				})
				.filter(
					({ avant, apres }) => avant.groupeId !== apres.groupeId || avant.libelle !== apres.libelle
				);
			for (const s of suivies) o.depots.parametrage.modifierAction(s.avant.id, s.apres);
			o.noter({
				evenement: 'action.modifiee',
				entiteType: 'action',
				entiteId: id,
				resume: resumeModification(action.valeur, e, parent),
				avant: {
					...action.valeur,
					...(suivies.length > 0 ? { sousActions: suivies.map((s) => s.avant) } : {})
				},
				apres: { ...e, ...(suivies.length > 0 ? { sousActions: suivies.map((s) => s.apres) } : {}) }
			});
			return succes(true);
		}
	};

	/** N3 : une sous-action ne sert pas sans son Action, dans un sens comme dans l'autre. */
	const casActiverAction: CasUsage<{ id: number; actif: boolean }, true> = {
		droit: 'parametrer',
		faire(o, { id, actif }) {
			const actions = o.depots.parametrage.actions();
			const action = trouver(actions, id);
			if (!action.ok) return action;
			const a = action.valeur;
			const liees = actif
				? actions.filter((x) => x.id === a.parentId && !x.actif)
				: actions.filter((x) => x.parentId === id && x.actif);
			for (const x of [a, ...liees]) o.depots.parametrage.activerAction(x.id, actif);
			const nom = a.parentId == null ? 'l’Action' : 'la sous-action';
			const suite =
				liees.length === 0
					? ''
					: actif
						? `, et l’Action ${liees[0]?.libelle}`
						: ` et ${liees.length === 1 ? 'sa sous-action' : `ses ${liees.length} sous-actions`}`;
			o.noter({
				evenement: actif ? 'action.reactivee' : 'action.desactivee',
				entiteType: 'action',
				entiteId: id,
				resume: `a ${actif ? 'réactivé' : 'désactivé'} ${nom} ${a.libelle}${suite}.`,
				...(liees.length > 0
					? { apres: { liees: liees.map(({ id, libelle }) => ({ id, libelle })) } }
					: {})
			});
			return succes(true);
		}
	};

	const casSupprimerAction: CasUsage<number, true> = {
		droit: 'parametrer',
		faire(o, id) {
			const action = trouver(o.depots.parametrage.actions(), id);
			if (!action.ok) return action;
			if (o.depots.parametrage.actionUtilisee(id)) return echec('element_utilise');
			o.depots.parametrage.supprimerAction(id);
			o.noter({
				evenement: 'action.supprimee',
				entiteType: 'action',
				entiteId: id,
				resume: `a supprimé ${action.valeur.parentId == null ? 'l’Action' : 'la sous-action'} ${action.valeur.libelle}.`
			});
			return succes(true);
		}
	};

	/**
	 * Premier Groupe présent, dans l'ordre voulu ; à défaut, celui des Natures de l'outil. Ce dernier se
	 * reconnaît à ce qu'il porte, pas à son nom : l'association a pu le renommer.
	 */
	function groupeDAccueil(...voulus: GroupeType[]): number | null {
		const porteur = depot.natures().find((n) => n.codeSysteme !== null)?.groupeId ?? null;
		const groupes = depot.groupes();
		for (const v of voulus) {
			if (v === GROUPE_SYSTEME) return porteur;
			const g = groupes.find((x) => !libelleDisponible(v, [x]).ok);
			if (g) return g.id;
		}
		return porteur;
	}

	const casListeType: CasUsage<
		SelectionListeType,
		{ groupes: number; natures: number; actions: number }
	> = {
		droit: 'parametrer',
		faire(o, selection) {
			if (o.depots.parametrage.association() === null) return echec('association_absente');
			assurerSocle(o);
			const natures = o.depots.parametrage.natures();
			const actions = o.depots.parametrage.actions();
			const dejaLa = o.depots.parametrage.groupes();

			const groupesAjoutes = GROUPES_TYPE.filter(
				(g) =>
					g !== GROUPE_SYSTEME && selection.groupes.includes(g) && libelleDisponible(g, dejaLa).ok
			);
			// Instance neuve : l'ordre de la liste type. Ensuite, un Groupe ajouté va à la fin.
			const neuve = dejaLa.length === 1 && dejaLa[0]?.ordre === rangGroupe(GROUPE_SYSTEME);
			const suivant = prochainOrdre(dejaLa);
			groupesAjoutes.forEach((libelle, i) => {
				o.depots.parametrage.creerGroupe({
					libelle,
					ordre: neuve ? rangGroupe(libelle) : suivant + i
				});
			});

			const naturesAjoutees = NATURES_TYPE.filter(
				(n) => selection.natures.includes(n.libelle) && libelleDisponible(n.libelle, natures).ok
			);
			for (const n of naturesAjoutees) {
				o.depots.parametrage.creerNature({
					libelle: n.libelle,
					groupeId: groupeDAccueil(n.groupe) as number,
					neutre: false,
					codeSysteme: null
				});
			}
			const actionsAjoutees = ACTIONS_TYPE.filter(
				(a) => selection.actions.includes(a.libelle) && libelleDisponible(a.libelle, actions).ok
			);
			for (const a of actionsAjoutees) {
				o.depots.parametrage.creerAction({
					libelle: a.libelle,
					groupeId: groupeDAccueil(a.groupe, GROUPE_ACTIONS) as number,
					avecCaisse: a.avecCaisse
				});
			}
			o.noter({
				evenement: 'liste_type.appliquee',
				entiteType: 'association',
				entiteId: 1,
				resume: `a appliqué la liste type : ${compte(groupesAjoutes.length, 'Groupe')}, ${compte(naturesAjoutees.length, 'Nature')}, ${compte(actionsAjoutees.length, 'Action')}.`
			});
			return succes({
				groupes: groupesAjoutes.length,
				natures: naturesAjoutees.length,
				actions: actionsAjoutees.length
			});
		}
	};

	return {
		/** Identité publique : le nom de l'association figure sur la page de connexion. */
		association: () => depot.association(),

		/** Fiche complète de Réglages : gardée, le masque d'invalidation de Kit saute le layout (AD-15). */
		fiche(ctx: Ctx) {
			return lire(ctx, 'parametrer', () => depot.association());
		},

		/** Soldes de départ d'un Exercice, pour les Comptes ancrés à cet Exercice ou avant. */
		soldesDepart(ctx: Ctx, exerciceId: number): Resultat<SoldeDepartVue[]> {
			return lire(ctx, 'consulter', () => {
				const exercices = socle.depots.exercices.lister();
				const cible = exercices.find((e) => e.id === exerciceId);
				const ancres = depot.ancres();
				return comptesTenus(depot.comptes())
					.filter((c) => c.actif)
					.flatMap((c) => {
						const ancre = ancres.find((a) => a.compteId === c.id);
						const debut = exercices.find((e) => e.id === ancre?.exerciceId);
						if (cible && debut && debut.anneeDebut > cible.anneeDebut) return [];
						return [{ compte: c, solde: soldeAncre(ancre?.solde) }];
					});
			});
		},

		enregistrerAssociation: (ctx: Ctx, e: EntreeAssociation) => executer(casAssociation, ctx, e),
		definirEtapeAssistant: (ctx: Ctx, etape: number) => executer(casEtape, ctx, etape),

		comptes(ctx: Ctx): Resultat<CompteVue[]> {
			return lire(ctx, 'parametrer', () => {
				const ancres = depot.ancres();
				return comptesTenus(depot.comptes()).map((c) => ({
					...c,
					utilise: depot.compteUtilise(c.id),
					ancre: ancres.find((a) => a.compteId === c.id) ?? null
				}));
			});
		},
		creerCompte: (ctx: Ctx, e: EntreeCompte) => executer(casCreerCompte, ctx, e),
		modifierCompte: (ctx: Ctx, e: EntreeCompte & { id: number }) =>
			executer(casModifierCompte, ctx, e),
		activerCompte: (ctx: Ctx, id: number, actif: boolean) =>
			executer(casActiverCompte, ctx, { id, actif }),
		supprimerCompte: (ctx: Ctx, id: number) => executer(casSupprimerCompte, ctx, id),
		deplacerCompte: (ctx: Ctx, id: number, sens: 'monter' | 'descendre') =>
			executer(casDeplacerCompte, ctx, { id, sens }),

		groupes(ctx: Ctx): Resultat<GroupeVue[]> {
			return lire(ctx, 'parametrer', () => {
				const outil = depot.natures().filter((n) => n.codeSysteme !== null);
				return depot.groupes().map((g) => ({
					...g,
					utilise: depot.groupeUtilise(g.id),
					porteOutil: outil.some((n) => n.groupeId === g.id)
				}));
			});
		},
		creerGroupe: (ctx: Ctx, libelle: string) => executer(casCreerGroupe, ctx, libelle),
		renommerGroupe: (ctx: Ctx, id: number, libelle: string) =>
			executer(casRenommerGroupe, ctx, { id, libelle }),
		deplacerGroupe: (ctx: Ctx, id: number, sens: 'monter' | 'descendre') =>
			executer(casDeplacerGroupe, ctx, { id, sens }),
		supprimerGroupe: (ctx: Ctx, id: number) => executer(casSupprimerGroupe, ctx, id),

		natures(ctx: Ctx): Resultat<NatureVue[]> {
			return lire(ctx, 'parametrer', () =>
				depot.natures().map((n) => ({ ...n, utilisee: depot.natureUtilisee(n.id) }))
			);
		},
		creerNature: (ctx: Ctx, e: EntreeNature) => executer(casCreerNature, ctx, e),
		/** Depuis `selecteur-recherche` : le Groupe se corrige ensuite dans Réglages. */
		creerNatureVolee(ctx: Ctx, libelle: string): Resultat<{ id: number; libelle: string }> {
			const groupe = groupeDAccueil(GROUPE_SYSTEME);
			if (groupe === null) return echec('association_absente');
			const r = executer(casCreerNature, ctx, { libelle, groupeId: groupe, neutre: false });
			return r.ok ? succes({ id: r.valeur, libelle }) : r;
		},
		modifierNature: (ctx: Ctx, e: EntreeNature & { id: number }) =>
			executer(casModifierNature, ctx, e),
		activerNature: (ctx: Ctx, id: number, actif: boolean) =>
			executer(casActiverNature, ctx, { id, actif }),
		supprimerNature: (ctx: Ctx, id: number) => executer(casSupprimerNature, ctx, id),

		/** Natures et Comptes sans numéro, avec celui que l'outil propose (FR-44). */
		numerosProposes(ctx: Ctx): Resultat<NumeroPropose[]> {
			return lire(ctx, 'parametrer', () => proposesDe(depot));
		},
		confirmerNumeros: (ctx: Ctx, e: EntreeConfirmation) => executer(casConfirmerNumeros, ctx, e),

		actions(ctx: Ctx): Resultat<ActionVue[]> {
			return lire(ctx, 'parametrer', () =>
				depot.actions().map((a) => ({ ...a, utilisee: depot.actionUtilisee(a.id) }))
			);
		},
		creerAction: (ctx: Ctx, e: EntreeAction) => executer(casCreerAction, ctx, e),
		creerActionVolee(ctx: Ctx, libelle: string): Resultat<{ id: number; libelle: string }> {
			const groupe = groupeDAccueil(GROUPE_ACTIONS);
			if (groupe === null) return echec('association_absente');
			const r = executer(casCreerAction, ctx, { libelle, groupeId: groupe, avecCaisse: false });
			return r.ok ? succes({ id: r.valeur, libelle }) : r;
		},
		modifierAction: (ctx: Ctx, e: EntreeAction & { id: number }) =>
			executer(casModifierAction, ctx, e),
		activerAction: (ctx: Ctx, id: number, actif: boolean) =>
			executer(casActiverAction, ctx, { id, actif }),
		supprimerAction: (ctx: Ctx, id: number) => executer(casSupprimerAction, ctx, id),

		appliquerListeType: (ctx: Ctx, selection: SelectionListeType) =>
			executer(casListeType, ctx, selection)
	};
}

export type ModuleParametrage = ReturnType<typeof creerParametrage>;
