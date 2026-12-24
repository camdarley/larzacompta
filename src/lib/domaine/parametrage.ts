/** Identité de l'association, Comptes, Natures, Actions, Groupes (FR-1). */
import { normaliser } from './operations/suggestions.ts';
import { centimes, type Centimes } from './montant.ts';
import { echec, succes, type Resultat } from './resultat.ts';

export type Association = {
	nom: string;
	adresse: string;
	moisDebutExercice: number;
	mentionsFacture: string;
	etapeAssistant: number;
};

export const TYPES_COMPTE = ['banque', 'epargne', 'caisse', 'cheques_a_remettre'] as const;
export type TypeCompte = (typeof TYPES_COMPTE)[number];

export const LIBELLES_TYPE_COMPTE: Record<TypeCompte, string> = {
	banque: 'Banque',
	epargne: 'Épargne',
	caisse: 'Caisse',
	cheques_a_remettre: 'Chèques à remettre'
};

export type Compte = {
	id: number;
	libelle: string;
	type: TypeCompte;
	reserve: boolean;
	ordre: number;
	actif: boolean;
	/** Au plan de comptes (N1). `null` : à numéroter. Absent d'un paramétrage figé avant la 1.4.0. */
	numero?: string | null;
};

/** Rangé après tous les autres. Il naît seul, et l'epic 8 le fera vivre. */
export const COMPTE_CHEQUES = {
	libelle: 'Chèques à remettre',
	type: 'cheques_a_remettre',
	ordre: 1_000_000,
	numero: '5112'
} as const;

/** Comptes que l'association tient elle-même : ceux qu'on crée, range et choisit à la saisie. */
export const comptesTenus = <C extends Pick<Compte, 'type'>>(comptes: readonly C[]) =>
	comptes.filter((c) => c.type !== COMPTE_CHEQUES.type);

export type Groupe = { id: number; libelle: string; ordre: number };

export const CODES_SYSTEME = [
	'ecart_caisse',
	'ajustement',
	'recette_especes',
	'somme_a_rendre',
	'amortissement',
	'valeur_sortie',
	'reprise_subvention'
] as const;
export type CodeSysteme = (typeof CODES_SYSTEME)[number];

/** Ni désactivée, ni neutre, ni réservée à l'outil : elle compte au résultat et se choisit. */
export const natureCourante = (n: Pick<Nature, 'actif' | 'neutre' | 'codeSysteme'>) =>
	n.actif && !n.neutre && n.codeSysteme === null;

/** Ce que suit une Nature hors du résultat. Sans rôle : une somme reçue puis rendue. */
export const ROLES_NATURE = ['immobilisation', 'subvention_investissement', 'emprunt'] as const;
export type RoleNature = (typeof ROLES_NATURE)[number];

export type Nature = {
	id: number;
	libelle: string;
	groupeId: number;
	neutre: boolean;
	codeSysteme: CodeSysteme | null;
	actif: boolean;
	/** Un numéro par sens (N1), comme pour un Compte. */
	numeroDepense?: string | null;
	numeroRecette?: string | null;
	/** Sert à la saisie, jamais à un calcul : les états lisent le bien désigné par la Ligne. */
	role?: RoleNature | null;
};

export type Action = {
	id: number;
	libelle: string;
	groupeId: number;
	avecCaisse: boolean;
	actif: boolean;
	/** Sous-action : l'Action qui la contient (N2). Absent d'un paramétrage figé avant la 1.4.0. */
	parentId?: number | null;
};

/** La Ligne doit dire quel bien ou quelle subvention : seule la saisie d'une Opération le demande. */
export const designe = (n: Pick<Nature, 'role'>) =>
	n.role === 'immobilisation' || n.role === 'subvention_investissement';

/**
 * Déjà utilisée, une Nature ne change pas de rôle : ses Lignes ne désigneraient aucun bien. Une somme
 * neutre peut devenir un emprunt, et l'inverse : ses Lignes ne demandent rien de plus.
 */
export function controlerRole(
	avant: Pick<Nature, 'neutre' | 'role'>,
	apres: { neutre: boolean; role: RoleNature | null },
	utilisee: boolean
): Resultat<true> {
	const [de, vers] = [avant.role ?? null, apres.role];
	if (!utilisee || de === vers) return succes(true);
	const libre = avant.neutre && apres.neutre && !designe(avant) && !designe(apres);
	return libre ? succes(true) : echec('role_fige', { champ: 'role' });
}

type Rattachable = Pick<Action, 'id' | 'parentId'>;

/** L'Action et ses sous-actions, sur un seul niveau. */
export const familleDe = (actions: readonly Rattachable[], id: number): number[] => [
	id,
	...actions.filter((a) => a.parentId === id).map((a) => a.id)
];

