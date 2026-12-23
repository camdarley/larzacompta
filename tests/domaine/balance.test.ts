import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { balance, noeudsBalance, type Balance } from '#lib/domaine/etats/balance.ts';
import { modeleBalance } from '#lib/domaine/etats/documents.ts';
import { completerNumeros } from '#lib/domaine/etats/projection.ts';
import { compteDeResultat, type ParametrageEtats } from '#lib/domaine/etats/resultat.ts';
import { etatTresorerie } from '#lib/domaine/etats/tresorerie.ts';
import type { Exercice } from '#lib/domaine/exercices.ts';
import type { GrandJournal } from '#lib/domaine/journal.ts';
import { centimes } from '#lib/domaine/montant.ts';
import { E2025, E2026, journal, operationJ, REPERE } from './aides/journal.ts';
import { journaux, journauxDeSommes, op, regle, somme } from './aides/generes.ts';

const c = centimes;
const P: ParametrageEtats = {
	groupes: [{ id: 1, libelle: 'Fonctionnement', ordre: 1 }],
	natures: [
		{
			id: 1,
			libelle: 'Buvette',
			groupeId: 1,
			neutre: false,
			numeroDepense: '607',
			numeroRecette: '707'
		},
		{ id: 2, libelle: 'Spectacle', groupeId: 1, neutre: false },
		{
			id: 3,
			libelle: 'Caution',
			groupeId: 1,
			neutre: true,
			numeroDepense: '467',
			numeroRecette: '467'
		}
	],
	actions: [],
	comptes: [
		{ id: 1, libelle: 'CCP', type: 'banque', ordre: 1, actif: true, numero: '512' },
		{ id: 2, libelle: 'Livret', type: 'epargne', ordre: 2, actif: true, numero: '5121' }
	]
};
/** Numéro → solde : ce qu'une personne comptable lit d'abord. */
const soldes = (b: Balance) => Object.fromEntries(b.comptes.map((x) => [x.numero, x.solde]));
const solde = (b: Balance, numero: string) => soldes(b)[numero] ?? 0;

