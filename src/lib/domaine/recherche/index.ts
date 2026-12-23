/** Recherche FR-11 et `palette` : des fonctions pures sur le grand journal (AD-4). */
import { estARendre, operationsARegler, type FormeLue } from '../creances/sommes.ts';
import type { DateCivile } from '../dates.ts';
import type { GrandJournal, LigneJ, OperationJ } from '../journal.ts';
import { centimes, formaterMontant, lireMontant, type Centimes } from '../montant.ts';
import { montantOperation } from '../operations/lecture.ts';
import { normaliser } from '../operations/suggestions.ts';
import { listeActions, type Action, type Compte, type Nature } from '../parametrage.ts';

export type FiltresRecherche = {
	du?: DateCivile;
	au?: DateCivile;
	texte?: string;
	montant?: Centimes;
	compteId?: number;
	natureId?: number;
	actionId?: number;
	/** Sous-actions d'`actionId` : l'Action comprend les siennes (FR-46). */
	sousActionIds?: readonly number[];
	piece?: 'avec' | 'sans';
	/** Mouvements internes seuls : `?internes=1`. */
	internes?: boolean;
	/** Sommes nées d'une Opération, pas encore réglées en entier. */
	aRegler?: boolean;
	/** Liste déjà calculée : les Opérations anciennes de la tuile `À faire`. */
	ids?: readonly number[];
};

export type Trouvee = {
	operation: OperationJ;
	annulee: boolean;
	/** Ligne dont le montant répond à la recherche, si ce n'est pas celui de l'Opération. */
	ligne: LigneJ | null;
};

/** Une recherche de `250` vise aussi un montant : `Résultat` absent si le texte n'en est pas un. */
export function montantDeTexte(texte: string): Centimes | null {
	const net = texte.trim();
	if (!/^[\d\s  .,]+$/.test(net)) return null;
	const r = lireMontant(net);
	return r.ok && r.valeur !== 0 ? r.valeur : null;
}

function correspondMontant(op: OperationJ, m: Centimes) {
	const total = Math.abs(montantOperation(op)) === m;
	const ligne = op.lignes.find((l) => Math.abs(l.montant) === m) ?? null;
	return { trouve: total || ligne !== null, ligne: total ? null : ligne };
}

function correspondTexte(op: OperationJ, texte: string) {
	return [op.libelle, op.reference, op.tiers, op.note, ...op.lignes.map((l) => l.note)].some(
		(v) => v !== null && normaliser(v).includes(texte)
	);
}

function retenir(op: OperationJ, f: FiltresRecherche, annulee: boolean): Trouvee | null {
	// L'arrivée d'un Mouvement interne compte dans l'Exercice où elle tombe : elle s'y retrouve (FR-31).
	const dates = op.genre === 'interne' ? [op.date, ...op.cotes.map((c) => c.date)] : [op.date];
	if (!dates.some((d) => (!f.du || d >= f.du) && (!f.au || d <= f.au))) return null;
	if (f.compteId !== undefined && !op.cotes.some((c) => c.compteId === f.compteId)) return null;
	if (f.natureId !== undefined && !op.lignes.some((l) => l.natureId === f.natureId)) return null;
	if (f.actionId !== undefined) {
		const cherchees: readonly (number | null)[] = [f.actionId, ...(f.sousActionIds ?? [])];
		if (!op.lignes.some((l) => cherchees.includes(l.actionId))) return null;
	}
	if (f.piece === 'avec' && op.pieces.length === 0) return null;
	if (f.piece === 'sans' && op.pieces.length > 0) return null;
	if (f.internes && op.genre !== 'interne') return null;
	if (f.ids !== undefined && !f.ids.includes(op.id)) return null;

	let ligne: LigneJ | null = null;
	if (f.montant !== undefined) {
		const m = correspondMontant(op, f.montant);
		if (!m.trouve) return null;
		ligne = m.ligne;
	}
	const brut = f.texte?.trim();
	if (brut) {
		const texte = normaliser(brut);
		const montant = montantDeTexte(brut);
		const parMontant = montant === null ? null : correspondMontant(op, montant);
		if (!correspondTexte(op, texte) && !parMontant?.trouve) return null;
		ligne ??= parMontant?.ligne ?? null;
	}
	return { operation: op, annulee, ligne };
}

/** Les plus récentes d'abord. Une Opération annulée reste trouvable, avec son état (O8). */
export function rechercher(
	j: Pick<GrandJournal, 'operations' | 'operationsAnnulees' | 'creancesDettes'>,
	f: FiltresRecherche
): Trouvee[] {
	const trouvees: Trouvee[] = [];
	const dues = f.aRegler ? operationsARegler(j) : null;
	for (const op of j.operations) {
		if (dues !== null && !dues.has(op.id)) continue;
		const t = retenir(op, f, false);
		if (t) trouvees.push(t);
	}
	// Annulée, une somme n'attend plus rien.
	for (const op of dues === null ? j.operationsAnnulees : []) {
		const t = retenir(op, f, true);
		if (t) trouvees.push(t);
	}
	return trouvees.sort(
		(a, b) => b.operation.date.localeCompare(a.operation.date) || b.operation.id - a.operation.id
	);
}

