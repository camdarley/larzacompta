/**
 * Sommes nées dans l'outil (AD-12, O1, F8 à F10) : leur Opération d'origine porte les Lignes, leur
 * règlement n'en porte pas. Une somme sans origine garde l'ancien régime, et ne compte pas ici.
 */
import type { DateCivile } from '../dates.ts';
import type { CreanceDetteJ, GrandJournal, OperationJ } from '../journal.ts';
import { centimes, sommeCentimes, type Centimes } from '../montant.ts';
import { echec, succes, type Resultat } from '../resultat.ts';
import { totalRegle, type PartReglement } from './index.ts';

type Journal = Pick<GrandJournal, 'operations' | 'creancesDettes'>;

export const estNee = (c: Pick<CreanceDetteJ, 'operationId'>) => (c.operationId ?? null) !== null;

/** Une Créance fait entrer de l'argent, une Dette en fait sortir. */
export const signer = (sens: CreanceDetteJ['sens'], montant: Centimes): Centimes =>
	centimes(sens === 'creance' ? montant : 0 - montant);

/** Ce qu'une Opération règle et fait naître, en montants signés. */
export type SommesLiees = {
	regle: Centimes;
	naissance: Centimes;
	/** Vrai même quand les montants se compensent. */
	presentes: boolean;
};

export const SANS_SOMME: SommesLiees = {
	regle: centimes(0),
	naissance: centimes(0),
	presentes: false
};

/** Somme qu'une Opération fait naître, avant ou après son écriture. */
export type Naissance = {
	sens: CreanceDetteJ['sens'];
	montant: Centimes;
	/** Dite quand les Lignes de l'Opération ne parlent pas de la somme : un chèque rejeté. */
	actionId?: number | null;
	/** La Facture ou l'Avoir qui la porte (AD-12). */
	factureId?: number;
	/** Une somme déjà en base, saisie avant la 1.3.0 : l'Opération lui donne son origine. */
	creanceId?: number;
};

/** Les sommes liées, avec la naissance que dit la saisie plutôt que celle déjà en base. */
export const avecNaissance = (s: SommesLiees, n: Naissance | null): SommesLiees =>
	n === null ? s : { ...s, naissance: signer(n.sens, n.montant), presentes: true };

/** Ce qui suffit à reconnaître une forme, écrite ou à écrire. */
export type FormeLue = Pick<OperationJ, 'genre' | 'origine'> & {
	cotes: readonly { montant: Centimes }[];
	lignes: readonly unknown[];
};

/** Une somme reçue à rendre : de l'argent entré, aucune Ligne, et une Dette née avec elle (FR-8). */
export const estARendre = (op: FormeLue, naissance: Centimes) =>
	op.genre === 'standard' &&
	op.origine === 'saisie' &&
	op.lignes.length === 0 &&
	(op.cotes[0]?.montant ?? 0) > 0 &&
	naissance < 0;

export type EtatReglement = 'a_regler' | 'partielle' | 'reglee';

export const MOTS_REGLEMENT = { a_regler: 'À régler', partielle: 'Réglée en partie' } as const;

/** « À régler » se déduit de la somme que l'Opération a fait naître (AD-12). Null : sans somme. */
export function reglementDe(
	operationId: number,
	j: Journal
): { etat: EtatReglement; reste: Centimes } | null {
	const c = j.creancesDettes.find((x) => x.operationId === operationId);
	if (c === undefined || c.annuleeLe !== null) return null;
	const regle = totalRegle(c, j);
	const reste = centimes(c.montant - regle);
	return { etat: reste === 0 ? 'reglee' : regle === 0 ? 'a_regler' : 'partielle', reste };
}

/** Opérations dont la somme attend encore tout ou partie de son règlement. */
export const operationsARegler = (j: Journal): ReadonlySet<number> =>
	new Set(
		j.creancesDettes
			.filter((c) => estNee(c) && c.annuleeLe === null && totalRegle(c, j) < c.montant)
			.map((c) => c.operationId as number)
	);

/** Règlements pas encore écrits : seules les sommes nées dans l'outil entrent dans l'équilibre. */
export function sommesDesParts(
	parts: readonly PartReglement[],
	creances: readonly CreanceDetteJ[]
): SommesLiees {
	const regles = parts.flatMap((p) => {
		const c = creances.find((x) => x.id === p.creanceId);
		return c !== undefined && estNee(c) ? [signer(c.sens, p.montant)] : [];
	});
	return { regle: sommeCentimes(regles), naissance: centimes(0), presentes: regles.length > 0 };
}

export function sommesLiees(operationId: number, creances: readonly CreanceDetteJ[]): SommesLiees {
	const nees = creances.filter((c) => c.operationId === operationId);
	const regles = creances
		.filter(estNee)
		.flatMap((c) =>
			c.reglements
				.filter((r) => r.operationId === operationId)
				.map((r) => signer(c.sens, r.montant))
		);
	return {
		regle: sommeCentimes(regles),
		naissance: sommeCentimes(nees.map((c) => signer(c.sens, c.montant))),
		presentes: nees.length + regles.length > 0
	};
}

