/**
 * Tableau de contrôle (FR-15, FR-32) : pour chaque Compte, l'addition posée, le solde constaté,
 * l'Écart et ses causes, puis la `phrase-bilan`. Jamais rassurante si un Écart existe.
 */
import { dateSession, repereCaisse, sessionOuverteLe } from '../caisse/index.ts';
import { chequesEnAttenteLe } from '../cheques/index.ts';
import { joursEntre, type DateCivile, type Instant } from '../dates.ts';
import type { Exercice } from '../exercices.ts';
import type { GrandJournal } from '../journal.ts';
import { centimes, formaterMontant, type Centimes } from '../montant.ts';
import type { Compte } from '../parametrage.ts';
import { arreteA, dernierConstat, ecart, ecartExplique, ouverts } from './ecart.ts';
import type { ParametrageEtats } from './resultat.ts';
import { soldeCompte, soldeDepart } from './soldes.ts';

/** Un relevé par mois, avec une marge (EXPERIENCE.md, Décisions). */
export const JOURS_CONTROLE_ANCIEN = 45;

export type EtatCarte = 'juste' | 'a_regarder' | 'ecart';

export type CarteCompte = {
	compte: Compte;
	/** Jour de comparaison : date du relevé, sinon dernier jour regardé de l'Exercice. */
	date: DateCivile;
	depart: Centimes;
	mouvements: Centimes;
	calcule: Centimes;
	constate: Centimes | null;
	dateConstat: DateCivile | null;
	ecart: Centimes | null;
	explique: Centimes;
	nonExplique: Centimes | null;
	/** Lignes et Opérations non pointées à cette date. */
	nonPointees: number;
	lignesOuvertes: number;
	operationsOuvertes: number;
	/** Plus de 45 jours depuis le dernier contrôle. */
	ancien: boolean;
	/** Caisse : sa Recette d'espèces reste à enregistrer, ce n'est pas un Écart non expliqué. */
	sessionOuverte: boolean;
	etat: EtatCarte;
	phraseEcart: string | null;
};

const CONTROLES = ['banque', 'epargne', 'caisse', 'cheques_a_remettre'] as const;
const estControle = (c: Compte) => (CONTROLES as readonly string[]).includes(c.type);
const estPointable = (c: Compte) => c.type === 'banque' || c.type === 'epargne';
/** Pas de solde constaté : Q3 tient lieu de contrôle, à toute date. */
const estCheques = (c: Compte) => c.type === 'cheques_a_remettre';

const decompte = (n: number, nom: string) => `${n} ${nom}${n > 1 ? 's' : ''}`;

/** « 4 lignes de relevé et 6 Opérations non pointées » : deux choses, comptées à part. */
function elementsNonPointes(lignes: number, operations: number): string {
	const accord = lignes + operations > 1 ? 'non pointées' : 'non pointée';
	if (operations === 0) return `${decompte(lignes, 'ligne')} de relevé ${accord}`;
	if (lignes === 0) return `${decompte(operations, 'Opération')} ${accord}`;
	return `${decompte(lignes, 'ligne')} de relevé et ${decompte(operations, 'Opération')} ${accord}`;
}

/** « Écart de 12,50 €. 2 lignes de relevé non pointées l'expliquent. », jamais par la couleur seule. */
export function phraseEcart(
	brut: Centimes,
	explique: Centimes,
	ouverts: { lignes: number; operations: number; pointable: boolean }
): string | null {
	const reste = centimes(brut - explique);
	const { lignes, operations, pointable } = ouverts;
	const nombre = lignes + operations;
	if (brut === 0 && reste === 0) return null;
	const montant = formaterMontant(centimes(Math.abs(brut)));
	const aComprendre = formaterMontant(centimes(Math.abs(reste)));
	if (!pointable) {
		return reste === 0
			? 'Session ouverte : sa Recette d’espèces reste à enregistrer.'
			: `Écart de ${montant}. Recomptez, ou vérifiez les mouvements du jour.`;
	}
	if (nombre === 0) return `Écart de ${montant}. Rien de non pointé ne l’explique.`;
	const elements = elementsNonPointes(lignes, operations);
	if (brut === 0) {
		return `Le solde tombe juste, mais il reste ${elements} : ${aComprendre} à comprendre.`;
	}
	if (reste === 0) {
		return `Écart de ${montant}. ${elements} ${nombre === 1 ? 'l’explique' : 'l’expliquent'}.`;
	}
	return `Écart de ${montant}. Après ${elements}, il reste ${aComprendre} à comprendre.`;
}

