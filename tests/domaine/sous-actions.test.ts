import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { realiseDe } from '#lib/domaine/budget/index.ts';
import { aplatir, noeudGroupe } from '#lib/domaine/etats/arbre.ts';
import { figerParametrage, serialiserCloture } from '#lib/domaine/etats/cloture.ts';
import { csvBudget, csvLignes } from '#lib/domaine/etats/export-complet.ts';
import { etatTresorerie } from '#lib/domaine/etats/tresorerie.ts';
import {
	modeleAction,
	modeleActions,
	modeleCompteDeResultat,
	modeleDocumentAg
} from '#lib/domaine/etats/documents.ts';
import {
	compteDeResultat,
	detailAction,
	resultatParAction,
	type ParametrageEtats
} from '#lib/domaine/etats/resultat.ts';
import { listeActions, rangerActions, type Action } from '#lib/domaine/parametrage.ts';
import { chercherPalette } from '#lib/domaine/recherche/index.ts';
import { optionsActions } from '#lib/ui/options-actions.ts';
import { journaux } from './aides/generes.ts';
import { CCP, E2026, journal, operationJ } from './aides/journal.ts';

const P: ParametrageEtats = {
	groupes: [{ id: 1, libelle: 'Évènements', ordre: 1 }],
	natures: [
		{ id: 1, libelle: 'Buvette', groupeId: 1, neutre: false },
		{ id: 2, libelle: 'Lots', groupeId: 1, neutre: false },
		{ id: 3, libelle: 'Caution', groupeId: 1, neutre: true }
	],
	actions: [
		{ id: 1, libelle: 'Jeux et gourmandises', groupeId: 1, parentId: null },
		{ id: 2, libelle: 'Jeux et gourmandises, février 2027', groupeId: 1, parentId: 1 },
		{ id: 3, libelle: 'Jeux et gourmandises, novembre 2026', groupeId: 1, parentId: 1 }
	],
	comptes: [CCP]
};

const op = (id: number, montant: number, actionId: number | null) => {
	const o = operationJ({ id, montant });
	return { ...o, lignes: o.lignes.map((l) => ({ ...l, actionId })) };
};
const j = journal({
	ancres: [],
	operations: [op(1, 500_00, 2), op(2, 300_00, 3), op(3, -120_00, 1), op(4, -50_00, null)]
});
const libelles = (r: { cellules: unknown[]; niveau: number }[]) =>
	r.map((x) => `${x.niveau} ${x.cellules[0]}`);

