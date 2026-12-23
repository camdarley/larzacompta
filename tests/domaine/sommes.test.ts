import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { deciderReglements, resteDu, sommeASolder } from '#lib/domaine/creances/index.ts';
import {
	controlerDateDesSommes,
	deciderAnnulationSommes,
	SANS_SOMME,
	sommesDesParts,
	sommesLiees,
	type SommesLiees
} from '#lib/domaine/creances/sommes.ts';
import { serialiserCloture } from '#lib/domaine/etats/cloture.ts';
import {
	compteDeResultat,
	equationDeControle,
	type ParametrageEtats
} from '#lib/domaine/etats/resultat.ts';
import { etatTresorerie } from '#lib/domaine/etats/tresorerie.ts';
import { verifierJournal } from '#lib/domaine/etats/verification.ts';
import type { CreanceDetteJ, GrandJournal, OperationJ } from '#lib/domaine/journal.ts';
import { centimes } from '#lib/domaine/montant.ts';
import { validerOperation } from '#lib/domaine/operations/validation.ts';
import {
	brouillonStandard,
	CCP,
	E2025,
	E2026,
	journal,
	LIVRET,
	operationJ,
	REFERENCES,
	REPERE
} from './aides/journal.ts';

const c = centimes;
const P: ParametrageEtats = {
	groupes: [{ id: 1, libelle: 'Fonctionnement', ordre: 1 }],
	natures: [
		{ id: 1, libelle: 'Transport', groupeId: 1, neutre: false },
		{ id: 3, libelle: 'Somme à rendre', groupeId: 1, neutre: true }
	],
	actions: [],
	comptes: [
		{ id: 1, libelle: 'CCP', type: 'banque', ordre: 1, actif: true },
		{ id: 2, libelle: 'Livret', type: 'epargne', ordre: 2, actif: true }
	]
};

