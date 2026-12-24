/**
 * Compléter une somme saisie avant la 1.3.0 (FR-25) : sans Opération d'origine, elle ne compterait
 * qu'à son règlement. Sa Nature la fait compter à sa date, comme les nouvelles (AD-12).
 */
import { exerciceDeDate } from '../etats/soldes.ts';
import type { Exercice } from '../exercices.ts';
import type { CreanceDetteJ, GrandJournal } from '../journal.ts';
import { centimes, type Centimes } from '../montant.ts';
import type { Brouillon } from '../operations/validation.ts';
import type { Nature } from '../parametrage.ts';
import { designe, natureCourante } from '../parametrage.ts';
import { totalRegle } from './index.ts';
import { estNee, signer } from './sommes.ts';

export type Completion = {
	exercice: Pick<Exercice, 'id' | 'libelle'>;
	reste: Centimes;
	/** Déjà réglé, et déjà compté : cette part garde ses Lignes. */
	regle: Centimes;
	/** Celle d'une Facture ou d'un Avoir : une Nature neutre n'y convient pas. */
	deFacture: boolean;
};

/**
 * Null : rien à demander. Soldée, reprise d'avant l'outil ou d'un Exercice clôturé, elle garde son
 * régime. Une Facture encaissée en partie aussi : sa Créance suit le document, et ne se coupe pas.
 */
export function completionDe(
	c: CreanceDetteJ,
	j: Pick<GrandJournal, 'operations' | 'exercices'>
): Completion | null {
	if (estNee(c) || c.annuleeLe !== null) return null;
	const exercice = exerciceDeDate(j.exercices, c.date);
	if (exercice?.statut !== 'ouvert') return null;
	const regle = totalRegle(c, j);
	const reste = centimes(c.montant - regle);
	if (reste <= 0 || (c.factureId != null && regle > 0)) return null;
	return { exercice, reste, regle, deFacture: c.factureId != null };
}

export const sommesACompleter = (
	j: Pick<GrandJournal, 'operations' | 'exercices' | 'creancesDettes'>,
	e: Pick<Exercice, 'id'>
) => j.creancesDettes.filter((c) => completionDe(c, j)?.exercice.id === e.id).length;

/**
 * Une Nature neutre convient à une somme qui n'est ni une dépense, ni une recette, comme une caution
 * reçue puis due. Une Facture ou son Avoir compte toujours, et « Somme à rendre » ne se dit que d'une
 * Dette.
 */
export const natureDeCompletion = (
	n: Pick<Nature, 'actif' | 'neutre' | 'codeSysteme' | 'role'>,
	c: { sens: CreanceDetteJ['sens']; factureId?: number | null }
) =>
	natureCourante(n) ||
	(n.actif &&
		n.neutre &&
		// Un bien ou une subvention se désigne : cela se fait à la saisie d'une Opération.
		!designe(n) &&
		c.factureId == null &&
		(n.codeSysteme === null || (n.codeSysteme === 'somme_a_rendre' && c.sens === 'dette')));

export function brouillonCompletion(
	c: CreanceDetteJ,
	reste: Centimes,
	natureId: number
): Brouillon {
	const deFacture = c.factureId != null;
	return {
		genre: 'standard',
		origine: 'saisie',
		date: c.date,
		libelle: c.motif,
		reference: c.factureNumero ?? null,
		modePaiement: null,
		note: c.note,
		tiers: c.tiers,
		// Le PDF d'une Facture ou d'un Avoir le justifie déjà.
		sansPiece: deFacture,
		cotes: [],
		lignes: [
			{
				montant: signer(c.sens, reste),
				// La Dette d'un Avoir rend une recette, elle n'est pas une dépense.
				estReduction: deFacture && c.sens === 'dette',
				natureId,
				actionId: c.actionId,
				exerciceRattachementId: null,
				note: null
			}
		]
	};
}
