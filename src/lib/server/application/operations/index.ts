/** Seul module qui écrit dans `operation`, `cote`, `ligne` et `liaison` (AD-7). */
import {
	formaterMontant,
	formaterCsv,
	centimes,
	MONTANT_MAX,
	sommeCentimes,
	type Centimes
} from '#lib/domaine/montant.ts';
import {
	dateProposee,
	etatPointage,
	cotesPointes,
	intentionDe,
	montantOperation
} from '#lib/domaine/operations/lecture.ts';
import {
	deciderAnnulation,
	deciderModification,
	estSpecialisee,
	exerciceFigeant
} from '#lib/domaine/operations/corrections.ts';
import {
	formeCompensee,
	formeInterne,
	formeStandard,
	naissanceDe,
	type Intention,
	type SaisieCompensee,
	type SaisieInterne,
	type SaisieStandard
} from '#lib/domaine/operations/formes.ts';
import {
	deciderLiaison,
	estSommeARendre,
	phraseLiaison,
	resteARendre,
	resumeLiaison
} from '#lib/domaine/operations/liaisons.ts';
import { recents } from '#lib/domaine/operations/recents.ts';
import { noteSuggestion, suggerer, type Suggestion } from '#lib/domaine/operations/suggestions.ts';
import {
	validerOperation,
	type Brouillon,
	type BrouillonValide,
	type ExistantLignes,
	type ReferencesSaisie
} from '#lib/domaine/operations/validation.ts';
import {
	coteFigeParSession,
	rattacherCotes,
	sessionsDeSaisie,
	type PhasesChoisies
} from '#lib/domaine/caisse/saisie.ts';
import {
	controlerCorrection,
	sommesSoldees,
	type PartReglement
} from '#lib/domaine/creances/index.ts';
import {
	abandonsDe,
	avecNaissance,
	MOTS_REGLEMENT,
	reglementDe,
	SANS_SOMME,
	sommesDesParts,
	estARendre,
	estNee,
	sommesLiees,
	type Naissance,
	type SommesLiees
} from '#lib/domaine/creances/sommes.ts';
import {
	estAbandon,
	lignesDOrigine,
	natureARendre,
	resteSansNature,
	sommesDOrigine
} from '#lib/domaine/creances/abandon.ts';
import type { DateCivile } from '#lib/domaine/dates.ts';
import type { Depots } from '../ports.ts';
import { biensTouches, controlerCouts } from '#lib/domaine/biens/index.ts';
import { controlerFinancement, subventionsTouchees } from '#lib/domaine/biens/subventions.ts';
import { exerciceDeDate, soldeCompte, soldeDepart } from '#lib/domaine/etats/soldes.ts';
import type { Exercice } from '#lib/domaine/exercices.ts';
import {
	LIBELLES_MODE_PAIEMENT,
	type GrandJournal,
	type ModePaiement,
	type OperationJ
} from '#lib/domaine/journal.ts';
import {
	familleDe,
	comptesTenus,
	natureCourante,
	type Action,
	type Compte,
	type Nature
} from '#lib/domaine/parametrage.ts';
import {
	chercherPalette,
	phraseLigneTrouvee,
	rechercher,
	resumeAnalytique,
	sansLigne,
	resumeCompte,
	type FiltresRecherche,
	type Trouvee
} from '#lib/domaine/recherche/index.ts';
import { sansNumero } from '#lib/domaine/numeros.ts';
import { echec, succes, type Resultat } from '#lib/domaine/resultat.ts';
import { naturesSansPiece, porteUneDepense, vuesPieces } from '#lib/domaine/pieces/index.ts';
import type { CasUsage, Ctx, Executer, Lire, Outils, Socle } from '../executer.ts';
import { inscrireChequeEmis, retirerChequeEmis, suivreChequeEmis } from '../cheques/registre.ts';
import { rattacherPieces } from '../pieces/index.ts';
import { annulerSomme, faireNaitre, suivreSomme } from '../creances/origine.ts';
import { reajusterEcartOuverture } from '../caisses/ecart.ts';
import type {
	ContexteSaisie,
	DetailOperation,
	PageOperations,
	RangeeOperation
} from '#lib/domaine/operations/vues.ts';

export const TAILLE_PAGE_OPERATIONS = 50;

export type EntreeOperation =
	| ({ forme: 'standard' } & SaisieStandard)
	| ({ forme: 'interne' } & SaisieInterne)
	| ({ forme: 'compensee' } & SaisieCompensee);

export type OptionsEcriture = {
	/** Clé de saisie : renvoyer la même saisie après une coupure n'écrit rien de plus. */
	cle?: string;
	/** Réponse à « Cette somme était-elle encore dans la caisse au Comptage final ? ». */
	phases?: PhasesChoisies;
	/** Reprise d'une Opération existante : une Nature devenue inactive y reste permise (O11). */
	existant?: ExistantLignes;
	/** Sommes que l'Opération règle, déjà décidées (F1) : elles entrent dans l'équilibre (O1). */
	parts?: readonly PartReglement[];
	/** Somme qu'elle fait naître : écrite avec elle, elle entre dans l'équilibre (O1, F8). */
	naissance?: Naissance | null;
	/** Son nom au Journal, quand sa forme ne le dit pas. */
	nom?: string;
};

export type EntreeCreation = EntreeOperation &
	Pick<OptionsEcriture, 'cle' | 'phases'> & {
		/** Rendre une somme reçue : relie les deux Opérations (FR-8). */
		rendDe?: number;
		/** Pièces déposées pendant la saisie : rattachées avec l'Opération, dans sa transaction. */
		pieces?: number[];
	};

export type EntreeModification = {
	id: number;
	version: number;
	saisie: EntreeOperation;
} & Pick<OptionsEcriture, 'cle' | 'phases'>;