function op(id: number, date: string, cote: number, ligne: number): OperationJ {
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

function somme(partiel: Partial<CreanceDetteJ> = {}): CreanceDetteJ {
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
const regle = (operationId: number, montant: number) => ({ operationId, montant: c(montant) });
const invariants = (j: GrandJournal) => verifierJournal(j, () => P).map((v) => v.invariant);

describe('O1 et O2 : les exemples du schéma', () => {
	const cas: [string, number, number, number, number][] = [
		// cas, Côtés, Lignes, règle, fait naître
		['Facture reçue, pas payée', 0, -100_00, 0, -100_00],
		['Son paiement', -100_00, 0, -100_00, 0],
		['Paiement de 120 €, dont 100 de Dette', -120_00, -20_00, -100_00, 0],
		['Somme à rendre', 100_00, 0, 0, -100_00],
		['Créance abandonnée', 0, -100_00, 100_00, 0],
		['Avoir, 40 déjà encaissés', 0, -100_00, 60_00, -40_00]
	];
	const valider = (cotes: number, lignes: number, sommes: SommesLiees) => {
		const b = brouillonStandard();
		const r = validerOperation(
			{
				...b,
				cotes: cotes === 0 ? [] : [{ ...b.cotes[0]!, montant: c(cotes) }],
				lignes: lignes === 0 ? [] : [{ ...b.lignes[0]!, montant: c(lignes) }]
			},
			REFERENCES,
			undefined,
			sommes
		);
		return r.ok ? 'ok' : r.erreur.code;
	};

	it.each(cas)('%s', (_, cotes, lignes, r, n) => {
		const sommes = (dr: number, dn: number) => ({
			regle: c(r + dr),
			naissance: c(n + dn),
			presentes: true
		});
		expect(valider(cotes, lignes, sommes(0, 0))).toBe('ok');
		for (const d of [-1, 1]) {
			if (cotes !== 0)
				expect(valider(cotes + d, lignes, sommes(0, 0))).toBe('ventilation_incomplete');
			if (lignes !== 0)
				expect(valider(cotes, lignes + d, sommes(0, 0))).toBe('ventilation_incomplete');
			if (r !== 0) expect(valider(cotes, lignes, sommes(d, 0))).toBe('ventilation_incomplete');
			if (n !== 0) expect(valider(cotes, lignes, sommes(0, d))).toBe('ventilation_incomplete');
		}
	});

	it('sans somme, un Côté et une Ligne restent obligatoires', () => {
		expect(valider(0, -100_00, SANS_SOMME)).toBe('forme_invalide');
		expect(valider(-100_00, 0, SANS_SOMME)).toBe('forme_invalide');
	});

	it('le règlement d’une somme sans origine n’entre pas dans l’équilibre', () => {
		const ancienne = somme({ operationId: null, reglements: [regle(9, 100_00)] });
		expect(sommesLiees(9, [ancienne])).toEqual(SANS_SOMME);
		expect(sommesDesParts([{ creanceId: 1, montant: c(100_00) }], [ancienne])).toEqual(SANS_SOMME);
	});
});

describe('une Dette de 2025-2026 payée en 2026-2027', () => {
	const naissance = op(1, '2026-06-10', 0, -100_00);
	const dette = somme({ date: '2026-06-10', reglements: [regle(2, 100_00)] });
	const j = journal({
		ancres: [],
		operations: [naissance, op(2, '2026-10-05', -100_00, 0)],
		creancesDettes: [dette]
	});

	it('compte une seule fois, à sa date', () => {
		expect(compteDeResultat(j, E2025, P).depenses).toBe(100_00);
		const suivant = compteDeResultat(j, E2026, P);
		expect([suivant.recettes, suivant.depenses, suivant.anterieurs.depenses]).toEqual([0, 0, 0]);
		expect(etatTresorerie(j, E2025, P)).toMatchObject({ variation: 0, dettes: 100_00 });
		expect(etatTresorerie(j, E2026, P)).toMatchObject({ variation: -100_00, dettes: 0 });
		expect(equationDeControle(j, E2025, P)).toMatchObject({ hausseDettes: 100_00, difference: 0 });
		expect(equationDeControle(j, E2026, P)).toMatchObject({ hausseDettes: -100_00, difference: 0 });
		expect(invariants(j)).toEqual([]);
	});

	it('un seul virement peut régler deux sommes', () => {
		const deux = journal({
			ancres: [],
			operations: [naissance, op(3, '2026-09-20', 0, -50_00), op(2, '2026-10-05', -150_00, 0)],
			creancesDettes: [
				dette,
				somme({
					id: 2,
					montant: c(50_00),
					date: '2026-09-20',
					operationId: 3,
					reglements: [regle(2, 50_00)]
				})
			]
		});
		expect(compteDeResultat(deux, E2026, P).depenses).toBe(50_00);
		expect(invariants(deux)).toEqual([]);
	});

	it('la payer ne change pas ce que la clôture empreint', () => {
		const impayee = {
			...j,
			operations: [naissance],
			creancesDettes: [{ ...dette, reglements: [] }]
		};
		expect(serialiserCloture(j, E2025, P)).toBe(serialiserCloture(impayee, E2025, P));
	});

	it('l’origine et le règlement entrent dans l’empreinte de leur Exercice', () => {
		expect(serialiserCloture(j, E2025, P)).toContain('"naissances":[[1,"dette",10000]]');
		expect(serialiserCloture(j, E2026, P)).toContain('"regle":[[1,10000]]');
	});

	it('AD-27 : rien de neuf dans l’empreinte pour une somme sans origine', () => {
		const ancienne = {
			...j,
			operations: [op(2, '2026-10-05', -100_00, -100_00)],
			creancesDettes: [{ ...dette, operationId: null }]
		};
		expect(serialiserCloture(ancienne, E2026, P)).not.toMatch(/naissances|"regle"/);
	});

	it('son règlement n’a pas de rattachement à proposer', () => {
		const ouverte = { ...dette, reglements: [] };
		expect(sommeASolder(ouverte, j, '2026-10-05')?.rattachementId).toBeNull();
		expect(sommeASolder({ ...ouverte, operationId: null }, j, '2026-10-05')?.rattachementId).toBe(
			E2025.id
		);
	});
});

describe('F2 : annulée avec son Opération', () => {
	it('elle disparaît à toute date, même annulée après la fin de l’Exercice', () => {
		const annulee = somme({ annuleeLe: '2027-10-15T10:00:00.000Z' });
		const j = journal({ creancesDettes: [annulee] });
		expect(resteDu(annulee, j, '2026-12-01')).toBe(0);
		expect(equationDeControle(j, E2026, P).difference).toBe(0);
	});

	it('refusée avec un règlement', () => {
		const operations = [op(1, '2026-10-05', 0, -100_00), op(2, '2026-10-06', -10_00, 0)];
		const j = { operations, creancesDettes: [somme({ reglements: [regle(2, 10_00)] })] };
		expect(deciderAnnulationSommes(1, j)).toEqual({ ok: false, erreur: { code: 'somme_reglee' } });
		expect(deciderAnnulationSommes(2, j).ok).toBe(true);
		expect(deciderAnnulationSommes(1, { ...j, operations: [operations[0]!] }).ok).toBe(true);
	});
});

describe('F8 à F10 dans `ape verifier`', () => {
	const naissance = op(1, '2026-10-05', 0, -100_00);
	const avec = (operations: OperationJ[], ...creancesDettes: CreanceDetteJ[]) =>
		invariants(journal({ operations, creancesDettes }));

	it('F8 : date, sens, annulation commune, une seule somme', () => {
		expect(avec([naissance], somme())).toEqual([]);
		expect(avec([naissance], somme({ date: '2026-10-06' }))).toContain('F8');
		expect(avec([naissance], somme({ sens: 'creance' }))).toContain('F8');
		expect(avec([naissance], somme({ annuleeLe: '2026-11-01T10:00:00.000Z' }))).toContain('F8');
		expect(avec([], somme())).toContain('F8');
		expect(
			avec([naissance], somme({ montant: c(50_00) }), somme({ id: 2, montant: c(50_00) }))
		).toEqual(['F8', 'F8']);
	});

	it('F9 : un règlement daté avant la somme, sauf dans l’ancien régime', () => {
		const paiement = op(2, '2026-10-04', -100_00, 0);
		const dette = somme({ reglements: [regle(2, 100_00)] });
		expect(avec([naissance, paiement], dette)).toEqual(['F9']);
		const ancien = op(2, '2026-10-04', -100_00, -100_00);
		expect(avec([ancien], { ...dette, operationId: null })).toEqual([]);

		const j = journal({ operations: [naissance], creancesDettes: [somme()] });
		const part = [{ creanceId: 1, montant: c(100_00) }];
		expect(deciderReglements(part, c(-100_00), '2026-10-04', j)).toMatchObject({
			erreur: { code: 'reglement_anterieur' }
		});
		expect(deciderReglements(part, c(-100_00), '2026-10-05', j).ok).toBe(true);
		const lie = { operations: [naissance, paiement], creancesDettes: [dette] };
		expect(controlerDateDesSommes(2, '2026-10-04', lie).ok).toBe(false);
		expect(controlerDateDesSommes(1, '2026-10-06', lie)).toMatchObject({
			erreur: { code: 'somme_reglee' }
		});
		expect(controlerDateDesSommes(1, '2026-10-05', lie).ok).toBe(true);
	});

	it('F10 : un abandon laisse un reste dû', () => {
		const paiement = op(2, '2026-10-06', -30_00, 0);
		const abandon = op(3, '2026-11-01', 0, 70_00);
		const dette = somme({ reglements: [regle(2, 30_00), regle(3, 70_00)] });
		expect(avec([naissance, paiement, abandon], dette)).toEqual([]);
		// Le paiement annulé sous l'abandon : 30 € redeviennent dus.
		expect(avec([naissance, abandon], dette)).toEqual(['F10']);
		expect(
			deciderAnnulationSommes(2, {
				operations: [naissance, paiement, abandon],
				creancesDettes: [dette]
			})
		).toMatchObject({ erreur: { code: 'somme_abandonnee' } });
	});
});

describe('propriété : l’équation tient pour chaque Exercice', () => {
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

	it('sommes nées, réglées en partie, reprises, anciennes, abandonnées, annulées', () => {
		fc.assert(
			fc.property(fc.array(histoire, { maxLength: 15 }).map(raconter), (j) => {
				for (const e of [E2025, E2026]) {
					expect(equationDeControle(j, e, P).difference).toBe(0);
				}
				expect(verifierJournal(j, () => P)).toEqual([]);
			}),
			{ numRuns: 300 }
		);
	});
});
