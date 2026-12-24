/**
 * Numéros du plan de comptes (FR-44, N1, SCHEMA-DONNEES §10). L'outil propose, l'association décide :
 * rien ne s'enregistre sans être confirmé, et aucun écran de saisie ne les montre (FR-42).
 */
import type { Compte, Nature, TypeCompte } from './parametrage.ts';
import { echec, succes, type Resultat } from './resultat.ts';

/** Un numéro par sens. Une Nature mixte porte les deux, comme Buvette. */
export type Numeros = { depense: string | null; recette: string | null };

/** N1 : tirets et espaces s'acceptent à la saisie et se retirent. Vide : sans numéro. */
export function lireNumero(texte: string): Resultat<string | null> {
	const brut = texte.trim();
	if (brut === '') return succes(null);
	const numero = brut.replace(/[\s\p{Pd}]/gu, '');
	return /^[1-7][0-9]{1,7}$/.test(numero) ? succes(numero) : echec('numero_invalide');
}

/** Pour un écran de saisie : les numéros n'y vont pas, même cachés dans ses données (FR-42). */
export function sansNumero<
	T extends { numero?: unknown; numeroDepense?: unknown; numeroRecette?: unknown }
>(elements: readonly T[]): Omit<T, 'numero' | 'numeroDepense' | 'numeroRecette'>[] {
	return elements.map(({ numero: _n, numeroDepense: _d, numeroRecette: _r, ...reste }) => reste);
}

export type UsageNumero = 'resultat' | 'neutre' | 'compte';

/** Charges et produits en 6 et 7, le reste au-dessous : le résultat se relit ainsi sur la Balance. */
const CLASSES: Record<UsageNumero, { admises: RegExp; texte: string }> = {
	resultat: { admises: /^[67]/, texte: '6 ou 7' },
	neutre: { admises: /^[1-5]/, texte: '1 à 5' },
	compte: { admises: /^5/, texte: '5' }
};

export function controlerNumero(
	numero: string | null,
	usage: UsageNumero,
	champ: string
): Resultat<string | null> {
	const { admises, texte } = CLASSES[usage];
	return numero === null || admises.test(numero)
		? succes(numero)
		: echec('numero_hors_classe', { champ, classes: texte });
}