const neeDe = (j: Pick<GrandJournal, 'creancesDettes'>, operationId: number) =>
	j.creancesDettes.some((c) => c.operationId === operationId);

/** Une somme à rendre finalement gardée : sa réception n'avait pas de Ligne. */
const gardee = (op: OperationJ, j: GrandJournal, aRendre: number | undefined) =>
	op.cotes.length === 0 &&
	j.creancesDettes.some(
		(c) =>
			estNee(c) &&
			c.reglements.some((r) => r.operationId === op.id) &&
			c.sens === 'dette' &&
			resteSansNature(c, lignesDOrigine(c, j), aRendre)
	);

export function versBrouillon(e: EntreeOperation): Brouillon {
	if (e.forme === 'interne') return formeInterne(e);
	if (e.forme === 'compensee') return formeCompensee(e);
	return formeStandard(e);
}

function referencesSaisie(o: Pick<Outils, 'depots'>): ReferencesSaisie {
	const p = o.depots.parametrage;
	return {
		exercices: o.depots.exercices.lister(),
		ancres: p.ancres(),
		comptes: p.comptes(),
		natures: p.natures(),
		actions: p.actions(),
		biens: o.depots.biens.biens(),
		subventions: o.depots.biens.subventions()
	};
}

/** B2 à B4 : coût et subvention se lisent sur toutes leurs Lignes, une fois celle-ci écrite. */
const controlerBiens = (
	o: Pick<Outils, 'depots'>,
	avant: GrandJournal,
	lignes: BrouillonValide['lignes']
): Resultat<true> => {
	const ids = biensTouches(lignes);
	const subventions = subventionsTouchees(lignes);
	if (ids.length === 0 && subventions.length === 0) return succes(true);
	const apres = o.depots.operations.journal();
	const r = controlerCouts(avant, apres, ids);
	if (r.ok) return controlerFinancement(apres, ids, subventions);
	if (r.erreur.code !== 'bien_fige') return r;
	const rang = lignes.findIndex((l) => l.immobilisationId === r.erreur.details?.bienId);
	return echec('bien_fige', { champ: `lignes.${rang}.bien` });
};

const coteIdsPointes = (o: Pick<Outils, 'depots'>, op: OperationJ) =>
	cotesPointes({ pointages: o.depots.operations.journal().pointages }, op);

function nomDeForme(
	b: Pick<Brouillon, 'genre' | 'origine' | 'cotes' | 'lignes'>,
	sommes: SommesLiees = SANS_SOMME
) {
	if (b.origine === 'ecart_caisse') return 'l’Écart de caisse';
	if (b.origine === 'recette_especes') return 'la Recette d’espèces';
	if (b.origine === 'cheque_recu') return 'le Chèque reçu';
	if (b.origine === 'cheque_rejete') return 'le rejet de chèque';
	if (b.origine === 'remise') return 'la Remise';
	if (b.genre === 'interne') return 'le Mouvement interne';
	if (estARendre(b, sommes.naissance)) return 'la Somme à rendre';
	if (b.genre === 'compensee') return 'l’Opération compensée';
	if (estAbandon(b, sommes.regle !== 0, sommes.naissance !== 0)) return 'l’abandon';
	return intentionDe(b) === 'depense' ? 'la Dépense' : 'la Recette';
}

const montantDeForme = (b: Brouillon) => centimes(Math.abs(montantOperation(b)));

/** « Pas encore réglé » n'existe que pour une Dépense ou une Recette. */
const naissanceDeSaisie = (e: EntreeOperation) => (e.forme === 'standard' ? naissanceDe(e) : null);

/** Une somme à rendre est entrée sur un Compte, entière : rien n'y compte au résultat. */
export const formeARendre = (e: EntreeOperation) =>
	e.forme !== 'standard' ||
	!e.aRendre ||
	(e.compteId !== null && e.intention === 'recette' && e.lignes.length === 0);

/**
 * Écrit une Opération validée, avec son entrée de Journal.
 * Un module qui a besoin d'une Opération passe par ici, avec son `origine` (AD-7).
 */
export function ecrireOperation(
	o: Outils,
	brouillon: Brouillon,
	options: OptionsEcriture = {}
): Resultat<{ id: number }> {
	const { parts = [], naissance = null } = options;
	const reglees =
		parts.length === 0
			? SANS_SOMME
			: sommesDesParts(parts, o.depots.operations.journal().creancesDettes);
	const sommes = avecNaissance(reglees, naissance);
	const decision = validerOperation(brouillon, referencesSaisie(o), options.existant, sommes);
	if (!decision.ok) return decision;
	// Une Recette ou un Écart naissent d'un calcul : aucun schéma ne les a bornés.
	if (decision.valeur.cotes.some((c) => Math.abs(c.montant) > MONTANT_MAX)) {
		return echec('montant_invalide', { champ: 'montant' });
	}
	const acces = o.ctx.acces as NonNullable<Ctx['acces']>;
	const avant = o.depots.operations.journal();
	const id = o.depots.operations.creer({
		...decision.valeur,
		cotes: rattacherCotes(avant, decision.valeur, options.phases),
		creeLe: o.ctx.maintenant,
		creePar: acces.id
	});
	o.noter({
		evenement: 'operation.creee',
		entiteType: 'operation',
		entiteId: id,
		resume: `a enregistré ${options.nom ?? nomDeForme(brouillon, sommes)} « ${brouillon.libelle} » de ${formaterMontant(montantDeForme(brouillon))}.`,
		apres: { ...decision.valeur, cle: options.cle }
	});
	const biens = controlerBiens(o, avant, decision.valeur.lignes);
	if (!biens.ok) return biens;
	if (naissance !== null) {
		const nee = faireNaitre(o, id, decision.valeur, naissance);
		if (!nee.ok) return nee;
	}
	// Q6 : le registre s'écrit dans la transaction de l'Opération.
	const registre = inscrireChequeEmis(o, id, decision.valeur);
	if (!registre.ok) return registre;
	if (brouillon.origine === 'ecart_caisse') return succes({ id });
	const ecart = reajusterEcartOuverture(o, decision.valeur.cotes);
	return ecart.ok ? succes({ id }) : ecart;
}

