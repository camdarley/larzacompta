/**
 * Projection comptable (AD-25) : chaque Opération traduite en mouvements sur des comptes numérotés.
 * Rien n'est stocké, et rien d'autre ne nourrit la Balance ni le Bilan.
 *
 * Un montant positif est un débit, un négatif un crédit. O1 donne l'égalité de chaque Opération :
 * Côtés = Lignes + ce qu'elle règle − ce qu'elle fait naître.
 */
import { resteDu } from '../creances/index.ts';
import { estARendre, estNee, signer } from '../creances/sommes.ts';
import { lignesCalculees, positionsDe } from '../biens/amortissement.ts';
import { ajouterJours, instantVersDate, type DateCivile } from '../dates.ts';
import type { Exercice } from '../exercices.ts';
import type { CreanceDetteJ, GrandJournal, LigneJ, OperationJ } from '../journal.ts';
import { centimes, sommeCentimes, type Centimes } from '../montant.ts';
import { numeroDe, proposerNumeros } from '../numeros.ts';
import type { ParametrageEtats } from './resultat.ts';
import { colonneDe, exerciceDuMouvement, soldeDepart, type Colonne } from './soldes.ts';

/** Ce que l'outil tient sans que personne ait à le numéroter (SCHEMA-DONNEES §10). */
const FIXES = {
	report: { numero: '110', libelle: 'Report des années précédentes' },
	fournisseurs: { numero: '401', libelle: 'Dettes à payer' },
	clients: { numero: '411', libelle: 'Créances à recevoir' },
	tiers: { numero: '467', libelle: 'Sommes à rendre' },
	paye_avance: { numero: '486', libelle: 'Payé d’avance' },
	recu_avance: { numero: '487', libelle: 'Reçu d’avance' },
	amortissements: { numero: '281', libelle: 'Amortissements' },
	subventions_reprises: { numero: '139', libelle: 'Subventions d’investissement, part comptée' },
	transit: { numero: '58', libelle: 'Virements en transit' }
} as const;
type CleFixe = keyof typeof FIXES;

/** Ce qu'un numéro désigne. `numero` nul : à numéroter, jamais écarté. */
export type ElementComptable = {
	cle: string;
	numero: string | null;
	libelle: string;
	/** Charge ou produit : seuls eux forment le résultat. */
	resultat: boolean;
	/** Charge ou produit, d'après la colonne de ses Lignes et non d'après son numéro. */
	colonne: Colonne | null;
	/** D'où vient l'élément, pour aller le numéroter. */
	source: { type: 'nature' | 'compte'; id: number } | null;
};

export type Mouvement = {
	element: ElementComptable;
	montant: Centimes;
	/** Nul : solde d'ouverture, ou somme saisie sans Opération avant la 1.3.0. */
	operationId: number | null;
	date: DateCivile;
	libelle: string;
	ouverture: boolean;
};

export type Projection = {
	mouvements: Mouvement[];
	/** Opérations dont la somme n'est pas nulle : une anomalie, affichée. */
	desequilibrees: { operationId: number; difference: Centimes }[];
};

export type JournalProjete = Pick<
	GrandJournal,
	'operations' | 'exercices' | 'ancres' | 'comptes' | 'creancesDettes' | 'biens' | 'subventions'
>;

const fixe = (cle: CleFixe): ElementComptable => ({
	cle,
	...FIXES[cle],
	resultat: false,
	colonne: null,
	source: null
});

const elementCompte = (id: number, j: JournalProjete, p: ParametrageEtats): ElementComptable => {
	const c = p.comptes.find((x) => x.id === id) ?? j.comptes.find((x) => x.id === id);
	return {
		cle: `c${id}`,
		numero: c?.numero ?? null,
		libelle: c?.libelle ?? 'Compte inconnu',
		resultat: false,
		colonne: null,
		source: { type: 'compte', id }
	};
};

const MOTS: Record<Colonne, string> = { depense: 'dépenses', recette: 'recettes' };

