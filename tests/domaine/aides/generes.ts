/** Journaux tirés au hasard, partagés par les propriétés du résultat, des sommes et de la Balance. */
import fc from 'fast-check';
import type { CreanceDetteJ, GrandJournal, OperationJ } from '#lib/domaine/journal.ts';
import { centimes } from '#lib/domaine/montant.ts';
import { CCP, E2025, E2026, journal, LIVRET, operationJ, REPERE } from './journal.ts';

const c = centimes;

/** Journal généré : formes réelles, y compris réductions, neutres, rattachements et transits. */
const arbitraireOperation = fc.record({
	jour: fc.integer({ min: 0, max: 700 }),
	montant: fc.integer({ min: -500_000, max: 500_000 }).filter((m) => m !== 0),
	nature: fc.constantFrom(1, 2, 3),
	action: fc.constantFrom(null, 1, 2),
	reduction: fc.boolean(),
	anterieure: fc.boolean(),
	avance: fc.boolean(),
	compte: fc.constantFrom(1, 2),
	interne: fc.boolean(),
	ecart: fc.integer({ min: 0, max: 30 })
});

function dateDe(jour: number): string {
	const t = Date.UTC(2025, 8, 1) + jour * 86_400_000;
	return new Date(t).toISOString().slice(0, 10);
}

type OperationGeneree = typeof arbitraireOperation extends fc.Arbitrary<infer T> ? T : never;

function genere(ops: OperationGeneree[]): GrandJournal {
	return journal({
		exercices: [REPERE, E2025, E2026],
		comptes: [CCP, LIVRET],
		ancres: [
			{ compteId: 1, exerciceId: E2025.id, solde: c(1000_00) },
			{ compteId: 2, exerciceId: E2025.id, solde: c(50_00) }
		],
		operations: ops.map((o, i): OperationJ => {
			const id = i + 1;
			const date = dateDe(o.jour);
			const exercice = date < (E2026.debut as string) ? E2025 : E2026;
			if (o.interne) {
				const autre = o.compte === 1 ? 2 : 1;
				return {
					...operationJ({ id, date, montant: 0 }),
					genre: 'interne',
					lignes: [],
					cotes: [
						{
							id: id * 10,
							operationId: id,
							compteId: o.compte,
							date,
							montant: c(-Math.abs(o.montant))
						},
						{
							id: id * 10 + 1,
							operationId: id,
							compteId: autre,
							date: dateDe(o.jour + o.ecart),
							montant: c(Math.abs(o.montant))
						}
					]
				};
			}
			const avance = o.avance && exercice.id === E2025.id;
			const rattachement = avance
				? E2026.id
				: o.anterieure
					? exercice.id === E2026.id
						? E2025.id
						: REPERE.id
					: exercice.id;
			const base = operationJ({ id, date, montant: o.montant });
			return {
				...base,
				cotes: [{ id: id * 10, operationId: id, compteId: o.compte, date, montant: c(o.montant) }],
				lignes: [
					{
						...base.lignes[0]!,
						natureId: o.nature,
						actionId: o.action,
						estReduction: o.reduction,
						exerciceRattachementId: rattachement
					}
				]
			};
		})
	});
}

/** Mouvements de toute forme : réductions, neutres, rattachements, avances et transits. */
export const journaux = fc.array(arbitraireOperation, { maxLength: 40 }).map(genere);

export function op(id: number, date: string, cote: number, ligne: number): OperationJ {
	const base = operationJ({ id, date });
	const exercice = date < (E2026.debut as string) ? E2025.id : E2026.id;
	return {
		...base,
		cotes: cote === 0 ? [] : [{ ...base.cotes[0]!, montant: c(cote) }],
		lignes:
			ligne === 0
				? []
				: [{ ...base.lignes[0]!, montant: c(ligne), exerciceRattachementId: exercice }]
	};
}

export function somme(partiel: Partial<CreanceDetteJ> = {}): CreanceDetteJ {
	return {
		id: 1,
		sens: 'dette',
		tiers: 'Autocars fictifs',
		motif: 'Sortie',
		montant: c(100_00),
		date: '2026-10-05',
		actionId: null,
		note: null,
		annuleeLe: null,
		reglements: [],
		operationId: 1,
		...partiel
	};
}
export const regle = (operationId: number, montant: number) => ({
	operationId,
	montant: c(montant)
});
const jour = (n: number) =>
	new Date(Date.UTC(2025, 8, 1) + Math.min(n, 729) * 86_400_000).toISOString().slice(0, 10);