function etatDe(c: Pick<CarteCompte, 'nonExplique' | 'ecart' | 'constate' | 'ancien'>): EtatCarte {
	if (c.nonExplique !== null && c.nonExplique !== 0) return 'ecart';
	return c.constate === null || c.ancien || c.ecart !== 0 ? 'a_regarder' : 'juste';
}

type Journal = Pick<
	GrandJournal,
	| 'ancres'
	| 'operations'
	| 'constats'
	| 'comptages'
	| 'sessions'
	| 'pointages'
	| 'lignesReleve'
	| 'comptes'
	| 'exercices'
>;

/** Dernier solde réel connu : le relevé d'un Compte, le Comptage ou le constat d'une caisse. */
function dernierControle(j: Journal, compte: Compte, fin: DateCivile) {
	return compte.type === 'caisse'
		? repereCaisse(j, compte.id, { jour: fin })
		: dernierConstat(j, compte.id, fin);
}

export function carteCompte(
	j: Journal,
	compte: Compte,
	e: Exercice,
	aujourdhui: DateCivile
): CarteCompte {
	const debut = e.debut as DateCivile;
	const fin = e.fin as DateCivile;
	const reference = aujourdhui < fin ? aujourdhui : fin;
	// Un relevé d'un autre Exercice ne contrôle pas celui-ci.
	const lu = dernierControle(j, compte, fin);
	const constat = lu !== undefined && lu.date >= debut ? lu : undefined;
	const jourRegarde = reference < debut ? debut : reference;
	// Un relevé arrête la comparaison à sa date. Une caisse se lit au jour regardé.
	const date = compte.type === 'caisse' ? jourRegarde : (constat?.date ?? jourRegarde);
	const depart = soldeDepart(j, compte.id, e);
	const calcule = soldeCompte(j, compte.id, date);
	const brut = constat === undefined ? null : ecart(j, compte.id, date);
	const explique = constat === undefined ? centimes(0) : ecartExplique(j, compte.id, date);
	const elements = estPointable(compte) ? ouverts(j, compte.id, date) : null;
	const lignesOuvertes = elements?.lignes.length ?? 0;
	const operationsOuvertes = elements?.cotes.length ?? 0;
	const carte = {
		compte,
		date,
		depart,
		mouvements: centimes(calcule - depart),
		calcule,
		constate: brut === null ? null : centimes(calcule + brut),
		dateConstat: constat?.date ?? null,
		ecart: brut,
		explique,
		nonExplique: brut === null ? null : centimes(brut - explique),
		nonPointees: lignesOuvertes + operationsOuvertes,
		lignesOuvertes,
		operationsOuvertes,
		ancien: constat !== undefined && joursEntre(constat.date, reference) > JOURS_CONTROLE_ANCIEN,
		sessionOuverte: compte.type === 'caisse' && sessionOuverteLe(j, compte.id, date),
		phraseEcart:
			brut === null
				? null
				: phraseEcart(brut, explique, {
						lignes: lignesOuvertes,
						operations: operationsOuvertes,
						pointable: estPointable(compte)
					})
	};
	return { ...carte, etat: estCheques(compte) ? 'juste' : etatDe(carte) };
}

/** Compte désactivé qui n'a plus rien à dire : ni solde, ni Écart, ni élément non pointé. */
const muette = (c: CarteCompte) =>
	(!c.compte.actif || estCheques(c.compte)) &&
	c.calcule === 0 &&
	(c.ecart ?? 0) === 0 &&
	(c.nonExplique ?? 0) === 0 &&
	c.nonPointees === 0;

/** Écart à montrer : un solde qui diffère, ou des éléments non pointés qui ne se compensent pas. */
export const avecEcart = (c: Pick<CarteCompte, 'ecart' | 'nonExplique'>) =>
	(c.ecart ?? 0) !== 0 || (c.nonExplique ?? 0) !== 0;

