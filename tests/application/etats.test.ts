import { describe, expect, it } from 'vitest';
import { centimes } from '#lib/domaine/montant.ts';
import { signature } from '#lib/domaine/numeros.ts';
import { ATTENDUS } from '../jeux/exercice-fictif.ts';
import {
	creerOperation,
	depenseSimple,
	instanceFictive,
	jouerExerciceFictif
} from './aides/fictive.ts';

const c = centimes;

function valeur<T>(r: { ok: true; valeur: T } | { ok: false; erreur: { code: string } }): T {
	if (!r.ok) throw new Error(r.erreur.code);
	return r.valeur;
}

describe('jeu fictif complet (5.1)', () => {
	it('donne ses résultats au centime', () => {
		const i = instanceFictive();
		jouerExerciceFictif(i);
		const e = i.exercice('2026-2027');
		const { resultat, anomalies } = valeur(i.app.etats.compteDeResultat(i.ctx(), e));
		expect(resultat.recettes).toBe(ATTENDUS.recettes);
		expect(resultat.depenses).toBe(ATTENDUS.depenses);
		expect(resultat.resultat).toBe(ATTENDUS.resultat);
		expect(anomalies).toEqual([]);

		const { etat } = valeur(i.app.etats.tresorerie(i.ctx(), e));
		expect(etat.variation).toBe(ATTENDUS.variation);
		expect(etat.fin).toBe(ATTENDUS.soldeBanqueFin + ATTENDUS.soldeLivretFin);
		expect(etat.explication.difference).toBe(0);

		const actions = valeur(i.app.etats.actions(i.ctx(), e));
		const parNom = Object.fromEntries(
			actions.resultat.groupes.flatMap((g) => g.actions).map((a) => [a.libelle, a.resultat])
		);
		expect(parNom).toEqual(ATTENDUS.resultatParAction);
		expect(actions.resultat.resultat).toBe(ATTENDUS.resultat);
		expect(actions.resultatExercice).toBe(ATTENDUS.resultat);
	});

	it('FR-45 : la Balance s’équilibre, dit le même résultat, et se numérote', () => {
		const i = instanceFictive();
		jouerExerciceFictif(i);
		const e = i.exercice('2026-2027');
		const lire = () => valeur(i.app.etats.balance(i.ctx(), e));
		const avant = lire();
		expect(avant.anomalies).toEqual([]);
		expect(avant.totaux.debit).toBe(avant.totaux.credit);
		expect(avant.totaux.resultat).toBe(ATTENDUS.resultat);
		expect(avant.aNumeroter).toBeGreaterThan(0);
		const aNumeroter = avant.noeuds.at(-1)!;
		expect(aNumeroter.libelle).toBe('À numéroter');
		expect(aNumeroter.enfants.every((n) => n.href?.startsWith('/reglages/'))).toBe(true);

		const propositions = valeur(i.app.parametrage.numerosProposes(i.ctx())).map(signature);
		valeur(i.app.parametrage.confirmerNumeros(i.ctx(), propositions));
		const apres = lire();
		expect(apres.totaux).toEqual(avant.totaux);
		expect(apres.aNumeroter).toBeLessThan(avant.aNumeroter);
		expect(apres.noeuds.find((n) => n.numero === '512')?.resultat).toBe(ATTENDUS.soldeBanqueFin);

		const lecteur = i.app.ctx({ ...i.ctx().acces!, role: 'lecteur' });
		const lu = valeur(i.app.etats.balance(lecteur, e));
		expect(lu.totaux).toEqual(avant.totaux);
		expect(JSON.stringify(lu)).not.toContain('/reglages/');
	});

	it('explique un paiement rattaché à l’Exercice antérieur, hors résultat', () => {
		const i = instanceFictive();
		const repere = i.exercice('2025-2026');
		creerOperation(i, {
			...depenseSimple(i),
			lignes: [
				{
					montant: c(100_00),
					contraire: false,
					reduction: false,
					natureId: i.nature('Transport'),
					actionId: null,
					exerciceRattachementId: repere.id,
					note: null
				}
			]
		} as never);
		const e = i.exercice('2026-2027');
		const { resultat } = valeur(i.app.etats.compteDeResultat(i.ctx(), e));
		expect(resultat.resultat).toBe(0);
		expect(resultat.anterieurs.resultat).toBe(-100_00);
		const { etat } = valeur(i.app.etats.tresorerie(i.ctx(), e));
		expect(etat.explication).toMatchObject({
			anterieures: -100_00,
			variation: -100_00,
			difference: 0
		});
	});

	it('une équation fausse donne une anomalie à afficher, et garde les chiffres', () => {
		const i = instanceFictive();
		const id = creerOperation(i, depenseSimple(i));
		i.base.exec(`UPDATE ligne SET montant_centimes = -9000 WHERE operation_id = ${id}`);
		const e = i.exercice('2026-2027');
		const { resultat, anomalies } = valeur(i.app.etats.compteDeResultat(i.ctx(), e));
		expect(anomalies[0]).toMatch(/diffèrent de 10,00/);
		expect(resultat.resultat).toBe(-90_00);
		const tableau = valeur(i.app.etats.tableau(i.ctx(), e));
		expect(tableau.anomalies).toHaveLength(1);
		expect(tableau.bilan.type).not.toBe('a_jour');
	});

	it('le Tableau de contrôle ne dit jamais « Tout est à jour » sur une équation fausse', () => {
		const i = instanceFictive();
		const id = creerOperation(i, { ...depenseSimple(i), sansPiece: true } as never);
		const cote = i.app.socle.depots.operations.parId(id)!.cotes[0]!;
		const ligne = valeur(
			i.app.pointage.saisirLigne(i.ctx(), {
				compteId: i.banque,
				date: cote.date,
				montant: cote.montant,
				libelle: 'Papeterie'
			})
		);
		valeur(
			i.app.pointage.pointer(i.ctx(), {
				compteId: i.banque,
				coteIds: [cote.id],
				ligneIds: [ligne.id]
			})
		);
		const e = i.exercice('2026-2027');
		for (const [compteId, solde] of [
			[i.banque, c(1100_00)],
			[i.livret, c(9000_00)]
		] as const) {
			valeur(i.app.pointage.saisirSolde(i.ctx(), { compteId, date: '2026-10-31', solde }));
		}
		valeur(i.app.operations.definirSansPiece(i.ctx(), { id, sansPiece: true }));
		expect(valeur(i.app.etats.tableau(i.ctx(), e)).bilan.type).toBe('a_jour');

		i.base.exec(`UPDATE ligne SET montant_centimes = -9000 WHERE operation_id = ${id}`);
		expect(valeur(i.app.etats.tableau(i.ctx(), e)).bilan).toEqual({ type: 'taches', nombre: 1 });
	});
});

