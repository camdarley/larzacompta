/**
 * Compte de résultat, résultat par Action et équation de contrôle (SCHEMA-DONNEES §8, AD-4 à AD-6).
 * Une équation qui échoue renvoie une anomalie à afficher, jamais un chiffre silencieusement faux.
 */
import { resteDu } from '../creances/index.ts';
import { estNee } from '../creances/sommes.ts';
import { lignesCalculees } from '../biens/amortissement.ts';
import { ajouterJours, type DateCivile, type Instant } from '../dates.ts';
import type { Exercice } from '../exercices.ts';
import type { CreanceDetteJ, GrandJournal, LigneJ, OperationJ, PieceJ } from '../journal.ts';
import { centimes, sommeCentimes, type Centimes } from '../montant.ts';
import type { Action, Compte, Groupe, Nature } from '../parametrage.ts';
import { colonneDe, exerciceDuMouvement, groupeDe, soldeCompte, soldeDepart } from './soldes.ts';

/** Entrées du calcul : courantes, ou figées à la clôture (AD-5). Jamais un résultat. */
export type ParametrageEtats = {
	groupes: readonly Pick<Groupe, 'id' | 'libelle' | 'ordre'>[];
	natures: readonly (Pick<
		Nature,
		'id' | 'libelle' | 'groupeId' | 'neutre' | 'numeroDepense' | 'numeroRecette'
	> & {
		/** Range les Lignes calculées des biens. */
		codeSysteme?: Nature['codeSysteme'];
	})[];
	actions: readonly Pick<Action, 'id' | 'libelle' | 'groupeId' | 'parentId'>[];
	comptes: readonly Pick<Compte, 'id' | 'libelle' | 'type' | 'ordre' | 'actif' | 'numero'>[];
	/** Exercice clôturé : l'instant de sa clôture. Une annulation venue après ne le touche plus. */
	clotureLe?: Instant;
};

export type Totaux = { recettes: Centimes; depenses: Centimes; resultat: Centimes };

export type LigneEtat = {
	id: number;
	/** Nul : calculée par l'outil, pour un bien. */
	operationId: number | null;
	bienId?: number;
	date: DateCivile;
	libelle: string;
	montant: Centimes;
	estReduction: boolean;
	exerciceRattachementId: number;
	pieces: PieceJ[];
	/** Comptée ici, mais datée d'un Exercice précédent : « Payé en 2026-2027 ». */
	avance?: string;
};

export type NoeudNature = Totaux & { natureId: number; libelle: string; lignes: LigneEtat[] };
type NoeudSousAction = Totaux & { actionId: number; libelle: string; natures: NoeudNature[] };
/** Ses totaux comprennent ceux de ses sous-actions. `natures` : ses Lignes propres, « Commun ». */
export type NoeudAction = NoeudSousAction & { sousActions: NoeudSousAction[] };
/** Groupe d'un état : les Actions, puis les Lignes sans Action rangées par Nature. */
export type NoeudGroupe = Totaux & {
	groupeId: number;
	libelle: string;
	actions: NoeudAction[];
	sansAction: NoeudNature[];
};

export type BlocAnterieur = Totaux & { groupes: NoeudGroupe[] };

export type Anomalie =
	| { code: 'anomalie_equation'; details: { difference: Centimes } }
	| { code: 'anomalie_groupe'; details: { lignes: number } }
	| { code: 'anomalie_actions'; details: { difference: Centimes } }
	| { code: 'anomalie_balance'; details: { operations: number } };

export type CompteDeResultat = Totaux & {
	exerciceId: number;
	groupes: NoeudGroupe[];
	/** Lignes rattachées à un Exercice antérieur : hors résultat, jamais mêlées au bloc courant. */
	anterieurs: BlocAnterieur;
	/** Payées ou reçues d'avance : hors résultat ici, elles comptent dans l'Exercice visé. */
	suivants: BlocAnterieur;
	/** Natures neutres de l'Exercice : hors des deux blocs, reprises par l'explication. */
	neutres: Centimes;
	anomalies: Anomalie[];
};

export type ResultatParAction = Totaux & {
	exerciceId: number;
	groupes: NoeudGroupe[];
	sansAction: NoeudNature[];
	sansActionTotaux: Totaux;
	anterieurs: BlocAnterieur;
	suivants: BlocAnterieur;
	anomalies: Anomalie[];
};

/** Groupe et Nature de repli : une Ligne orpheline reste visible et compte, avec son anomalie. */
const INCONNU = -1;
const LIBELLE_INCONNU = 'Non rangé';

/** Lignes propres d'une Action qui a des sous-actions. `null` : tout est dans les sous-actions. */
export const LIBELLE_COMMUN = 'Commun';
export const communDe = (a: Pick<NoeudAction, 'natures'>): Totaux | null =>
	a.natures.length === 0 ? null : additionner(a.natures);

