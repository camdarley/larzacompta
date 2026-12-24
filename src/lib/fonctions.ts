/**
 * Fonctions livrées (AD-22). Ce fichier pilote navigation, tuiles et choix proposés :
 * une fonction absente d'ici n'apparaît nulle part, sans entrée grisée ni écran « bientôt ».
 */
import { peut, type Droit, type Role } from './domaine/droits.ts';

export type Fonction =
	| 'tableau_controle'
	| 'operations'
	| 'banque'
	| 'pointage'
	| 'caisses'
	| 'cheques'
	| 'creances_dettes'
	| 'pieces'
	| 'factures'
	| 'immobilisations'
	| 'actions'
	| 'etats'
	| 'budget'
	| 'reglages'
	| 'journal'
	| 'aide';

const LIVREES: ReadonlySet<Fonction> = new Set<Fonction>([
	'tableau_controle',
	'operations',
	'banque',
	'pointage',
	'caisses',
	'cheques',
	'creances_dettes',
	'pieces',
	'factures',
	'immobilisations',
	'actions',
	'etats',
	'budget',
	'reglages',
	'journal',
	'aide'
]);

/** Sans bien ni Nature qui en suive, l'association n'a pas besoin de cet écran. */
export const fonctionsSuivies = (avecBiens: boolean): ReadonlySet<Fonction> =>
	avecBiens ? LIVREES : new Set([...LIVREES].filter((f) => f !== 'immobilisations'));

/** Rôles proposés à la création d'un Accès. Compteur·se au jalon 2, Lecteur·rice au jalon 3. */
const ROLES_LIVRES: readonly Role[] = ['tresorier', 'lecteur', 'compteur'];

export function fonctionLivree(fonction: Fonction, livrees = LIVREES): boolean {
	return livrees.has(fonction);
}

export function rolesLivres(): readonly Role[] {
	return ROLES_LIVRES;
}

export type NomIcone =
	| 'accueil'
	| 'operations'
	| 'banque'
	| 'pointage'
	| 'caisses'
	| 'cheques'
	| 'creances'
	| 'pieces'
	| 'photo'
	| 'factures'
	| 'immobilisations'
	| 'actions'
	| 'etats'
	| 'budget'
	| 'reglages'
	| 'journal'
	| 'aide';

export type Entree = {
	fonction: Fonction;
	libelle: string;
	/** Libellé court de `barre-mobile`. */
	libelleCourt?: string;
	href: string;
	/** Autre adresse de la même entrée : elle y reste marquée active. */
	aussi?: string;
	droit: Droit;
	icone: NomIcone;
};

export type GroupeNavigation = { titre: string; entrees: Entree[] };

const AU_QUOTIDIEN: Entree[] = [
	{
		fonction: 'tableau_controle',
		libelle: 'Tableau de contrôle',
		libelleCourt: 'Contrôle',
		href: '/',
		droit: 'consulter',
		icone: 'accueil'
	},
	{
		fonction: 'operations',
		libelle: 'Opérations',
		href: '/operations',
		droit: 'consulter',
		icone: 'operations'
	},
	{
		fonction: 'banque',
		libelle: 'Banque',
		href: '/banque',
		aussi: '/pointage',
		droit: 'consulter',
		icone: 'banque'
	},
	{
		fonction: 'caisses',
		libelle: 'Caisses',
		href: '/caisses',
		droit: 'consulter_suivi',
		icone: 'caisses'
	},
	{
		fonction: 'cheques',
		libelle: 'Chèques',
		href: '/cheques',
		droit: 'consulter_suivi',
		icone: 'cheques'
	}
];

/** Onglet de Banque, que la recherche globale atteint aussi par son nom. */
const POINTAGE: Entree = {
	fonction: 'pointage',
	libelle: 'Pointage',
	href: '/pointage',
	droit: 'saisir',
	icone: 'pointage'
};

const SUIVI: Entree[] = [
	{
		fonction: 'creances_dettes',
		libelle: 'Créances et Dettes',
		href: '/creances-dettes',
		droit: 'consulter_suivi',
		icone: 'creances'
	},
	{ fonction: 'pieces', libelle: 'Pièces', href: '/pieces', droit: 'consulter', icone: 'pieces' },
	{
		fonction: 'factures',
		libelle: 'Factures',
		href: '/factures',
		droit: 'saisir',
		icone: 'factures'
	},
	{
		fonction: 'immobilisations',
		libelle: 'Immobilisations',
		href: '/immobilisations',
		droit: 'consulter_suivi',
		icone: 'immobilisations'
	}
];

const RESULTATS: Entree[] = [
	{
		fonction: 'actions',
		libelle: 'Actions',
		href: '/actions',
		droit: 'consulter',
		icone: 'actions'
	},
	{ fonction: 'etats', libelle: 'États', href: '/etats', droit: 'consulter', icone: 'etats' },
	{ fonction: 'budget', libelle: 'Budget', href: '/budget', droit: 'saisir', icone: 'budget' }
];

const BAS_DE_BARRE: Entree[] = [
	{
		fonction: 'reglages',
		libelle: 'Réglages',
		href: '/reglages',
		droit: 'parametrer',
		icone: 'reglages'
	},
	{
		fonction: 'journal',
		libelle: 'Journal',
		href: '/journal',
		droit: 'consulter',
		icone: 'journal'
	},
	{ fonction: 'aide', libelle: 'Aide', href: '/aide', droit: 'etre_connecte', icone: 'aide' }
];

function visibles(entrees: Entree[], role: Role, livrees: ReadonlySet<Fonction>) {
	return entrees.filter((e) => livrees.has(e.fonction) && peut(role, e.droit));
}

export type Navigation = { groupes: GroupeNavigation[]; bas: Entree[] };

/** Entrées de `barre-mobile`, dans l'ordre d'EXPERIENCE.md. « Plus » mène au reste. */
const MOBILE_TRESORIER: Entree[] = [
	AU_QUOTIDIEN[0] as Entree,
	AU_QUOTIDIEN[1] as Entree,
	AU_QUOTIDIEN[3] as Entree,
	{
		fonction: 'pieces',
		libelle: 'Photo',
		href: '/pieces/photo',
		droit: 'saisir',
		icone: 'photo'
	}
];

const MOBILE_LECTEUR: Entree[] = [
	AU_QUOTIDIEN[0] as Entree,
	RESULTATS[0] as Entree,
	RESULTATS[1] as Entree,
	SUIVI[1] as Entree
];

export function entreesMobile(role: Role, livrees = LIVREES): Entree[] {
	return visibles(role === 'tresorier' ? MOBILE_TRESORIER : MOBILE_LECTEUR, role, livrees);
}

/** Écrans de la recherche globale : la navigation, et les onglets qu'on cherche par leur nom. */
export function entreesPalette(role: Role, livrees = LIVREES): Entree[] {
	const n = navigation(role, livrees);
	return [...n.groupes.flatMap((g) => g.entrees), ...visibles([POINTAGE], role, livrees), ...n.bas];
}

export function navigation(role: Role, livrees = LIVREES): Navigation {
	const groupes = [
		{ titre: 'Au quotidien', entrees: visibles(AU_QUOTIDIEN, role, livrees) },
		{ titre: 'Suivi', entrees: visibles(SUIVI, role, livrees) },
		{ titre: 'Résultats', entrees: visibles(RESULTATS, role, livrees) }
	].filter((g) => g.entrees.length > 0);
	return { groupes, bas: visibles(BAS_DE_BARRE, role, livrees) };
}