/**
 * Comptes de l'Exercice regardé : un Compte ancré plus tard n'y existe pas encore.
 * Clôturé, il se lit avec les Comptes figés, à sa fin et tel qu'il était arrêté : renommer,
 * désactiver, importer un relevé ou laisser passer le temps ne change plus ce que dit le Document
 * d'AG (AD-5, AD-18).
 */
export function cartesComptes(
	j: Journal,
	e: Exercice,
	aujourdhui: DateCivile,
	figes: ParametrageEtats['comptes'] | null = null,
	clotureLe: Instant | null = null
): CarteCompte[] {
	const anneeAncre = (compteId: number) => {
		const id = j.ancres.find((a) => a.compteId === compteId)?.exerciceId;
		return j.exercices.find((x) => x.id === id)?.anneeDebut ?? e.anneeDebut;
	};
	const cloture = e.statut === 'cloture' && figes !== null;
	const comptes = cloture
		? figes.flatMap((f) => {
				const c = j.comptes.find((x) => x.id === f.id);
				return c ? [{ ...c, libelle: f.libelle, type: f.type, ordre: f.ordre, actif: true }] : [];
			})
		: j.comptes;
	const jour = cloture ? (e.fin as DateCivile) : aujourdhui;
	const lu = cloture && clotureLe !== null ? arreteA(j, clotureLe) : j;
	return comptes
		.filter((c) => estControle(c) && (cloture || anneeAncre(c.id) <= e.anneeDebut))
		.map((c) => carteCompte(lu, c, e, jour))
		.filter((c) => !muette(c));
}

export type TacheControle =
	| 'lignes'
	| 'pieces'
	| 'anciennes'
	| 'comptages'
	| 'sessions'
	| 'recettes'
	| 'cheques'
	| 'cheques_absents'
	| 'a_completer';
export type Tache = { id: TacheControle; compteur: number };

/** Non pointées, jusqu'à la fin de l'Exercice regardé : une ligne d'avant ne s'oublie pas. */
export function lignesNonPointees(
	j: Pick<GrandJournal, 'lignesReleve' | 'pointages'>,
	e: Exercice
): number {
	const pointees = new Set(j.pointages.flatMap((p) => p.ligneReleveIds));
	return j.lignesReleve.filter((l) => !pointees.has(l.id) && l.date <= (e.fin as DateCivile))
		.length;
}

/** Sessions de caisse encore ouvertes, datées jusqu'à la fin de l'Exercice regardé. */
export function sessionsNonCloturees(
	j: Pick<GrandJournal, 'sessions' | 'comptages'>,
	e: Exercice
): number {
	return j.sessions.filter((s) => {
		const date = dateSession(j, s.id);
		return s.clotureeLe === null && date !== null && date <= (e.fin as DateCivile);
	}).length;
}

/** Chèques en attente à la fin de l'Exercice regardé, comme l'État de trésorerie (Q3). */
export function chequesARemettre(
	j: Pick<
		GrandJournal,
		'operations' | 'operationsAnnulees' | 'pointages' | 'remises' | 'chequesRecus'
	>,
	e: Exercice
): number {
	return chequesEnAttenteLe(j, e.fin as DateCivile).length;
}

/** Côtés non pointés, antérieurs au début du dernier relevé de leur Compte (FR-15). */
export function operationsAnciennes(
	j: Pick<GrandJournal, 'operations' | 'pointages' | 'lignesReleve' | 'comptes'>,
	debutsReleve: ReadonlyMap<number, DateCivile>,
	e: Exercice
): number[] {
	const pointes = new Set(j.pointages.flatMap((p) => p.coteIds));
	const fin = e.fin as DateCivile;
	return j.operations
		.filter((op) =>
			op.cotes.some((c) => {
				const debut = debutsReleve.get(c.compteId);
				return debut !== undefined && c.date < debut && c.date <= fin && !pointes.has(c.id);
			})
		)
		.map((op) => op.id);
}

export type Bilan =
	| { type: 'ecart'; comptes: number }
	| { type: 'taches'; nombre: number }
	| { type: 'premier_releve' }
	| { type: 'a_jour' }
	| { type: 'cloture'; comptes: number };

