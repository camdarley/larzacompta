/**
 * Comparaison du Compte de résultat entre Exercices (FR-34). Une Action n'existe qu'une fois,
 * d'une année à l'autre : son identité suffit, même renommée. Chaque Exercice garde son calcul,
 * avec son paramétrage figé s'il est clôturé (AD-5). Ici, on ne fait que rapprocher.
 */
import type { Exercice } from '../exercices.ts';
import { centimes } from '../montant.ts';
import { noeudNature, type Noeud, type TypeRangee } from './arbre.ts';
import {
	additionner,
	LIBELLE_COMMUN,
	type CompteDeResultat,
	type NoeudAction,
	type NoeudGroupe,
	type NoeudNature,
	type ParametrageEtats
} from './resultat.ts';

export type ColonneComparee = { exerciceId: number; libelle: string };

export type Comparaison = {
	colonnes: ColonneComparee[];
	noeuds: Noeud[];
	/** Dernière rangée : le résultat de chaque Exercice. */
	total: Noeud;
};

/** Ce qu'une année a réellement porté : un Groupe sans Ligne en est absent. */
type Annee = {
	groupes: Map<number, NoeudGroupe>;
	/** Actions et sous-actions côte à côte, chacune avec ses seules Lignes propres. */
	actions: Map<number, { groupeId: number; parentId: number | null; noeud: Propre }>;
	natures: Map<number, { groupeId: number; noeud: NoeudNature }>;
};

type Propre = Pick<NoeudAction, 'libelle' | 'natures'>;

function indexer(cr: CompteDeResultat): Annee {
	const annee: Annee = { groupes: new Map(), actions: new Map(), natures: new Map() };
	for (const g of cr.groupes) {
		if (g.actions.length + g.sansAction.length === 0) continue;
		const { groupeId } = g;
		annee.groupes.set(groupeId, g);
		for (const a of g.actions) {
			annee.actions.set(a.actionId, { groupeId, parentId: null, noeud: a });
			for (const s of a.sousActions) {
				annee.actions.set(s.actionId, { groupeId, parentId: a.actionId, noeud: s });
			}
		}
		for (const n of g.sansAction) annee.natures.set(n.natureId, { groupeId, noeud: n });
	}
	return annee;
}

const vide = (cle: string, type: TypeRangee, libelle: string): Noeud => ({
	cle,
	type,
	libelle,
	recettes: centimes(0),
	depenses: centimes(0),
	resultat: centimes(0),
	absent: true,
	enfants: []
});

const parLibelle = (a: Noeud, b: Noeud) => a.libelle.localeCompare(b.libelle, 'fr');

const unionDe = <T>(listes: readonly (readonly T[])[]) => [...new Set(listes.flat())];

/** Une même Nature, au même endroit, d'une année à l'autre. */
function nature(
	id: number,
	parent: string,
	ici: NoeudNature | undefined,
	lues: readonly (NoeudNature | undefined)[]
): Noeud {
	const base = ici
		? noeudNature(ici, parent)
		: vide(`${parent}-n${id}`, 'nature', lues.find((n) => n !== undefined)?.libelle as string);
	return { ...base, comparaisons: lues.map((n) => n?.resultat ?? null) };
}

/** Une rangée et ses Natures : une sous-action, « Commun », ou une Action qui ne se découpe pas. */
function rangeeNatures(
	tete: Pick<Noeud, 'cle' | 'type' | 'libelle' | 'actionId'>,
	ici: Propre | undefined,
	compares: readonly (Propre | undefined)[]
): Noeud {
	const ids = unionDe([ici, ...compares].map((a) => a?.natures.map((n) => n.natureId) ?? []));
	const lire = (a: Propre | undefined, id: number) => a?.natures.find((n) => n.natureId === id);
	const enfants = ids
		.map((id) =>
			nature(
				id,
				tete.cle,
				lire(ici, id),
				compares.map((a) => lire(a, id))
			)
		)
		.sort(parLibelle);
	return totaliser(
		tete,
		ici ? [ici] : [],
		compares.map((a) => (a ? [a] : [])),
		enfants
	);
}