/** Chaque Action suivie de ses sous-actions, dans l'ordre reçu. */
export function rangerActions<A extends Rattachable>(actions: readonly A[]): A[] {
	const connues = new Set(actions.map((a) => a.id));
	return actions
		.filter((a) => a.parentId == null || !connues.has(a.parentId))
		.flatMap((a) => [a, ...actions.filter((s) => s.parentId === a.id)]);
}

/** Le nom de son Action suivi d'autre chose : « Fêtes de quartier » ne dit pas « Fête ». */
function ditSonAction(libelle: string, parent: string): boolean {
	const suite = normaliser(libelle).slice(normaliser(parent).length);
	return normaliser(libelle).startsWith(normaliser(parent)) && !/^[\p{L}\p{N}]/u.test(suite);
}

type Nommee = Pick<Action, 'id' | 'libelle' | 'parentId'>;

/** L'Action d'une sous-action dont le nom ne la dit pas : « Matin » seul ne se reconnaît pas. */
export function actionADire(actions: readonly Nommee[], a: Nommee): string | null {
	const parent = actions.find((x) => x.id === a.parentId);
	return parent === undefined || ditSonAction(a.libelle, parent.libelle) ? null : parent.libelle;
}

/** Pour une liste déroulante : Actions suivies de leurs sous-actions, chacune sous un nom complet. */
export const listeActions = (actions: readonly Nommee[]): { id: number; libelle: string }[] =>
	rangerActions(actions).map((a) => {
		const parent = actionADire(actions, a);
		return { id: a.id, libelle: parent === null ? a.libelle : `${parent}, ${a.libelle}` };
	});

/** N2. L'Action choisie doit servir encore, sauf si la sous-action s'y trouvait déjà. */
export function controlerParent(
	actions: readonly Action[],
	parentId: number,
	id?: number
): Resultat<Action> {
	const parent = actions.find((a) => a.id === parentId);
	if (parent === undefined) return echec('element_introuvable', { champ: 'parentId' });
	const contient = id !== undefined && familleDe(actions, id).length > 1;
	if (parent.id === id || parent.parentId != null || contient) {
		return echec('sous_action_invalide', { champ: 'parentId' });
	}
	const dejaLa = actions.some((a) => a.id === id && a.parentId === parentId);
	return parent.actif || dejaLa
		? succes(parent)
		: echec('reference_inactive', { champ: 'parentId' });
}

export type Ancre = { compteId: number; exerciceId: number; solde: Centimes };

function memeLibelle(a: string, b: string) {
	return a.toLocaleLowerCase('fr') === b.toLocaleLowerCase('fr');
}

/** Unicité à la casse près, en plus de `COLLATE NOCASE`, qui ignore les accents majuscules. */
export function libelleDisponible(
	libelle: string,
	existants: readonly { id: number; libelle: string }[],
	sauf?: number
): Resultat<string> {
	const pris = existants.some((e) => e.id !== sauf && memeLibelle(e.libelle, libelle));
	return pris ? echec('libelle_deja_utilise', { champ: 'libelle' }) : succes(libelle);
}

/** Une Nature de l'outil ne se voit pas dans les Réglages : son nom pris a son propre message. */
export function libelleNatureDisponible(
	libelle: string,
	natures: readonly Pick<Nature, 'id' | 'libelle' | 'codeSysteme'>[],
	sauf?: number
): Resultat<string> {
	const reserve = natures.some((n) => n.codeSysteme !== null && memeLibelle(n.libelle, libelle));
	return reserve
		? echec('libelle_reserve', { champ: 'libelle' })
		: libelleDisponible(libelle, natures, sauf);
}

type Ordonnable = { id: number; ordre: number };

/** Échange un élément avec son voisin. Renvoie les ordres à écrire, sans doublon d'ordre. */
export function deplacer<T extends Ordonnable>(
	liste: readonly T[],
	id: number,
	sens: 'monter' | 'descendre'
): { id: number; ordre: number }[] {
	const triee = [...liste].sort((a, b) => a.ordre - b.ordre || a.id - b.id);
	const i = triee.findIndex((e) => e.id === id);
	const j = sens === 'monter' ? i - 1 : i + 1;
	const a = triee[i];
	const b = triee[j];
	if (a === undefined || b === undefined) return [];
	triee[i] = b;
	triee[j] = a;
	return triee.map((e, ordre) => ({ id: e.id, ordre: ordre + 1 }));
}

export function prochainOrdre(liste: readonly { ordre: number }[]): number {
	return liste.reduce((max, e) => Math.max(max, e.ordre), 0) + 1;
}

export function soldeAncre(solde: Centimes | null | undefined): Centimes {
	return solde ?? centimes(0);
}
