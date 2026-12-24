import { beforeEach, describe, expect, it } from 'vitest';
import type { Base } from '#lib/server/infra/sqlite/connexion.ts';
import { traduireErreurSqlite } from '#lib/server/infra/sqlite/erreurs.ts';
import { baseAvecCloture } from './aides/base.ts';

let base: Base;

function refus(sql: string, code: string) {
	let erreur: unknown;
	try {
		base.exec(sql);
	} catch (e) {
		erreur = e;
	}
	expect(erreur, `aucun refus pour : ${sql}`).toBeDefined();
	expect(traduireErreurSqlite(erreur)?.code).toBe(code);
}

const permis = (sql: string) => expect(() => base.exec(sql), sql).not.toThrow();

/** Bien 1 : acheté et mis en service dans l'Exercice 1, clôturé ensuite. Bien 2 : dans l'Exercice ouvert. */
beforeEach(() => {
	base = baseAvecCloture();
	base.exec(`
		DROP TRIGGER exercice_cloture_fige;
		UPDATE exercice SET statut = 'ouvert' WHERE id = 1;
		INSERT INTO nature (id, libelle, groupe_id, neutre, role) VALUES (2, 'Matériel', 1, 1, 'immobilisation');
		INSERT INTO immobilisation (id, libelle, mise_en_service, duree_annees, cree_le, cree_par) VALUES
			(1, 'Four', '2026-03-12', 5, 'x', 1), (2, 'Sono', '2026-10-05', 5, 'x', 1);
		UPDATE ligne SET nature_id = 2, immobilisation_id = 1 WHERE id = 1;
		UPDATE ligne SET nature_id = 2, immobilisation_id = 2 WHERE id = 2;
		INSERT INTO subvention (id, libelle, cree_le, cree_par) VALUES (1, 'Mairie fictive', 'x', 1);
		INSERT INTO subvention_affectation (id, subvention_id, immobilisation_id, depuis, montant_centimes)
			VALUES (1, 1, 1, '2025-09-01', 1000);
		UPDATE exercice SET statut = 'cloture' WHERE id = 1;
	`);
});

describe('gel des biens (B4)', () => {
	it('immobilisation_figee : date, durée et Action d’un bien déjà compté', () => {
		for (const change of [
			`mise_en_service = '2026-09-02'`,
			'mise_en_service = NULL',
			'duree_annees = 6'
		]) {
			refus(`UPDATE immobilisation SET ${change} WHERE id = 1`, 'bien_fige');
		}
		base.exec(`INSERT INTO action (id, libelle, groupe_id) VALUES (1, 'Kermesse', 1)`);
		refus('UPDATE immobilisation SET action_id = 1 WHERE id = 1', 'bien_fige');
		permis(`UPDATE immobilisation SET libelle = 'Four à pain' WHERE id = 1`);
		permis('UPDATE immobilisation SET duree_annees = 6, action_id = 1 WHERE id = 2');
	});

	it('immobilisation_figee : un bien sorti sans avoir servi compte aussi', () => {
		base.exec(`
			UPDATE exercice SET statut = 'ouvert' WHERE id = 1;
			UPDATE immobilisation SET mise_en_service = NULL, sortie_le = '2026-05-01',
				sortie_motif = 'rebut' WHERE id = 1;
			UPDATE exercice SET statut = 'cloture' WHERE id = 1;
		`);
		refus('UPDATE immobilisation SET duree_annees = 6 WHERE id = 1', 'bien_fige');
	});

	it('immobilisation_sortie_verrou : ni poser, ni retirer une sortie dans un Exercice clos', () => {
		refus(
			`UPDATE immobilisation SET sortie_le = '2026-05-01', sortie_motif = 'rebut' WHERE id = 1`,
			'exercice_cloture'
		);
		permis(
			`UPDATE immobilisation SET sortie_le = '2026-11-01', sortie_motif = 'rebut' WHERE id = 1`
		);
		permis('UPDATE immobilisation SET sortie_le = NULL, sortie_motif = NULL WHERE id = 1');
		base.exec(`
			UPDATE immobilisation SET sortie_le = '2026-11-01', sortie_motif = 'rebut' WHERE id = 1;
			UPDATE exercice SET statut = 'cloture' WHERE id = 2;
		`);
		refus(`UPDATE immobilisation SET sortie_motif = 'vente' WHERE id = 1`, 'exercice_cloture');
	});

	it('affectation_verrou_* : la part comptée dans un Exercice clos ne bouge plus', () => {
		const ajouter = (depuis: string) =>
			`INSERT INTO subvention_affectation (subvention_id, immobilisation_id, depuis, montant_centimes)
				VALUES (1, 1, '${depuis}', 500)`;
		refus(ajouter('2025-10-01'), 'exercice_cloture');
		permis(ajouter('2026-09-01'));
		refus(
			'UPDATE subvention_affectation SET montant_centimes = 1 WHERE id = 1',
			'exercice_cloture'
		);
		// Rien n'était accordé dans l'Exercice clos : la part n'y a pas compté.
		base.exec('SAVEPOINT essai');
		permis('DELETE FROM subvention_affectation WHERE id = 1');
		base.exec(`
			ROLLBACK TO essai;
			UPDATE exercice SET statut = 'ouvert' WHERE id = 1;
			INSERT INTO nature (id, libelle, groupe_id, neutre, role)
				VALUES (3, 'Aide', 1, 1, 'subvention_investissement');
			INSERT INTO ligne (operation_id, ordre, montant_centimes, est_reduction, nature_id,
				exercice_rattachement_id, subvention_id)
				SELECT operation_id, 9, 100, 0, 3, exercice_rattachement_id, 1 FROM ligne WHERE id = 1;
			UPDATE exercice SET statut = 'cloture' WHERE id = 1;
		`);
		refus('DELETE FROM subvention_affectation WHERE id = 1', 'exercice_cloture');
		permis(`UPDATE subvention_affectation SET montant_centimes = 1 WHERE depuis = '2026-09-01'`);
		permis(`DELETE FROM subvention_affectation WHERE depuis = '2026-09-01'`);
	});
});

it('un rôle ne va qu’à une Nature hors du résultat, une Ligne ne désigne pas les deux', () => {
	expect(() => base.exec(`UPDATE nature SET role = 'emprunt' WHERE id = 1`)).toThrow('CHECK');
	expect(() => base.exec(`UPDATE nature SET role = 'autre' WHERE id = 2`)).toThrow('CHECK');
	expect(() => base.exec('UPDATE ligne SET subvention_id = 1 WHERE id = 2')).toThrow('CHECK');
	expect(() => base.exec('UPDATE immobilisation SET duree_annees = 51 WHERE id = 2')).toThrow(
		'CHECK'
	);
});