export function existantDe(op: {
	lignes: readonly Pick<OperationJ['lignes'][number], 'natureId' | 'actionId'>[];
}): ExistantLignes {
	return {
		natureIds: op.lignes.map((l) => l.natureId),
		actionIds: op.lignes.flatMap((l) => (l.actionId === null ? [] : [l.actionId]))
	};
}

/**
 * Change la date d'un seul Côté, par le chemin normal : version, Journal et verrous s'appliquent.
 * La date de l'Opération suit son Côté sortant (O3), ou son Côté unique.
 */
export function redaterCote(
	o: Outils,
	op: OperationJ,
	coteId: number,
	date: DateCivile
): Resultat<{ id: number }> {
	const base = brouillonDe(op);
	const cotes = base.cotes.map((c, i) => (op.cotes[i]?.id === coteId ? { ...c, date } : c));
	const reference = cotes.find((c) => c.montant < 0) ?? cotes[0];
	return ecrireModification(
		o,
		{ id: op.id, version: op.version },
		{ ...base, cotes, date: op.genre === 'interne' ? (reference?.date ?? date) : date }
	);
}

export function brouillonDe(op: OperationJ): BrouillonValide {
	return {
		genre: op.genre,
		origine: op.origine,
		date: op.date,
		libelle: op.libelle,
		reference: op.reference,
		modePaiement: op.modePaiement,
		note: op.note,
		tiers: op.tiers,
		sansPiece: op.sansPiece,
		cotes: op.cotes.map((c) => ({ compteId: c.compteId, date: c.date, montant: c.montant })),
		lignes: op.lignes.map((l) => ({
			montant: l.montant,
			estReduction: l.estReduction,
			natureId: l.natureId,
			actionId: l.actionId,
			exerciceRattachementId: l.exerciceRattachementId,
			note: l.note,
			immobilisationId: l.immobilisationId ?? null,
			subventionId: l.subventionId ?? null
		}))
	};
}

/**
 * L'Avoir a transformé cet encaissement en Dette : le reprendre laisserait l'association devoir une somme
 * qu'elle n'a plus. La Dette s'annule d'abord, à la main.
 */
function repriseParAvoir(o: Outils, j: GrandJournal, operationId: number): boolean {
	const creances = j.creancesDettes.filter(
		(c) =>
			c.sens === 'creance' &&
			c.annuleeLe !== null &&
			(c.factureId ?? null) !== null &&
			c.reglements.some((r) => r.operationId === operationId)
	);
	if (creances.length === 0) return false;
	const avoirs = o.depots.factures
		.lister()
		.filter((f) => creances.some((c) => c.factureId === f.avoirDeId))
		.map((f) => f.id);
	return j.creancesDettes.some(
		(d) => d.sens === 'dette' && d.annuleeLe === null && avoirs.includes(d.factureId ?? 0)
	);
}

/**
 * L'Opération d'une Facture ou d'un Avoir, reconnue à la somme qu'elle fait naître ou qu'elle éteint
 * sans Compte (AD-12). Un reste dû abandonné n'est pas un Avoir : il s'annule comme un autre.
 */
function documentDe(depots: Pick<Depots, 'factures'>, j: GrandJournal, op: OperationJ) {
	if (op.genre !== 'standard' || op.origine !== 'saisie' || op.cotes.length > 0) return null;
	const liee = j.creancesDettes.find(
		(c) =>
			(c.factureId ?? null) !== null &&
			(c.operationId === op.id || c.reglements.some((r) => r.operationId === op.id))
	);
	if (liee === undefined) return null;
	const factures = depots.factures.lister();
	const f = factures.find((x) =>
		liee.operationId === op.id
			? x.id === liee.factureId
			: x.avoirDeId === liee.factureId && x.numero === op.reference
	);
	if (f?.numero == null) return null;
	const annulee = factures.some((x) => x.avoirDeId === f.id);
	// L'Avoir d'une ancienne Facture, complété après coup : sa Nature a été choisie, elle se corrige.
	const complete =
		f.type === 'avoir' &&
		!j.creancesDettes.some((c) => c.factureId === f.avoirDeId && c.sens === 'creance' && estNee(c));
	const fige = f.type === 'avoir' ? !complete : annulee;
	return { id: f.id, numero: f.numero, type: f.type, fige };
}

/** Le document est figé : sa recette ne change que de Nature, d'Action ou de note. */
function protegerDocument(
	o: Outils,
	j: GrandJournal,
	avant: OperationJ,
	apres?: BrouillonValide
): Resultat<true> {
	const document = documentDe(o.depots, j, avant);
	if (document === null) return succes(true);
	if (document.fige) return echec('operation_d_avoir');
	const annee = exerciceDeDate(j.exercices, avant.date)?.id;
	const natures = o.depots.parametrage.natures();
	const portees = avant.lignes.map((l) => l.natureId);
	const compte = (natureId: number) =>
		portees.includes(natureId) || natures.some((n) => n.id === natureId && natureCourante(n));
	const intacte =
		apres !== undefined &&
		apres.date === avant.date &&
		apres.tiers === avant.tiers &&
		apres.libelle === avant.libelle &&
		apres.reference === avant.reference &&
		montantOperation(apres) === montantOperation(avant) &&
		// Toute la recette, dans l'Exercice de l'émission : c'est elle que l'Avoir retirerait.
		apres.lignes.every(
			(l) =>
				l.montant !== 0 &&
				l.montant > 0 === (document.type === 'facture') &&
				l.estReduction === (document.type === 'avoir') &&
				l.exerciceRattachementId === annee &&
				compte(l.natureId)
		);
	if (intacte) return succes(true);
	return echec(document.type === 'avoir' ? 'operation_d_avoir_complete' : 'operation_de_facture');
}