/** Sans aucune Ligne cette année-là, un montant reste vide, jamais à zéro. */
function totaliser(
	tete: Pick<Noeud, 'cle' | 'type' | 'libelle' | 'actionId'>,
	ici: readonly Propre[],
	compares: readonly (readonly Propre[])[],
	enfants: Noeud[]
): Noeud {
	const natures = (parts: readonly Propre[]) => parts.flatMap((a) => a.natures);
	const courantes = natures(ici);
	return {
		...vide(tete.cle, tete.type, tete.libelle),
		...tete,
		...(courantes.length > 0 ? { ...additionner(courantes), absent: false } : {}),
		comparaisons: compares.map((parts) => {
			const lues = natures(parts);
			return lues.length === 0 ? null : additionner(lues).resultat;
		}),
		enfants
	};
}

/**
 * Une édition se range sous l'Action qui la contient dans l'Exercice regardé, même si elle était
 * une Action à part entière une autre année : l'Action se compare alors en entier (FR-46).
 */
function rattachements(
	toutes: readonly Annee[],
	actions: ParametrageEtats['actions']
): (id: number) => number {
	const parents = new Map(actions.map((a) => [a.id, a.parentId ?? null]));
	for (const annee of toutes) {
		for (const [id, { parentId }] of annee.actions) {
			if (!parents.has(id)) parents.set(id, parentId);
		}
	}
	return (id) => {
		const parent = parents.get(id) ?? id;
		return parents.get(parent) ?? parent;
	};
}

function action(
	id: number,
	famille: readonly number[],
	ici: Annee,
	annees: readonly Annee[],
	noms: ReadonlyMap<number, string>
): Noeud {
	const lire = (a: Annee, x: number) => a.actions.get(x)?.noeud;
	/** Dernier nom porté par des Lignes, sinon celui d'une Action qui n'a que ses sous-actions. */
	const nom = (x: number) =>
		[ici, ...annees].map((a) => lire(a, x)?.libelle).find((l) => l !== undefined) ??
		(noms.get(x) as string);
	const tete = { cle: `a${id}`, type: 'action' as const, libelle: nom(id), actionId: id };
	const sousActions = famille.filter((x) => x !== id);
	const propres = (x: number) => annees.map((a) => lire(a, x));
	if (sousActions.length === 0) return rangeeNatures(tete, lire(ici, id), propres(id));

	const enfants = sousActions
		.map((x) =>
			rangeeNatures(
				{ cle: `a${id}-a${x}`, type: 'sous-action', libelle: nom(x), actionId: x },
				lire(ici, x),
				propres(x)
			)
		)
		.sort(parLibelle);
	const commun = rangeeNatures(
		{ cle: `a${id}-c`, type: 'sous-action', libelle: LIBELLE_COMMUN },
		lire(ici, id),
		propres(id)
	);
	const siennes = (a: Annee) => famille.flatMap((x) => lire(a, x) ?? []);
	return totaliser(tete, siennes(ici), annees.map(siennes), [
		...enfants,
		...(commun.enfants.length > 0 ? [commun] : [])
	]);
}

/** Une place par identité : l'Exercice regardé d'abord, puis le plus récent qui la connaît. */
function placer<T>(
	annees: readonly Annee[],
	lire: (a: Annee) => Map<number, T & { groupeId: number }>
): Map<number, number> {
	const place = new Map<number, number>();
	for (const a of annees) {
		for (const [id, { groupeId }] of lire(a)) {
			if (!place.has(id)) place.set(id, groupeId);
		}
	}
	return place;
}

const idsDans = (place: ReadonlyMap<number, number>, groupeId: number) =>
	[...place].filter(([, g]) => g === groupeId).map(([id]) => id);

