/**
 * Sommes nées d'une Opération (story 12.1). Aucun écran n'en crée encore : elles s'écrivent ici par
 * les dépôts, puis passent par les cas d'usage livrés.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { centimes } from '#lib/domaine/montant.ts';
import { traduireErreurSqlite } from '#lib/server/infra/sqlite/erreurs.ts';
import { baseAvecCloture } from './aides/base.ts';
import { depenseSimple, instanceFictive, type InstanceFictive } from './aides/fictive.ts';

const c = centimes;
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

const depots = () => i.app.socle.depots;
const lire = (id: number) =>
	depots()
		.operations.journal()
		.creancesDettes.find((x) => x.id === id)!;
const verifier = () => valeur(i.app.etats.verifier(i.ctx())).map((v) => v.invariant);

/** Facture reçue de 100 €, pas payée. */
function naitre(date = '2027-06-10') {
	const creePar = i.ctx().acces!.id;
	const creeLe = i.ctx().maintenant;
	const commun = { date, tiers: 'Autocars fictifs', note: null, creeLe, creePar };
	const operationId = depots().operations.creer({
		...commun,
		genre: 'standard',
		origine: 'saisie',
		libelle: 'Facture d’autocar fictive',
		reference: null,
		modePaiement: null,
		sansPiece: false,
		cotes: [],
		lignes: [
			{
				montant: c(-100_00),
				estReduction: false,
				natureId: i.nature('Transport'),
				actionId: null,
				exerciceRattachementId: i.exercice('2026-2027').id,
				note: null
			}
		]
	});
	const id = depots().creances.creer({
		...commun,
		sens: 'dette',
		motif: 'Sortie fictive',
		montant: c(100_00),
		actionId: null,
		operationId
	});
	return { id, operationId };
}

function payer(id: number, date: string, montant = 100_00, autre = 0) {
	const base = depenseSimple(i, { date, montant: c(montant + autre) } as never);
	const lignes = 'lignes' in base ? base.lignes.map((l) => ({ ...l, montant: c(autre) })) : [];
	return i.app.creances.solder(i.ctx(), {
		parts: [{ creanceId: id, montant: c(montant) }],
		saisie: { ...base, lignes: autre === 0 ? [] : lignes } as never
	});
}

const resultat = (libelle: string) =>
	valeur(i.app.etats.compteDeResultat(i.ctx(), i.exercice(libelle))).resultat;

describe('régler une somme née dans l’outil', () => {
	it('payée après la clôture : elle compte une fois, et l’état clos ne bouge pas', () => {
		const { id } = naitre();
		expect(verifier()).toEqual([]);
		const e = i.exercice('2026-2027');
		valeur(i.app.exercices.cloturer(i.ctx(), e.id));
		const avant = resultat('2026-2027');
		valeur(payer(id, '2027-10-05'));
		expect(resultat('2026-2027')).toEqual(avant);
		expect(avant.depenses).toBe(100_00);
		const suivant = resultat('2027-2028');
		expect([suivant.depenses, suivant.anterieurs.depenses]).toEqual([0, 0]);
		expect(verifier()).toEqual([]);
	});

	it('O1 : une Ligne pour la part réglée est refusée, une dépense en plus est acceptée', () => {
		const { id } = naitre();
		const base = depenseSimple(i, { date: '2027-06-20' } as never);
		const double = i.app.creances.solder(i.ctx(), {
			parts: [{ creanceId: id, montant: c(100_00) }],
			saisie: base as never
		});
		expect(code(double)).toBe('ventilation_incomplete');
		valeur(payer(id, '2027-06-20', 100_00, 20_00));
		expect(resultat('2026-2027').depenses).toBe(120_00);
		expect(verifier()).toEqual([]);
	});
});

