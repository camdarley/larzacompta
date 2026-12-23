/**
 * Balance des comptes (FR-45) : la projection, regroupée par numéro (AD-25). Débit et crédit ne se
 * lisent qu'ici et dans son export (FR-42).
 */
import { formaterDateLongue } from '../dates.ts';
import type { Exercice } from '../exercices.ts';
import type { OperationJ } from '../journal.ts';
import { centimes, sommeCentimes, type Centimes } from '../montant.ts';
import type { Noeud } from './arbre.ts';
import {
	projection,
	type ElementComptable,
	type JournalProjete,
	type Mouvement
} from './projection.ts';
import type { Anomalie, ParametrageEtats } from './resultat.ts';

/** `solde` : débit moins crédit. Négatif, il est créditeur. */
export type Soldes = { debit: Centimes; credit: Centimes; solde: Centimes };

export type ElementBalance = Soldes & { element: ElementComptable; mouvements: Mouvement[] };
export type CompteBalance = Soldes & {
	numero: string;
	libelle: string;
	elements: ElementBalance[];
};

export type Balance = Soldes & {
	exerciceId: number;
	comptes: CompteBalance[];
	/** Comptés dans les totaux comme les autres : il ne leur manque que leur numéro. */
	aNumeroter: ElementBalance[];
	charges: Centimes;
	produits: Centimes;
	/** Produits moins charges : le résultat de l'Exercice. */
	resultat: Centimes;
	anomalies: Anomalie[];
};

function soldesDe(mouvements: readonly { montant: Centimes }[]): Soldes {
	const dans = (positif: boolean) =>
		sommeCentimes(mouvements.map((m) => m.montant).filter((m) => m > 0 === positif));
	const debit = dans(true);
	const credit = centimes(0 - dans(false));
	return { debit, credit, solde: centimes(debit - credit) };
}

function additionner(liste: readonly Soldes[]): Soldes {
	const somme = (cle: keyof Soldes) => sommeCentimes(liste.map((x) => x[cle]));
	return { debit: somme('debit'), credit: somme('credit'), solde: somme('solde') };
}

const parLibelle = (a: ElementBalance, b: ElementBalance) =>
	a.element.libelle.localeCompare(b.element.libelle, 'fr') ||
	a.element.cle.localeCompare(b.element.cle);

export function balance(
	j: JournalProjete,
	e: Exercice,
	p: ParametrageEtats,
	parametrageDe?: (x: Exercice) => ParametrageEtats
): Balance {
	const { mouvements, desequilibrees } = projection(j, e, p, parametrageDe);
	const elements = [...Map.groupBy(mouvements, (m) => m.element.cle).values()]
		.map((siens): ElementBalance => ({
			element: (siens[0] as Mouvement).element,
			...soldesDe(siens),
			mouvements: siens.toSorted(
				(a, b) =>
					Number(b.ouverture) - Number(a.ouverture) ||
					a.date.localeCompare(b.date) ||
					(a.operationId ?? 0) - (b.operationId ?? 0)
			)
		}))
		.sort(parLibelle);
	const numerotes = Map.groupBy(
		elements.filter((x) => x.element.numero !== null),
		(x) => x.element.numero as string
	);
	const resultat = elements.filter((x) => x.element.resultat);
	const enProduit = (x: ElementBalance) => x.element.colonne === 'recette';
	const charges = sommeCentimes(resultat.filter((x) => !enProduit(x)).map((x) => x.solde));
	const produits = centimes(
		0 - sommeCentimes(resultat.filter((x) => enProduit(x)).map((x) => x.solde))
	);
	return {
		exerciceId: e.id,
		...additionner(elements),
		comptes: [...numerotes]
			.map(([numero, siens]) => ({
				numero,
				libelle: siens.map((x) => x.element.libelle).join(', '),
				...additionner(siens),
				elements: siens
			}))
			.sort((a, b) => (a.numero < b.numero ? -1 : 1)),
		aNumeroter: elements.filter((x) => x.element.numero === null),
		charges,
		produits,
		resultat: centimes(produits - charges),
		anomalies:
			desequilibrees.length === 0
				? []
				: [{ code: 'anomalie_balance', details: { operations: desequilibrees.length } }]
	};
}

/** Le tableau dépliable a trois colonnes de montants : ici débit, crédit et solde. */
const colonnes = (s: Soldes) => ({ recettes: s.debit, depenses: s.credit, resultat: s.solde });

type Pieces = ReadonlyMap<number, Pick<OperationJ, 'pieces'>>;

function noeudMouvement(m: Mouvement, parent: string, rang: number, operations: Pieces): Noeud {
	const base = { ...colonnes(soldesDe([m])), libelle: m.libelle, enfants: [] };
	if (m.operationId === null) {
		const libelle = m.ouverture ? m.libelle : `${formaterDateLongue(m.date)}, ${m.libelle}`;
		return { ...base, libelle, cle: `${parent}-r${rang}`, type: 'nature' };
	}
	return {
		...base,
		cle: `${parent}-o${m.operationId}`,
		type: 'ligne',
		ligne: {
			id: m.operationId,
			operationId: m.operationId,
			date: m.date,
			libelle: m.libelle,
			montant: m.montant,
			estReduction: false,
			exerciceRattachementId: 0,
			pieces: operations.get(m.operationId)?.pieces ?? []
		}
	};
}

function noeudElement(
	x: ElementBalance,
	parent: string,
	operations: Pieces,
	href?: (source: ElementComptable['source']) => string | undefined
): Noeud {
	const cle = `${parent}-${x.element.cle}`;
	const adresse = href?.(x.element.source);
	return {
		cle,
		type: 'nature',
		libelle: x.element.libelle,
		...colonnes(x),
		...(adresse === undefined ? {} : { href: adresse }),
		enfants: x.mouvements.map((m, i) => noeudMouvement(m, cle, i, operations))
	};
}

/** Du numéro aux Opérations. L'étape des éléments ne sert que s'ils sont plusieurs à le partager. */
export function noeudsBalance(
	b: Balance,
	operations: Pieces,
	href?: (source: ElementComptable['source']) => string | undefined
): Noeud[] {
	const numerotes = b.comptes.map((c): Noeud => {
		const cle = `b${c.numero}`;
		const [seul] = c.elements;
		return {
			cle,
			type: 'compte',
			numero: c.numero,
			libelle: c.libelle,
			...colonnes(c),
			enfants:
				c.elements.length === 1 && seul
					? seul.mouvements.map((m, i) => noeudMouvement(m, cle, i, operations))
					: c.elements.map((x) => noeudElement(x, cle, operations))
		};
	});
	if (b.aNumeroter.length === 0) return numerotes;
	return [
		...numerotes,
		{
			cle: 'bx',
			type: 'section',
			libelle: 'À numéroter',
			...colonnes(additionner(b.aNumeroter)),
			enfants: b.aNumeroter.map((x) => noeudElement(x, 'bx', operations, href))
		}
	];
}