/** Opérations `standard` actives sans Côté qui règlent la somme : un abandon, ou un Avoir (F10). */
export const abandonsDe = (c: CreanceDetteJ, j: Journal) =>
	j.operations.filter(
		(o) =>
			o.genre === 'standard' &&
			o.cotes.length === 0 &&
			c.reglements.some((r) => r.operationId === o.id)
	);

/** Une somme déjà réglée, même en partie, garde son montant et son sens. */
export function totalAbandonne(c: CreanceDetteJ, j: Journal): Centimes {
	const ids = abandonsDe(c, j).map((o) => o.id);
	return sommeCentimes(
		c.reglements.flatMap((r) => (ids.includes(r.operationId) ? [r.montant] : []))
	);
}

export function controlerMontantDeLaSomme(
	c: CreanceDetteJ,
	n: Naissance,
	j: Journal
): Resultat<true> {
	const change = c.sens !== n.sens || c.montant !== n.montant;
	return change && totalRegle(c, j) > 0
		? echec('somme_reglee', { champ: 'montant' })
		: succes(true);
}

const estRecue = (c: CreanceDetteJ, j: Journal) =>
	(j.operations.find((o) => o.id === c.operationId)?.cotes.length ?? 0) > 0;

const premierReglement = (c: CreanceDetteJ, j: Journal): DateCivile =>
	j.operations
		.filter((o) => c.reglements.some((r) => r.operationId === o.id))
		.map((o) => o.date)
		.reduce((a, b) => (a < b ? a : b));

/** F8, F9 : corriger une Opération garde justes la somme qu'elle fait naître et celles qu'elle règle. */
export function controlerDateDesSommes(
	operationId: number,
	date: DateCivile,
	j: Journal
): Resultat<true> {
	for (const c of j.creancesDettes.filter(estNee)) {
		const reglee = c.operationId === operationId && c.date !== date && totalRegle(c, j) > 0;
		// Une somme reçue suit sa date en banque, tant qu'aucun règlement ne la précède.
		if (reglee && !(estRecue(c, j) && date <= premierReglement(c, j))) {
			return echec('somme_reglee', { champ: 'date' });
		}
		if (c.reglements.some((r) => r.operationId === operationId) && date < c.date) {
			return echec('reglement_anterieur', { champ: 'date' });
		}
	}
	return succes(true);
}

/**
 * F2 : une somme née s'annule avec son Opération, seulement sans règlement. F10 : un règlement ne
 * s'annule pas sous un abandon, qui ne couvrirait plus tout le reste dû.
 */
export function deciderAnnulationSommes(operationId: number, j: Journal): Resultat<true> {
	for (const c of j.creancesDettes.filter(estNee)) {
		if (c.operationId === operationId && totalRegle(c, j) > 0) return echec('somme_reglee');
		if (
			c.reglements.some((r) => r.operationId === operationId) &&
			abandonsDe(c, j).some((o) => o.id !== operationId)
		) {
			return echec('somme_abandonnee');
		}
	}
	return succes(true);
}

/** F8 à F10, relus par `ape verifier` sur la base telle qu'elle est. */
export function violationsSommes(
	j: Pick<GrandJournal, 'operations' | 'creancesDettes'>
): { invariant: string; message: string }[] {
	const actives = new Map(j.operations.map((o) => [o.id, o]));
	const origines = j.creancesDettes.filter(estNee).map((c) => c.operationId);
	return j.creancesDettes.filter(estNee).flatMap((c) => {
		const v: { invariant: string; message: string }[] = [];
		const f8 = (message: string) => v.push({ invariant: 'F8', message });
		const op = actives.get(c.operationId as number);
		if ((op === undefined) !== (c.annuleeLe !== null)) {
			f8(`La somme ${c.id} et son Opération d'origine ne sont pas annulées ensemble.`);
		}
		if (origines.filter((id) => id === c.operationId).length > 1) {
			f8(`L'Opération ${c.operationId} fait naître plusieurs sommes.`);
		}
		if (op !== undefined) {
			if (op.date !== c.date) f8(`La somme ${c.id} n'a pas la date de son Opération d'origine.`);
			const lignes = sommeCentimes(op.lignes.map((l) => l.montant));
			const cotes = sommeCentimes(op.cotes.map((x) => x.montant));
			const attendu = lignes + sommesLiees(op.id, j.creancesDettes).regle - cotes;
			if (attendu !== 0 && attendu > 0 !== (c.sens === 'creance')) {
				f8(`La somme ${c.id} n'a pas le sens de son Opération d'origine.`);
			}
		}
		if (c.reglements.some((r) => (actives.get(r.operationId)?.date ?? c.date) < c.date)) {
			v.push({ invariant: 'F9', message: `Un règlement précède la somme ${c.id}.` });
		}
		if (abandonsDe(c, j).length > 0 && totalRegle(c, j) !== c.montant) {
			v.push({ invariant: 'F10', message: `L'abandon de la somme ${c.id} laisse un reste dû.` });
		}
		return v;
	});
}