/** « Ligne de 250,00 € dans Autocars, 1 000,00 € » */
export function phraseLigneTrouvee(t: Pick<Trouvee, 'operation' | 'ligne'>): string | null {
	if (t.ligne === null) return null;
	const ligne = formaterMontant(Math.abs(t.ligne.montant) as Centimes);
	const total = formaterMontant(Math.abs(montantOperation(t.operation)) as Centimes);
	return `Ligne de ${ligne} dans ${t.operation.libelle}, ${total}`;
}

export type Noms = {
	comptes: readonly Pick<Compte, 'id' | 'libelle'>[];
	natures: readonly Pick<Nature, 'id' | 'libelle'>[];
	actions: readonly Pick<Action, 'id' | 'libelle'>[];
};

const distincts = <T>(valeurs: readonly T[]) => [...new Set(valeurs)];

function resumer(
	ids: readonly number[],
	noms: readonly { id: number; libelle: string }[],
	pluriel: string
) {
	const [seul] = ids;
	if (ids.length > 1) return `${ids.length} ${pluriel}`;
	return seul === undefined ? '' : (noms.find((n) => n.id === seul)?.libelle ?? '');
}

/** Une Opération sans Ligne déplace de l'argent, ou règle une somme qui compte déjà. */
export function sansLigne(op: FormeLue, naissance: Centimes) {
	if (op.genre === 'interne') return 'Mouvement interne';
	if (estARendre(op, naissance)) return 'Somme à rendre';
	return op.origine === 'cheque_rejete' ? 'Chèque rejeté' : 'Règlement';
}

/** Résumé d'une rangée : « Transport », « 3 Actions », « Sans Action ». */
export function resumeAnalytique(
	op: Pick<OperationJ, 'genre' | 'origine' | 'cotes' | 'lignes'>,
	n: Noms,
	/** Ce que l'Opération a fait naître : une somme reçue à rendre n'a pas de Ligne pour le dire. */
	naissance: Centimes = centimes(0)
) {
	if (op.lignes.length === 0) return { natures: sansLigne(op, naissance), actions: '' };
	const actions = distincts(op.lignes.map((l) => l.actionId));
	const avecAction = actions.filter((a): a is number => a !== null);
	return {
		natures: resumer(distincts(op.lignes.map((l) => l.natureId)), n.natures, 'Natures'),
		actions:
			actions.length > 1
				? `${actions.length} Actions`
				: avecAction.length === 0
					? 'Sans Action'
					: resumer(avecAction, n.actions, 'Actions')
	};
}

/** « CCP », « CCP vers Livret ». Une compensée sans différentiel ne touche aucun Compte. */
export function resumeCompte(op: Pick<OperationJ, 'genre' | 'cotes'>, n: Pick<Noms, 'comptes'>) {
	const nom = (id: number | undefined) => n.comptes.find((c) => c.id === id)?.libelle ?? '';
	if (op.genre === 'interne') {
		const sortant = op.cotes.find((c) => c.montant < 0);
		const entrant = op.cotes.find((c) => c.montant > 0);
		return `${nom(sortant?.compteId)} vers ${nom(entrant?.compteId)}`;
	}
	return op.cotes.length === 0 ? 'Aucun Compte' : nom(op.cotes[0]?.compteId);
}

export type ResultatsPalette = {
	operations: Trouvee[];
	actions: { id: number; libelle: string }[];
};

const LIMITE_PALETTE = 8;

/** Une frappe de montant comme `250` cherche aussi dans les Lignes. */
export function chercherPalette(
	j: Pick<GrandJournal, 'operations' | 'creancesDettes'>,
	actions: readonly Pick<Action, 'id' | 'libelle' | 'actif' | 'parentId'>[],
	texte: string
): ResultatsPalette {
	const net = normaliser(texte);
	if (net === '') return { operations: [], actions: [] };
	// « jeux » propose l'Action et ses sous-actions, même si leur nom ne le répète pas.
	const nomme = (a?: { libelle: string }) => normaliser(a?.libelle ?? '').includes(net);
	return {
		operations: rechercher({ ...j, operationsAnnulees: [] }, { texte }).slice(0, LIMITE_PALETTE),
		actions: listeActions(actions)
			.filter(({ id }) => {
				const a = actions.find((x) => x.id === id);
				return a?.actif && (nomme(a) || nomme(actions.find((x) => x.id === a.parentId)));
			})
			.slice(0, LIMITE_PALETTE)
	};
}