describe('sous-actions (FR-46)', () => {
	it('chacune a son résultat, l’Action les additionne avec ses dépenses communes', () => {
		const r = resultatParAction(j, E2026, P);
		const [jeux] = r.groupes[0]!.actions;
		expect(jeux).toMatchObject({ recettes: 800_00, depenses: 120_00, resultat: 680_00 });
		expect(jeux!.sousActions.map((s) => [s.actionId, s.resultat])).toEqual([
			[2, 500_00],
			[3, 300_00]
		]);
		expect(r.resultat).toBe(630_00);
		expect(r.anomalies).toEqual([]);
		expect(detailAction(r, 2)).toMatchObject({ resultat: 500_00, sousActions: [] });
	});

	it('se déplient sur un niveau de plus, « Commun » en dernier', () => {
		const g = compteDeResultat(j, E2026, P).groupes.map(noeudGroupe);
		const rangees = aplatir(g, new Set(['g1', 'a1', 'a1-c', 'a1-c-n1']));
		expect(rangees.map((r) => `${r.niveau} ${r.libelle}`)).toEqual([
			'1 Évènements',
			'2 Jeux et gourmandises',
			'3 Jeux et gourmandises, février 2027',
			'3 Jeux et gourmandises, novembre 2026',
			'3 Commun',
			'4 Buvette',
			expect.stringMatching(/^5 /),
			'2 Buvette'
		]);
	});

	it('un paramétrage figé sans rattachement garde ses Actions à plat', () => {
		const actions = P.actions.map(({ id, libelle, groupeId }) => ({ id, libelle, groupeId }));
		const r = compteDeResultat(j, E2026, { ...P, actions });
		expect(r.groupes[0]!.actions).toHaveLength(3);
	});

	it('AD-27 : rien n’entre dans l’empreinte sans sous-action', () => {
		const actions = P.actions.map((a) => ({ ...a, parentId: null }));
		const anciennes = P.actions.map(({ id, libelle, groupeId }) => ({ id, libelle, groupeId }));
		const lire = (a: ParametrageEtats['actions']) =>
			serialiserCloture(j, E2026, { ...P, actions: a });
		expect(lire(actions)).toBe(lire(anciennes));
		expect(lire(P.actions)).not.toBe(lire(anciennes));
		expect(figerParametrage({ ...P, actions }, []).actions).toEqual(anciennes);
		expect(figerParametrage(P, []).actions[1]).toHaveProperty('parentId', 1);
	});

	it('les exports détaillés descendent d’un niveau, le total reste celui de l’Action', () => {
		const r = resultatParAction(j, E2026, P);
		expect(libelles(modeleActions(r, E2026, 'APE fictive').sections[0]!.tableau!.rangees)).toEqual([
			'0 Évènements',
			'1 Jeux et gourmandises',
			'2 Jeux et gourmandises, février 2027',
			'3 Buvette',
			'2 Jeux et gourmandises, novembre 2026',
			'3 Buvette',
			'2 Commun',
			'3 Buvette',
			'0 Sans Action',
			'1 Buvette',
			'0 Résultat de l’Exercice'
		]);
		const m = modeleAction(detailAction(r, 1)!, E2026, 'APE fictive').sections[0]!.tableau!;
		expect(libelles(m.rangees).filter((x) => x.startsWith('0'))).toEqual([
			'0 Jeux et gourmandises, février 2027',
			'0 Jeux et gourmandises, novembre 2026',
			'0 Commun',
			'0 Résultat de l’Action'
		]);
	});

	it('le Compte de résultat exporté se détaille, le Document d’AG s’arrête à l’Action', () => {
		const cr = compteDeResultat(j, E2026, P);
		const detaille = modeleCompteDeResultat(cr, E2026, 'APE fictive').sections[0]!.tableau!;
		expect(libelles(detaille.rangees)).toContain('2 Commun');
		const ag = modeleDocumentAg({
			resultat: cr,
			tresorerie: etatTresorerie(j, E2026, P),
			cartes: [],
			exercice: E2026,
			association: 'APE fictive'
		} as never).sections[0]!.tableau!;
		expect(libelles(ag.rangees)).toEqual([
			'0 Évènements',
			'1 Jeux et gourmandises',
			'1 Buvette',
			'0 Résultat de l’Exercice'
		]);
	});

	it('lignes.csv et budget.csv donnent l’Action entière, puis la sous-action', () => {
		const t = csvLignes(j, P);
		const colonne = (nom: string) => t.lignes.map((l) => l[t.entetes.indexOf(nom)]);
		expect(colonne('Action')).toEqual([
			'Jeux et gourmandises',
			'Jeux et gourmandises',
			'Jeux et gourmandises',
			''
		]);
		expect(colonne('Sous-action')).toEqual([
			'Jeux et gourmandises, février 2027',
			'Jeux et gourmandises, novembre 2026',
			'',
			''
		]);
		const prevu = { exerciceId: E2026.id, natureId: 1, sens: 'recette' as const, montant: 1_00 };
		const b = csvBudget([{ ...prevu, actionId: 2 }] as never, [E2026], P);
		expect([b.lignes[0]?.[1], b.lignes[0]?.at(-1)]).toEqual([
			'Jeux et gourmandises',
			'Jeux et gourmandises, février 2027'
		]);
	});

	it('FR-30 : Actions et Lignes sans Action égalent toujours le résultat', () => {
		fc.assert(
			fc.property(
				journaux,
				fc.constantFrom<[number | null, number | null]>([null, null], [2, null], [null, 1]),
				(alea, [un, deux]) => {
					const p = {
						...P,
						actions: [
							{ id: 1, libelle: 'Une', groupeId: 1, parentId: un },
							{ id: 2, libelle: 'Deux', groupeId: 1, parentId: deux }
						]
					};
					const r = resultatParAction(alea, E2026, p);
					const cr = compteDeResultat(alea, E2026, p);
					expect(r.resultat).toBe(cr.resultat);
					expect(r.anomalies).toEqual([]);
					for (const a of r.groupes.flatMap((g) => g.actions)) {
						const parts = [...a.sousActions, ...a.natures];
						expect(parts.reduce((s, x) => s + x.resultat, 0)).toBe(a.resultat);
					}
					const realise = realiseDe(cr).reduce(
						(s, l) => s + (l.sens === 'recette' ? l.montant : -l.montant),
						0
					);
					expect(realise).toBe(cr.resultat);
				}
			)
		);
	});
});

describe('retrouver une sous-action', () => {
	const action = (id: number, libelle: string, parentId: number | null = null): Action => ({
		id,
		libelle,
		groupeId: 1,
		avecCaisse: false,
		actif: true,
		parentId
	});
	const actions = [
		action(3, 'Édition de février', 1),
		action(2, 'Kermesse'),
		action(1, 'Jeux et gourmandises'),
		action(4, 'Jeux et gourmandises, novembre', 1)
	];

	it('elle suit son Action, qui se lit à côté si le nom ne la dit pas', () => {
		expect(rangerActions(actions).map((a) => a.id)).toEqual([2, 1, 3, 4]);
		const options = optionsActions(actions);
		expect(options.map((o) => o.id)).toEqual([2, 1, 3, 4]);
		expect(options.map((o) => o.detail)).toEqual([
			undefined,
			undefined,
			'Jeux et gourmandises',
			undefined
		]);
	});

	it('une sous-action désactivée ne se propose plus, sauf si elle sert déjà', () => {
		const liste = actions.map((a) => ({ ...a, actif: a.id !== 3 }));
		expect(optionsActions(liste).map((o) => o.id)).not.toContain(3);
		expect(optionsActions(liste, [3]).map((o) => o.id)).toContain(3);
	});

	it('« jeux » les propose toutes dans la palette', () => {
		expect(chercherPalette(j, actions, 'jeux').actions.map((a) => a.libelle)).toEqual([
			'Jeux et gourmandises',
			'Jeux et gourmandises, Édition de février',
			'Jeux et gourmandises, novembre'
		]);
	});

	it('un nom qui commence par les mêmes lettres ne dit pas l’Action', () => {
		const fetes = [
			action(1, 'Fête'),
			action(2, 'Fêtes de quartier', 1),
			action(3, 'fete, matin', 1)
		];
		expect(listeActions(fetes).map((a) => a.libelle)).toEqual([
			'Fête',
			'Fête, Fêtes de quartier',
			'fete, matin'
		]);
	});
});