export function totauxDe(lignes: readonly Pick<LigneJ, 'montant' | 'estReduction'>[]): Totaux {
	const dans = (colonne: 'recette' | 'depense') =>
		sommeCentimes(lignes.filter((l) => colonneDe(l) === colonne).map((l) => l.montant));
	const recettes = dans('recette');
	const depenses = centimes(0 - dans('depense'));
	return { recettes, depenses, resultat: centimes(recettes - depenses) };
}

export function additionner(noeuds: readonly Totaux[]): Totaux {
	const somme = (cle: keyof Totaux) => sommeCentimes(noeuds.map((n) => n[cle]));
	return { recettes: somme('recettes'), depenses: somme('depenses'), resultat: somme('resultat') };
}

const parLibelle = (a: { libelle: string }, b: { libelle: string }) =>
	a.libelle.localeCompare(b.libelle, 'fr');

function grouper<T, K>(elements: readonly T[], cle: (x: T) => K): Map<K, T[]> {
	const paquets = new Map<K, T[]>();
	for (const x of elements) paquets.set(cle(x), [...(paquets.get(cle(x)) ?? []), x]);
	return paquets;
}

type LigneRangee = LigneEtat & { natureId: number; actionId: number | null };

function noeudsNature(lignes: readonly LigneRangee[], p: ParametrageEtats): NoeudNature[] {
	return [...grouper(lignes, (l) => l.natureId)]
		.map(([natureId, dela]) => ({
			natureId,
			libelle: p.natures.find((n) => n.id === natureId)?.libelle ?? LIBELLE_INCONNU,
			...totauxDe(dela),
			lignes: [...dela].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
		}))
		.sort(parLibelle);
}

function noeudGroupe(
	groupeId: number,
	libelle: string,
	lignes: readonly LigneRangee[],
	p: ParametrageEtats
): NoeudGroupe {
	const avecAction = lignes.filter((l) => l.actionId !== null);
	const seule = (actionId: number, dela: readonly LigneRangee[]) => ({
		actionId,
		libelle: p.actions.find((a) => a.id === actionId)?.libelle ?? LIBELLE_INCONNU,
		...totauxDe(dela),
		natures: noeudsNature(dela, p)
	});
	const racine = (id: number) => {
		const parentId = p.actions.find((a) => a.id === id)?.parentId ?? id;
		return p.actions.some((a) => a.id === parentId) ? parentId : id;
	};
	const actions = [...grouper(avecAction, (l) => racine(l.actionId as number))]
		.map(([actionId, dela]): NoeudAction => {
			const parSousAction = grouper(
				dela.filter((l) => l.actionId !== actionId),
				(l) => l.actionId as number
			);
			return {
				...seule(
					actionId,
					dela.filter((l) => l.actionId === actionId)
				),
				...totauxDe(dela),
				sousActions: [...parSousAction].map(([id, siennes]) => seule(id, siennes)).sort(parLibelle)
			};
		})
		.sort(parLibelle);
	const sansAction = noeudsNature(
		lignes.filter((l) => l.actionId === null),
		p
	);
	return { groupeId, libelle, ...totauxDe(lignes), actions, sansAction };
}

function vueLigne(l: LigneJ, op: OperationJ): LigneRangee {
	return {
		id: l.id,
		operationId: op.id,
		date: op.date,
		libelle: op.libelle,
		montant: l.montant,
		estReduction: l.estReduction,
		exerciceRattachementId: l.exerciceRattachementId,
		pieces: op.pieces,
		natureId: l.natureId,
		actionId: l.actionId
	};
}

/** Tous les Groupes, dans leur ordre : d'une année à l'autre, le document garde sa forme (FR-33). */
function arbre(
	lignes: readonly LigneRangee[],
	p: ParametrageEtats,
	tous: boolean
): { groupes: NoeudGroupe[]; orphelines: number } {
	const parGroupe = grouper(lignes, (l) => groupeDe(l, p) ?? INCONNU);
	const connus = new Set(p.groupes.map((g) => g.id));
	const orphelines = [...parGroupe].filter(([id]) => !connus.has(id)).flatMap(([, dela]) => dela);
	const groupes = [...p.groupes]
		.sort((a, b) => a.ordre - b.ordre || a.id - b.id)
		.filter((g) => tous || parGroupe.has(g.id))
		.map((g) => noeudGroupe(g.id, g.libelle, parGroupe.get(g.id) ?? [], p));
	if (orphelines.length > 0) groupes.push(noeudGroupe(INCONNU, LIBELLE_INCONNU, orphelines, p));
	return { groupes, orphelines: orphelines.length };
}

