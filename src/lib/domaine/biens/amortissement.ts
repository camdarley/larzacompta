/**
 * Part de chaque année dans le coût d'un bien, et dans la subvention qui le finance (AD-26). Rien
 * n'est stocké : tout se déduit de cumuls lus à deux dates, dont la différence est la part de l'année.
 * Le dernier cumul vaut le coût, donc aucun centime ne se perd.
 *
 * Un cumul se lit « avant » un jour : ce jour n'y compte pas encore.
 */
import { ajouterJours, jours360, type DateCivile } from '../dates.ts';
import { bornesExercice, libelleExercice, type Exercice } from '../exercices.ts';
import type { AffectationJ, BienJ, GrandJournal, LigneJ, SubventionJ } from '../journal.ts';
import { centimes, prorata, sommeCentimes, type Centimes } from '../montant.ts';
import type { CodeSysteme } from '../parametrage.ts';
import { coutDuBien } from './index.ts';

export type JournalBiens = Pick<GrandJournal, 'operations' | 'biens' | 'subventions'>;

const ZERO = centimes(0);
const moins = (a: Centimes, b: Centimes): Centimes => centimes(a - b);

/** Une année comptable compte 360 jours, un mois en compte 30 : une année pleine vaut toujours coût ÷ durée. */
const JOURS_PAR_AN = 360;

const coutAvant = (j: JournalBiens, b: BienJ, jour: DateCivile) =>
	coutDuBien(j, b.id, ajouterJours(jour, -1));

export const sortiAvant = (b: Pick<BienJ, 'sortie'>, jour: DateCivile) =>
	b.sortie !== null && b.sortie.le < jour;

/** B6 : jamais plus que le coût, et tout le coût à la fin du plan. */
export function amortiAvant(j: JournalBiens, b: BienJ, jour: DateCivile): Centimes {
	if (b.miseEnService === null) return ZERO;
	const cout = coutAvant(j, b, jour);
	const arret = sortiAvant(b, jour) ? (b.sortie as { le: DateCivile }).le : jour;
	const total = b.dureeAnnees * JOURS_PAR_AN;
	const jours = Math.min(Math.max(jours360(b.miseEnService, arret), 0), total);
	return cout <= 0 || jours === 0 ? ZERO : prorata(cout, jours, total);
}

/** Ce qui n'était pas amorti le jour de la sortie, et compte alors en une fois (B5). */
export const perduAvant = (j: JournalBiens, b: BienJ, jour: DateCivile): Centimes =>
	sortiAvant(b, jour) ? moins(coutAvant(j, b, jour), amortiAvant(j, b, jour)) : ZERO;

/** Montant d'une subvention : la somme de ses Lignes. Avec un jour, ce qui était accordé avant lui. */
export const montantSubvention = (
	j: Pick<GrandJournal, 'operations'>,
	id: number,
	jour?: DateCivile
): Centimes =>
	sommeCentimes(
		j.operations
			.filter((o) => o.annuleeLe === null && (jour === undefined || o.date < jour))
			.flatMap((o) => o.lignes.filter((l) => l.subventionId === id).map((l) => l.montant))
	);

/** Des sommes ramenées ensemble sous un plafond, au prorata, sans perdre un centime. */
function plafonner(sommes: readonly Centimes[], plafond: Centimes): Centimes[] {
	const total = sommeCentimes(sommes);
	if (total <= plafond) return [...sommes];
	const cumul = (n: number) =>
		plafond <= 0 ? 0 : prorata(plafond, sommeCentimes(sommes.slice(0, n)), total);
	return sommes.map((_, i) => centimes(cumul(i + 1) - cumul(i)));
}

type Affectation = { s: SubventionJ; a: AffectationJ };

const parAnciennete = (x: Affectation, y: Affectation) =>
	x.a.depuis < y.a.depuis ? -1 : x.a.depuis > y.a.depuis ? 1 : x.a.id - y.a.id;

