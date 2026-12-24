/**
 * Liste type proposée à l'installation (FR-1, AD-24). Générique : aucune donnée propre à une association.
 * Les Groupes par défaut sont ceux de FR-31.
 */
import { libelleDisponible, type CodeSysteme } from './parametrage.ts';

export const GROUPES_TYPE = [
	'Évènements',
	'Subventions',
	'Produits financiers',
	'Fonctionnement',
	'Communes',
	'Élémentaire',
	'Maternelle'
] as const;

export type GroupeType = (typeof GROUPES_TYPE)[number];

export const GROUPE_SYSTEME: GroupeType = 'Fonctionnement';
/** Groupe d'une Action créée à la volée. */
export const GROUPE_ACTIONS: GroupeType = 'Évènements';

/** Groupes proposés sans être cochés : ils ne parlent qu'à une partie des associations. */
const GROUPES_DECOCHES: readonly string[] = ['Communes', 'Élémentaire', 'Maternelle'];

/** Ses numéros ne se règlent pas : ils viennent avec elle, comme aux migrations 0008 et 0009. */
export type NatureSysteme = {
	code: CodeSysteme;
	libelle: string;
	neutre: boolean;
	numeroDepense: string | null;
	numeroRecette: string | null;
};

const numeros = (numeroDepense: string, numeroRecette = numeroDepense) => ({
	numeroDepense,
	numeroRecette
});

export const NATURES_SYSTEME: readonly NatureSysteme[] = [
	{ code: 'ecart_caisse', libelle: 'Écart de caisse', neutre: false, ...numeros('658', '758') },
	{ code: 'ajustement', libelle: 'Ajustement', neutre: false, ...numeros('658', '758') },
	// Sans numéro : une recette de caisse va au compte de sa Nature, pas à un compte des espèces.
	{
		code: 'recette_especes',
		libelle: 'Recette d’espèces',
		neutre: false,
		numeroDepense: null,
		numeroRecette: null
	},
	{ code: 'somme_a_rendre', libelle: 'Somme à rendre', neutre: true, ...numeros('467') }
];

/** Lignes calculées des biens durables : créées avec le premier bien, inutiles sans lui. */
export const NATURES_BIENS: readonly NatureSysteme[] = [
	{
		code: 'amortissement',
		libelle: 'Amortissement',
		neutre: false,
		numeroDepense: '6811',
		numeroRecette: null
	},
	{
		code: 'valeur_sortie',
		libelle: 'Valeur restante d’un bien sorti',
		neutre: false,
		numeroDepense: '652',
		numeroRecette: null
	},
	{
		code: 'reprise_subvention',
		libelle: 'Part de subvention d’investissement',
		neutre: false,
		numeroDepense: null,
		numeroRecette: '747'
	}
];

export type NatureType = { libelle: string; groupe: GroupeType };

export const NATURES_TYPE: readonly NatureType[] = [
	{ libelle: 'Achats de marchandises', groupe: 'Fonctionnement' },
	{ libelle: 'Assurance', groupe: 'Fonctionnement' },
	{ libelle: 'Billetterie', groupe: 'Évènements' },
	{ libelle: 'Buvette', groupe: 'Évènements' },
	{ libelle: 'Communication', groupe: 'Fonctionnement' },
	{ libelle: 'Cotisations', groupe: 'Fonctionnement' },
	{ libelle: 'Dons', groupe: 'Fonctionnement' },
	{ libelle: 'Frais bancaires', groupe: 'Fonctionnement' },
	{ libelle: 'Fournitures', groupe: 'Fonctionnement' },
	{ libelle: 'Intérêts', groupe: 'Produits financiers' },
	{ libelle: 'Location', groupe: 'Fonctionnement' },
	{ libelle: 'Location de salle ou de matériel', groupe: 'Fonctionnement' },
	{ libelle: 'Petit équipement', groupe: 'Fonctionnement' },
	{ libelle: 'Prestations', groupe: 'Évènements' },
	{ libelle: 'Subvention', groupe: 'Subventions' },
	{ libelle: 'Transport', groupe: 'Fonctionnement' },
	{ libelle: 'Ventes', groupe: 'Évènements' }
];

export type ActionType = { libelle: string; groupe: GroupeType; avecCaisse: boolean };

export const ACTIONS_TYPE: readonly ActionType[] = [
	{ libelle: 'Kermesse', groupe: 'Évènements', avecCaisse: true },
	{ libelle: 'Loto', groupe: 'Évènements', avecCaisse: true },
	{ libelle: 'Marché de Noël', groupe: 'Évènements', avecCaisse: true },
	{ libelle: 'Spectacle de fin d’année', groupe: 'Évènements', avecCaisse: false },
	{ libelle: 'Sortie scolaire', groupe: 'Élémentaire', avecCaisse: false },
	{ libelle: 'Sortie des petits', groupe: 'Maternelle', avecCaisse: false }
];

/** Rang d'un Groupe de la liste type dans une instance neuve. */
export const rangGroupe = (libelle: GroupeType) => GROUPES_TYPE.indexOf(libelle) + 1;

type Existant = { id: number; libelle: string };

/** `acquis` : déjà dans les listes de l'association. L'étape ajoute, elle ne retire jamais. */
export type Proposition = { libelle: string; coche: boolean; acquis: boolean };

/** Cases de l'étape Natures et Actions. Une fois la liste appliquée, plus rien n'est coché d'avance. */
export function proposerListeType(
	existants: {
		groupes: readonly (Existant & { porteOutil: boolean })[];
		natures: readonly Existant[];
		actions: readonly Existant[];
	},
	dejaAppliquee: boolean
): { groupes: Proposition[]; natures: Proposition[]; actions: Proposition[] } {
	const proposer = (libelle: string, liste: readonly Existant[], parDefaut: boolean) => {
		const acquis = !libelleDisponible(libelle, liste).ok;
		return { libelle, acquis, coche: acquis || (parDefaut && !dejaAppliquee) };
	};
	// Toujours présent, sous le nom que l'association lui a donné.
	const porteur = existants.groupes.find((g) => g.porteOutil)?.libelle ?? GROUPE_SYSTEME;
	return {
		groupes: GROUPES_TYPE.map((g) =>
			g === GROUPE_SYSTEME
				? { libelle: porteur, coche: true, acquis: true }
				: proposer(g, existants.groupes, !GROUPES_DECOCHES.includes(g))
		),
		natures: NATURES_TYPE.map((n) => proposer(n.libelle, existants.natures, true)),
		actions: ACTIONS_TYPE.map((a) => proposer(a.libelle, existants.actions, false))
	};
}
