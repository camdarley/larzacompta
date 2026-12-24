import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { lignesCalculees, planDuBien } from '#lib/domaine/biens/amortissement.ts';
import { violationsBiens } from '#lib/domaine/biens/verification.ts';
import { jours360 } from '#lib/domaine/dates.ts';
import { balance, type Balance } from '#lib/domaine/etats/balance.ts';
import {
	compteDeResultat,
	equationDeControle,
	resultatParAction,
	type ParametrageEtats
} from '#lib/domaine/etats/resultat.ts';
import { bornesExercice, type Exercice } from '#lib/domaine/exercices.ts';
import type { BienJ, GrandJournal, OperationJ } from '#lib/domaine/journal.ts';
import { centimes, prorata } from '#lib/domaine/montant.ts';
import { journal, operationJ } from './aides/journal.ts';

const c = centimes;
const annee = (id: number, anneeDebut: number): Exercice => ({
	id,
	libelle: `${anneeDebut}-${anneeDebut + 1}`,
	anneeDebut,
	...bornesExercice(anneeDebut, 9),
	statut: 'ouvert'
});
const ANNEES = [1, 2, 3, 4, 5, 6].map((i) => annee(i, 2025 + i));
const [E1, E2] = ANNEES as [Exercice, Exercice];

const nature = (id: number, libelle: string, neutre: boolean, numero: string, code?: string) => ({
	id,
	libelle,
	groupeId: 1,
	neutre,
	numeroDepense: numero,
	numeroRecette: numero,
	codeSysteme: (code ?? null) as never
});
const P: ParametrageEtats = {
	groupes: [{ id: 1, libelle: 'Fonctionnement', ordre: 1 }],
	natures: [
		nature(1, 'Matériel', true, '2154'),
		nature(2, 'Aide à l’équipement', true, '131'),
		nature(3, 'Amortissement', false, '6811', 'amortissement'),
		nature(4, 'Valeur restante', false, '652', 'valeur_sortie'),
		nature(5, 'Part de subvention', false, '747', 'reprise_subvention'),
		nature(6, 'Mobilier', true, '2184')
	],
	actions: [{ id: 1, libelle: 'Buvette', groupeId: 1, parentId: null }],
	comptes: [{ id: 1, libelle: 'CCP', type: 'banque', ordre: 1, actif: true, numero: '512' }]
};

const FRITEUSE: BienJ = {
	id: 1,
	libelle: 'Friteuse',
	miseEnService: '2026-09-01',
	dureeAnnees: 5,
	actionId: 1,
	sortie: null
};

function ligne(id: number, date: string, montant: number, partiel: object): OperationJ {
	const op = operationJ({ id, date, montant });
	return { ...op, lignes: op.lignes.map((l) => ({ ...l, ...partiel })) };
}
const achat = (id: number, date: string, euros: number, natureId = 1) =>
	ligne(id, date, -euros * 100, { natureId, immobilisationId: 1 });
const aide = (id: number, date: string, euros: number) =>
	ligne(id, date, euros * 100, { natureId: 2, subventionId: 1 });

const jeu = (partiel: Partial<GrandJournal> = {}) =>
	journal({
		exercices: ANNEES,
		ancres: [],
		biens: [FRITEUSE],
		operations: [achat(1, '2026-09-01', 3000)],
		...partiel
	});
const avecAide = (partiel: Partial<GrandJournal> = {}) =>
	jeu({
		operations: [achat(1, '2026-09-01', 3000), aide(2, '2026-09-10', 1800)],
		subventions: [
			{
				id: 1,
				libelle: 'Mairie fictive',
				affectations: [{ id: 1, immobilisationId: 1, depuis: '2026-09-01', montant: c(1800_00) }]
			}
		],
		...partiel
	});
const soldes = (b: Balance) =>
	Object.fromEntries(b.comptes.filter((x) => x.solde !== 0).map((x) => [x.numero, x.solde]));