describe('la somme suit son Opération', () => {
	it('F8 : elles s’annulent ensemble, des deux côtés', () => {
		const a = naitre();
		valeur(i.app.operations.annuler(i.ctx(), a.operationId));
		expect(lire(a.id).annuleeLe).not.toBeNull();
		expect(i.journal().map((x) => x.evenement)).toEqual(
			expect.arrayContaining(['creance.annulee', 'operation.annulee'])
		);
		const b = naitre();
		valeur(i.app.creances.annuler(i.ctx(), b.id));
		expect(depots().operations.parId(b.operationId)?.annuleeLe).not.toBeNull();
		expect(verifier()).toEqual([]);
		expect(code(i.app.creances.retablir(i.ctx(), b.id))).toBe('operation_annulee');
		i.base.exec(`UPDATE creance_dette SET annulee_le = NULL WHERE id = ${b.id}`);
		expect(verifier()).toContain('F8');
	});

	it('F2 : réglée, elle ne s’annule plus, et rien n’est écrit', () => {
		const { id, operationId } = naitre();
		const paiement = valeur(payer(id, '2027-06-20')).id;
		expect(code(i.app.operations.annuler(i.ctx(), operationId))).toBe('somme_reglee');
		expect(depots().operations.parId(operationId)?.annuleeLe).toBeNull();
		valeur(i.app.operations.annuler(i.ctx(), paiement));
		valeur(i.app.operations.annuler(i.ctx(), operationId));
		expect(verifier()).toEqual([]);
	});

	it('F9 : un règlement ne précède pas la somme, à la saisie comme à la correction', () => {
		const { id } = naitre();
		expect(code(payer(id, '2027-06-09'))).toBe('reglement_anterieur');
		const paiement = valeur(payer(id, '2027-06-20')).id;
		const op = depots().operations.parId(paiement)!;
		const corriger = (date: string) =>
			i.app.operations.modifier(i.ctx(), {
				id: paiement,
				version: op.version,
				saisie: { ...depenseSimple(i, { date } as never), lignes: [] } as never
			});
		expect(code(corriger('2027-06-09'))).toBe('reglement_anterieur');
		valeur(corriger('2027-06-25'));
		expect(verifier()).toEqual([]);
		i.base.exec(`UPDATE operation SET date = '2027-06-01' WHERE id = ${paiement};
			UPDATE cote SET date = '2027-06-01' WHERE operation_id = ${paiement}`);
		expect(verifier()).toEqual(['F9']);
	});

	it('F10 : `ape verifier` retrouve un abandon qui laisse un reste', () => {
		const { id } = naitre();
		const creePar = i.ctx().acces!.id;
		const abandon = depots().operations.creer({
			...depots().operations.parId(lire(id).operationId!)!,
			date: '2027-08-01',
			libelle: 'Abandon fictif',
			creePar,
			lignes: [
				{
					montant: c(60_00),
					estReduction: true,
					natureId: i.nature('Transport'),
					actionId: null,
					exerciceRattachementId: i.exercice('2026-2027').id,
					note: null
				}
			]
		});
		depots().creances.regler(id, abandon, c(60_00));
		expect(verifier()).toEqual(['F10']);
	});
});

describe('0007_a_regler.sql', () => {
	it('l’origine ne se pose que hors d’un Exercice clôturé, et ne sert qu’une fois', () => {
		const base = baseAvecCloture();
		const refus = (sql: string) => {
			try {
				base.exec(sql);
			} catch (e) {
				return traduireErreurSqlite(e)?.code ?? String(e);
			}
			return 'accepté';
		};
		expect(refus('UPDATE creance_dette SET operation_id = 1 WHERE id = 1')).toBe(
			'exercice_cloture'
		);
		expect(refus('UPDATE creance_dette SET operation_id = 2 WHERE id = 2')).toBe('accepté');
		const inserer = (date: string, origine: number) =>
			refus(`INSERT INTO creance_dette
				(sens, tiers, motif, montant_centimes, date, cree_le, cree_par, operation_id)
				VALUES ('dette', 'T', 'M', 1, '${date}', 'x', 1, ${origine})`);
		expect(inserer('2026-10-05', 2)).toBe('deja_utilise');
		expect(inserer('2026-03-12', 1)).toBe('exercice_cloture');
		// Une somme de l'Exercice ouvert ne prend pas pour origine une Opération de l'Exercice clos.
		expect(refus('UPDATE creance_dette SET operation_id = NULL WHERE id = 2')).toBe('accepté');
		expect(refus('UPDATE creance_dette SET operation_id = 1 WHERE id = 2')).toBe(
			'exercice_cloture'
		);
		expect(base.prepare('SELECT count(nature_id) FROM facture').pluck().get()).toBe(0);
	});
});