const sansAccent = (t: string) =>
	t
		.normalize('NFD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, ' ')
		.trim();

/** Autres tiers : une somme neutre se reçoit et se rend, quel que soit son nom. */
const TIERS = '467';

/**
 * Le premier motif reconnu l'emporte, au mot entier. Une ligne sans numéro arrête la recherche :
 * biens et emprunts ont leurs propres comptes, et un don versé n'est pas un don reçu.
 */
const PROPOSITIONS: readonly [RegExp, Numeros][] = [
	[/\binterets? (d |de l |des )?emprunts?\b/, { depense: '661', recette: null }],
	[
		/\b(investissement|emprunts?|reverse\w*|dons? (aux?|a)|subventions? (versee?s?|aux?))\b/,
		{ depense: null, recette: null }
	],
	[/^location de salle ou de materiel$/, { depense: null, recette: '7083' }],
	[/\blocations? recues?\b/, { depense: null, recette: '7083' }],
	[/\blocations? (de la |de |du |des )?(salles?|materiel)\b/, { depense: '613', recette: '7083' }],
	[/\blocations?\b/, { depense: '613', recette: null }],
	[/\bbuvettes?\b/, { depense: '607', recette: '707' }],
	[/\bachats? de marchandises?\b/, { depense: '607', recette: null }],
	[/\bpetits? equipements?\b/, { depense: '6063', recette: null }],
	[/\bfournitures?\b/, { depense: '6064', recette: null }],
	[/\bassurances?\b/, { depense: '616', recette: null }],
	[/\bcommunications?\b/, { depense: '623', recette: null }],
	[/\btransports?\b/, { depense: '624', recette: null }],
	[/\bfrais (bancaires?|de banque)\b/, { depense: '627', recette: null }],
	[/\b(billetteries?|prestations?)\b/, { depense: null, recette: '706' }],
	[/\bventes?\b/, { depense: null, recette: '707' }],
	[/\bsubventions?\b/, { depense: null, recette: '741' }],
	[/\bdons?\b/, { depense: null, recette: '7541' }],
	[/\bcotisations?\b/, { depense: null, recette: '756' }],
	[/\binterets?\b/, { depense: null, recette: '768' }]
];

const memeCompte = (numero: string): Numeros => ({ depense: numero, recette: numero });

/** Un four, une sono : matériel, à défaut d'un nom plus précis. */
const BIENS: readonly [RegExp, string][] = [
	[/\b(travaux|agencements?|amenagements?|installations?)\b/, '2181'],
	[/\b(informatiques?|ordinateurs?|imprimantes?|bureautique)\b/, '2183'],
	[/\b(mobiliers?|meubles?)\b/, '2184']
];

export function proposerNumeros(n: Pick<Nature, 'libelle' | 'neutre' | 'role'>): Numeros {
	const libelle = sansAccent(n.libelle);
	if (n.role === 'immobilisation') {
		return memeCompte(BIENS.find(([motif]) => motif.test(libelle))?.[1] ?? '2154');
	}
	if (n.role === 'subvention_investissement') return memeCompte('131');
	if (n.role === 'emprunt') return memeCompte('164');
	if (n.neutre) return memeCompte(TIERS);
	const trouve = PROPOSITIONS.find(([motif]) => motif.test(libelle));
	return trouve?.[1] ?? { depense: null, recette: null };
}

const NUMEROS_COMPTE: Record<TypeCompte, string> = {
	banque: '512',
	epargne: '5121',
	caisse: '53',
	cheques_a_remettre: '5112'
};

export const proposerNumeroCompte = (type: TypeCompte): string => NUMEROS_COMPTE[type];

export type NumeroPropose =
	| { type: 'nature'; id: number; libelle: string; numeros: Numeros }
	| { type: 'compte'; id: number; libelle: string; numero: string };

/**
 * Un seul numéro déjà choisi suffit à taire la proposition : l'association s'est prononcée. Un
 * élément désactivé se tait aussi : il se numérote dans sa fiche si la Balance en a besoin.
 */
export function numerosProposes(
	natures: readonly Pick<
		Nature,
		| 'id'
		| 'libelle'
		| 'neutre'
		| 'role'
		| 'codeSysteme'
		| 'actif'
		| 'numeroDepense'
		| 'numeroRecette'
	>[],
	comptes: readonly Pick<Compte, 'id' | 'libelle' | 'type' | 'actif' | 'numero'>[]
): NumeroPropose[] {
	return [
		...natures.flatMap((n): NumeroPropose[] => {
			if (!n.actif || n.codeSysteme !== null || n.numeroDepense || n.numeroRecette) return [];
			const numeros = proposerNumeros(n);
			return numeros.depense || numeros.recette
				? [{ type: 'nature', id: n.id, libelle: n.libelle, numeros }]
				: [];
		}),
		...comptes.flatMap((c): NumeroPropose[] =>
			c.numero || !c.actif
				? []
				: [{ type: 'compte', id: c.id, libelle: c.libelle, numero: proposerNumeroCompte(c.type) }]
		)
	];
}

/** Ce qu'une proposition affiche : confirmée, elle doit encore dire la même chose. */
export const signature = (p: NumeroPropose): string =>
	`${p.type}-${p.id}:${p.type === 'nature' ? `${p.numeros.depense ?? ''}/${p.numeros.recette ?? ''}` : p.numero}`;

/** Le sens que l'outil sait numéroter et que l'association a laissé vide, l'autre étant rempli. */
export function sensManquant(
	n: Pick<Nature, 'libelle' | 'neutre' | 'numeroDepense' | 'numeroRecette'>
): 'dépenses' | 'recettes' | null {
	if (n.neutre) return null;
	const p = proposerNumeros(n);
	if (n.numeroDepense && !n.numeroRecette && p.recette) return 'recettes';
	return n.numeroRecette && !n.numeroDepense && p.depense ? 'dépenses' : null;
}

export function decrireNumeros({ depense, recette }: Numeros): string {
	if (depense !== null && depense === recette) return depense;
	return [depense && `dépenses ${depense}`, recette && `recettes ${recette}`]
		.filter(Boolean)
		.join(', ');
}

/**
 * Numéro d'une Ligne, selon sa colonne. `null` : à numéroter. Une somme neutre se reçoit et se rend
 * sur le même compte. Un numéro d'une autre classe fausserait le résultat lu sur la Balance.
 */
export function numeroDe(
	n: Pick<Nature, 'neutre' | 'numeroDepense' | 'numeroRecette'>,
	colonne: 'depense' | 'recette'
): string | null {
	const [propre, autre] =
		colonne === 'depense' ? [n.numeroDepense, n.numeroRecette] : [n.numeroRecette, n.numeroDepense];
	const numero = propre ?? (n.neutre ? autre : null) ?? null;
	return controlerNumero(numero, n.neutre ? 'neutre' : 'resultat', '').ok ? numero : null;
}