describe('AD-2 : prorata', () => {
	it('arrondit au centime le plus proche, sans perte sur un grand montant', () => {
		expect(prorata(c(100), 1, 3)).toBe(33);
		expect(prorata(c(200), 1, 3)).toBe(67);
		expect(prorata(c(1), 1, 2)).toBe(1);
		expect(prorata(c(9_000_000_000_000_00), 17_999, 18_000)).toBe(899_950_000_000_000);
	});

	it('compte en mois de 30 jours', () => {
		expect(jours360('2026-09-01', '2027-09-01')).toBe(360);
		expect(jours360('2027-01-31', '2027-03-01')).toBe(31);
	});
});

describe('AD-26 : part de chaque année', () => {
	it('une friteuse de 3 000 € sur 5 ans coûte 600 € par année pleine', () => {
		const plan = planDuBien(jeu(), FRITEUSE);
		expect(plan.map((a) => a.part)).toEqual([600_00, 600_00, 600_00, 600_00, 600_00]);
		expect(plan.at(-1)).toMatchObject({ amorti: 3000_00, reste: 0 });
	});

	it('la première année compte au prorata, la dernière prend le reste', () => {
		const b = { ...FRITEUSE, miseEnService: '2027-03-01' };
		const plan = planDuBien(jeu({ biens: [b] }), b);
		expect(plan.map((a) => a.part)).toEqual([300_00, 600_00, 600_00, 600_00, 600_00, 300_00]);
	});

	it('le plan continue au-delà des Exercices ouverts', () => {
		const plan = planDuBien(jeu({ exercices: [E1] }), FRITEUSE);
		expect(plan.map((a) => [a.libelle, a.exerciceId])).toEqual([
			['2026-2027', 1],
			['2027-2028', null],
			['2028-2029', null],
			['2029-2030', null],
			['2030-2031', null]
		]);
	});

	it('sans mise en service, rien ne compte', () => {
		const b = { ...FRITEUSE, miseEnService: null };
		expect(planDuBien(jeu({ biens: [b] }), b)).toEqual([]);
		expect(lignesCalculees(jeu({ biens: [b] }), E1)).toEqual([]);
	});

	it('une facture tardive laisse l’année passée telle quelle et se rattrape ensuite', () => {
		const j = jeu({ operations: [achat(1, '2026-09-01', 3000), achat(2, '2027-10-01', 500)] });
		const plan = planDuBien(j, FRITEUSE);
		expect(plan.map((a) => a.part)).toEqual([600_00, 800_00, 700_00, 700_00, 700_00]);
	});

	it('figure au Compte de résultat et dans l’Action du bien, et mène à lui', () => {
		const cr = compteDeResultat(jeu(), E1, P);
		expect(cr).toMatchObject({ depenses: 600_00, recettes: 0, resultat: -600_00, anomalies: [] });
		const [action] = resultatParAction(jeu(), E1, P).groupes[0]!.actions;
		expect(action).toMatchObject({ actionId: 1, resultat: -600_00 });
		expect(action!.natures[0]).toMatchObject({ libelle: 'Amortissement' });
		expect(action!.natures[0]!.lignes[0]).toMatchObject({ operationId: null, bienId: 1 });
		expect(equationDeControle(jeu(), E1, P)).toMatchObject({ calculees: 600_00, difference: 0 });
	});

	it('la Balance montre le bien, ses amortissements et la part de l’année', () => {
		expect(soldes(balance(jeu(), E1, P))).toEqual({
			'2154': 3000_00,
			'281': -600_00,
			'512': -3000_00,
			'6811': 600_00
		});
		expect(soldes(balance(jeu(), E2, P))).toEqual({
			'110': 600_00,
			'2154': 3000_00,
			'281': -1200_00,
			'512': -3000_00,
			'6811': 600_00
		});
	});
});

