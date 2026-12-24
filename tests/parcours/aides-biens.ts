/**
 * Trois Exercices à la suite, le dernier en cours : une friteuse achetée dès le premier, et l'aide de la
 * mairie. Tout est fictif, et écrit par les vrais cas d'usage.
 */
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { anneeExerciceDe } from '../../src/lib/domaine/exercices.ts';
import { centimes } from '../../src/lib/domaine/montant.ts';
import type { EntreeCreation } from '../../src/lib/server/application/operations/index.ts';
import { composer } from '../../src/lib/server/composition.ts';
import { creerFichiers } from '../../src/lib/server/infra/fichiers/index.ts';
import { ouvrirBase } from '../../src/lib/server/infra/sqlite/connexion.ts';
import {
	appliquerMigrations,
	chargerMigrations
} from '../../src/lib/server/infra/sqlite/migrateur.ts';
import { GROUPES_SEULS } from '../jeux/groupes.ts';

export const JETON_BIENS = 'session-fictive-trois-exercices';

function exiger<T>(r: { ok: true; valeur: T } | { ok: false; erreur: { code: string } }): T {
	if (!r.ok) throw new Error(`Instance des biens : ${r.erreur.code}`);
	return r.valeur;
}

export function preparerInstanceBiens(dossier: string) {
	mkdirSync(dossier, { recursive: true });
	const base = ouvrirBase(join(dossier, 'base.sqlite'));
	const maintenant = new Date();
	const instant = maintenant.toISOString();
	appliquerMigrations(base, chargerMigrations('migrations'), { horodatage: instant });
	const app = composer({ base, fichiers: creerFichiers(join(dossier, 'fichiers')) });
	const depots = app.socle.depots;
	const accesId = depots.acces.creer({
		identifiant: 'tresorerie',
		nomAffiche: 'Camille Fictive',
		role: 'tresorier',
		hash: 'sans-objet-la-session-suffit',
		creeLe: instant
	});
	depots.acces.creerSession({
		hashJeton: createHash('sha256').update(JETON_BIENS).digest('hex'),
		accesId,
		creeLe: instant,
		derniereActiviteLe: instant,
		expireLe: new Date(maintenant.getTime() + 86_400_000).toISOString()
	});
	const ctx = app.ctx(depots.acces.parId(accesId));
	exiger(
		app.parametrage.enregistrerAssociation(ctx, {
			nom: 'APE des Tilleuls',
			adresse: '',
			moisDebutExercice: 9,
			mentionsFacture: ''
		})
	);
	exiger(app.parametrage.appliquerListeType(ctx, GROUPES_SEULS));
	exiger(
		app.exercices.demarrer(ctx, {
			anneeDebut: anneeExerciceDe(ctx.aujourdhui, 9) - 2,
			comptes: [{ libelle: 'CCP imaginaire', type: 'banque', solde: centimes(5_000_00) }]
		})
	);
	// Deux Exercices ouverts au plus : le troisième s'ouvre dans le parcours, après une clôture.
	exiger(app.exercices.ouvrirSuivant(ctx));
	depots.parametrage.definirEtapeAssistant(5);

	const groupeId = depots.parametrage.groupes()[0]!.id;
	const nature = (
		libelle: string,
		role: 'immobilisation' | 'subvention_investissement',
		numero: string
	) =>
		exiger(
			app.parametrage.creerNature(ctx, {
				libelle,
				groupeId,
				neutre: true,
				role,
				numeroDepense: numero,
				numeroRecette: numero
			})
		);
	const materiel = nature('Matériel', 'immobilisation', '2154');
	const aide = nature('Aide à l’équipement', 'subvention_investissement', '131');
	const bien = exiger(
		app.biens.creer(ctx, {
			libelle: 'Friteuse',
			miseEnService: null,
			dureeAnnees: 5,
			actionId: null
		})
	).id;
	const subventionId = exiger(app.biens.creerSubvention(ctx, 'Mairie fictive')).id;
	const [premier, deuxieme] = depots.exercices
		.lister()
		.filter((e) => e.statut === 'ouvert')
		.map((e) => ({ id: e.id, libelle: e.libelle, debut: e.debut! }));
	const compteId = depots.parametrage.comptes()[0]!.id;
	const saisir = (intention: 'depense' | 'recette', euros: number, ligne: object) =>
		exiger(
			app.operations.creer(ctx, {
				forme: 'standard',
				intention,
				libelle: intention === 'depense' ? 'Friteuse fictive' : 'Aide de la mairie',
				reference: null,
				modePaiement: 'virement',
				note: null,
				tiers: null,
				compteId,
				date: premier!.debut,
				montant: centimes(euros * 100),
				lignes: [
					{
						montant: centimes(euros * 100),
						contraire: false,
						reduction: false,
						actionId: null,
						exerciceRattachementId: null,
						note: null,
						...ligne
					}
				]
			} as EntreeCreation)
		);
	saisir('depense', 3000, { natureId: materiel, immobilisationId: bien });
	saisir('recette', 1800, { natureId: aide, subventionId });
	base.close();
	const annee = Number(deuxieme!.debut.slice(0, 4)) + 1;
	const troisieme = { libelle: `${annee}-${annee + 1}`, debut: `${annee}-09-01` };
	return { bien, premier: premier!, deuxieme: deuxieme!, troisieme };
}

export type InstanceBiens = ReturnType<typeof preparerInstanceBiens>;
