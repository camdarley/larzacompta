/**
 * Budget (FR-29). Le prévu se saisit, le réalisé se lit dans le Compte de résultat : rien de plus
 * n'est stocké (AD-4). Tout est en centimes entiers, seul le pourcentage d'affichage arrondit.
 */
import {
	LIBELLE_COMMUN,
	type CompteDeResultat,
	type NoeudNature,
	type ParametrageEtats
} from '../etats/resultat.ts';
import { centimes, sommeCentimes, type Centimes } from '../montant.ts';

export type SensBudget = 'recette' | 'depense';
export type PositionBudget = { actionId: number | null; natureId: number; sens: SensBudget };
export type LigneBudget = PositionBudget & { montant: Centimes };
/** Rangée à l'écran : `null` tant qu'aucun montant n'est prévu. */
export type LignePrevue = PositionBudget & { montant: Centimes | null };

export type EcartBudget = {
	prevu: Centimes | null;
	realise: Centimes;
	difference: Centimes;
	pourcentage: number | null;
};

export type RangeeBudget = PositionBudget &
	EcartBudget & {
		cle: string;
		libelle: string;
		/** Dépense au-delà de son prévu : À regarder, jamais rouge. Sans prévu, rien à dépasser. */
		depassement: boolean;
		/** Longueur de la petite barre, de 0 à 100. */
		part: number;
	};

export type BlocBudget = EcartBudget & {
	cle: string;
	actionId: number | null;
	libelle: string;
	/** Pour nommer un champ : « Commun » ne dit pas de quelle Action. */
	nom: string;
	depassement: boolean;
	/** Vides si l'Action se découpe : ses Lignes propres sont alors dans « Commun » (FR-46). */
	rangees: RangeeBudget[];
	sousBlocs: BlocBudget[];
};

export type VueBudget = {
	blocs: BlocBudget[];
	totaux: { recettes: EcartBudget; depenses: EcartBudget; resultat: EcartBudget };
};

const SANS_ACTION = 'Sans Action';
const LIBELLE_INCONNU = 'Non rangé';
const CENT = 100;
const MOINS = '−';
const INSECABLE = ' ';

export const cleBloc = (actionId: number | null) => (actionId === null ? 's' : `a${actionId}`);

export const cleBudget = (p: PositionBudget) => `${cleBloc(p.actionId)}-n${p.natureId}-${p.sens}`;

export function ecartBudget(prevu: Centimes | null, realise: Centimes): EcartBudget {
	const difference = centimes(realise - (prevu ?? 0));
	const pourcentage =
		prevu === null || prevu === 0 ? null : Math.round((difference * CENT) / Math.abs(prevu));
	return { prevu, realise, difference, pourcentage };
}

export function formaterPourcentage(p: number): string {
	const valeur = `${Math.abs(p)}${INSECABLE}%`;
	if (p === 0) return valeur;
	return `${p > 0 ? '+' : MOINS}${INSECABLE}${valeur}`;
}

function lignesNature(actionId: number | null, n: NoeudNature): LigneBudget[] {
	const position = { actionId, natureId: n.natureId };
	return [
		...(n.recettes === 0 ? [] : [{ ...position, sens: 'recette' as const, montant: n.recettes }]),
		...(n.depenses === 0 ? [] : [{ ...position, sens: 'depense' as const, montant: n.depenses }])
	];
}

/** Réalisé par position, lu dans le Compte de résultat : rien d'autre n'en calcule un (AD-4). */
export function realiseDe(cr: Pick<CompteDeResultat, 'groupes'>): LigneBudget[] {
	return cr.groupes.flatMap((g) => [
		...g.actions
			.flatMap((a) => [a, ...a.sousActions])
			.flatMap((a) => a.natures.flatMap((n) => lignesNature(a.actionId, n))),
		...g.sansAction.flatMap((n) => lignesNature(null, n))
	]);
}

/**
 * Une somme nette négative, ou une Action retirée depuis, ne se prévoit pas (FR-29). Une édition
 * passée, désactivée, se prévoit sur son Action : le total ne se perd pas.
 */
export function lignesDepuisRealise(
	realise: readonly LigneBudget[],
	actifs: {
		actions: ReadonlySet<number>;
		natures: ReadonlySet<number>;
		parents?: ReadonlyMap<number, number>;
	}
): LigneBudget[] {
	const reprises = new Map<string, LigneBudget>();
	for (const l of realise) {
		const retiree = l.actionId !== null && !actifs.actions.has(l.actionId);
		const actionId = retiree
			? (actifs.parents?.get(l.actionId as number) ?? l.actionId)
			: l.actionId;
		const position = { ...l, actionId };
		const deja = reprises.get(cleBudget(position))?.montant ?? 0;
		reprises.set(cleBudget(position), { ...position, montant: centimes(deja + l.montant) });
	}
	return [...reprises.values()].filter(
		(l) =>
			l.montant > 0 &&
			actifs.natures.has(l.natureId) &&
			(l.actionId === null || actifs.actions.has(l.actionId))
	);
}

function partDe(prevu: Centimes | null, realise: Centimes): number {
	if (realise <= 0 || prevu === null) return 0;
	if (prevu === 0) return CENT;
	return Math.min(CENT, Math.round((realise * CENT) / prevu));
}