describe('subvention et sortie', () => {
	it('1 800 € d’aide comptent 360 € par an : l’année coûte 240 €', () => {
		const cr = compteDeResultat(avecAide(), E1, P);
		expect(cr).toMatchObject({ depenses: 600_00, recettes: 360_00, resultat: -240_00 });
		expect(soldes(balance(avecAide(), E1, P))).toMatchObject({
			'131': -1800_00,
			'139': 360_00,
			'747': -360_00
		});
	});

	it('la sortie compte le reste du coût et le reste de l’aide, puis tout est soldé', () => {
		const sorti: BienJ = {
			...FRITEUSE,
			sortie: { le: '2028-03-01', motif: 'rebut', note: null, venteOperationId: null }
		};
		const j = avecAide({ biens: [sorti] });
		// 600 € d'amorti, puis 300 € et 2 100 € restants.
		expect(compteDeResultat(j, E2, P)).toMatchObject({
			depenses: 2400_00,
			recettes: 1440_00,
			resultat: -960_00
		});
		const b = soldes(balance(j, E2, P));
		expect(b).toEqual({
			'110': 240_00,
			'512': -1200_00,
			'6811': 300_00,
			'652': 2100_00,
			'747': -1440_00
		});
		expect(soldes(balance(j, ANNEES[2]!, P))).toEqual({ '110': 1200_00, '512': -1200_00 });
		expect(lignesCalculees(j, ANNEES[2]!)).toEqual([]);
	});
});

describe('parts plafonnées à ce qui est connu à chaque date', () => {
	const reprises = (j: GrandJournal) => planDuBien(j, FRITEUSE).map((a) => a.reprise);

	it('accordée en deux fois, elle ne compte pas avant d’être accordée', () => {
		const j = avecAide({
			operations: [
				achat(1, '2026-09-01', 3000),
				aide(2, '2026-09-10', 500),
				aide(3, '2027-10-01', 1300)
			]
		});
		expect(reprises(j)).toEqual([100_00, 620_00, 360_00, 360_00, 360_00]);
	});

	it('un bien payé en deux fois ne reprend pas plus que son coût du moment', () => {
		const j = avecAide({
			operations: [
				achat(1, '2026-09-01', 1000),
				achat(3, '2027-10-01', 2000),
				aide(2, '2026-09-10', 1800)
			]
		});
		expect(reprises(j)[0]).toBe(200_00);
		expect(reprises(j).reduce((t, a) => t + a, 0)).toBe(1800_00);
	});

	it('réduite ensuite, elle se corrige dans l’année qui la réduit', () => {
		const j = avecAide();
		j.operations.push(
			ligne(3, '2027-10-01', -300_00, { natureId: 2, subventionId: 1, estReduction: true })
		);
		expect(reprises(j)).toEqual([360_00, 240_00, 300_00, 300_00, 300_00]);
		expect(balance(j, E2, P)).toMatchObject({ anomalies: [] });
	});

	it('deux biens se partagent ce qui est accordé, au centime', () => {
		const sono: BienJ = { ...FRITEUSE, id: 2, libelle: 'Sono' };
		const j = avecAide({
			biens: [FRITEUSE, sono],
			operations: [
				achat(1, '2026-09-01', 3000),
				ligne(2, '2026-09-01', -1000_00, { natureId: 1, immobilisationId: 2 }),
				ligne(3, '2026-09-10', 1000_01, { natureId: 2, subventionId: 1 })
			],
			subventions: [
				{
					id: 1,
					libelle: 'Mairie fictive',
					affectations: [
						{ id: 1, immobilisationId: 1, depuis: '2026-09-01', montant: c(1000_00) },
						{ id: 2, immobilisationId: 2, depuis: '2026-09-01', montant: c(500_00) }
					]
				}
			]
		});
		const total = [FRITEUSE, sono]
			.flatMap((b) => planDuBien(j, b))
			.reduce((t, a) => t + a.reprise, 0);
		expect(total).toBe(1000_01);
	});
});

