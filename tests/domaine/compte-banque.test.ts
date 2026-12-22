import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ajouterJours, finDuMois, formaterMois } from '#lib/domaine/dates.ts';
import { compteParMois, comptesBanque } from '#lib/domaine/etats/compte.ts';
import { soldeCompte, soldeDepart } from '#lib/domaine/etats/soldes.ts';
import type { Constat, GrandJournal } from '#lib/domaine/journal.ts';
import { centimes } from '#lib/domaine/montant.ts';
import { CCP, E2025, E2026, journal, LIVRET, operationJ, REPERE } from './aides/journal.ts';

const c = centimes;
const NOMS = {
	comptes: [CCP, LIVRET],
	natures: [{ id: 1, libelle: 'Transport' }],
	actions: [{ id: 1, libelle: 'Kermesse' }]
};
const constat = (partiel: Partial<Constat>): Constat => ({
	id: 1,
	compteId: 1,
	date: '2026-10-31',
	solde: c(0),
	source: 'releve',
	creeLe: '2026-11-01T10:00:00.000Z',
	...partiel
});
const vue = (j: GrandJournal, aujourdhui = '2026-11-04', e = E2026, compte = 1) =>
	compteParMois(j, compte, e, aujourdhui, NOMS);

describe('dates du mois', () => {
	it('connaît la fin et le nom d’un mois', () => {
		expect(finDuMois('2028-02-03')).toBe('2028-02-29');
		expect(finDuMois('2026-12-31')).toBe('2026-12-31');
		expect(formaterMois('2026-10-05')).toBe('octobre 2026');
	});
});

describe('compteParMois', () => {
	it('part du solde de départ et donne le solde après chaque Opération', () => {
		const j = journal({
			operations: [
				operationJ({ id: 2, date: '2026-10-20', montant: 5000 }),
				operationJ({ id: 1, date: '2026-10-05', montant: -1000 }),
				operationJ({ id: 3, date: '2026-11-02', montant: -200 })
			]
		});
		const mois = vue(j);
		expect(mois.map((m) => [m.du, m.au, m.depart, m.fin])).toEqual([
			['2026-09-01', '2026-09-30', 100000, 100000],
			['2026-10-01', '2026-10-31', 100000, 104000],
			['2026-11-01', '2026-11-30', 104000, 103800]
		]);
		expect(mois[1]?.mouvements.map((m) => [m.operationId, m.montant, m.solde])).toEqual([
			[1, -1000, 99000],
			[2, 5000, 104000]
		]);
		expect(mois[1]?.mouvements[0]).toMatchObject({ detail: 'Transport', actions: 'Sans Action' });
		expect(mois.map((m) => m.enCours)).toEqual([false, false, true]);
		expect(mois.map((m) => m.prevu)).toEqual([false, false, false]);
	});

	it('va jusqu’au dernier mouvement ou relevé, même à venir, et jamais hors de l’Exercice', () => {
		const loin = operationJ({ date: '2027-01-15', montant: -100 });
		const apres = operationJ({ date: '2027-09-01', montant: -900 });
		expect(vue(journal({ operations: [loin, apres] })).at(-1)).toMatchObject({
			au: '2027-01-31',
			fin: 99900
		});
		expect(vue(journal({ constats: [constat({ date: '2026-12-31' })] })).at(-1)?.au).toBe(
			'2026-12-31'
		);
		expect(vue(journal(), '2026-06-01')).toHaveLength(1);
		expect(vue(journal(), '2028-06-01')).toHaveLength(12);
		expect(vue(journal(), '2026-11-04', REPERE)).toEqual([]);
	});

	it('annonce comme prévu un solde qui compte une Opération à venir', () => {
		const j = journal({
			operations: [
				operationJ({ date: '2026-11-28', montant: -100 }),
				operationJ({ date: '2027-01-15', montant: -100 })
			]
		});
		expect(vue(j).map((m) => m.prevu)).toEqual([false, false, true, true, true]);
	});

	it('coupe les mois aux bornes d’un Exercice qui commence en cours de mois', () => {
		const e = { ...E2026, debut: '2026-09-15', fin: '2027-09-14' };
		const mois = vue({ ...journal(), exercices: [e] }, '2027-12-01', e);
		expect(mois).toHaveLength(13);
		expect([mois[0]?.du, mois[1]?.du, mois.at(-1)?.au]).toEqual([
			'2026-09-15',
			'2026-10-01',
			'2027-09-14'
		]);
	});

	it('montre un Mouvement interne à la date de son Côté, avec ses deux Comptes', () => {
		const interne = operationJ({
			id: 9,
			genre: 'interne',
			date: '2026-10-31',
			lignes: [],
			cotes: [
				{ id: 1, operationId: 9, compteId: 1, date: '2026-10-31', montant: c(-5000) },
				{ id: 2, operationId: 9, compteId: 2, date: '2026-11-02', montant: c(5000) }
			]
		});
		const mois = vue(journal({ operations: [interne] }), '2026-11-04', E2026, 2);
		expect(mois[1]?.mouvements).toEqual([]);
		expect(mois[2]?.mouvements[0]).toMatchObject({
			date: '2026-11-02',
			detail: 'CCP vers Livret',
			actions: '',
			montant: 5000
		});
	});

	it('dit si un solde de relevé tombe juste, à sa date et non en fin de mois', () => {
		const j = journal({
			operations: [
				operationJ({ date: '2026-10-05', montant: -1000 }),
				operationJ({ date: '2026-10-25', montant: -3000 })
			],
			constats: [
				constat({ id: 1, date: '2026-10-20', solde: c(1) }),
				constat({ id: 2, date: '2026-10-20', solde: c(99000) }),
				constat({ id: 3, date: '2026-10-31', solde: c(95000) }),
				constat({ id: 4, date: '2026-09-02', solde: c(100000) }),
				constat({ id: 5, date: '2026-10-31', solde: c(7), compteId: 2 })
			]
		});
		const mois = vue(j);
		expect(mois[0]?.constats).toEqual([
			{ date: '2026-09-02', constate: 100000, calcule: 100000, ecart: 0 }
		]);
		expect(mois[1]?.constats).toEqual([
			{ date: '2026-10-20', constate: 99000, calcule: 99000, ecart: 0 },
			{ date: '2026-10-31', constate: 95000, calcule: 96000, ecart: -1000 }
		]);
	});

	it('enchaîne les mois de `soldeDepart` à `soldeCompte`, quel que soit le journal', () => {
		const mouvement = fc.record({
			jour: fc.integer({ min: 0, max: 729 }),
			montant: fc.integer({ min: -100000, max: 100000 }).filter((m) => m !== 0),
			compteId: fc.constantFrom(1, 2)
		});
		fc.assert(
			fc.property(fc.array(mouvement, { maxLength: 40 }), fc.boolean(), (liste, suivant) => {
				const operations = liste.map(({ jour, montant, compteId }, n) => {
					const date = ajouterJours('2025-09-01', jour);
					const id = n + 1;
					return operationJ({
						id,
						date,
						cotes: [{ id, operationId: id, compteId, date, montant: c(montant) }]
					});
				});
				const e = suivant ? E2026 : E2025;
				const j = journal({
					operations,
					ancres: [{ compteId: 1, exerciceId: 1, solde: c(4200) }]
				});
				const mois = vue(j, '2027-08-31', e);
				expect(mois[0]?.depart).toBe(soldeDepart(j, 1, e));
				expect(mois.at(-1)?.fin).toBe(soldeCompte(j, 1, e.fin as string));
				for (const [n, m] of mois.entries()) {
					expect(m.fin).toBe(soldeCompte(j, 1, m.au));
					if (n > 0) expect(m.depart).toBe(mois[n - 1]?.fin);
				}
			})
		);
	});
});