/** Un Avoir a déjà compté cet encaissement comme une Dette : il ne bouge plus. */
function encaissementRepris(o: Outils, j: GrandJournal, op: OperationJ): boolean {
	if (op.cotes.length === 0) return false;
	const reglees = j.creancesDettes.flatMap((c) =>
		estNee(c) && c.sens === 'creance' && c.reglements.some((r) => r.operationId === op.id)
			? sommesDOrigine(c, j).map((s) => s.factureId ?? 0)
			: []
	);
	return (
		reglees.some((id) => id > 0) &&
		o.depots.factures.lister().some((f) => f.avoirDeId !== null && reglees.includes(f.avoirDeId))
	);
}

/** FR-8 : une correction ne fait pas sortir plus que ce qui a été reçu. */
function renduExcessif(j: GrandJournal, op: OperationJ, nouveau: Centimes) {
	if (op.liaisonId === null) return null;
	if (j.liaisons.find((l) => l.id === op.liaisonId)?.type !== 'somme_a_rendre') return null;
	const autres = j.operations
		.filter((x) => x.liaisonId === op.liaisonId && x.id !== op.id)
		.reduce<number>((n, x) => n + montantOperation(x), 0);
	if (autres + nouveau >= 0) return null;
	return echec('rendu_excessif', {
		champ: 'montant',
		montant: formaterMontant(centimes(Math.max(0, autres)))
	});
}

function modifierOperation(o: Outils, e: EntreeModification): Resultat<{ id: number }> {
	if (!formeARendre(e.saisie)) return echec('forme_invalide');
	const j = o.depots.operations.journal();
	const avant = j.operations.find((x) => x.id === e.id);
	const lu = versBrouillon(e.saisie);
	// Un Avoir retire une recette : la saisie, elle, dirait une dépense.
	const avoir = avant !== undefined && documentDe(o.depots, j, avant)?.type === 'avoir';
	const brouillon = avoir
		? { ...lu, lignes: lu.lignes.map((l) => ({ ...l, estReduction: true })) }
		: lu;
	return ecrireModification(o, e, brouillon, {
		rattachementsDits: true,
		naissance: naissanceDeSaisie(e.saisie)
	});
}

/**
 * La modification, avec sa saisie déjà mise en forme. `parSonModule` : voir O9.
 * `naissance` : la somme que dit la saisie. Absente, l'appelant ne touche pas aux sommes.
 */
/** Ce que l'Opération compte dans chaque Exercice, comparable d'une version à l'autre. */
function parExercice(
	lignes: readonly { exerciceRattachementId: number | null; montant: Centimes }[]
) {
	const totaux = new Map<number | null, number>();
	for (const l of lignes) {
		const id = l.exerciceRattachementId;
		totaux.set(id, (totaux.get(id) ?? 0) + l.montant);
	}
	return JSON.stringify([...totaux].sort(([a], [b]) => (a ?? 0) - (b ?? 0)));
}

export function ecrireModification(
	o: Outils,
	e: Omit<EntreeModification, 'saisie'>,
	brouillon: Brouillon,
	options: {
		parSonModule?: boolean;
		rattachementsDits?: boolean;
		/** Seule l'analytique change : une caisse désactivée depuis ne l'empêche pas. */
		comptesGardes?: boolean;
		naissance?: Naissance | null;
	} = {}
): Resultat<{ id: number }> {
	const depot = o.depots.operations;
	const avant = depot.parId(e.id);
	if (avant === null) return echec('element_introuvable');

	const references = referencesSaisie(o);
	const decision = deciderModification(avant, brouillon, {
		versionLue: e.version,
		coteIdsPointes: coteIdsPointes(o, avant),
		exercices: references.exercices,
		parSonModule: options.parSonModule,
		rattachementsDits: options.rattachementsDits
	});
	if (!decision.ok) return decision;

	const j = depot.journal();
	const { naissance } = options;
	const nait = avant.origine === 'saisie' && reglementDe(e.id, j) !== null;
	const autreForme = nait && (avant.cotes.length === 0) !== (brouillon.cotes.length === 0);
	// La somme naît et s'annule avec l'Opération : elle n'apparaît ni ne disparaît en la corrigeant.
	if (naissance !== undefined && ((naissance !== null) !== nait || autreForme))
		return echec('forme_invalide');
	const sommes = avecNaissance(sommesLiees(e.id, j.creancesDettes), naissance ?? null);
	const existant = {
		...existantDe(avant),
		compteIds: options.comptesGardes ? avant.cotes.map((c) => c.compteId) : []
	};
	const validation = validerOperation(decision.valeur, references, existant, sommes);
	if (!validation.ok) return validation;

	// L'abandon a retiré la somme là où elle comptait : la déplacer ferait monter une année pour rien.
	const nee = j.creancesDettes.find((c) => estNee(c) && c.operationId === e.id);
	if (
		nee !== undefined &&
		abandonsDe(nee, j).length > 0 &&
		parExercice(avant.lignes) !== parExercice(validation.valeur.lignes)
	) {
		return echec('somme_abandonnee');
	}

	const document = protegerDocument(o, j, avant, validation.valeur);
	if (!document.ok) return document;
	if (coteFigeParSession(j, avant, validation.valeur.cotes)) return echec('session_cloturee');
	const nouveau = montantOperation(validation.valeur);
	if (nouveau !== montantOperation(avant)) {
		if (encaissementRepris(o, j, avant)) return echec('encaissement_repris_par_avoir');
		if (repriseParAvoir(o, j, e.id)) return echec('reglement_repris_par_avoir');
		const rendu = renduExcessif(j, avant, nouveau);
		if (rendu !== null) return rendu;
	}

	// Une Opération qui solde une somme doit encore la couvrir, dans le même sens (F1).
	// Sans Côté, elle ne fait que naître ou abandonner une somme : O1 a déjà tout contrôlé.
	const montant = validation.valeur.cotes[0]?.montant;
	if (montant !== undefined || !sommes.presentes) {
		const parts = controlerCorrection(e.id, montant ?? centimes(0), j);
		if (!parts.ok) return parts;
	}
	const suivie = suivreSomme(o, e.id, validation.valeur, naissance ?? null);
	if (!suivie.ok) return suivie;

	const apres = {
		...validation.valeur,
		cotes: rattacherCotes(j, validation.valeur, e.phases, avant)
	};
	if (!depot.modifier(e.id, e.version, apres)) {
		return echec('modification_concurrente');
	}
	const biens = controlerBiens(o, j, [...validation.valeur.lignes, ...avant.lignes]);
	if (!biens.ok) return biens;
	o.noter({
		evenement: 'operation.modifiee',
		entiteType: 'operation',
		entiteId: e.id,
		resume: `a modifié ${nomDeForme(validation.valeur, sommes)} « ${validation.valeur.libelle} ».`,
		avant: brouillonDe(avant),
		apres: { ...validation.valeur, cle: e.cle }
	});
	const registre = suivreChequeEmis(o, e.id, validation.valeur);
	if (!registre.ok) return registre;
	const ecart = reajusterEcartOuverture(o, [...avant.cotes, ...apres.cotes], avant.creeLe);
	return ecart.ok ? succes({ id: e.id }) : ecart;
}