describe('page d’Action', () => {
	it('partage les données de l’écran Actions', () => {
		const i = instanceFictive();
		jouerExerciceFictif(i);
		const e = i.exercice('2026-2027');
		const k = valeur(i.app.etats.action(i.ctx(), e, i.action('Kermesse')));
		expect(k.action?.resultat).toBe(ATTENDUS.resultatParAction.Kermesse);
		expect(k.groupe).not.toBe('');
		const r = i.app.etats.action(i.ctx(), e, 9999);
		expect(!r.ok && r.erreur.code).toBe('element_introuvable');
	});
});

describe('écran Actions', () => {
	it('dit qu’aucune Action n’existe encore', () => {
		const i = instanceFictive();
		i.base.exec('DELETE FROM action');
		const a = valeur(i.app.etats.actions(i.ctx(), i.exercice('2026-2027')));
		expect(a.aucuneAction).toBe(true);
	});
});

describe('Tableau de contrôle', () => {
	it('dit d’importer le premier relevé, sans dire que tout est à jour', () => {
		const i = instanceFictive();
		const e = i.exercice('2026-2027');
		const t = valeur(i.app.etats.tableau(i.ctx(), e));
		expect(t.premierReleve).toBe(true);
		expect(t.bilan).toEqual({ type: 'premier_releve' });
		expect(t.cartes.map((x) => x.compte.libelle)).toEqual([
			'Banque des Tilleuls',
			'Livret des Tilleuls'
		]);
	});

	it('compte les Pièces manquantes dans À faire', () => {
		const i = instanceFictive();
		creerOperation(i, depenseSimple(i));
		const t = valeur(i.app.etats.tableau(i.ctx(), i.exercice('2026-2027')));
		expect(t.taches.find((x) => x.id === 'pieces')?.compteur).toBe(1);
		expect(t.bilan).toEqual({ type: 'taches', nombre: 1 });
	});

	it('signale un solde constaté qui ne tombe pas juste', () => {
		const i = instanceFictive();
		valeur(
			i.app.pointage.saisirSolde(i.ctx(), {
				compteId: i.banque,
				date: '2026-10-31',
				solde: c(1100_00)
			})
		);
		const t = valeur(i.app.etats.tableau(i.ctx(), i.exercice('2026-2027')));
		expect(t.bilan).toEqual({ type: 'ecart', comptes: 1 });
		expect(t.cartes[0]?.phraseEcart).toMatch(/^Écart de 100,00/);
	});

	it('repère une Opération non pointée antérieure au dernier relevé', () => {
		const i = instanceFictive();
		const id = creerOperation(i, depenseSimple(i, { date: '2026-09-10' } as never));
		const e = i.exercice('2026-2027');
		i.base.exec(`
			INSERT INTO import_releve
				(id, compte_id, source, nom_fichier, fichier_sha256, date_min, date_max, nb_lues, nb_nouvelles, nb_connues, importe_le, importe_par)
			VALUES (1, ${i.banque}, 'ofx', 'r.ofx', 'x', '2026-10-01', '2026-10-31', 0, 0, 0, '2026-11-01T10:00:00.000Z', ${i.tresorier.id});
		`);
		expect(valeur(i.app.etats.anciennes(i.ctx(), e))).toEqual([id]);
	});
});

