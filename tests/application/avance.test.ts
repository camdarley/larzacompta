/** Rattacher une somme payée d'avance à l'Exercice suivant (story 12.7, FR-6, FR-30, FR-31). */
import { beforeEach, describe, expect, it } from 'vitest';
import { centimes as c } from '#lib/domaine/montant.ts';
import { depenseSimple, instanceFictive, type InstanceFictive } from './aides/fictive.ts';

function valeur<T>(r: { ok: true; valeur: T } | { ok: false; erreur: { code: string } }): T {
	if (!r.ok) throw new Error(r.erreur.code);
	return r.valeur;
}
const code = (r: { ok: boolean; erreur?: { code: string } }) => (r.ok ? 'ok' : r.erreur?.code);

let i: InstanceFictive;
beforeEach(() => {
	i = instanceFictive('2027-10-15T10:00:00.000Z');
	valeur(i.app.exercices.ouvrirSuivant(i.ctx()));
});

const e = (libelle: string) => i.exercice(libelle);
const etat = (libelle: string) => valeur(i.app.etats.compteDeResultat(i.ctx(), e(libelle)));
const resultat = (libelle: string) => etat(libelle).resultat;
const verifier = () => valeur(i.app.etats.verifier(i.ctx()));

function saisie(plus: Record<string, unknown> = {}, ligne: Record<string, unknown> = {}) {
	return depenseSimple(i, {
		date: '2027-08-20',
		montant: c(100_00),
		libelle: 'Acompte du car',
		lignes: [
			{
				montant: c(100_00),
				contraire: false,
				reduction: false,
				natureId: i.nature('Transport'),
				actionId: null,
				exerciceRattachementId: e('2027-2028').id,
				note: null,
				...ligne
			}
		],
		...plus
	} as never) as never;
}
const payer = (plus = {}, ligne = {}) =>
	valeur(i.app.operations.creer(i.ctx(), saisie(plus, ligne))).id;
const lignesDe = (libelle: string) =>
	resultat(libelle)
		.groupes.flatMap((g) => [...g.actions.flatMap((a) => a.natures), ...g.sansAction])
		.flatMap((n) => n.lignes);