/** Une Ligne par bien et par sorte : leur identifiant négatif ne croise aucune vraie Ligne. */
function calculees(j: JournalEtat, e: Exercice, p: ParametrageEtats): LigneRangee[] {
	return lignesCalculees(j, e).map((l, i) => ({
		id: -(i + 1),
		operationId: null,
		bienId: l.bienId,
		date: l.date,
		libelle: l.libelle,
		montant: l.montant,
		estReduction: l.estReduction,
		exerciceRattachementId: e.id,
		pieces: [],
		natureId: p.natures.find((n) => n.codeSysteme === l.genre)?.id ?? INCONNU,
		actionId: l.actionId
	}));
}

/** L'argent n'a pas toujours bougé : une facture reçue d'avance peut rester à régler. */
function motAvance(l: LigneRangee, op: OperationJ, de: Exercice): LigneRangee {
	const mouvement = sommeCentimes(op.cotes.map((c) => c.montant)) || l.montant;
	const paye = mouvement < 0 ? 'Payé' : 'Reçu';
	return { ...l, avance: `${op.cotes.length > 0 ? paye : 'Daté'} en ${de.libelle}` };
}

/**
 * Lignes dont `exerciceDuMouvement` est `e`, Natures neutres à part. `avances` : celles d'un Exercice
 * précédent rattachées à `e`, qui ne comptent que là.
 */
function lignesDe(j: JournalEtat, e: Exercice, p: ParametrageEtats) {
	const neutres = new Set(p.natures.filter((n) => n.neutre).map((n) => n.id));
	const toutes = j.operations
		.filter((op) => exerciceDuMouvement(j, op)?.id === e.id)
		.flatMap((op) => op.lignes.map((l) => vueLigne(l, op)));
	const avances = j.operations.flatMap((op) => {
		const de = op.lignes.some((l) => l.exerciceRattachementId === e.id)
			? exerciceDuMouvement(j, op)
			: undefined;
		if (de === undefined || de.anneeDebut >= e.anneeDebut) return [];
		return op.lignes
			.filter((l) => l.exerciceRattachementId === e.id && !neutres.has(l.natureId))
			.map((l) => motAvance(vueLigne(l, op), op, de));
	});
	const apres = new Set(j.exercices.filter((x) => x.anneeDebut > e.anneeDebut).map((x) => x.id));
	const hors = toutes.filter((l) => !neutres.has(l.natureId) && l.exerciceRattachementId !== e.id);
	return {
		avances,
		calculees: calculees(j, e, p),
		neutres: toutes.filter((l) => neutres.has(l.natureId)),
		courantes: toutes.filter((l) => !neutres.has(l.natureId) && l.exerciceRattachementId === e.id),
		anterieures: hors.filter((l) => !apres.has(l.exerciceRattachementId)),
		suivantes: hors.filter((l) => apres.has(l.exerciceRattachementId))
	};
}

type JournalEtat = Pick<GrandJournal, 'operations' | 'exercices' | 'biens' | 'subventions'>;

export function compteDeResultat(
	j: JournalEtat,
	e: Exercice,
	p: ParametrageEtats
): CompteDeResultat {
	const { neutres, courantes, avances, calculees, anterieures, suivantes } = lignesDe(j, e, p);
	const comptees = [...avances, ...courantes, ...calculees];
	const courant = arbre(comptees, p, true);
	const anterieur = arbre(anterieures, p, false);
	const suivant = arbre(suivantes, p, false);
	const orphelines = courant.orphelines + anterieur.orphelines + suivant.orphelines;
	return {
		exerciceId: e.id,
		...totauxDe(comptees),
		groupes: courant.groupes,
		anterieurs: { ...totauxDe(anterieures), groupes: anterieur.groupes },
		suivants: { ...totauxDe(suivantes), groupes: suivant.groupes },
		neutres: sommeCentimes(neutres.map((l) => l.montant)),
		anomalies: orphelines > 0 ? [{ code: 'anomalie_groupe', details: { lignes: orphelines } }] : []
	};
}

/** FR-30 : somme des Actions et des Lignes sans Action = résultat de l'Exercice. */
export function resultatParAction(
	j: JournalEtat,
	e: Exercice,
	p: ParametrageEtats
): ResultatParAction {
	const cr = compteDeResultat(j, e, p);
	const groupes = cr.groupes
		.filter((g) => g.actions.length > 0)
		.map((g) => ({ ...g, ...additionner(g.actions), sansAction: [] }));
	const sansAction = cr.groupes.flatMap((g) => g.sansAction).sort(parLibelle);
	const sansActionTotaux = additionner(sansAction);
	const total = additionner([...groupes, sansActionTotaux]);
	const difference = centimes(total.resultat - cr.resultat);
	return {
		exerciceId: e.id,
		...total,
		groupes,
		sansAction,
		sansActionTotaux,
		anterieurs: cr.anterieurs,
		suivants: cr.suivants,
		anomalies: [
			...cr.anomalies,
			...(difference === 0
				? []
				: ([{ code: 'anomalie_actions', details: { difference } }] satisfies Anomalie[]))
		]
	};
}