function elementNature(id: number, colonne: Colonne, p: ParametrageEtats): ElementComptable {
	const n = p.natures.find((x) => x.id === id);
	const numero = n ? numeroDe(n, colonne) : null;
	const libelle = n?.libelle ?? 'Nature inconnue';
	const neutre = n?.neutre ?? false;
	const autre = n ? numeroDe(n, colonne === 'depense' ? 'recette' : 'depense') : null;
	return {
		// Une somme neutre se reçoit et se rend au même endroit, sauf si on lui a donné deux numéros.
		cle: neutre && numero === autre ? `n${id}` : `n${id}${colonne}`,
		numero,
		libelle:
			!neutre && (numero === null || numero === autre) ? `${libelle}, ${MOTS[colonne]}` : libelle,
		resultat: !neutre,
		colonne: neutre ? null : colonne,
		source: { type: 'nature', id }
	};
}

function elementSomme(c: CreanceDetteJ, origine: OperationJ | undefined): ElementComptable {
	if (c.sens === 'creance') return fixe('clients');
	const aRendre = origine !== undefined && estARendre(origine, signer(c.sens, c.montant));
	// L'argent dû après un Avoir revient à qui l'avait versé : ce n'est pas un fournisseur.
	return fixe(aRendre || (c.factureId ?? null) !== null ? 'tiers' : 'fournisseurs');
}

const elementAvance = (colonne: Colonne) =>
	fixe(colonne === 'depense' ? 'paye_avance' : 'recu_avance');

const inverse = (m: number): Centimes => centimes(0 - m);

/** Où se trouve une Ligne : au résultat de l'année, à la suivante, chez un tiers, ou au report. */
type Place = 'resultat' | 'avance' | 'neutre' | 'report';

type Situation = (l: LigneJ, op: OperationJ) => { avant: Place | null; apres: Place | null };

/**
 * Pour une Ligne et l'Exercice regardé : sa place la veille du début, puis à la fin. `null` : pas
 * encore née. Chaque Exercice se lit avec son paramétrage (AD-5) : l'ouverture reprend ce que le
 * précédent a laissé.
 */
function situation(
	j: JournalProjete,
	e: Exercice,
	parametrage: (x: Exercice) => ParametrageEtats
): Situation {
	const neutres = new Map<number, ReadonlySet<number>>();
	const neutreEn = (x: Exercice, natureId: number) => {
		const lu =
			neutres.get(x.id) ?? new Set(parametrage(x).natures.flatMap((n) => (n.neutre ? [n.id] : [])));
		neutres.set(x.id, lu);
		return lu.has(natureId);
	};
	const parId = new Map(j.exercices.map((x) => [x.id, x]));

	/** À la fin de l'année `annee`, pour une Ligne déjà saisie. */
	function placeA(annee: number, l: LigneJ, ne: Exercice): Place {
		const vise = parId.get(l.exerciceRattachementId);
		const avance = vise !== undefined && vise.anneeDebut > ne.anneeDebut;
		if (avance && vise.anneeDebut <= annee) {
			if (neutreEn(vise, l.natureId)) return 'neutre';
			return vise.anneeDebut === annee ? 'resultat' : 'report';
		}
		if (neutreEn(ne, l.natureId)) return 'neutre';
		if (avance) return 'avance';
		return vise?.id === ne.id && ne.anneeDebut === annee ? 'resultat' : 'report';
	}

	return (l, op) => {
		const ne = exerciceDuMouvement(j, op);
		if (ne === undefined || ne.anneeDebut > e.anneeDebut) return { avant: null, apres: null };
		const apres = placeA(e.anneeDebut, l, ne);
		// La veille du début, le résultat précédent a déjà rejoint le report : d'où le demi.
		return { avant: ne.id === e.id ? null : placeA(e.anneeDebut - 0.5, l, ne), apres };
	};
}

function elementDe(place: Place, l: LigneJ, p: ParametrageEtats): ElementComptable {
	const colonne = colonneDe(l);
	if (place === 'report') return fixe('report');
	if (place === 'avance') return elementAvance(colonne);
	const e = elementNature(l.natureId, colonne, p);
	return place === 'neutre' && e.resultat ? fixe('tiers') : e;
}