const histoire = fc.record({
	sorte: fc.constantFrom('nee', 'a_rendre', 'ancienne', 'reprise'),
	sens: fc.constantFrom('creance', 'dette'),
	montant: fc.integer({ min: 1, max: 500_000 }),
	jour: fc.integer({ min: 0, max: 729 }),
	reglements: fc.array(
		fc.record({
			delai: fc.integer({ min: 0, max: 500 }),
			part: fc.integer({ min: 1, max: 100 }),
			autre: fc.integer({ min: 0, max: 5000 }),
			annule: fc.boolean()
		}),
		{ maxLength: 3 }
	),
	issue: fc.constantFrom('ouverte', 'abandonnee', 'avoir', 'annulee'),
	neutre: fc.boolean()
});
type Histoire = typeof histoire extends fc.Arbitrary<infer T> ? T : never;

function raconter(histoires: Histoire[]): GrandJournal {
	const operations: OperationJ[] = [];
	const creancesDettes: CreanceDetteJ[] = [];
	let id = 0;
	const ajouter = (date: string, cote: number, ligne: number, nature = 1) => {
		const o = op(++id, date, cote, ligne);
		operations.push({ ...o, lignes: o.lignes.map((l) => ({ ...l, natureId: nature })) });
		return id;
	};
	const creer = (x: Partial<CreanceDetteJ>) => {
		const s = somme({ ...x, id: creancesDettes.length + 1, reglements: [] });
		creancesDettes.push(s);
		return s;
	};
	for (const h of histoires) {
		const nee = h.sorte === 'nee' || h.sorte === 'a_rendre';
		const sens = h.sorte === 'a_rendre' ? 'dette' : h.sens;
		const s = sens === 'creance' ? 1 : -1;
		const date = h.sorte === 'reprise' ? '2025-08-31' : jour(h.jour);
		if (nee && h.issue === 'annulee') {
			creer({
				sens,
				montant: c(h.montant),
				date,
				operationId: ++id,
				annuleeLe: '2027-10-01T10:00:00.000Z'
			});
			continue;
		}
		const origine = !nee
			? null
			: h.sorte === 'a_rendre'
				? ajouter(date, h.montant, 0)
				: ajouter(date, 0, s * h.montant, h.neutre ? 3 : 1);
		const dette = creer({ sens, montant: c(h.montant), date, operationId: origine });
		let reste = h.montant;
		let dernier = h.sorte === 'reprise' ? 0 : h.jour;
		for (const r of h.reglements) {
			const part = Math.min(reste, Math.ceil((h.montant * r.part) / 100));
			if (part === 0) break;
			dernier += r.delai;
			// L'ancien régime garde des Lignes pour la part réglée.
			const paye = ajouter(jour(dernier), s * (part + r.autre), s * (r.autre + (nee ? 0 : part)));
			dette.reglements.push(regle(paye, part));
			if (r.annule) operations.pop();
			else reste -= part;
		}
		if (!nee || reste === 0) continue;
		const fin = jour(dernier + 20);
		if (h.issue === 'abandonnee') {
			dette.reglements.push(regle(ajouter(fin, 0, -s * reste), reste));
		}
		if (h.issue === 'avoir' && sens === 'creance') {
			const avoir = ajouter(fin, 0, -h.montant);
			dette.reglements.push(regle(avoir, reste));
			if (reste < h.montant) {
				creer({ sens: 'dette', montant: c(h.montant - reste), date: fin, operationId: avoir });
			}
		}
	}
	return journal({
		exercices: [REPERE, E2025, E2026],
		comptes: [CCP, LIVRET],
		ancres: [{ compteId: 1, exerciceId: E2025.id, solde: c(1000_00) }],
		operations,
		creancesDettes
	});
}

/** Sommes nées, à rendre, reprises ou anciennes, réglées, abandonnées ou annulées. */
export const journauxDeSommes = fc.array(histoire, { maxLength: 15 }).map(raconter);