/**
 * Ce qui reste à regarder sur un Compte et qu'aucune tuile ne compte déjà : un contrôle ancien,
 * un solde jamais constaté, un Écart que seules des Opérations non pointées expliquent.
 * Une caisse pas encore comptée a sa tuile, une Session ouverte aussi : le compte de la
 * phrase-bilan se retrouve à l'écran.
 */
function aRegarderSeul(c: CarteCompte): boolean {
	if (c.etat !== 'a_regarder' || caisseACompter(c) || c.sessionOuverte) return false;
	const ecartSansTuile = (c.ecart ?? 0) !== 0 && c.lignesOuvertes === 0;
	return c.constate === null || c.ancien || c.nonPointees === 0 || ecartSansTuile;
}

export const caisseACompter = (c: CarteCompte) =>
	c.compte.type === 'caisse' && c.constate === null && !c.sessionOuverte;

/** Sans relevé sur l'Exercice : aucun Compte pointable n'a ni ligne ni solde à comparer. */
export function sansReleve(
	j: Pick<GrandJournal, 'lignesReleve'>,
	cartes: readonly CarteCompte[],
	e: Exercice
): boolean {
	const pointables = cartes.filter((c) => estPointable(c.compte));
	return (
		pointables.length > 0 &&
		pointables.every((c) => c.dateConstat === null) &&
		!j.lignesReleve.some(
			(l) =>
				pointables.some((c) => c.compte.id === l.compteId) &&
				l.date >= (e.debut as DateCivile) &&
				l.date <= (e.fin as DateCivile)
		)
	);
}

/** Du plus grave au plus doux. Sans relevé, jamais « Tout est à jour ». */
export function bilan(
	cartes: readonly CarteCompte[],
	taches: readonly Tache[],
	premierReleve: boolean
): Bilan {
	const faux = cartes.filter((c) => c.etat === 'ecart').length;
	if (faux > 0) return { type: 'ecart', comptes: faux };
	// Sans relevé, on commence : un Compte sans solde constaté n'est pas encore une tâche.
	const regardes = (c: CarteCompte) => !premierReleve || c.constate !== null;
	const nombre =
		taches.reduce((n, t) => n + t.compteur, 0) +
		cartes.filter((c) => regardes(c) && aRegarderSeul(c)).length;
	if (nombre > 0) return { type: 'taches', nombre };
	return premierReleve ? { type: 'premier_releve' } : { type: 'a_jour' };
}

/** Clôturé, plus rien n'est à faire : la phrase dit ce que l'Exercice garde. */
export function bilanCloture(cartes: readonly CarteCompte[]): Bilan {
	return { type: 'cloture', comptes: cartes.filter(avecEcart).length };
}

export function phraseBilan(b: Bilan): string {
	if (b.type === 'cloture') {
		if (b.comptes === 0) return 'Exercice clôturé, chaque solde tombe juste.';
		return b.comptes === 1
			? 'Exercice clôturé, 1 Compte garde un Écart.'
			: `Exercice clôturé, ${b.comptes} Comptes gardent un Écart.`;
	}
	if (b.type === 'ecart') {
		return b.comptes === 1
			? '1 Compte ne tombe pas juste.'
			: `${b.comptes} Comptes ne tombent pas juste.`;
	}
	if (b.type === 'taches') {
		return b.nombre === 1 ? '1 petite chose à regarder.' : `${b.nombre} petites choses à regarder.`;
	}
	return b.type === 'a_jour'
		? 'Tout est à jour.'
		: 'Importez votre premier relevé pour commencer le contrôle.';
}

/** Date de la dernière Ligne de relevé pointée, pour « Dernier relevé pointé le 20 octobre. » */
export function dernierPointage(
	j: Pick<GrandJournal, 'lignesReleve' | 'pointages'>,
	e: Exercice
): DateCivile | null {
	const pointees = new Set(j.pointages.flatMap((p) => p.ligneReleveIds));
	const dates = j.lignesReleve
		.filter((l) => pointees.has(l.id) && l.date <= (e.fin as DateCivile))
		.map((l) => l.date)
		.sort();
	return dates.at(-1) ?? null;
}
