import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NATURES_SYSTEME } from '#lib/domaine/liste-type.ts';
import { COMPTE_CHEQUES } from '#lib/domaine/parametrage.ts';
import { ouvrirBase, type Base } from '#lib/server/infra/sqlite/connexion.ts';
import {
	appliquerMigrations,
	chargerMigrations,
	ErreurBaseRecente,
	ErreurMigration
} from '#lib/server/infra/sqlite/migrateur.ts';

const H = (n: number) => `2026-11-04T10:00:0${n}.000Z`;
let dossier: string;
let base: Base;

beforeEach(() => {
	dossier = mkdtempSync(join(tmpdir(), 'ape-migrations-'));
	base = ouvrirBase(join(dossier, 'base.sqlite'));
});

afterEach(() => {
	base.close();
	rmSync(dossier, { recursive: true, force: true });
});

const copies = () => join(dossier, 'avant-migration');

describe('migrateur', () => {
	it('crée toutes les tables et tous les triggers sur une base vide', () => {
		const faites = appliquerMigrations(base, chargerMigrations('migrations'), {
			dossierCopies: copies(),
			horodatage: H(1)
		});
		expect(faites).toEqual([
			'0001_jalon_1.sql',
			'0002_corrections_jalon_1.sql',
			'0003_jalon_2.sql',
			'0004_jalon_3.sql',
			'0005_pieces_des_sommes.sql',
			'0006_retouches.sql',
			'0007_a_regler.sql',
			'0008_plan_de_comptes.sql',
			'0009_recette_especes.sql',
			'0010_biens.sql',
			'0011_parts_de_subvention.sql',
			'0012_sortie_figee.sql'
		]);
		const compter = (type: string) =>
			base.prepare(`SELECT count(*) FROM sqlite_master WHERE type = ?`).pluck().get(type);
		expect(compter('table')).toBeGreaterThanOrEqual(25);
		expect(compter('trigger')).toBe(51);
		expect(base.prepare('SELECT nom FROM schema_migrations').pluck().all()).toEqual([
			'0001_jalon_1.sql',
			'0002_corrections_jalon_1.sql',
			'0003_jalon_2.sql',
			'0004_jalon_3.sql',
			'0005_pieces_des_sommes.sql',
			'0006_retouches.sql',
			'0007_a_regler.sql',
			'0008_plan_de_comptes.sql',
			'0009_recette_especes.sql',
			'0010_biens.sql',
			'0011_parts_de_subvention.sql',
			'0012_sortie_figee.sql'
		]);
		// Une base neuve n'a rien à protéger.
		expect(existsSync(copies())).toBe(false);
	});

	it('0003 s’applique sur une base du jalon 1 avec données, sans rien changer', () => {
		const toutes = chargerMigrations('migrations');
		const jalon1 = toutes.filter((m) => m.nom < '0003');
		appliquerMigrations(base, jalon1, { dossierCopies: copies(), horodatage: H(1) });
		base.exec(`
			INSERT INTO association (id, nom) VALUES (1, 'APE fictive');
			INSERT INTO acces (id, identifiant, nom_affiche, role, cree_le)
				VALUES (1, 'test', 'Personne fictive', 'tresorier', '2025-09-01T08:00:00.000Z');
			INSERT INTO exercice (id, libelle, annee_debut, debut, fin, statut)
				VALUES (1, '2026-2027', 2026, '2026-09-01', '2027-08-31', 'ouvert');
			INSERT INTO groupe (id, libelle, ordre) VALUES (1, 'Fonctionnement', 1);
			INSERT INTO nature (id, libelle, groupe_id) VALUES (1, 'Transport', 1);
			INSERT INTO compte (id, libelle, type) VALUES (1, 'Caisse', 'caisse');
			INSERT INTO operation (id, genre, date, libelle, cree_le, cree_par) VALUES
				(1, 'standard', '2026-10-05', 'Ticket fictif', '2026-10-05T18:00:00.000Z', 1);
			INSERT INTO cote (id, operation_id, compte_id, date, montant_centimes)
				VALUES (1, 1, 1, '2026-10-05', -1000);
			INSERT INTO ligne (id, operation_id, ordre, montant_centimes, nature_id, exercice_rattachement_id)
				VALUES (1, 1, 1, -1000, 1, 1);
		`);
		const lire = () => ({
			operations: base.prepare('SELECT * FROM operation').all(),
			lignes: base
				.prepare(
					'SELECT id, ordre, montant_centimes, nature_id, exercice_rattachement_id FROM ligne'
				)
				.all(),
			cotes: base
				.prepare('SELECT id, operation_id, compte_id, date, montant_centimes FROM cote')
				.all()
		});
		const avant = lire();
		appliquerMigrations(base, toutes, { dossierCopies: copies(), horodatage: H(2) });
		expect(lire()).toEqual(avant);
		expect(base.prepare('SELECT session_caisse_id, session_phase FROM cote').get()).toEqual({
			session_caisse_id: null,
			session_phase: null
		});
		expect(
			base.prepare(`SELECT libelle FROM compte WHERE type = 'cheques_a_remettre'`).pluck().all()
		).toEqual(['Chèques à remettre']);
	});

	it('0006 garde les Comptages par coupures, et refuse un total négatif', () => {
		const toutes = chargerMigrations('migrations');
		const avant = toutes.filter((m) => m.nom < '0006');
		appliquerMigrations(base, avant, { dossierCopies: copies(), horodatage: H(1) });
		base.exec(`
			INSERT INTO acces (id, identifiant, nom_affiche, role, cree_le)
				VALUES (1, 'test', 'Personne fictive', 'tresorier', '2025-09-01T08:00:00.000Z');
			INSERT INTO compte (id, libelle, type) VALUES (50, 'Caisse', 'caisse');
			INSERT INTO comptage (id, compte_id, type, date, compte_le, saisi_le, saisi_par) VALUES
				(1, 50, 'controle', '2026-10-05', '2026-10-05T18:00:00.000Z', '2026-10-05T18:00:00.000Z', 1);
			INSERT INTO comptage_coupure VALUES (1, 5000, 3);
		`);
		appliquerMigrations(base, toutes, { dossierCopies: copies(), horodatage: H(2) });
		expect(base.prepare('SELECT total_saisi_centimes FROM comptage').pluck().get()).toBeNull();
		expect(base.prepare('SELECT quantite FROM comptage_coupure').pluck().get()).toBe(3);
		expect(() => base.exec('UPDATE comptage SET total_saisi_centimes = -1')).toThrow('CHECK');
	});

	it('0008 et 0009 ne numérotent que ce que l’outil tient, et refusent un numéro mal formé (N1)', () => {
		const toutes = chargerMigrations('migrations');
		const avant = toutes.filter((m) => m.nom < '0008');
		appliquerMigrations(base, avant, { dossierCopies: copies(), horodatage: H(1) });
		base.exec(`
			INSERT INTO compte (libelle, type) VALUES ('CCP', 'banque'), ('Chèques à remettre', 'cheques_a_remettre');
			INSERT INTO groupe (id, libelle, ordre) VALUES (1, 'Fonctionnement', 1);
			INSERT INTO action (id, libelle, groupe_id) VALUES (1, 'Kermesse', 1);
			INSERT INTO nature (libelle, groupe_id, neutre, code_systeme) VALUES
				('Assurance', 1, 0, NULL), ('Écart de caisse', 1, 0, 'ecart_caisse'),
				('Ajustement', 1, 0, 'ajustement'), ('Recette d’espèces', 1, 0, 'recette_especes'),
				('Somme à rendre', 1, 1, 'somme_a_rendre');
		`);
		appliquerMigrations(base, toutes, { dossierCopies: copies(), horodatage: H(2) });
		expect(
			base
				.prepare('SELECT code_systeme, numero_depense, numero_recette FROM nature ORDER BY id')
				.raw()
				.all()
		).toEqual([
			[null, null, null],
			...NATURES_SYSTEME.map((n) => [n.code, n.numeroDepense, n.numeroRecette])
		]);
		expect(base.prepare('SELECT numero FROM compte ORDER BY type').pluck().all()).toEqual([
			null,
			COMPTE_CHEQUES.numero
		]);
		expect(base.prepare('SELECT parent_id FROM action').pluck().get()).toBeNull();
		for (const mauvais of ['6', '816', '61a', '512-1', '612345678', ''])
			expect(() =>
				base.prepare('UPDATE nature SET numero_depense = ? WHERE id = 1').run(mauvais)
			).toThrow('CHECK');
		base.prepare('UPDATE compte SET numero = ? WHERE id = 1').run('5121');
		expect(() => base.exec('UPDATE action SET parent_id = 1 WHERE id = 1')).toThrow('CHECK');
	});

	it('le Compte des chèques ne heurte pas un Compte du même nom', () => {
		const toutes = chargerMigrations('migrations');
		const jalon1 = toutes.filter((m) => m.nom < '0003');
		appliquerMigrations(base, jalon1, { dossierCopies: copies(), horodatage: H(1) });
		base.exec(`
			INSERT INTO association (id, nom) VALUES (1, 'APE fictive');
			INSERT INTO compte (libelle, type) VALUES ('Chèques à remettre', 'banque');
		`);
		appliquerMigrations(base, toutes, { dossierCopies: copies(), horodatage: H(2) });
		expect(
			base.prepare(`SELECT libelle FROM compte WHERE type = 'cheques_a_remettre'`).pluck().all()
		).toEqual(['Chèques à remettre (système)']);
	});

	it('applique les PRAGMA du schéma à chaque connexion', () => {
		expect(base.pragma('foreign_keys', { simple: true })).toBe(1);
		expect(base.pragma('journal_mode', { simple: true })).toBe('wal');
		expect(base.pragma('busy_timeout', { simple: true })).toBe(5000);
		expect(base.pragma('synchronous', { simple: true })).toBe(1);
	});

	it("n'applique jamais deux fois une migration", () => {
		const m = chargerMigrations('migrations');
		appliquerMigrations(base, m, { horodatage: H(1) });
		expect(appliquerMigrations(base, m, { horodatage: H(2) })).toEqual([]);
	});

	it('copie la base existante et ne garde que les trois dernières', () => {
		const options = (n: number) => ({ dossierCopies: copies(), horodatage: H(n) });
		const lot = [1, 2, 3, 4, 5].map((n) => ({
			nom: `000${n}_t.sql`,
			sql: `CREATE TABLE t${n} (id INTEGER)`
		}));
		for (let n = 1; n <= 5; n++) appliquerMigrations(base, lot.slice(0, n), options(n));
		const presentes = readdirSync(copies()).sort();
		expect(presentes).toHaveLength(3);
		expect(presentes[2]).toContain('2026-11-04T10-00-05');
		const copie = ouvrirBase(join(copies(), presentes[2] as string));
		const tables = copie
			.prepare(`SELECT name FROM sqlite_master WHERE name LIKE 't%'`)
			.pluck()
			.all();
		copie.close();
		expect(tables).toContain('t4');
		expect(tables).not.toContain('t5');
	});

	it('une migration qui échoue arrête avec un message clair et laisse la base intacte', () => {
		const a = { nom: '0001_a.sql', sql: 'CREATE TABLE a (id INTEGER)' };
		appliquerMigrations(base, [a], { horodatage: H(1) });
		const fautive = {
			nom: '0002_fautive.sql',
			sql: 'CREATE TABLE b (id INTEGER); INSERT INTO a (colonne_absente) VALUES (1);'
		};
		expect(() => appliquerMigrations(base, [a, fautive], { horodatage: H(2) })).toThrow(
			ErreurMigration
		);
		expect(() => appliquerMigrations(base, [a, fautive], { horodatage: H(2) })).toThrow(
			/0002_fautive\.sql a échoué/
		);
		const noms = base.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).pluck().all();
		expect(noms).toContain('a');
		expect(noms).not.toContain('b');
		expect(base.prepare('SELECT nom FROM schema_migrations').pluck().all()).toEqual(['0001_a.sql']);
	});

	it('un lot en échec ne laisse aucune de ses migrations appliquée', () => {
		const a = { nom: '0001_a.sql', sql: 'CREATE TABLE a (id INTEGER)' };
		const bonne = { nom: '0002_ok.sql', sql: 'CREATE TABLE ajout (id INTEGER)' };
		const fautive = { nom: '0003_ko.sql', sql: 'INSERT INTO table_absente VALUES (1)' };
		appliquerMigrations(base, [a], { horodatage: H(1) });
		expect(() => appliquerMigrations(base, [a, bonne, fautive], { horodatage: H(2) })).toThrow(
			/La base reste intacte/
		);
		expect(base.prepare('SELECT nom FROM schema_migrations').pluck().all()).toEqual(['0001_a.sql']);
		const noms = base.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`).pluck().all();
		expect(noms).not.toContain('ajout');
	});

	it('refuse de démarrer sur une base plus récente que le code', () => {
		const a = { nom: '0001_a.sql', sql: 'CREATE TABLE a (id INTEGER)' };
		const b = { nom: '0002_b.sql', sql: 'CREATE TABLE b (id INTEGER)' };
		appliquerMigrations(base, [a, b], { horodatage: H(1) });
		expect(() => appliquerMigrations(base, [a], { horodatage: H(2) })).toThrow(ErreurBaseRecente);
		expect(() => appliquerMigrations(base, [a], { horodatage: H(2) })).toThrow(/restaurez/);
	});

	it('une requête sur une colonne inexistante échoue dès la préparation', () => {
		appliquerMigrations(base, chargerMigrations('migrations'), { horodatage: H(1) });
		expect(() => base.prepare('SELECT colonne_absente FROM compte')).toThrow(/no such column/);
	});
});