/**
 * Écrit l'annulation dans la transaction de l'appelant.
 * `parSonModule` : le module propriétaire d'une Opération spécialisée (O9), et lui seul.
 */
export function annulerOperation(
	o: Outils,
	id: number,
	options: { parSonModule?: boolean } = {}
): Resultat<{ id: number }> {
	const depot = o.depots.operations;
	const op = depot.parId(id);
	if (op === null) return echec('element_introuvable');
	const decision = deciderAnnulation(op, {
		coteIdsPointes: coteIdsPointes(o, op),
		exercices: o.depots.exercices.lister(),
		parSonModule: options.parSonModule
	});
	if (!decision.ok) return decision;
	if (coteFigeParSession(depot.journal(), op, [])) return echec('session_cloturee');
	const j = depot.journal();
	const document = protegerDocument(o, j, op);
	if (!document.ok) return document;
	if (encaissementRepris(o, j, op)) return echec('encaissement_repris_par_avoir');
	if (repriseParAvoir(o, j, id)) return echec('reglement_repris_par_avoir');
	const somme = annulerSomme(o, id);
	if (!somme.ok) return somme;
	depot.annuler(id, o.ctx.maintenant, (o.ctx.acces as NonNullable<Ctx['acces']>).id);
	const biens = controlerBiens(o, j, op.lignes);
	if (!biens.ok) return biens;
	o.noter({
		evenement: 'operation.annulee',
		entiteType: 'operation',
		entiteId: id,
		resume: `a annulé l’Opération « ${op.libelle} » de ${formaterMontant(centimes(Math.abs(montantOperation(op))))}.`,
		avant: brouillonDe(op)
	});
	retirerChequeEmis(o, id);
	if (op.origine === 'ecart_caisse') return succes({ id });
	const ecart = reajusterEcartOuverture(o, op.cotes, op.creeLe);
	return ecart.ok ? succes({ id }) : ecart;
}

/** Ce qu'il reste à dire d'une somme : une fois réglée, plus rien. */
function enAttente(j: GrandJournal, op: OperationJ): RangeeOperation['reglement'] {
	const etat = reglementDe(op.id, j)?.etat ?? 'reglee';
	return etat === 'reglee' ? null : etat;
}

type Noms = { comptes: Compte[]; natures: Nature[]; actions: Action[] };

function rangee(
	j: GrandJournal,
	noms: Noms,
	t: Trouvee,
	compteId: number | undefined
): RangeeOperation {
	const op = t.operation;
	const courant = exerciceDeDate(j.exercices, op.date);
	const rattaches = new Set(
		op.lignes.map((l) => l.exerciceRattachementId).filter((id) => id !== courant?.id)
	);
	return {
		id: op.id,
		date: op.date,
		libelle: op.libelle,
		reference: op.reference,
		genre: op.genre,
		compte: resumeCompte(op, noms),
		...resumeAnalytique(op, noms, sommesLiees(op.id, j.creancesDettes).naissance),
		montant: montantOperation(op),
		annulee: t.annulee,
		cloture: exerciceFigeant(op, j.exercices) !== undefined,
		pieces: op.pieces.length,
		etat: etatPointage(j, op, compteId),
		reglement: enAttente(j, op),
		rattachements: [...rattaches].flatMap((id) => {
			const e = j.exercices.find((x) => x.id === id);
			return e ? [e.libelle] : [];
		}),
		ligneTrouvee: phraseLigneTrouvee(t)
	};
}

export type SoldeVue = {
	compte: Compte;
	depart: Centimes;
	mouvements: Centimes;
	solde: Centimes;
};

