/**
 * Compte en banque mois par mois (FR-50) : chaque Côté à sa date, le solde après lui, le solde de
 * fin de mois. Tout part de `soldeDepart` et finit sur `soldeCompte` : aucun total stocké (AD-4).
 */
import { ajouterJours, finDuMois, type DateCivile } from '../dates.ts';
import type { Exercice } from '../exercices.ts';
import type { GrandJournal } from '../journal.ts';
import { centimes, type Centimes } from '../montant.ts';
import type { Compte } from '../parametrage.ts';
import { resumeAnalytique, resumeCompte, type Noms } from '../recherche/index.ts';
import { sommesLiees } from '../creances/sommes.ts';
import { soldeDepart } from './soldes.ts';

export type CompteBanque = Pick<Compte, 'id' | 'libelle' | 'type' | 'actif'>;

export type MouvementCompte = {
	coteId: number;
	operationId: number;
	date: DateCivile;
	libelle: string;
	/** Natures, ou les deux Comptes d'un Mouvement interne. */
	detail: string;
	actions: string;
	montant: Centimes;
	/** Solde du Compte juste après ce mouvement. */
	solde: Centimes;
};

export type ConstatDuMois = {
	date: DateCivile;
	constate: Centimes;
	calcule: Centimes;
	/** Constaté moins calculé. Nul : le mois tombe juste. */
	ecart: Centimes;
};

export type MoisCompte = {
	du: DateCivile;
	au: DateCivile;
	depart: Centimes;
	mouvements: MouvementCompte[];
	constats: ConstatDuMois[];
	fin: Centimes;
	enCours: boolean;
	/** Mois à venir, ou qui compte déjà une Opération datée après aujourd'hui. */
	prevu: boolean;
};

const estBanque = (c: Pick<Compte, 'type'>) => c.type === 'banque' || c.type === 'epargne';

const dansExercice = (e: Exercice, d: DateCivile) =>
	e.debut !== null && e.fin !== null && e.debut <= d && d <= e.fin;

/** Actifs, plus ceux qui ont encore quelque chose à montrer dans l'Exercice, et le Compte regardé. */
export function comptesBanque(
	j: Pick<GrandJournal, 'comptes' | 'ancres' | 'operations' | 'constats' | 'exercices'>,
	e: Exercice | null,
	regarde: number | null = null
): CompteBanque[] {
	const vivant = (id: number) =>
		e !== null &&
		(soldeDepart(j, id, e) !== 0 ||
			j.constats.some((c) => c.compteId === id && dansExercice(e, c.date)) ||
			j.operations.some((o) => o.cotes.some((c) => c.compteId === id && dansExercice(e, c.date))));
	return j.comptes
		.filter((c) => estBanque(c) && (c.actif || c.id === regarde || vivant(c.id)))
		.map(({ id, libelle, type, actif }) => ({ id, libelle, type, actif }));
}

/** Un seul par jour, le dernier enregistré : la règle de `dernierConstat`. */
function constatsDe(j: Pick<GrandJournal, 'constats'>, compteId: number, e: Exercice) {
	const parDate = new Map<DateCivile, { id: number; solde: Centimes }>();
	for (const c of j.constats) {
		if (c.compteId !== compteId || !dansExercice(e, c.date)) continue;
		const connu = parDate.get(c.date);
		if (connu === undefined || connu.id < c.id) parDate.set(c.date, c);
	}
	return [...parDate].sort(([a], [b]) => a.localeCompare(b));
}

/**
 * Du premier jour de l'Exercice au mois d'aujourd'hui, ou au dernier mois qui porte un mouvement ou
 * un relevé. Un mois sans Opération s'affiche aussi : son solde se compare au relevé.
 */
export function compteParMois(
	j: Pick<GrandJournal, 'ancres' | 'operations' | 'constats' | 'exercices' | 'creancesDettes'>,
	compteId: number,
	e: Exercice,
	aujourdhui: DateCivile,
	noms: Noms
): MoisCompte[] {
	const { debut, fin } = e;
	if (debut === null || fin === null) return [];

	const cotes = j.operations
		.flatMap((operation) =>
			operation.cotes
				.filter((c) => c.compteId === compteId && dansExercice(e, c.date))
				.map((cote) => ({ cote, operation }))
		)
		.sort(
			(a, b) =>
				a.cote.date.localeCompare(b.cote.date) ||
				a.operation.id - b.operation.id ||
				a.cote.id - b.cote.id
		);
	const constats = constatsDe(j, compteId, e);
	const dernier = [
		debut,
		aujourdhui < fin ? aujourdhui : fin,
		cotes.at(-1)?.cote.date ?? debut,
		constats.at(-1)?.[0] ?? debut
	].reduce((a, b) => (a > b ? a : b));

	const mois: MoisCompte[] = [];
	let solde = soldeDepart(j, compteId, e);
	let rang = 0;
	for (let du = debut; du <= dernier; du = ajouterJours(finDuMois(du), 1)) {
		const finMois = finDuMois(du);
		const au = finMois < fin ? finMois : fin;
		const depart = solde;
		const mouvements: MouvementCompte[] = [];
		for (let x = cotes[rang]; x !== undefined && x.cote.date <= au; x = cotes[++rang]) {
			solde = centimes(solde + x.cote.montant);
			const resume = resumeAnalytique(
				x.operation,
				noms,
				sommesLiees(x.operation.id, j.creancesDettes).naissance
			);
			mouvements.push({
				coteId: x.cote.id,
				operationId: x.operation.id,
				date: x.cote.date,
				libelle: x.operation.libelle,
				detail: x.operation.genre === 'interne' ? resumeCompte(x.operation, noms) : resume.natures,
				actions: resume.actions,
				montant: x.cote.montant,
				solde
			});
		}
		mois.push({
			du,
			au,
			depart,
			mouvements,
			constats: constats
				.filter(([date]) => du <= date && date <= au)
				.map(([date, c]) => {
					const calcule = mouvements.findLast((m) => m.date <= date)?.solde ?? depart;
					return { date, constate: c.solde, calcule, ecart: centimes(c.solde - calcule) };
				}),
			fin: solde,
			enCours: du <= aujourdhui && aujourdhui < au,
			prevu: du > aujourdhui || (mouvements.at(-1)?.date ?? du) > aujourdhui
		});
	}
	return mois;
}