describe('FR-45 : balance des comptes', () => {
	it('ouvre avec les soldes de départ, face au report', () => {
		const b = balance(journal(), E2026, P);
		expect(soldes(b)).toEqual({ '110': -1000_00, '512': 1000_00 });
		expect([b.debit, b.credit, b.solde]).toEqual([1000_00, 1000_00, 0]);
	});

	it('range achats et ventes de la même Nature sous deux numéros', () => {
		const j = journal({
			ancres: [],
			operations: [operationJ({ id: 1, montant: -80_00 }), operationJ({ id: 2, montant: 200_00 })]
		});
		const b = balance(j, E2026, P);
		expect(soldes(b)).toEqual({ '512': 120_00, '607': 80_00, '707': -200_00 });
		expect(b).toMatchObject({ charges: 80_00, produits: 200_00, resultat: 120_00 });
		expect(b.comptes.find((x) => x.numero === '512')).toMatchObject({
			debit: 200_00,
			credit: 80_00
		});
	});

	it('une dépense remboursée vient en moins de la charge', () => {
		const rendu = operationJ({ id: 1, montant: 15_00 });
		const j = journal({
			ancres: [],
			operations: [{ ...rendu, lignes: rendu.lignes.map((l) => ({ ...l, estReduction: true })) }]
		});
		expect(soldes(balance(j, E2026, P))).toEqual({ '512': 15_00, '607': -15_00 });
	});

	it('une facture à régler compte en charge et en dette, son règlement solde la dette', () => {
		const avant = journal({
			ancres: [],
			operations: [op(1, '2026-10-05', 0, -100_00)],
			creancesDettes: [somme()]
		});
		expect(soldes(balance(avant, E2026, P))).toEqual({ '401': -100_00, '607': 100_00 });
		const apres = {
			...avant,
			operations: [...avant.operations, op(2, '2026-11-05', -60_00, 0)],
			creancesDettes: [somme({ reglements: [regle(2, 60_00)] })]
		};
		expect(soldes(balance(apres, E2026, P))).toEqual({
			'401': -40_00,
			'512': -60_00,
			'607': 100_00
		});
	});

	it('une somme reçue à rendre va chez les autres tiers', () => {
		const j = journal({
			ancres: [],
			operations: [op(1, '2026-10-05', 50_00, 0)],
			creancesDettes: [somme({ montant: c(50_00) })]
		});
		expect(soldes(balance(j, E2026, P))).toEqual({ '467': -50_00, '512': 50_00 });
	});

	it('une créance reprise vient du report, et son encaissement ne touche aucun résultat', () => {
		const paye = op(2, '2026-11-05', 70_00, 70_00);
		const j = journal({
			ancres: [],
			operations: [
				{ ...paye, lignes: paye.lignes.map((l) => ({ ...l, exerciceRattachementId: E2025.id })) }
			],
			creancesDettes: [
				somme({
					sens: 'creance',
					montant: c(70_00),
					date: '2026-08-31',
					operationId: null,
					reglements: [regle(2, 70_00)]
				})
			]
		});
		const b = balance(j, E2026, P);
		expect(soldes(b)).toEqual({ '110': -70_00, '411': 0, '512': 70_00 });
		expect(b.resultat).toBe(0);
	});

	it('une avance attend en 486, puis compte dans l’Exercice visé', () => {
		const paye = op(1, '2026-06-01', -90_00, -90_00);
		const j = journal({
			ancres: [],
			operations: [
				{ ...paye, lignes: paye.lignes.map((l) => ({ ...l, exerciceRattachementId: E2026.id })) }
			]
		});
		expect(soldes(balance(j, E2025, P))).toEqual({ '486': 90_00, '512': -90_00 });
		expect(soldes(balance(j, E2026, P))).toEqual({ '486': 0, '512': -90_00, '607': 90_00 });
	});

	it('un virement à cheval sur deux Exercices attend en 58', () => {
		const base = operationJ({ id: 1, date: '2026-08-31', montant: -30_00 });
		const [cote] = base.cotes;
		const j = journal({
			ancres: [],
			operations: [
				{
					...base,
					genre: 'interne',
					lignes: [],
					cotes: [cote!, { ...cote!, id: 99, compteId: 2, date: '2026-09-02', montant: c(30_00) }]
				}
			]
		});
		expect(soldes(balance(j, E2025, P))).toEqual({ '512': -30_00, '58': 30_00 });
		expect(soldes(balance(j, E2026, P))).toEqual({ '512': -30_00, '5121': 30_00, '58': 0 });
	});

	it('réunit à part ce qui n’a pas de numéro, sans l’écarter des totaux', () => {
		const achat = operationJ({ id: 1, montant: -80_00 });
		const j = journal({
			ancres: [],
			operations: [{ ...achat, lignes: achat.lignes.map((l) => ({ ...l, natureId: 2 })) }]
		});
		const b = balance(j, E2026, P);
		expect(b.aNumeroter.map((x) => [x.element.libelle, x.solde, x.element.source])).toEqual([
			['Spectacle, dépenses', 80_00, { type: 'nature', id: 2 }]
		]);
		expect([b.debit, b.credit, b.resultat]).toEqual([80_00, 80_00, -80_00]);
		const dernier = noeudsBalance(b, new Map(), (s) => `/${s?.type}/${s?.id}`).at(-1);
		expect(dernier).toMatchObject({ libelle: 'À numéroter', enfants: [{ href: '/nature/2' }] });
	});

	it('se déplie du numéro aux Opérations, par élément quand ils sont plusieurs', () => {
		const p = {
			...P,
			comptes: P.comptes.map((x) => ({ ...x, numero: '512' }))
		};
		const base = operationJ({ id: 7, montant: -80_00 });
		const j = journal({
			operations: [
				base,
				{
					...operationJ({ id: 8, montant: 5_00 }),
					cotes: [{ ...operationJ({ id: 8, montant: 5_00 }).cotes[0]!, compteId: 2 }]
				}
			]
		});
		const noeuds = noeudsBalance(balance(j, E2026, p), new Map());
		const banque = noeuds.find((n) => n.numero === '512');
		expect(banque?.libelle).toBe('CCP, Livret');
		expect(banque?.enfants.map((n) => n.libelle)).toEqual(['CCP', 'Livret']);
		expect(banque?.enfants[0]?.enfants.map((n) => n.ligne?.operationId)).toEqual([undefined, 7]);
		const achats = noeuds.find((n) => n.numero === '607');
		expect(achats?.enfants.map((n) => n.ligne?.operationId)).toEqual([7]);
	});

	it('dit une Opération qui ne s’équilibre pas, sans cacher les chiffres', () => {
		const b = balance(
			journal({ ancres: [], operations: [op(1, '2026-10-05', -90_00, -80_00)] }),
			E2026,
			P
		);
		expect(b.anomalies).toEqual([{ code: 'anomalie_balance', details: { operations: 1 } }]);
		expect(b.debit).not.toBe(b.credit);
	});

	it('une Opération fausse l’an passé se signale encore, malgré le report', () => {
		const j = journal({ ancres: [], operations: [op(1, '2026-06-01', -90_00, -80_00)] });
		expect(balance(j, E2026, P).anomalies).toEqual([
			{ code: 'anomalie_balance', details: { operations: 1 } }
		]);
	});

	it('distingue les deux sens d’une Nature au même numéro', () => {
		const p = {
			...P,
			natures: [{ ...P.natures[0]!, numeroDepense: '707', numeroRecette: '707' }]
		};
		const j = journal({
			ancres: [],
			operations: [operationJ({ id: 1, montant: -80_00 }), operationJ({ id: 2, montant: 200_00 })]
		});
		const b = balance(j, E2026, p);
		const ventes = b.comptes.find((x) => x.numero === '707');
		expect(ventes?.libelle).toBe('Buvette, dépenses, Buvette, recettes');
		const m = modeleBalance(b, E2026, 'APE fictive');
		expect(m.sections[0]!.tableau!.rangees.map((r) => r.cellules[1])).toEqual([
			'CCP',
			'Buvette, dépenses, Buvette, recettes',
			'Buvette, dépenses',
			'Buvette, recettes',
			''
		]);
	});

	it('une somme neutre suit ses deux numéros, quel que soit l’ordre des Opérations', () => {
		const p = {
			...P,
			natures: [{ ...P.natures[2]!, id: 1, numeroDepense: '4671', numeroRecette: '4672' }]
		};
		const operations = [
			operationJ({ id: 1, montant: -80_00 }),
			operationJ({ id: 2, montant: 200_00 })
		];
		for (const ops of [operations, operations.toReversed()])
			expect(soldes(balance(journal({ ancres: [], operations: ops }), E2026, p))).toEqual({
				'4671': 80_00,
				'4672': -200_00,
				'512': 120_00
			});
	});

	it('une Nature devenue neutre après la clôture garde un compte de charge', () => {
		const fige: ParametrageEtats = {
			...P,
			natures: [
				{ id: 1, libelle: 'Assurance', groupeId: 1, neutre: false },
				{ id: 2, libelle: 'Spectacle', groupeId: 1, neutre: false }
			]
		};
		const courant = {
			...P,
			natures: fige.natures.map((n) => ({
				...n,
				neutre: true,
				numeroDepense: '467',
				numeroRecette: '467'
			}))
		};
		expect(completerNumeros(fige, courant).natures).toMatchObject([
			{ numeroDepense: '616', numeroRecette: '758' },
			{ numeroDepense: '658', numeroRecette: '758' }
		]);
	});

	it('lit le numéro courant quand la clôture n’en avait pas figé', () => {
		const fige: ParametrageEtats = {
			...P,
			natures: [{ id: 1, libelle: 'Bar', groupeId: 1, neutre: false, numeroDepense: '6071' }],
			comptes: [{ id: 1, libelle: 'CCP', type: 'banque', ordre: 1, actif: true }]
		};
		const lu = completerNumeros(fige, P);
		expect(lu.natures[0]).toMatchObject({
			libelle: 'Bar',
			numeroDepense: '6071',
			numeroRecette: '707'
		});
		expect(lu.comptes[0]?.numero).toBe('512');
	});
});