const MOTS_POINTAGE = { pointe: 'Pointée', partiel: 'Pointée en partie', a_pointer: '' };

const nomMode = (m: ModePaiement | null) => (m ? LIBELLES_MODE_PAIEMENT[m] : '');

export function creerOperations(socle: Socle, executer: Executer, lire: Lire) {
	const depots = socle.depots;

	const noms = (): Noms => ({
		comptes: depots.parametrage.comptes(),
		natures: depots.parametrage.natures(),
		actions: depots.parametrage.actions()
	});

	const casCreation: CasUsage<EntreeCreation, { id: number }> = {
		droit: 'saisir',
		faire(o, e) {
			if (!formeARendre(e)) return echec('forme_invalide');
			const brouillon = versBrouillon(e);
			const naissance = naissanceDeSaisie(e);
			// Rendre une somme, c'est la faire sortir d'un Compte.
			if (naissance !== null && e.rendDe !== undefined) return echec('forme_invalide');
			const cree = ecrireOperation(o, brouillon, { cle: e.cle, phases: e.phases, naissance });
			if (!cree.ok) return cree;
			const pieces = rattacherPieces(o, e.pieces ?? [], cree.valeur.id);
			if (!pieces.ok) return pieces;
			if (e.rendDe === undefined) return cree;

			// Rendre une somme : les deux Opérations se relient par une liaison neutre.
			const depot = o.depots.operations;
			const recue = depot.parId(e.rendDe);
			if (recue === null) return echec('element_introuvable');
			// Suivie comme une Dette, elle se rend en réglant cette Dette : sinon, elle partirait deux fois.
			if (neeDe(depot.journal(), recue.id)) return echec('forme_invalide');
			const rendu = sommeCentimes(brouillon.cotes.map((c) => c.montant));
			const reste = resteARendre(depot.journal(), recue);
			if (Math.abs(rendu) > reste) {
				return echec('rendu_excessif', {
					champ: 'montant',
					montant: formaterMontant(reste)
				});
			}
			const liaisonId =
				recue.liaisonId ?? depot.creerLiaison({ type: 'somme_a_rendre', libelle: recue.libelle });
			depot.definirLiaison(recue.id, liaisonId);
			depot.definirLiaison(cree.valeur.id, liaisonId);
			return cree;
		}
	};

	const casModification: CasUsage<EntreeModification, { id: number }> = {
		droit: 'saisir',
		faire: modifierOperation
	};

	const casAnnulation: CasUsage<number, { id: number }> = {
		droit: 'saisir',
		faire: (o, id) => annulerOperation(o, id)
	};

	/** `sans_piece` reste modifiable après clôture : il ne change aucun état (AD-5). */
	const casSansPiece: CasUsage<{ id: number; sansPiece: boolean }, true> = {
		droit: 'saisir',
		faire(o, e) {
			const op = o.depots.operations.parId(e.id);
			if (op === null) return echec('element_introuvable');
			if (op.annuleeLe !== null) return echec('operation_annulee');
			o.depots.operations.definirSansPiece(e.id, e.sansPiece);
			o.noter({
				evenement: 'operation.sans_piece',
				entiteType: 'operation',
				entiteId: e.id,
				resume: e.sansPiece
					? `a marqué « ${op.libelle} » : pas besoin de Pièce.`
					: `a de nouveau demandé une Pièce pour « ${op.libelle} ».`
			});
			return succes(true);
		}
	};

	/** `liaison_id` reste modifiable après clôture : il ne change aucun état (AD-5). */
	const casRelier: CasUsage<
		{ id: number; autreId: number; libelle: string },
		{ liaisonId: number }
	> = {
		droit: 'saisir',
		faire(o, e) {
			const depot = o.depots.operations;
			const [a, b] = [depot.parId(e.id), depot.parId(e.autreId)];
			if (a === null || b === null) return echec('element_introuvable');
			const decision = deciderLiaison(a, b, depot.liaisons());
			if (!decision.ok) return decision;

			const d = decision.valeur;
			let liaisonId: number;
			if (d.type === 'nouvelle') {
				liaisonId = depot.creerLiaison({ type: 'paiement_multiple', libelle: e.libelle });
			} else if (d.type === 'rejoindre') {
				liaisonId = d.liaisonId;
			} else {
				liaisonId = d.garderId;
				depot.deplacerLiaison(d.retirerId, d.garderId);
				depot.retirerLiaison(d.retirerId);
			}
			depot.definirLiaison(a.id, liaisonId);
			depot.definirLiaison(b.id, liaisonId);
			o.noter({
				evenement: 'operation.reliee',
				entiteType: 'operation',
				entiteId: a.id,
				resume: `a relié « ${a.libelle} » et « ${b.libelle} ».`
			});
			return succes({ liaisonId });
		}
	};

	const casDelier: CasUsage<number, true> = {
		droit: 'saisir',
		faire(o, id) {
			const depot = o.depots.operations;
			const op = depot.parId(id);
			if (op === null) return echec('element_introuvable');
			const liaisonId = op.liaisonId;
			if (liaisonId === null) return echec('liaison_invalide');
			depot.definirLiaison(id, null);
			// Une liaison d'une seule Opération ne relie plus rien.
			if (depot.operationsDeLiaison(liaisonId).length < 2) depot.retirerLiaison(liaisonId);
			o.noter({
				evenement: 'operation.deliee',
				entiteType: 'operation',
				entiteId: id,
				resume: `a délié « ${op.libelle} ».`
			});
			return succes(true);
		}
	};

	/** La première écriture a pu aboutir sans que la réponse revienne : on ne la rejoue pas. */
	function dejaTraite(cle: string | undefined): number | null {
		return cle === undefined ? null : depots.journal.entiteDeCle(cle);
	}

	/** Filtrer par une Action montre aussi ses sous-actions, comme son résultat (FR-46). La liste peut couvrir
	 * plusieurs Exercices : c'est le rangement d'aujourd'hui qui compte. */
	const avecSousActions = (f: FiltresRecherche): FiltresRecherche =>
		f.actionId === undefined
			? f
			: { ...f, sousActionIds: familleDe(depots.parametrage.actions(), f.actionId).slice(1) };

	return {
		creer(ctx: Ctx, e: EntreeCreation): Resultat<{ id: number }> {
			const lu = lire(ctx, 'saisir', () => dejaTraite(e.cle));
			if (!lu.ok) return lu;
			return lu.valeur === null ? executer(casCreation, ctx, e) : succes({ id: lu.valeur });
		},

		modifier(ctx: Ctx, e: EntreeModification): Resultat<{ id: number }> {
			const lu = lire(ctx, 'saisir', () => dejaTraite(e.cle));
			if (!lu.ok) return lu;
			return lu.valeur === null ? executer(casModification, ctx, e) : succes({ id: lu.valeur });
		},

		annuler: (ctx: Ctx, id: number) => executer(casAnnulation, ctx, id),
		definirSansPiece: (ctx: Ctx, e: { id: number; sansPiece: boolean }) =>
			executer(casSansPiece, ctx, e),
		relier: (ctx: Ctx, e: { id: number; autreId: number; libelle: string }) =>
			executer(casRelier, ctx, e),
		delier: (ctx: Ctx, id: number) => executer(casDelier, ctx, id),

		journal(ctx: Ctx): Resultat<GrandJournal> {
			return lire(ctx, 'consulter', () => depots.operations.journal());
		},

		rechercher(ctx: Ctx, filtres: FiltresRecherche, page: number): Resultat<PageOperations> {
			return lire(ctx, 'consulter', () => {
				const j = depots.operations.journal();
				const trouvees = rechercher(j, avecSousActions(filtres));
				const n = noms();
				const pages = Math.max(1, Math.ceil(trouvees.length / TAILLE_PAGE_OPERATIONS));
				const courante = Math.min(page, pages);
				const debut = (courante - 1) * TAILLE_PAGE_OPERATIONS;
				return {
					rangees: trouvees
						.slice(debut, debut + TAILLE_PAGE_OPERATIONS)
						.map((t) => rangee(j, n, t, filtres.compteId)),
					total: trouvees.length,
					page: courante,
					pages
				};
			});
		},

		/** Une rangée par Ligne : l'export se retravaille dans un tableur. */
		exporter(ctx: Ctx, filtres: FiltresRecherche): Resultat<string> {
			return lire(ctx, 'consulter', () => {
				const j = depots.operations.journal();
				const n = noms();
				const nom = (liste: readonly { id: number; libelle: string }[], id: number | null) =>
					liste.find((x) => x.id === id)?.libelle ?? '';
				const entetes = [
					'Date',
					'Libellé',
					'Compte',
					'Nature',
					'Action',
					'Exercice de rattachement',
					'Montant de la Ligne',
					'Montant de l’Opération',
					'Mode de paiement',
					'Référence',
					'Tiers',
					'Note',
					'Pièces',
					'État'
				];
				const lignes = rechercher(j, avecSousActions(filtres)).flatMap(
					({ operation: op, annulee }) => {
						const attente = enAttente(j, op);
						const etat = annulee
							? 'Annulée'
							: attente !== null
								? MOTS_REGLEMENT[attente]
								: MOTS_POINTAGE[etatPointage(j, op, filtres.compteId) ?? 'a_pointer'];
						const commun = {
							total: formaterCsv(montantOperation(op)),
							fin: [
								nomMode(op.modePaiement),
								op.reference ?? '',
								op.tiers ?? '',
								op.note ?? '',
								String(op.pieces.length),
								etat
							]
						};
						const compte = resumeCompte(op, n);
						if (op.lignes.length === 0) {
							return [
								[
									op.date,
									op.libelle,
									compte,
									sansLigne(op, sommesLiees(op.id, j.creancesDettes).naissance),
									'',
									'',
									'',
									commun.total,
									...commun.fin
								]
							];
						}
						return op.lignes.map((l) => [
							op.date,
							op.libelle,
							compte,
							nom(n.natures, l.natureId),
							nom(n.actions, l.actionId),
							nom(j.exercices, l.exerciceRattachementId),
							formaterCsv(l.montant),
							commun.total,
							...commun.fin
						]);
					}
				);
				return socle.exporteurs.csv(entetes, lignes);
			});
		},

		/** `calcul-pose` de chaque Compte : départ, mouvements, solde calculé (AD-4). */
		soldes(ctx: Ctx, exercice: Exercice): Resultat<SoldeVue[]> {
			return lire(ctx, 'consulter', () => {
				const j = depots.operations.journal();
				const debut = (id: number | undefined) =>
					j.exercices.find((e) => e.id === id)?.anneeDebut ?? exercice.anneeDebut;
				return comptesTenus(j.comptes).flatMap((compte) => {
					const ancre = j.ancres.find((a) => a.compteId === compte.id);
					if (!compte.actif || debut(ancre?.exerciceId) > exercice.anneeDebut) return [];
					const depart = soldeDepart(j, compte.id, exercice);
					const solde = exercice.fin === null ? depart : soldeCompte(j, compte.id, exercice.fin);
					return [{ compte, depart, mouvements: centimes(solde - depart), solde }];
				});
			});
		},

		contexteSaisie(ctx: Ctx): Resultat<ContexteSaisie> {
			return lire(ctx, 'consulter', () => {
				const n = noms();
				return {
					...n,
					natures: sansNumero(n.natures),
					comptes: sansNumero(comptesTenus(n.comptes)),
					groupes: depots.parametrage.groupes(),
					biens: depots.biens.biens(),
					subventions: depots.biens.subventions(),
					sessions: sessionsDeSaisie(depots.operations.journal()),
					exercices: depots.exercices.lister(),
					recents: recents(depots.operations.journal()),
					natureSommeARendre: n.natures.find((x) => x.codeSysteme === 'somme_a_rendre')?.id ?? null,
					aujourdhui: ctx.aujourdhui
				};
			});
		},

		detail(ctx: Ctx, id: number): Resultat<DetailOperation> {
			const r = lire(ctx, 'consulter', () => {
				const operation = depots.operations.parId(id);
				if (operation === null) return null;
				const j = depots.operations.journal();
				const pointes = cotesPointes(j, operation);
				const pointages = j.pointages.filter((p) => p.coteIds.some((c) => pointes.includes(c)));
				const resume = operation.liaisonId === null ? null : resumeLiaison(j, operation.liaisonId);
				const natures = depots.parametrage.natures();
				const sommeNature = natures.find((n) => n.codeSysteme === 'somme_a_rendre')?.id;
				const pieces = vuesPieces(depots.pieces.lister(), depots.pieces.liens(), j).filter((p) =>
					p.operations.some((o) => o.id === id)
				);
				const detail: DetailOperation = {
					operation,
					intention: intentionDe(operation),
					annulee: operation.annuleeLe !== null,
					pointee: pointes.length > 0,
					rangsPointes: operation.cotes.flatMap((c, i) => (pointes.includes(c.id) ? [i] : [])),
					figeePar: exerciceFigeant(operation, j.exercices)?.libelle ?? null,
					specialisee: estSpecialisee(operation),
					sessionRecette: j.sessions.find((s) => s.operationRecetteId === operation.id)?.id ?? null,
					liaison: resume && {
						id: resume.liaison.id,
						type: resume.liaison.type,
						phrase: phraseLiaison(resume),
						libelle: resume.liaison.libelle,
						total: resume.total,
						operations: resume.operations.map((o) => ({
							id: o.id,
							libelle: o.libelle,
							date: o.date,
							montant: montantOperation(o)
						}))
					},
					resteARendre:
						sommeNature !== undefined &&
						operation.annuleeLe === null &&
						estSommeARendre(operation, sommeNature)
							? resteARendre(j, operation)
							: null,
					pointageIds: pointages.map((p) => p.id),
					mouvements: j.lignesReleve
						.filter((l) => pointages.some((p) => p.ligneReleveIds.includes(l.id)))
						.map(({ id: ligneId, date, montant, libelle }) => ({
							id: ligneId,
							date,
							montant,
							libelle
						})),
					pieces,
					estDepense: porteUneDepense(operation, naturesSansPiece(natures)),
					soldes: sommesSoldees(operation, j),
					aRendre: estARendre(operation, sommesLiees(operation.id, j.creancesDettes).naissance),
					sommeNee: j.creancesDettes.find((c) => c.operationId === operation.id)?.id ?? null,
					document: documentDe(depots, j, operation),
					gardee: gardee(operation, j, natureARendre(natures)),
					abandon: estAbandon(
						operation,
						sommesSoldees(operation, j).length > 0,
						reglementDe(operation.id, j) !== null
					),
					reglement: reglementDe(operation.id, j),
					historique: depots.journal.parEntite('operation', id)
				};
				return detail;
			});
			if (!r.ok) return r;
			return r.valeur === null ? echec('element_introuvable') : succes(r.valeur);
		},

		suggestion(
			ctx: Ctx,
			texte: string,
			intention: Intention
		): Resultat<(Suggestion & { note: string }) | null> {
			return lire(ctx, 'saisir', () => {
				const s = suggerer(depots.operations.journal(), noms(), texte, intention);
				return s && { ...s, note: noteSuggestion(s) };
			});
		},

		/** Candidats de `selecteur-recherche` : Opérations à relier, dépense à rembourser. */
		candidats(
			ctx: Ctx,
			texte: string,
			sens: Intention | null,
			sauf: number | null
		): Resultat<RangeeOperation[]> {
			return lire(ctx, 'saisir', () => {
				const j = depots.operations.journal();
				const n = noms();
				// Chercher la dépense d'origine, c'est chercher sa Nature : ni règlement, ni abandon.
				const porteUneNature = (op: OperationJ) => {
					const { regle, naissance } = sommesLiees(op.id, j.creancesDettes);
					return (
						op.lignes.length > 0 &&
						!estAbandon(op, regle !== 0, naissance !== 0) &&
						documentDe(depots, j, op) === null
					);
				};
				return rechercher({ ...j, operationsAnnulees: [] }, { texte })
					.filter(
						(t) =>
							t.operation.id !== sauf &&
							t.operation.genre !== 'interne' &&
							(sens === null || (intentionDe(t.operation) === sens && porteUneNature(t.operation)))
					)
					.slice(0, 8)
					.map((t) => rangee(j, n, t, undefined));
			});
		},

		palette(ctx: Ctx, texte: string) {
			return lire(ctx, 'consulter', () => {
				const j = depots.operations.journal();
				const n = noms();
				const trouve = chercherPalette(j, n.actions, texte);
				return {
					operations: trouve.operations.map((t) => rangee(j, n, t, undefined)),
					actions: trouve.actions
				};
			});
		},

		dateParDefaut(ctx: Ctx, exercice: Exercice | null): DateCivile {
			return dateProposee(ctx.aujourdhui, exercice);
		}
	};
}

export type ModuleOperations = ReturnType<typeof creerOperations>;