/** Ce que chaque part finance d'un bien, sans dépasser le coût connu ce jour-là. */
export function financementAvant(
	j: Pick<GrandJournal, 'operations' | 'subventions'>,
	bienId: number,
	jour: DateCivile
): Map<number, Centimes> {
	const siennes = j.subventions
		.flatMap((s) => s.affectations.map((a) => ({ s, a })))
		.filter(({ a }) => a.immobilisationId === bienId && a.depuis < jour)
		.filter(({ s }) => montantSubvention(j, s.id, jour) > 0)
		.sort(parAnciennete);
	const cout = coutDuBien(j, bienId, ajouterJours(jour, -1));
	const retenues = plafonner(
		siennes.map((x) => x.a.montant),
		cout
	);
	return new Map(siennes.map((x, i) => [x.a.id, retenues[i]!]));
}

/**
 * Part d'une subvention qui finance ce bien : ni plus que son coût, ni plus que l'accordé, à cette date.
 * Un bien qui ne sert pas encore ne prend rien aux autres. L'écart se rattrape dès qu'il se comble.
 */
export function partAvant(j: JournalBiens, s: SubventionJ, b: BienJ, jour: DateCivile): Centimes {
	if (!s.affectations.some((a) => a.immobilisationId === b.id && a.depuis < jour)) return ZERO;
	const compte = (id: number) => {
		const x = j.biens.find((y) => y.id === id);
		const enService = x?.miseEnService != null && x.miseEnService < jour;
		return x !== undefined && (enService || sortiAvant(x, jour));
	};
	const actives = s.affectations
		.filter((a) => a.depuis < jour && compte(a.immobilisationId))
		.map((a) => ({ s, a }))
		.sort(parAnciennete);
	const parBien = new Map(
		actives.map(({ a }) => [a.immobilisationId, financementAvant(j, a.immobilisationId, jour)])
	);
	const parts = plafonner(
		actives.map(({ a }) => parBien.get(a.immobilisationId)?.get(a.id) ?? ZERO),
		montantSubvention(j, s.id, jour)
	);
	return sommeCentimes(parts.filter((_, i) => actives[i]!.a.immobilisationId === b.id));
}

/** Au rythme du bien : même proportion du coût, et le reste à sa sortie (B5). */
export function repriseAvant(
	j: JournalBiens,
	s: SubventionJ,
	b: BienJ,
	jour: DateCivile
): Centimes {
	const part = partAvant(j, s, b, jour);
	if (part === 0 || sortiAvant(b, jour)) return part;
	const cout = coutAvant(j, b, jour);
	return cout <= 0 ? ZERO : prorata(part, amortiAvant(j, b, jour), cout);
}

/** Position au bilan d'un bien et de ses subventions, avant un jour. */
export type PositionBien = {
	amorti: Centimes;
	perdu: Centimes;
	sorti: boolean;
	subventions: { subventionId: number; part: Centimes; reprise: Centimes }[];
};

export const positionAvant = (j: JournalBiens, b: BienJ, jour: DateCivile): PositionBien => ({
	amorti: amortiAvant(j, b, jour),
	perdu: perduAvant(j, b, jour),
	sorti: sortiAvant(b, jour),
	subventions: j.subventions
		.filter((s) => s.affectations.some((a) => a.immobilisationId === b.id))
		.map((s) => ({
			subventionId: s.id,
			part: partAvant(j, s, b, jour),
			reprise: repriseAvant(j, s, b, jour)
		}))
});

type Bornes = { debut: DateCivile | null; fin: DateCivile | null };

/** Positions au début et à la fin de l'Exercice. `null` : un repère n'a pas de dates. */
export function positionsDe(j: JournalBiens, b: BienJ, e: Bornes) {
	if (e.debut === null || e.fin === null) return null;
	return {
		avant: positionAvant(j, b, e.debut),
		apres: positionAvant(j, b, ajouterJours(e.fin, 1))
	};
}

export type GenreCalcul = Extract<
	CodeSysteme,
	'amortissement' | 'valeur_sortie' | 'reprise_subvention'
>;

/** Ligne sans Opération : elle compte dans le résultat de l'Exercice et dans l'Action du bien. */
export type LigneCalculee = Pick<LigneJ, 'montant' | 'estReduction' | 'actionId'> & {
	genre: GenreCalcul;
	bienId: number;
	subventionId: number | null;
	date: DateCivile;
	libelle: string;
};