/** Un même élément, touché plusieurs fois par une Opération, y compte une fois. */
function regrouper(mouvements: readonly Mouvement[]): Mouvement[] {
	const parCle = new Map<string, Mouvement>();
	for (const m of mouvements) {
		const vu = parCle.get(m.element.cle);
		parCle.set(m.element.cle, vu ? { ...vu, montant: centimes(vu.montant + m.montant) } : m);
	}
	return [...parCle.values()].filter((m) => m.montant !== 0);
}

type Nees = ReadonlyMap<number, CreanceDetteJ[]>;
type Reglees = ReadonlyMap<number, { c: CreanceDetteJ; montant: Centimes }[]>;

/** Ce qui manque à une Opération pour s'équilibrer, toutes dates comprises (O1). */
function ecartPropre(op: OperationJ, nees: Nees, reglees: Reglees): Centimes {
	const naissance = (nees.get(op.id) ?? []).map((c) => signer(c.sens, c.montant));
	const regle = (reglees.get(op.id) ?? [])
		.filter(({ c }) => estNee(c))
		.map(({ c, montant }) => signer(c.sens, montant));
	return centimes(
		somme(op.cotes) - somme(op.lignes) - sommeCentimes(regle) + sommeCentimes(naissance)
	);
}

const somme = (m: readonly { montant: Centimes }[]) => sommeCentimes(m.map((x) => x.montant));

/** Nature de chaque Ligne d'un bien ou d'une subvention : c'est elle qui porte son numéro. */
function parNature(
	j: JournalProjete,
	designe: (l: LigneJ) => boolean,
	jour: DateCivile
): [number, Centimes][] {
	const lignes = j.operations
		.filter((o) => o.annuleeLe === null && o.date < jour)
		.flatMap((o) => o.lignes.filter(designe));
	return [...Map.groupBy(lignes, (l) => l.natureId)].map(([id, siennes]) => [id, somme(siennes)]);
}

/**
 * Part de l'année, sortie comprise. Un bien sorti ne laisse rien : son coût, ses amortissements et sa
 * part de subvention se soldent, à la sortie puis à chaque ouverture.
 */
function mouvementsDesBiens(
	j: JournalProjete,
	e: Exercice,
	p: ParametrageEtats,
	ouvrir: (element: ElementComptable, montant: Centimes) => void
): Mouvement[] {
	const debut = e.debut as DateCivile;
	const demain = ajouterJours(e.fin as DateCivile, 1);
	const calculees = lignesCalculees(j, e);
	return j.biens.flatMap((b) => {
		const positions = positionsDe(j, b, e);
		if (positions === null) return [];
		const { avant, apres } = positions;
		const siennes = calculees.filter((l) => l.bienId === b.id);
		const date = siennes[0]?.date ?? (e.fin as DateCivile);
		const siens: Mouvement[] = [];
		const poser = (element: ElementComptable, montant: number, libelle = b.libelle) => {
			if (montant !== 0) {
				siens.push({
					element,
					montant: centimes(montant),
					operationId: null,
					date,
					libelle,
					ouverture: false
				});
			}
		};
		/** Le solde passe de `de` à `a` : l'ouverture reprend l'un, l'année fait la différence. */
		const passer = (element: ElementComptable, de: number, a: number) => {
			ouvrir(element, centimes(de));
			poser(element, a - de);
		};

		for (const l of siennes) {
			const nature = p.natures.find((n) => n.codeSysteme === l.genre)?.id ?? -1;
			poser(elementNature(nature, colonneDe(l), p), -l.montant, l.libelle);
		}
		// La part de l'année, puis ce que la sortie solde.
		const dotation = apres.amorti - avant.amorti;
		const amortissements = fixe('amortissements');
		ouvrir(amortissements, inverse(avant.sorti ? 0 : avant.amorti));
		if (!avant.sorti) poser(amortissements, -dotation);
		if (apres.sorti && !avant.sorti) poser(amortissements, apres.amorti);

		const couts = new Map(parNature(j, (l) => l.immobilisationId === b.id, debut));
		for (const [natureId, total] of parNature(j, (l) => l.immobilisationId === b.id, demain)) {
			passer(
				elementNature(natureId, 'depense', p),
				avant.sorti ? (couts.get(natureId) ?? 0) : 0,
				apres.sorti ? total : 0
			);
		}
		apres.subventions.forEach((s, i) => {
			const vue = avant.subventions[i] ?? { part: 0, reprise: 0 };
			passer(
				fixe('subventions_reprises'),
				avant.sorti ? 0 : vue.reprise,
				apres.sorti ? 0 : s.reprise
			);
			const [nature] = parNature(j, (l) => l.subventionId === s.subventionId, demain);
			if (nature) {
				passer(
					elementNature(nature[0], 'recette', p),
					avant.sorti ? vue.part : 0,
					apres.sorti ? s.part : 0
				);
			}
		});
		return siens;
	});
}