describe('propriétés', () => {
	const jour = fc
		.tuple(
			fc.integer({ min: 2026, max: 2030 }),
			fc.integer({ min: 1, max: 12 }),
			fc.integer({ min: 1, max: 28 })
		)
		.map(([a, m, d]) => `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`)
		.filter((d) => d >= '2026-09-01');
	const cas = fc.record({
		achats: fc.array(
			fc.record({
				date: jour,
				montant: fc.integer({ min: 1, max: 2_000_000 }),
				natureId: fc.constantFrom(1, 6)
			}),
			{ minLength: 1, maxLength: 3 }
		),
		service: jour,
		dureeAnnees: fc.integer({ min: 1, max: 12 }),
		aide: fc.option(
			fc.record({ date: jour, suite: jour, part: fc.integer({ min: 1, max: 100 }) }),
			{ nil: null }
		),
		sortie: fc.option(jour, { nil: null })
	});

	it('le total des années vaut le coût, chaque année s’équilibre et reprend la précédente', () => {
		fc.assert(
			fc.property(cas, (x) => {
				const premier = x.achats.map((a) => a.date).sort()[0]!;
				const service = x.service < premier ? premier : x.service;
				const cout = x.achats.reduce((t, a) => t + a.montant, 0);
				const bien: BienJ = {
					...FRITEUSE,
					miseEnService: service,
					dureeAnnees: x.dureeAnnees,
					sortie:
						x.sortie === null || x.sortie < service
							? null
							: { le: x.sortie, motif: 'rebut', note: null, venteOperationId: null }
				};
				const montantAide = x.aide ? Math.max(1, Math.floor((cout * x.aide.part) / 100)) : 0;
				const operations = x.achats.map((a, i) =>
					ligne(i + 1, a.date, -a.montant, { natureId: a.natureId, immobilisationId: 1 })
				);
				if (x.aide) {
					// Accordée en deux fois : rien ne compte avant.
					const debut = Math.floor(montantAide / 3);
					const deux = { natureId: 2, subventionId: 1 };
					if (debut > 0) operations.push(ligne(9, x.aide.date, debut, deux));
					operations.push(ligne(10, x.aide.suite, montantAide - debut, deux));
				}
				const j = jeu({
					operations,
					biens: [bien],
					subventions: x.aide
						? [
								{
									id: 1,
									libelle: 'Aide',
									affectations: [
										{ id: 1, immobilisationId: 1, depuis: '2026-09-01', montant: c(montantAide) }
									]
								}
							]
						: []
				});

				if (bien.sortie === null) {
					const plan = planDuBien(j, bien);
					expect(plan.reduce((t, a) => t + a.reprise, 0)).toBe(montantAide);
					expect(plan.reduce((t, a) => t + a.part, 0)).toBe(cout);
					expect(plan.at(-1)!.reste).toBe(0);
				}
				let cumul = 0;
				for (const e of ANNEES) {
					const b = balance(j, e, P);
					const { resultat } = compteDeResultat(j, e, P);
					expect(b.anomalies).toEqual([]);
					// Ni le bien ni la subvention ne rendent plus que ce qu'ils ont reçu à cette date.
					expect((soldes(b)['139'] ?? 0) + (soldes(b)['131'] ?? 0)).toBeLessThanOrEqual(0);
					expect(b.debit).toBe(b.credit);
					expect(b.resultat).toBe(resultat);
					expect(equationDeControle(j, e, P).difference).toBe(0);
					// Le report d'une année est tout ce que les précédentes ont compté.
					expect(soldes(b)['110'] ?? 0).toBe(cumul === 0 ? 0 : -cumul);
					cumul += resultat;
				}
			})
		);
	});
});

it('violationsBiens : B1, B2, B3 et rien sur un jeu juste', () => {
	const roles = [
		{ id: 1, role: 'immobilisation' as const },
		{ id: 2, role: 'subvention_investissement' as const }
	];
	const codes = (j: GrandJournal) => violationsBiens(j, roles).map((v) => v.invariant);
	expect(codes(avecAide())).toEqual([]);
	expect(codes(jeu({ operations: [ligne(1, '2026-09-01', -100, { natureId: 1 })] }))).toEqual([
		'B1'
	]);
	expect(codes(jeu({ biens: [{ ...FRITEUSE, miseEnService: '2026-08-31' }] }))).toEqual(['B2']);
	const trop = avecAide();
	trop.subventions[0]!.affectations[0]!.montant = c(3100_00);
	expect(codes(trop)).toEqual(['B3', 'B3']);
});