describe('comptesBanque', () => {
	const ferme = { ...LIVRET, actif: false };
	const caisse = { ...CCP, id: 3, type: 'caisse' as const };

	it('écarte les caisses, et un Compte désactivé qui n’a plus rien à dire', () => {
		const j = journal({ comptes: [CCP, ferme, caisse] });
		expect(comptesBanque(j, E2026).map((x) => x.id)).toEqual([1]);
		expect(comptesBanque(j, null).map((x) => x.id)).toEqual([1]);
	});

	it('garde un Compte désactivé dans l’Exercice où il a servi', () => {
		const cotes = [
			{ id: 1, operationId: 1, compteId: 2, date: '2025-10-05', montant: c(500) },
			{ id: 2, operationId: 1, compteId: 2, date: '2025-10-06', montant: c(-500) }
		];
		const j = journal({
			comptes: [CCP, ferme],
			operations: [operationJ({ id: 1, date: '2025-10-05', cotes })]
		});
		expect(comptesBanque(j, E2025).map((x) => x.id)).toEqual([1, 2]);
		expect(comptesBanque(j, E2026).map((x) => x.id)).toEqual([1]);
	});

	it('garde le Compte regardé, et celui dont un relevé date de l’Exercice', () => {
		const j = journal({ comptes: [CCP, ferme] });
		expect(comptesBanque(j, E2026, 2).map((x) => x.id)).toEqual([1, 2]);
		const releve = constat({ compteId: 2 });
		expect(comptesBanque({ ...j, constats: [releve] }, E2026).map((x) => x.id)).toEqual([1, 2]);
	});
});