describe('propriétés de la Balance', () => {
	const verifier = (j: GrandJournal, apres = P) => {
		const lu = (e: Exercice) => (e.id === E2026.id ? apres : P);
		const lire = (e: Exercice) => balance(j, e, lu(e), lu);
		for (const e of [E2025, E2026]) {
			const b = lire(e);
			expect(b.anomalies).toEqual([]);
			expect(b.debit).toBe(b.credit);
			expect(b.resultat).toBe(compteDeResultat(j, e, lu(e)).resultat);
			const t = etatTresorerie(j, e, P);
			for (const x of t.comptes) {
				const numero = P.comptes.find((y) => y.id === x.compteId)!.numero as string;
				expect(solde(b, numero)).toBe(x.fin);
			}
			expect(solde(b, '411')).toBe(t.creances);
		}
		// Le résultat de l'année rejoint le report de la suivante, et chaque solde se reprend.
		const [fin, suite] = [lire(E2025), lire(E2026)];
		const ouverture = (numero: string) =>
			suite.comptes
				.find((x) => x.numero === numero)
				?.elements.flatMap((x) => x.mouvements)
				.filter((m) => m.ouverture)
				.reduce((s, m) => s + m.montant, 0) ?? 0;
		for (const n of ['401', '411', '467', '486', '487', '512', '5121', '58'])
			expect([n, ouverture(n)]).toEqual([n, solde(fin, n)]);
		expect(ouverture('110')).toBe(solde(fin, '110') - fin.resultat);
	};

	it('totaux égaux, résultat, trésorerie et reprise d’une année à l’autre', () => {
		fc.assert(fc.property(journaux, (j) => verifier(j)));
	});

	it('de même si une Nature devient neutre, ou cesse de l’être, entre deux Exercices', () => {
		for (const id of [1, 2, 3]) {
			const apres = {
				...P,
				natures: P.natures.map((n) =>
					n.id === id
						? { ...n, neutre: !n.neutre, numeroDepense: undefined, numeroRecette: undefined }
						: n
				)
			};
			fc.assert(fc.property(journaux, (j) => verifier(j, apres)));
		}
	});

	it('de même avec des sommes nées, reprises, réglées, abandonnées ou annulées', () => {
		fc.assert(
			fc.property(journauxDeSommes, (j) => verifier(j)),
			{ numRuns: 300 }
		);
	});
});

describe('document de la Balance', () => {
	it('donne les mêmes chiffres que l’écran, avec ce qui reste à numéroter', () => {
		const achat = operationJ({ id: 1, montant: -80_00 });
		const j = journal({
			exercices: [REPERE, E2025, E2026],
			operations: [
				operationJ({ id: 2, montant: 200_00 }),
				{ ...achat, lignes: achat.lignes.map((l) => ({ ...l, natureId: 2 })) }
			]
		});
		const b = balance(j, E2026, P);
		const m = modeleBalance(b, E2026, 'APE fictive');
		const rangees = m.sections[0]!.tableau!.rangees.map((r) =>
			r.cellules.map((x) => (x !== null && typeof x === 'object' ? x.montant : x))
		);
		expect(rangees).toEqual([
			['110', 'Report des années précédentes', 0, 1000_00, -1000_00],
			['512', 'CCP', 1200_00, 80_00, 1120_00],
			['707', 'Buvette', 0, 200_00, -200_00],
			['À numéroter', 'Spectacle, dépenses', 80_00, 0, 80_00],
			['Total', '', 1280_00, 1280_00, 0]
		]);
		expect(m.sections[0]!.phrases.join(' ')).toContain('120,00');
	});
});