describe('somme payée d’avance', () => {
	it('sort du résultat de sa date, et compte dans l’Exercice visé avec sa pastille', () => {
		const [n, suivant] = [resultat('2026-2027'), resultat('2027-2028')];
		const id = payer();
		expect(resultat('2026-2027').depenses).toBe(n.depenses);
		expect(resultat('2026-2027').suivants.depenses).toBe(100_00);
		expect(resultat('2027-2028').depenses).toBe(suivant.depenses + 100_00);
		expect(lignesDe('2027-2028').find((l) => l.operationId === id)?.avance).toBe(
			'Payé en 2026-2027'
		);
		for (const a of ['2026-2027', '2027-2028']) expect(etat(a).anomalies).toEqual([]);
		expect(verifier()).toEqual([]);
	});

	it('une recette se dit « Reçu », une facture pas encore réglée « Daté »', () => {
		const recue = payer({ intention: 'recette' });
		const due = payer({ compteId: null, tiers: 'Autocars fictifs' });
		const mots = new Map(lignesDe('2027-2028').map((l) => [l.operationId, l.avance]));
		expect(mots.get(recue)).toBe('Reçu en 2026-2027');
		expect(mots.get(due)).toBe('Daté en 2026-2027');
		expect(verifier()).toEqual([]);
	});

	it('compte par Action dans l’Exercice visé', () => {
		const actionId = i.app.socle.depots.parametrage.actions().find((a) => a.actif)!.id;
		payer({}, { actionId });
		const { resultat: r } = valeur(i.app.etats.actions(i.ctx(), e('2027-2028')))!;
		const action = r.groupes.flatMap((g) => g.actions).find((a) => a.actionId === actionId);
		expect(action?.depenses).toBe(100_00);
		expect(r.anomalies).toEqual([]);
	});

	it('l’Exercice de sa date clôturé : elle compte encore, et l’empreinte tient', () => {
		payer();
		const suivant = resultat('2027-2028').depenses;
		valeur(i.app.exercices.cloturer(i.ctx(), e('2026-2027').id));
		expect(resultat('2027-2028').depenses).toBe(suivant);
		expect(verifier()).toEqual([]);
		payer({ date: '2027-10-01' }, { exerciceRattachementId: null });
		expect(verifier()).toEqual([]);
	});

	it('O7 : déplacée dans l’Exercice visé, elle y devient une Ligne ordinaire', () => {
		const id = payer();
		const avant = resultat('2027-2028').depenses;
		valeur(
			i.app.operations.modifier(i.ctx(), {
				id,
				version: 1,
				saisie: saisie({ date: '2027-09-05' })
			} as never)
		);
		expect(resultat('2026-2027').suivants.groupes).toEqual([]);
		expect(resultat('2027-2028').depenses).toBe(avant);
		expect(lignesDe('2027-2028').find((l) => l.operationId === id)?.avance).toBeUndefined();
		expect(verifier()).toEqual([]);
	});

	const modifier = (id: number, plus = {}, ligne = {}) =>
		i.app.operations.modifier(i.ctx(), {
			id,
			version: i.app.socle.depots.operations.parId(id)!.version,
			saisie: saisie(plus, ligne)
		} as never);
	const sommeDe = (op: number) =>
		i.app.socle.depots.operations.journal().creancesDettes.find((x) => x.operationId === op)!;
	const abandonAnnonce = (id: number) =>
		valeur(i.app.creances.suivi(i.ctx(), e('2027-2028'))).aPayer.rangees.find((r) => r.id === id)
			?.abandon?.effets;
	const DUE = { compteId: null, tiers: 'Autocars fictifs' };

	it('corriger la date et choisir l’Exercice visé, dans la même saisie', () => {
		const id = payer({ date: '2027-09-03' }, { exerciceRattachementId: null });
		valeur(modifier(id));
		expect(resultat('2026-2027').suivants.depenses).toBe(100_00);
		expect(verifier()).toEqual([]);
	});

	it('répartie sur deux années, son abandon dit l’effet sur chacune', () => {
		i.horloge.instant = '2027-08-25T10:00:00.000Z';
		const [n, suivant] = [resultat('2026-2027').depenses, resultat('2027-2028').depenses];
		const ligne = (montant: number, exerciceRattachementId: number | null) => ({
			montant: c(montant),
			contraire: false,
			reduction: false,
			natureId: i.nature('Transport'),
			actionId: null,
			exerciceRattachementId,
			note: null
		});
		const lignes = [ligne(40_00, null), ligne(60_00, e('2027-2028').id)];
		const { id } = sommeDe(payer({ ...DUE, lignes }));
		expect(abandonAnnonce(id)).toEqual([
			{ exercice: '2026-2027', effet: 40_00 },
			{ exercice: '2027-2028', effet: 60_00 }
		]);
		valeur(i.app.creances.abandonner(i.ctx(), id));
		expect(resultat('2026-2027').depenses).toBe(n);
		expect(resultat('2027-2028').depenses).toBe(suivant);
	});

	it('gardée, une somme à rendre annonce l’Exercice où elle s’écrit', () => {
		i.horloge.instant = '2027-08-25T10:00:00.000Z';
		const { id } = sommeDe(payer(DUE, { natureId: i.sommeARendre }));
		expect(abandonAnnonce(id)).toEqual([{ exercice: '2026-2027', effet: 100_00 }]);
		const avant = resultat('2026-2027').recettes;
		valeur(i.app.creances.abandonner(i.ctx(), id, i.nature('Transport')));
		expect(resultat('2026-2027').recettes).toBe(avant + 100_00);
	});

	it('abandonnée, elle ne change plus d’Exercice', () => {
		i.horloge.instant = '2027-08-25T10:00:00.000Z';
		const op = payer(DUE);
		valeur(i.app.creances.abandonner(i.ctx(), sommeDe(op).id));
		expect(code(modifier(op, DUE, { exerciceRattachementId: null }))).toBe('somme_abandonnee');
	});

	it('rattachée à un Exercice antérieur, son abandon ne change aucun résultat', () => {
		const avant = resultat('2027-2028').resultat;
		const { id } = sommeDe(
			payer({ ...DUE, date: '2027-09-10' }, { exerciceRattachementId: e('2026-2027').id })
		);
		expect(abandonAnnonce(id)).toEqual([]);
		valeur(i.app.creances.abandonner(i.ctx(), id));
		expect(resultat('2027-2028').resultat).toBe(avant);
		expect(resultat('2027-2028').anterieurs.resultat).toBe(0);
		expect(verifier()).toEqual([]);
	});

	it('un avoir encaissé d’avance se dit « Reçu »', () => {
		const id = payer({ intention: 'recette' }, { reduction: true });
		const l = lignesDe('2027-2028').find((x) => x.operationId === id);
		expect(l?.montant).toBe(100_00);
		expect(l?.avance).toBe('Reçu en 2026-2027');
	});

	it('refuse un Exercice qui n’est pas ouvert', () => {
		expect(
			code(i.app.operations.creer(i.ctx(), saisie({}, { exerciceRattachementId: 9999 })))
		).toBe('rattachement_invalide');
	});

	it('abandonnée avant l’Exercice visé, elle s’en retire là où elle comptait', () => {
		i.horloge.instant = '2027-08-25T10:00:00.000Z';
		const avant = resultat('2027-2028').depenses;
		const op = payer({ compteId: null, tiers: 'Autocars fictifs' });
		const somme = i.app.socle.depots.operations
			.journal()
			.creancesDettes.find((x) => x.operationId === op)!;
		valeur(i.app.creances.abandonner(i.ctx(), somme.id));
		expect(resultat('2027-2028').depenses).toBe(avant);
		expect(verifier()).toEqual([]);
	});
});