describe('Compte en banque (14.5)', () => {
	it('finit sur le solde de l’État de trésorerie, et s’ouvre en lecture', () => {
		const i = instanceFictive();
		jouerExerciceFictif(i);
		const e = i.exercice('2026-2027');
		const lecteur = i.app.ctx({ ...i.ctx().acces!, role: 'lecteur' });
		for (const [compte, fin] of [
			[i.banque, ATTENDUS.soldeBanqueFin],
			[i.livret, ATTENDUS.soldeLivretFin]
		] as const) {
			const vue = valeur(i.app.etats.compteBanque(lecteur, e, compte));
			expect(vue.compte.id).toBe(compte);
			expect(vue.comptes.map((x) => x.id)).toEqual([i.banque, i.livret]);
			expect(vue.mois.at(-1)?.fin).toBe(fin);
		}
	});

	it('refuse une caisse, un Compte inconnu et qui ne consulte pas', () => {
		const i = instanceFictive();
		const e = i.exercice('2026-2027');
		const caisse = i.app.socle.depots.parametrage.creerCompte({
			libelle: 'Caisse fictive',
			type: 'caisse',
			ordre: 9
		});
		for (const id of [caisse, 9999, Number.NaN]) {
			expect(i.app.etats.compteBanque(i.ctx(), e, id)).toMatchObject({
				ok: false,
				erreur: { code: 'element_introuvable' }
			});
		}
		const compteur = i.app.ctx({ ...i.ctx().acces!, role: 'compteur' });
		expect(i.app.etats.compteBanque(compteur, e, i.banque).ok).toBe(false);
		expect(i.app.etats.comptesBanque(compteur, e).ok).toBe(false);
	});
});

describe('droits', () => {
	it('refuse les états à qui n’a pas le droit de consulter', () => {
		const i = instanceFictive();
		const e = i.exercice('2026-2027');
		const anonyme = i.app.ctx(null);
		expect(i.app.etats.tableau(anonyme, e).ok).toBe(false);
		expect(i.app.etats.compteDeResultat(anonyme, e).ok).toBe(false);
		expect(i.app.etats.exportComplet(anonyme).ok).toBe(false);
	});
});