export function lignesCalculees(j: JournalBiens, e: Exercice): LigneCalculee[] {
	return j.biens.flatMap((b) => {
		const p = positionsDe(j, b, e);
		if (p === null) return [];
		const fin = e.fin as DateCivile;
		const sortieIci = b.sortie !== null && b.sortie.le >= (e.debut as DateCivile);
		const date = sortieIci && b.sortie !== null && b.sortie.le <= fin ? b.sortie.le : fin;
		const ligne = (
			genre: GenreCalcul,
			montant: number,
			libelle: string,
			subventionId: number | null = null
		): LigneCalculee[] =>
			montant === 0
				? []
				: [
						{
							genre,
							bienId: b.id,
							subventionId,
							date,
							libelle,
							actionId: b.actionId,
							montant: centimes(montant),
							// Un coût ou une part revus à la baisse se lisent en moins, dans la même colonne.
							estReduction: montant > 0 !== (genre === 'reprise_subvention')
						}
					];
		return [
			...ligne('amortissement', p.avant.amorti - p.apres.amorti, b.libelle),
			...ligne('valeur_sortie', p.avant.perdu - p.apres.perdu, b.libelle),
			...p.apres.subventions.flatMap((s, i) =>
				ligne(
					'reprise_subvention',
					s.reprise - (p.avant.subventions[i]?.reprise ?? 0),
					`${j.subventions.find((x) => x.id === s.subventionId)?.libelle ?? ''}, ${b.libelle}`,
					s.subventionId
				)
			)
		];
	});
}

export type AnneeDuPlan = {
	libelle: string;
	/** L'Exercice existe : son montant se lit dans ses états. */
	exerciceId: number | null;
	cloture: boolean;
	part: Centimes;
	amorti: Centimes;
	reste: Centimes;
	/** Ce que les subventions du bien rendent cette année-là. */
	reprise: Centimes;
};

/** Exercices tenus, puis ceux qui viendront, du même mois de début. */
function* annees(
	exercices: readonly Exercice[]
): Generator<Omit<Exercice, 'id'> & { id: number | null }> {
	const tenus = exercices
		.filter((e) => e.debut !== null && e.fin !== null)
		.sort((a, b) => a.anneeDebut - b.anneeDebut);
	yield* tenus;
	const dernier = tenus.at(-1);
	if (dernier === undefined) return;
	const mois = Number((dernier.debut as DateCivile).slice(5, 7));
	for (let annee = dernier.anneeDebut + 1; ; annee++) {
		yield {
			id: null,
			libelle: libelleExercice(annee, mois),
			anneeDebut: annee,
			statut: 'ouvert',
			...bornesExercice(annee, mois)
		};
	}
}

/** Le plan entier, années à venir comprises. Vide tant que le bien n'est pas en service. */
export function planDuBien(
	j: JournalBiens & Pick<GrandJournal, 'exercices'>,
	b: BienJ
): AnneeDuPlan[] {
	const plan: AnneeDuPlan[] = [];
	if (b.miseEnService === null || coutDuBien(j, b.id) <= 0) return plan;
	for (const e of annees(j.exercices)) {
		if ((e.fin as DateCivile) < b.miseEnService) continue;
		const p = positionsDe(j, b, e);
		if (p === null) continue;
		const suivant = ajouterJours(e.fin as DateCivile, 1);
		plan.push({
			libelle: e.libelle,
			exerciceId: e.id,
			cloture: e.statut === 'cloture',
			part: moins(p.apres.amorti, p.avant.amorti),
			amorti: p.apres.amorti,
			reste: p.apres.sorti ? ZERO : moins(coutAvant(j, b, suivant), p.apres.amorti),
			reprise: moins(repriseDe(p.apres), repriseDe(p.avant))
		});
		const termine = jours360(b.miseEnService, suivant) >= b.dureeAnnees * JOURS_PAR_AN;
		if ((termine || p.apres.sorti) && !resteAVenir(j, b, suivant)) break;
	}
	return plan;
}

const repriseDe = (p: PositionBien) => sommeCentimes(p.subventions.map((s) => s.reprise));

/** Une facture ou une subvention datée plus tard se rattrape encore après la fin du plan. */
const resteAVenir = (j: JournalBiens, b: BienJ, jour: DateCivile) =>
	coutDuBien(j, b.id) !== coutAvant(j, b, jour) ||
	j.subventions.some((s) => partAvant(j, s, b, JAMAIS) !== partAvant(j, s, b, jour));
const JAMAIS = '9999-12-31';