function rangee(
	p: PositionBudget,
	prevu: Centimes | null,
	realise: Centimes,
	libelle: string
): RangeeBudget {
	return {
		...p,
		...ecartBudget(prevu, realise),
		cle: cleBudget(p),
		libelle,
		depassement: p.sens === 'depense' && prevu !== null && realise > prevu,
		part: partDe(prevu, realise)
	};
}

const signe = (r: Pick<RangeeBudget, 'sens'>, montant: Centimes) =>
	centimes(r.sens === 'recette' ? montant : 0 - montant);

function somme(rangees: readonly RangeeBudget[], lire: (r: RangeeBudget) => Centimes) {
	return sommeCentimes(rangees.map(lire));
}

/** Résultat d'un ensemble : recettes moins dépenses. Vide si rien n'est prévu. */
function resultatDe(rangees: readonly RangeeBudget[]): EcartBudget {
	const prevues = rangees.filter((r) => r.prevu !== null);
	return ecartBudget(
		prevues.length === 0 ? null : somme(prevues, (r) => signe(r, r.prevu as Centimes)),
		somme(rangees, (r) => signe(r, r.realise))
	);
}

function colonne(rangees: readonly RangeeBudget[]): EcartBudget {
	const prevues = rangees.filter((r) => r.prevu !== null);
	return ecartBudget(
		prevues.length === 0 ? null : somme(prevues, (r) => r.prevu as Centimes),
		somme(rangees, (r) => r.realise)
	);
}

const ordreSens = (a: PositionBudget, b: PositionBudget) =>
	a.sens === b.sens ? 0 : a.sens === 'recette' ? -1 : 1;

export type EntreeVueBudget = {
	prevus: readonly LignePrevue[];
	realise: readonly LigneBudget[];
	parametrage: Pick<ParametrageEtats, 'groupes' | 'actions' | 'natures'>;
	/** Actions montrées même sans rangée, pour y ajouter une prévision. `null` : Sans Action. */
	vides?: readonly (number | null)[];
};

/** Prévu et réalisé réunis, Action puis Nature : un seul calcul pour l'écran et les exports. */
export function vueBudget(e: EntreeVueBudget): VueBudget {
	const { parametrage: p } = e;
	const positions = new Map<string, PositionBudget>();
	for (const l of [...e.prevus, ...e.realise]) {
		const { actionId, natureId, sens } = l;
		positions.set(cleBudget(l), { actionId, natureId, sens });
	}
	const prevus = new Map(e.prevus.map((l) => [cleBudget(l), l.montant]));
	const realises = new Map(e.realise.map((l) => [cleBudget(l), l.montant]));
	const libelleNature = (id: number) =>
		p.natures.find((n) => n.id === id)?.libelle ?? LIBELLE_INCONNU;

	const rangees = [...positions].map(([cle, position]) =>
		rangee(
			position,
			prevus.get(cle) ?? null,
			realises.get(cle) ?? centimes(0),
			libelleNature(position.natureId)
		)
	);
	const actionIds = new Set<number | null>([...(e.vides ?? []), ...rangees.map((r) => r.actionId)]);
	const fiche = (id: number | null) => p.actions.find((a) => a.id === id);
	const nomme = (id: number | null) =>
		id === null ? SANS_ACTION : (fiche(id)?.libelle ?? LIBELLE_INCONNU);
	const racine = (id: number | null) => fiche(fiche(id)?.parentId ?? null)?.id ?? id;
	const ordre = (id: number | null) =>
		id === null
			? Number.POSITIVE_INFINITY
			: (p.groupes.find((g) => g.id === fiche(id)?.groupeId)?.ordre ?? Number.MAX_SAFE_INTEGER);
	const seul = (actionId: number | null, cle = cleBloc(actionId)): BlocBudget => {
		const dela = rangees
			.filter((r) => r.actionId === actionId)
			.sort((a, b) => a.libelle.localeCompare(b.libelle, 'fr') || ordreSens(a, b));
		const libelle = nomme(actionId);
		return {
			...resultatDe(dela),
			cle,
			actionId,
			libelle,
			nom: libelle,
			depassement: dela.some((r) => r.depassement),
			rangees: dela,
			sousBlocs: []
		};
	};
	const parLibelle = (a: BlocBudget, b: BlocBudget) => a.libelle.localeCompare(b.libelle, 'fr');
	const blocs = [...Map.groupBy(actionIds, racine)]
		.map(([id, famille]): BlocBudget => {
			const sousActions = famille.filter((x) => x !== id);
			const bloc = seul(id);
			if (sousActions.length === 0) return bloc;
			const commun = {
				...seul(id, `${bloc.cle}-c`),
				libelle: LIBELLE_COMMUN,
				nom: `${bloc.libelle}, commun`
			};
			const sousBlocs = [
				...sousActions.map((x) => seul(x, `${bloc.cle}-a${x}`)).sort(parLibelle),
				...(famille.includes(id) ? [commun] : [])
			];
			return {
				...bloc,
				...resultatDe(sousBlocs.flatMap((b) => b.rangees)),
				depassement: sousBlocs.some((b) => b.depassement),
				rangees: [],
				sousBlocs
			};
		})
		.sort((a, b) => ordre(a.actionId) - ordre(b.actionId) || parLibelle(a, b));
	return {
		blocs,
		totaux: {
			recettes: colonne(rangees.filter((r) => r.sens === 'recette')),
			depenses: colonne(rangees.filter((r) => r.sens === 'depense')),
			resultat: resultatDe(rangees)
		}
	};
}