/** Une seule Action, ou sous-action, de son Groupe à ses Lignes. `null` si elle n'a rien sur cet Exercice. */
export function detailAction(r: ResultatParAction, actionId: number): NoeudAction | null {
	const actions = r.groupes.flatMap((g) => g.actions);
	const sousAction = actions.flatMap((a) => a.sousActions).find((a) => a.actionId === actionId);
	return (
		actions.find((a) => a.actionId === actionId) ??
		(sousAction ? { ...sousAction, sousActions: [] } : null)
	);
}

/** Un Mouvement interne est en transit quand ses deux dates tombent dans deux Exercices. */
function transitDe(j: JournalEtat, e: Exercice): Centimes {
	const dans = (d: DateCivile) => d >= (e.debut as DateCivile) && d <= (e.fin as DateCivile);
	return sommeCentimes(
		j.operations
			.filter((op) => op.genre === 'interne')
			.filter((op) => op.cotes.some((c) => dans(c.date)) && !op.cotes.every((c) => dans(c.date)))
			.flatMap((op) => op.cotes.filter((c) => dans(c.date)).map((c) => c.montant))
	);
}

export type Explication = {
	resultat: Centimes;
	/** Comptées ici, mais payées dans un Exercice précédent : la trésorerie ne les voit pas. */
	avances: Centimes;
	/** Part des biens et de leurs subventions : aucun argent n'a bougé cette année-là. */
	calculees: Centimes;
	anterieures: Centimes;
	suivantes: Centimes;
	neutres: Centimes;
	transit: Centimes;
	/** Sommes nées dans l'outil : ce que l'Exercice a compté sans que l'argent ait bougé. */
	hausseCreances: Centimes;
	hausseDettes: Centimes;
	/** Somme signée des termes, à comparer à la variation lue sur les Comptes. */
	attendu: Centimes;
	variation: Centimes;
	difference: Centimes;
};

type JournalTresorerie = JournalEtat & Pick<GrandJournal, 'ancres' | 'comptes' | 'creancesDettes'>;

/** Soldes réellement portés par les Comptes : un écart avec les Lignes devient visible. */
function variationDe(j: JournalTresorerie, e: Exercice): Centimes {
	const fin = e.fin as DateCivile;
	return sommeCentimes(
		j.comptes.map((c) => centimes(soldeCompte(j, c.id, fin) - soldeDepart(j, c.id, e)))
	);
}

/** Hausse, sur l'Exercice, du reste dû des sommes nées dans l'outil. */
function hausseDe(j: JournalTresorerie, e: Exercice, sens: CreanceDetteJ['sens']): Centimes {
	const nees = j.creancesDettes.filter((c) => c.sens === sens && estNee(c));
	// Lues à chaque état : seules les Opérations liées à ces sommes sont parcourues.
	const liees = new Set(
		nees.flatMap((c) => [c.operationId, ...c.reglements.map((r) => r.operationId)])
	);
	const operations = j.operations.filter((o) => liees.has(o.id));
	const reste = (d: DateCivile) =>
		sommeCentimes(nees.filter((c) => c.date <= d).map((c) => resteDu(c, { operations }, d)));
	const veille = ajouterJours(e.debut as DateCivile, -1);
	return centimes(reste(e.fin as DateCivile) - reste(veille));
}

/** Équation de contrôle du §8, vérifiée à chaque état. */
export function equationDeControle(
	j: JournalTresorerie,
	e: Exercice,
	p: ParametrageEtats
): Explication {
	const { neutres, courantes, avances, calculees, anterieures, suivantes } = lignesDe(j, e, p);
	const somme = (l: readonly { montant: Centimes }[]) => sommeCentimes(l.map((x) => x.montant));
	const termes = {
		resultat: somme([...courantes, ...avances, ...calculees]),
		avances: centimes(0 - somme(avances)),
		calculees: centimes(0 - somme(calculees)),
		anterieures: somme(anterieures),
		suivantes: somme(suivantes),
		neutres: somme(neutres),
		transit: transitDe(j, e)
	};
	const hausseCreances = hausseDe(j, e, 'creance');
	const hausseDettes = hausseDe(j, e, 'dette');
	const attendu = centimes(sommeCentimes(Object.values(termes)) - hausseCreances + hausseDettes);
	const variation = variationDe(j, e);
	return {
		...termes,
		hausseCreances,
		hausseDettes,
		attendu,
		variation,
		difference: centimes(variation - attendu)
	};
}

export function anomaliesEquation(explication: Explication): Anomalie[] {
	return explication.difference === 0
		? []
		: [{ code: 'anomalie_equation', details: { difference: explication.difference } }];
}