/**
 * `parametrageDe` : celui des autres Exercices, figé pour un Exercice clôturé. À défaut, `p`.
 */
export function projection(
	j: JournalProjete,
	e: Exercice,
	p: ParametrageEtats,
	parametrageDe: (x: Exercice) => ParametrageEtats = () => p
): Projection {
	const debut = e.debut as DateCivile;
	const fin = e.fin as DateCivile;
	const veille = ajouterJours(debut, -1);
	const dans = (d: DateCivile) => d >= debut && d <= fin;
	const figeLe = p.clotureLe ?? null;
	const placeEn = situation(j, e, (x) => (x.id === e.id ? p : parametrageDe(x)));
	const operations = new Map(j.operations.map((o) => [o.id, o]));
	const origineDe = (c: CreanceDetteJ) =>
		c.operationId == null ? undefined : operations.get(c.operationId);

	const nees: Nees = Map.groupBy(
		j.creancesDettes.filter((c) => c.operationId != null),
		(c) => c.operationId as number
	);
	const reglees: Reglees = Map.groupBy(
		j.creancesDettes.flatMap((c) => c.reglements.map((r) => ({ ...r, c }))),
		(r) => r.operationId
	);

	const mouvements: Mouvement[] = [];
	const desequilibrees: Projection['desequilibrees'] = [];
	const ouvertures: Mouvement[] = [];
	const ouvrir = (element: ElementComptable, montant: Centimes) =>
		ouvertures.push({
			element,
			montant,
			operationId: null,
			date: debut,
			libelle: 'À l’ouverture',
			ouverture: true
		});

	for (const c of j.comptes) ouvrir(elementCompte(c.id, j, p), soldeDepart(j, c.id, e));

	for (const op of j.operations) {
		const siens: Mouvement[] = [];
		const poser = (element: ElementComptable, montant: Centimes, date = op.date) =>
			siens.push({
				element,
				montant,
				operationId: op.id,
				date,
				libelle: op.libelle,
				ouverture: false
			});

		for (const c of op.cotes) {
			if (dans(c.date)) poser(elementCompte(c.compteId, j, p), c.montant, c.date);
		}
		for (const l of op.lignes) {
			const { avant, apres } = placeEn(l, op);
			if (avant !== null && avant !== 'report') ouvrir(elementDe(avant, l, p), inverse(l.montant));
			if (apres === null || avant === apres) continue;
			if (avant !== null) poser(elementDe(avant, l, p), l.montant, debut);
			poser(elementDe(apres, l, p), inverse(l.montant), avant === null ? op.date : debut);
		}
		if (dans(op.date)) {
			for (const c of nees.get(op.id) ?? []) poser(elementSomme(c, op), signer(c.sens, c.montant));
			for (const { c, montant } of reglees.get(op.id) ?? []) {
				poser(elementSomme(c, origineDe(c)), inverse(signer(c.sens, montant)));
				// Sans origine, la somme vient du report : ses Lignes la comptent au règlement (AD-12).
				if (!estNee(c)) poser(fixe('report'), signer(c.sens, montant));
			}
		}

		// Un virement parti d'un côté de l'année et arrivé de l'autre reste en chemin.
		if (op.genre === 'interne') {
			const avant = somme(op.cotes.filter((c) => c.date < debut));
			if (somme(op.cotes) === 0) {
				if (avant !== 0) ouvrir(fixe('transit'), inverse(avant));
				const ici = somme(op.cotes.filter((c) => dans(c.date)));
				if (ici !== 0) poser(fixe('transit'), inverse(ici));
			}
		}

		// Fausse l'an passé, elle fausse encore l'ouverture : le report ne la masque pas.
		const difference =
			op.date < debut && somme(siens) === 0 ? ecartPropre(op, nees, reglees) : somme(siens);
		if (difference !== 0) desequilibrees.push({ operationId: op.id, difference });
		mouvements.push(...regrouper(siens));
	}

	// Seules les Opérations liées à ces sommes sont parcourues, comme pour l'équation de contrôle.
	const liees = {
		operations: j.operations.filter((o) => nees.has(o.id) || reglees.has(o.id))
	};
	for (const c of j.creancesDettes) {
		const element = elementSomme(c, origineDe(c));
		const reste = (d: DateCivile) =>
			c.date <= d ? signer(c.sens, resteDu(c, liees, d, figeLe)) : centimes(0);
		const avant = reste(veille);
		ouvrir(element, avant);
		if (estNee(c)) continue;
		// Reprise ou annulée sans Opération : la différence avec ses règlements passe par le report.
		const regle = signer(
			c.sens,
			sommeCentimes(
				c.reglements.flatMap((r) => {
					const op = operations.get(r.operationId);
					return op !== undefined && dans(op.date) ? [r.montant] : [];
				})
			)
		);
		const seule = centimes(reste(fin) - avant + regle);
		if (seule === 0) continue;
		const annulee = c.annuleeLe === null ? c.date : instantVersDate(c.annuleeLe);
		const base = {
			operationId: null,
			date: dans(c.date) ? c.date : annulee,
			libelle: `${c.tiers}, ${c.motif}`,
			ouverture: false
		};
		mouvements.push(
			{ ...base, element, montant: seule },
			{ ...base, element: fixe('report'), montant: inverse(seule) }
		);
	}

	mouvements.push(...mouvementsDesBiens(j, e, p, ouvrir));

	const reprises = regrouper(ouvertures);
	const report = regrouper([
		...reprises.filter((m) => m.element.cle === 'report'),
		{
			element: fixe('report'),
			montant: inverse(somme(reprises)),
			operationId: null,
			date: debut,
			libelle: 'À l’ouverture',
			ouverture: true
		}
	]);
	return { mouvements: [...reprises, ...report, ...mouvements], desequilibrees };
}