export function comparerResultats(
	courant: CompteDeResultat,
	compares: readonly { exercice: Pick<Exercice, 'id' | 'libelle'>; resultat: CompteDeResultat }[],
	/** Actions de l'Exercice regardé : elles disent qui contient qui. */
	actions: ParametrageEtats['actions'] = []
): Comparaison {
	const ici = indexer(courant);
	const annees = compares.map((c) => indexer(c.resultat));
	const toutes = [ici, ...annees];
	const racine = rattachements(toutes, actions);
	const familles = Map.groupBy(unionDe(toutes.map((a) => [...a.actions.keys()])), racine);
	const placeActions = placer(toutes, (a) => a.actions);
	const noms = new Map(actions.map((a) => [a.id, a.libelle]));
	const natures = placer(toutes, (a) => a.natures);
	const groupes = unionDe([
		courant.groupes.map((g) => g.groupeId),
		...compares.map((c) => c.resultat.groupes.map((g) => g.groupeId))
	]).filter((id) => toutes.some((a) => a.groupes.has(id)));

	/**
	 * Là où l'Exercice regardé la range, puis là où elle était elle-même. Le Groupe d'une édition ne
	 * décide que si l'Action n'a jamais eu ses propres Lignes.
	 */
	const groupeDe = (id: number): number | undefined => {
		const famille = familles.get(id) ?? [];
		const presente = famille.find((x) => ici.actions.has(x));
		if (presente !== undefined) return placeActions.get(presente);
		const range = actions.find((a) => a.id === id)?.groupeId;
		if (range !== undefined && famille.length > 1 && groupes.includes(range)) return range;
		return placeActions.get(id) ?? placeActions.get(famille[0] as number);
	};

	const noeuds = groupes.map((id): Noeud => {
		const moi = ici.groupes.get(id);
		const lus = annees.map((a) => a.groupes.get(id));
		const cle = `g${id}`;
		const libelle = (moi ?? lus.find((g) => g !== undefined))?.libelle as string;
		const enfantsActions = [...familles]
			.filter(([a]) => groupeDe(a) === id)
			.map(([a, famille]) => action(a, famille, ici, annees, noms))
			.sort(parLibelle);
		const enfantsNatures = idsDans(natures, id)
			.map((n) =>
				nature(
					n,
					cle,
					ici.natures.get(n)?.noeud,
					annees.map((a) => a.natures.get(n)?.noeud)
				)
			)
			.sort(parLibelle);
		const totaux = moi
			? { recettes: moi.recettes, depenses: moi.depenses, resultat: moi.resultat }
			: { recettes: centimes(0), depenses: centimes(0), resultat: centimes(0), absent: true };
		return {
			cle,
			type: 'groupe',
			libelle,
			...totaux,
			comparaisons: lus.map((g) => g?.resultat ?? null),
			enfants: [...enfantsActions, ...enfantsNatures]
		};
	});

	return {
		colonnes: compares.map((c) => ({ exerciceId: c.exercice.id, libelle: c.exercice.libelle })),
		noeuds,
		total: {
			cle: 'total',
			type: 'section',
			libelle: 'Résultat de l’Exercice',
			recettes: courant.recettes,
			depenses: courant.depenses,
			resultat: courant.resultat,
			comparaisons: compares.map((c) => c.resultat.resultat),
			enfants: []
		}
	};
}

/** Exercices proposés par « Comparer à » : tenus, sans celui regardé, le plus récent d'abord. */
export function exercicesComparables(exercices: readonly Exercice[], e: Exercice): Exercice[] {
	return exercices
		.filter((x) => x.statut !== 'repere' && x.id !== e.id)
		.sort((a, b) => b.anneeDebut - a.anneeDebut);
}

/** `?comparer=2025-2026,2024-2025` : ce que l'URL demande, sans rien d'inconnu. */
export function exercicesCompares(
	exercices: readonly Exercice[],
	e: Exercice,
	valeur: string | null
): Exercice[] {
	const demandes = new Set((valeur ?? '').split(','));
	return exercicesComparables(exercices, e).filter((x) => demandes.has(x.libelle));
}

/** Valeur de `?comparer=` une fois `libelle` coché ou décoché. `null` : plus rien à comparer. */
export function basculerComparaison(
	choisis: readonly Pick<Exercice, 'libelle'>[],
	libelle: string
): string | null {
	const libelles = choisis.map((c) => c.libelle);
	const suite = libelles.includes(libelle)
		? libelles.filter((l) => l !== libelle)
		: [...libelles, libelle];
	return suite.length === 0 ? null : suite.join(',');
}