type NatureNumerotee = ParametrageEtats['natures'][number];

/**
 * Clos avant la 1.4.0, ou avant d'être numéroté : le numéro courant se lit à la place du figé. Si la
 * Nature a changé de camp depuis la clôture, son numéro courant ne convient plus et sa fiche ne
 * pourrait plus en donner un : le plus proche du plan comptable le remplace.
 */
function numerosLus(n: NatureNumerotee, courante: NatureNumerotee | undefined) {
	const change = courante !== undefined && courante.neutre !== n.neutre;
	const propose = change ? proposerNumeros(n) : null;
	const divers = { depense: n.neutre ? '467' : '658', recette: n.neutre ? '467' : '758' };
	const lire = (fige: string | null | undefined, sens: Colonne, actuel?: string | null) =>
		fige ?? (change ? (propose?.[sens] ?? divers[sens]) : (actuel ?? null));
	return {
		numeroDepense: lire(n.numeroDepense, 'depense', courante?.numeroDepense),
		numeroRecette: lire(n.numeroRecette, 'recette', courante?.numeroRecette)
	};
}

export function completerNumeros(p: ParametrageEtats, courant: ParametrageEtats): ParametrageEtats {
	const natures = new Map(courant.natures.map((n) => [n.id, n]));
	const comptes = new Map(courant.comptes.map((c) => [c.id, c]));
	return {
		...p,
		natures: p.natures.map((n) => ({ ...n, ...numerosLus(n, natures.get(n.id)) })),
		comptes: p.comptes.map((c) => ({
			...c,
			numero: c.numero ?? comptes.get(c.id)?.numero ?? null
		}))
	};
}
