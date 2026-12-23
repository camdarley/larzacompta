import { beforeEach, describe, expect, it } from 'vitest';
import { signature } from '#lib/domaine/numeros.ts';
import { centimes } from '#lib/domaine/montant.ts';
import { banc, type Banc } from './aides/app.ts';
import { GROUPES_SEULS, poserGroupesAvant12 } from '../jeux/groupes.ts';

let b: Banc;
let p: Banc['app']['parametrage'];
let e: Banc['app']['exercices'];

function valeur<T>(r: { ok: true; valeur: T } | { ok: false; erreur: { code: string } }): T {
	if (!r.ok) throw new Error(r.erreur.code);
	return r.valeur;
}

const ape = {
	nom: 'APE des Tilleuls',
	adresse: '1 rue fictive',
	moisDebutExercice: 9,
	mentionsFacture: ''
};

beforeEach(() => {
	b = banc();
	p = b.app.parametrage;
	e = b.app.exercices;
});

const pret = () => valeur(p.enregistrerAssociation(b.ctx(), ape));
const groupe = (libelle: string) =>
	valeur(p.groupes(b.ctx())).find((g) => g.libelle === libelle)?.id as number;

describe('association', () => {
	it('enregistre, puis modifie, avec une phrase claire au Journal', () => {
		pret();
		expect(p.association()?.nom).toBe('APE des Tilleuls');
		valeur(p.enregistrerAssociation(b.ctx(), { ...ape, nom: 'APE des Marronniers' }));
		expect(p.association()?.nom).toBe('APE des Marronniers');
		expect(b.journal().map((j) => j.evenement)).toEqual([
			'association.creee',
			'association.modifiee'
		]);
		expect(b.journal().at(0)?.resume).toBe('a décrit APE des Tilleuls.');
		expect(b.journal().at(-1)?.resume).toBe('a modifié l’identité de l’association.');
	});

	it('ne pose que les Natures de l’outil et leur Groupe à la création', () => {
		pret();
		expect(valeur(p.groupes(b.ctx())).map((g) => [g.libelle, g.porteOutil])).toEqual([
			['Fonctionnement', true]
		]);
		const natures = valeur(p.natures(b.ctx()));
		expect(natures.map((n) => n.codeSysteme).sort()).toEqual([
			'ajustement',
			'ecart_caisse',
			'recette_especes',
			'somme_a_rendre'
		]);
		expect(natures.find((n) => n.codeSysteme === 'somme_a_rendre')?.neutre).toBe(true);
		expect(new Set(natures.map((n) => n.groupeId)).size).toBe(1);
	});

	it('refuse sans le droit de paramétrer', () => {
		const r = p.enregistrerAssociation(b.app.ctx({ ...b.tresorier, role: 'lecteur' }), ape);
		expect(!r.ok && r.erreur.code).toBe('acces_refuse');
		expect(p.comptes(b.app.ctx({ ...b.tresorier, role: 'lecteur' })).ok).toBe(false);
	});
});

describe('Comptes', () => {
	const ccp = { libelle: 'CCP', type: 'banque' as const };

	it('apparaissent dans l’ordre défini', () => {
		const a = valeur(p.creerCompte(b.ctx(), ccp));
		valeur(p.creerCompte(b.ctx(), { libelle: 'Livret', type: 'epargne' }));
		const c = valeur(p.creerCompte(b.ctx(), { libelle: 'Caisse', type: 'caisse' }));
		valeur(p.deplacerCompte(b.ctx(), c, 'monter'));
		expect(valeur(p.comptes(b.ctx())).map((x) => x.libelle)).toEqual(['CCP', 'Caisse', 'Livret']);
		valeur(p.deplacerCompte(b.ctx(), a, 'descendre'));
		expect(valeur(p.comptes(b.ctx())).map((x) => x.libelle)).toEqual(['Caisse', 'CCP', 'Livret']);
	});

	it('refusent un libellé déjà utilisé, à la casse près', () => {
		valeur(p.creerCompte(b.ctx(), ccp));
		const r = p.creerCompte(b.ctx(), { libelle: 'ccp', type: 'epargne' });
		expect(!r.ok && r.erreur).toEqual({
			code: 'libelle_deja_utilise',
			details: { champ: 'libelle' }
		});
	});

	it('se suppriment seulement s’ils n’ont jamais servi', () => {
		const id = valeur(p.creerCompte(b.ctx(), ccp));
		valeur(p.supprimerCompte(b.ctx(), id));
		expect(valeur(p.comptes(b.ctx()))).toEqual([]);
		expect(b.journal().at(-1)?.evenement).toBe('compte.supprime');
	});

	it('avec une ancre, se désactivent sans se supprimer', () => {
		pret();
		const ex = valeur(e.ouvrirPremier(b.ctx(), { anneeDebut: 2026, soldes: [] }));
		const id = valeur(
			p.creerCompte(b.ctx(), { ...ccp, ancre: { exerciceId: ex.id, solde: centimes(120000) } })
		);
		const compte = valeur(p.comptes(b.ctx()))[0];
		expect(compte?.utilise).toBe(true);
		expect(compte?.ancre?.solde).toBe(120000);
		const r = p.supprimerCompte(b.ctx(), id);
		expect(!r.ok && r.erreur.code).toBe('element_utilise');
		// Il porte encore de l'argent : le désactiver ferait taire le Tableau de contrôle.
		const non = p.activerCompte(b.ctx(), id, false);
		expect(!non.ok && non.erreur.code).toBe('compte_non_vide');
		const vide = valeur(
			p.creerCompte(b.ctx(), {
				libelle: 'Livret vide',
				type: 'epargne',
				ancre: { exerciceId: ex.id, solde: centimes(0) }
			})
		);
		valeur(p.activerCompte(b.ctx(), vide, false));
		expect(valeur(p.comptes(b.ctx())).find((c) => c.id === vide)?.actif).toBe(false);
		valeur(p.activerCompte(b.ctx(), vide, true));
		expect(valeur(p.comptes(b.ctx())).find((c) => c.id === vide)?.actif).toBe(true);
	});

	it('avec un Côté, se désactivent sans se supprimer', () => {
		const id = valeur(p.creerCompte(b.ctx(), ccp));
		b.base.exec(`
			INSERT INTO exercice (id, libelle, annee_debut, debut, fin, statut)
				VALUES (9, '2026-2027', 2026, '2026-09-01', '2027-08-31', 'ouvert');
			INSERT INTO operation (id, genre, date, libelle, cree_le, cree_par)
				VALUES (1, 'interne', '2026-10-01', 'Test', 'x', 1);
			INSERT INTO cote (operation_id, compte_id, date, montant_centimes)
				VALUES (1, ${id}, '2026-10-01', 100);
		`);
		const r = p.supprimerCompte(b.ctx(), id);
		expect(!r.ok && r.erreur.code).toBe('element_utilise');
	});

	it('gardent leur type dès qu’ils servent', () => {
		pret();
		const ex = valeur(e.ouvrirPremier(b.ctx(), { anneeDebut: 2026, soldes: [] }));
		const id = valeur(
			p.creerCompte(b.ctx(), { ...ccp, ancre: { exerciceId: ex.id, solde: centimes(1) } })
		);
		valeur(p.modifierCompte(b.ctx(), { id, libelle: 'Compte courant', type: 'caisse' }));
		const c = valeur(p.comptes(b.ctx()))[0];
		expect(c?.libelle).toBe('Compte courant');
		expect(c?.type).toBe('banque');
		expect(b.journal().find((j) => j.evenement === 'compte.modifie')?.resume).toBe(
			'a renommé le Compte CCP en Compte courant.'
		);
	});

	it('écrivent leurs évènements en entite.verbe', () => {
		const id = valeur(p.creerCompte(b.ctx(), ccp));
		valeur(p.activerCompte(b.ctx(), id, false));
		for (const j of b.journal()) expect(j.evenement).toMatch(/^[a-z_]+\.[a-z_]+$/);
	});
});

describe('Natures, Actions, Groupes', () => {
	beforeEach(() => {
		pret();
		valeur(p.appliquerListeType(b.ctx(), GROUPES_SEULS));
	});

	it('chaque Nature et chaque Action a un Groupe existant', () => {
		const r = p.creerNature(b.ctx(), { libelle: 'Transport', groupeId: 999, neutre: false });
		expect(!r.ok && r.erreur.code).toBe('element_introuvable');
		const a = p.creerAction(b.ctx(), { libelle: 'Kermesse', groupeId: 999, avecCaisse: true });
		expect(!a.ok && a.erreur.code).toBe('element_introuvable');
	});

	it('une Action se marque avec caisse, se renomme, se désactive', () => {
		const id = valeur(
			p.creerAction(b.ctx(), {
				libelle: 'Kermesse',
				groupeId: groupe('Évènements'),
				avecCaisse: true
			})
		);
		expect(valeur(p.actions(b.ctx()))[0]?.avecCaisse).toBe(true);
		valeur(
			p.modifierAction(b.ctx(), {
				id,
				libelle: 'Fête',
				groupeId: groupe('Évènements'),
				avecCaisse: false
			})
		);
		valeur(p.activerAction(b.ctx(), id, false));
		expect(valeur(p.actions(b.ctx()))[0]).toMatchObject({
			libelle: 'Fête',
			avecCaisse: false,
			actif: false
		});
	});

	it('une Nature système ne se supprime, ne se renomme, ni ne se désactive', () => {
		const n = valeur(p.natures(b.ctx())).find((x) => x.codeSysteme === 'ecart_caisse');
		const id = n?.id as number;
		for (const r of [
			p.supprimerNature(b.ctx(), id),
			p.activerNature(b.ctx(), id, false),
			p.modifierNature(b.ctx(), {
				id,
				libelle: 'Autre',
				groupeId: groupe('Fonctionnement'),
				neutre: false
			})
		]) {
			expect(!r.ok && r.erreur.code).toBe('element_systeme');
		}
	});

	it('une Nature utilisée se désactive sans se supprimer', () => {
		const id = valeur(
			p.creerNature(b.ctx(), {
				libelle: 'Transport',
				groupeId: groupe('Fonctionnement'),
				neutre: false
			})
		);
		b.base.exec(`
			INSERT INTO exercice (id, libelle, annee_debut, debut, fin, statut)
				VALUES (9, '2026-2027', 2026, '2026-09-01', '2027-08-31', 'ouvert');
			INSERT INTO operation (id, genre, date, libelle, cree_le, cree_par)
				VALUES (1, 'standard', '2026-10-01', 'Test', 'x', 1);
			INSERT INTO ligne (operation_id, ordre, montant_centimes, nature_id, exercice_rattachement_id)
				VALUES (1, 1, -100, ${id}, 9);
		`);
		const r = p.supprimerNature(b.ctx(), id);
		expect(!r.ok && r.erreur.code).toBe('element_utilise');
		valeur(p.activerNature(b.ctx(), id, false));
		expect(valeur(p.natures(b.ctx())).find((n) => n.id === id)?.actif).toBe(false);
	});

	it('une Nature ou une Action jamais utilisée se supprime', () => {
		const n = valeur(
			p.creerNature(b.ctx(), {
				libelle: 'Transport',
				groupeId: groupe('Fonctionnement'),
				neutre: false
			})
		);
		const a = valeur(
			p.creerAction(b.ctx(), {
				libelle: 'Kermesse',
				groupeId: groupe('Évènements'),
				avecCaisse: false
			})
		);
		valeur(p.supprimerNature(b.ctx(), n));
		valeur(p.supprimerAction(b.ctx(), a));
		expect(valeur(p.actions(b.ctx()))).toEqual([]);
	});

	it('l’ordre des Groupes change, et un Groupe vide se supprime', () => {
		const id = valeur(p.creerGroupe(b.ctx(), 'Divers'));
		valeur(p.deplacerGroupe(b.ctx(), id, 'monter'));
		const noms = valeur(p.groupes(b.ctx())).map((g) => g.libelle);
		expect(noms.at(-1)).toBe('Maternelle');
		expect(noms.at(-2)).toBe('Divers');
		valeur(p.renommerGroupe(b.ctx(), id, 'Autres'));
		valeur(p.supprimerGroupe(b.ctx(), id));
		expect(valeur(p.groupes(b.ctx())).map((g) => g.libelle)).not.toContain('Autres');
		const occupe = p.supprimerGroupe(b.ctx(), groupe('Fonctionnement'));
		expect(!occupe.ok && occupe.erreur.code).toBe('groupe_utilise');
	});

	it('dit qu’un nom sert déjà à l’outil, puisqu’il ne se voit pas dans la liste', () => {
		const e = { groupeId: groupe('Fonctionnement'), neutre: false };
		const r = p.creerNature(b.ctx(), { ...e, libelle: 'écart de caisse' });
		expect(!r.ok && r.erreur.code).toBe('libelle_reserve');
		const id = valeur(p.creerNature(b.ctx(), { ...e, libelle: 'Divers' }));
		const m = p.modifierNature(b.ctx(), { ...e, id, libelle: 'Ajustement' });
		expect(!m.ok && m.erreur.code).toBe('libelle_reserve');
	});

	it('refuse un libellé pris', () => {
		const r = p.creerGroupe(b.ctx(), 'fonctionnement');
		expect(!r.ok && r.erreur.code).toBe('libelle_deja_utilise');
	});
});

describe('numéros du plan de comptes', () => {
	const code = (r: { ok: boolean; erreur?: { code: string } }) => (r.ok ? 'ok' : r.erreur?.code);
	const nature = (libelle: string) =>
		valeur(p.natures(b.ctx())).find((n) => n.libelle === libelle)!;
	const creer = (libelle: string, x: object = {}) =>
		p.creerNature(b.ctx(), {
			libelle,
			groupeId: groupe('Fonctionnement'),
			neutre: false,
			...x
		});
	const lues = (libelle?: string) =>
		valeur(p.numerosProposes(b.ctx()))
			.filter((x) => libelle === undefined || x.libelle === libelle)
			.map(signature);
	beforeEach(pret);

	it('N1 : une Nature garde un numéro par sens, et les perd si on les vide', () => {
		const id = valeur(creer('Buvette', { numeroDepense: '607', numeroRecette: '707' }));
		expect(nature('Buvette')).toMatchObject({ numeroDepense: '607', numeroRecette: '707' });
		const e = { id, libelle: 'Bar', groupeId: groupe('Fonctionnement'), neutre: false };
		valeur(p.modifierNature(b.ctx(), e));
		expect(nature('Bar')).toMatchObject({ numeroDepense: '607', numeroRecette: '707' });
		valeur(p.modifierNature(b.ctx(), { ...e, numeroDepense: null }));
		expect(nature('Bar')).toMatchObject({ numeroDepense: null, numeroRecette: '707' });
	});

	it('N1 : refuse un numéro d’une autre classe, sans rien écrire', () => {
		expect(code(creer('Transport', { numeroDepense: '512' }))).toBe('numero_hors_classe');
		expect(code(creer('Caution', { neutre: true, numeroRecette: '707' }))).toBe(
			'numero_hors_classe'
		);
		const id = valeur(creer('Transport', { numeroDepense: '624' }));
		const r = p.modifierNature(b.ctx(), {
			id,
			libelle: 'Transport',
			groupeId: groupe('Fonctionnement'),
			neutre: true
		});
		expect(code(r)).toBe('numero_hors_classe');
		expect(nature('Transport')).toMatchObject({ neutre: false, numeroDepense: '624' });
		expect(
			code(p.creerCompte(b.ctx(), { libelle: 'Livret', type: 'epargne', numero: '707' }))
		).toBe('numero_hors_classe');
	});

	it('N1 : un Compte porte son numéro, gardé s’il n’est pas renvoyé', () => {
		const e = { libelle: 'Livret', type: 'epargne' as const };
		const id = valeur(p.creerCompte(b.ctx(), { ...e, numero: '5121' }));
		const lu = () => valeur(p.comptes(b.ctx())).find((c) => c.id === id)?.numero;
		valeur(p.modifierCompte(b.ctx(), { ...e, id }));
		expect(lu()).toBe('5121');
		valeur(p.modifierCompte(b.ctx(), { ...e, id, numero: null }));
		expect(lu()).toBeNull();
	});

	it('la liste type ne numérote rien : elle propose, à confirmer une à une ou toutes ensemble', () => {
		valeur(
			p.appliquerListeType(b.ctx(), {
				groupes: [],
				natures: ['Assurance', 'Buvette', 'Transport'],
				actions: []
			})
		);
		valeur(creer('Spectacle'));
		const livret = valeur(p.creerCompte(b.ctx(), { libelle: 'Livret', type: 'epargne' }));
		const proposes = () => valeur(p.numerosProposes(b.ctx())).map((x) => x.libelle);
		expect(proposes()).toEqual(['Assurance', 'Buvette', 'Transport', 'Livret']);
		expect(nature('Assurance').numeroDepense).toBeNull();

		valeur(p.confirmerNumeros(b.ctx(), lues('Assurance')));
		expect(nature('Assurance')).toMatchObject({ numeroDepense: '616', numeroRecette: null });
		expect(nature('Buvette').numeroDepense).toBeNull();
		expect(b.journal().at(-1)?.resume).toBe('a confirmé le numéro proposé pour Assurance.');

		const toutes = lues();
		expect(valeur(p.confirmerNumeros(b.ctx(), toutes))).toBe(3);
		expect(nature('Buvette')).toMatchObject({ numeroDepense: '607', numeroRecette: '707' });
		expect(valeur(p.comptes(b.ctx())).find((c) => c.id === livret)?.numero).toBe('5121');
		expect(b.journal().at(-1)?.resume).toBe(
			'a confirmé les numéros proposés pour 2 Natures et 1 Compte.'
		);
		expect(proposes()).toEqual([]);
		expect(nature('Spectacle').numeroDepense).toBeNull();
		expect(code(p.confirmerNumeros(b.ctx(), toutes))).toBe('propositions_changees');
	});

	it('n’écrit rien si une proposition a changé depuis l’affichage', () => {
		const id = valeur(creer('Assurance'));
		valeur(creer('Transport'));
		const affichees = lues();
		valeur(
			p.modifierNature(b.ctx(), {
				id,
				libelle: 'Dons',
				groupeId: groupe('Fonctionnement'),
				neutre: false
			})
		);
		expect(code(p.confirmerNumeros(b.ctx(), affichees))).toBe('propositions_changees');
		expect(nature('Transport').numeroDepense).toBeNull();
		expect(nature('Dons').numeroRecette).toBeNull();
	});

	it('aucun cas d’usage de saisie ne renvoie de numéro (FR-42)', () => {
		valeur(creer('Buvette', { numeroDepense: '607', numeroRecette: '707' }));
		const ex = valeur(
			e.ouvrirPremier(b.ctx(), {
				anneeDebut: 2026,
				soldes: []
			})
		);
		valeur(p.creerCompte(b.ctx(), { libelle: 'Livret', type: 'epargne', numero: '5121' }));
		const exercice = valeur(e.lister(b.ctx())).find((x) => x.statut === 'ouvert')!;
		expect(ex).toBeDefined();
		const lus = {
			saisie: valeur(b.app.operations.contexteSaisie(b.ctx())),
			facture: valeur(b.app.factures.references(b.ctx())),
			budget: valeur(b.app.budget.ecran(b.ctx(), exercice))
		};
		expect(JSON.stringify(lus)).toContain('Buvette');
		for (const [nom, lu] of Object.entries(lus))
			expect(JSON.stringify(lu), nom).not.toMatch(/"numero(Depense|Recette)?"/);
	});

	it('ne se confirment pas sans le droit de paramétrer', () => {
		const lecteur = b.app.ctx({ ...b.tresorier, role: 'lecteur' });
		expect(code(p.confirmerNumeros(lecteur, []))).toBe('acces_refuse');
		expect(code(p.numerosProposes(lecteur))).toBe('acces_refuse');
	});

	it('ce que l’outil tient naît numéroté, comme à la migration', () => {
		valeur(e.ouvrirPremier(b.ctx(), { anneeDebut: 2026, soldes: [] }));
		const depot = b.app.socle.depots.parametrage;
		const sans = depot.natures().filter((n) => n.codeSysteme && !n.numeroDepense);
		// Une recette de caisse va au compte de sa vraie Nature.
		expect(sans.map((n) => n.codeSysteme)).toEqual(['recette_especes']);
		expect(depot.comptes().find((c) => c.type === 'cheques_a_remettre')?.numero).toBe('5112');
	});
});

describe('liste type', () => {
	beforeEach(pret);
	const RIEN = { groupes: [], natures: [], actions: [] };
	const noms = () => valeur(p.groupes(b.ctx())).map((g) => g.libelle);
	const groupeDe = (e: { groupeId: number } | undefined) =>
		valeur(p.groupes(b.ctx())).find((g) => g.id === e?.groupeId)?.libelle;

	it('ne crée que ce qui est coché, en plus des Natures de l’outil', () => {
		const r = valeur(
			p.appliquerListeType(b.ctx(), {
				groupes: ['Évènements'],
				natures: ['Transport'],
				actions: ['Kermesse']
			})
		);
		expect(r).toEqual({ groupes: 1, natures: 1, actions: 1 });
		expect(b.journal().at(-1)?.resume).toBe(
			'a appliqué la liste type : 1 Groupe, 1 Nature, 1 Action.'
		);
		const natures = valeur(p.natures(b.ctx()));
		expect(natures).toHaveLength(5);
		expect(natures.find((n) => n.libelle === 'Transport')?.codeSysteme).toBeNull();
		expect(valeur(p.actions(b.ctx())).map((a) => a.libelle)).toEqual(['Kermesse']);
		expect(valeur(p.actions(b.ctx()))[0]?.avecCaisse).toBe(true);
	});

	it('range les Groupes cochés dans l’ordre de la liste, Fonctionnement à sa place', () => {
		valeur(
			p.appliquerListeType(b.ctx(), {
				...RIEN,
				groupes: ['Communes', 'Subventions', 'Évènements', 'Produits financiers']
			})
		);
		expect(noms()).toEqual([
			'Évènements',
			'Subventions',
			'Produits financiers',
			'Fonctionnement',
			'Communes'
		]);
	});

	it('tout décoché : les Natures de l’outil et leur Groupe restent', () => {
		valeur(p.appliquerListeType(b.ctx(), RIEN));
		expect(
			valeur(p.natures(b.ctx()))
				.map((n) => n.codeSysteme)
				.sort()
		).toEqual(['ajustement', 'ecart_caisse', 'recette_especes', 'somme_a_rendre']);
		expect(noms()).toEqual(['Fonctionnement']);
	});

	it('range ailleurs un élément dont le Groupe n’est pas coché', () => {
		const choix = { natures: ['Buvette'], actions: ['Sortie scolaire'] };
		valeur(p.appliquerListeType(b.ctx(), { ...choix, groupes: [] }));
		expect(noms()).toEqual(['Fonctionnement']);
		expect(groupeDe(valeur(p.natures(b.ctx())).find((n) => n.libelle === 'Buvette'))).toBe(
			'Fonctionnement'
		);
		expect(groupeDe(valeur(p.actions(b.ctx()))[0])).toBe('Fonctionnement');

		valeur(
			p.appliquerListeType(b.ctx(), {
				groupes: ['Évènements'],
				natures: [],
				actions: ['Sortie des petits']
			})
		);
		const petits = valeur(p.actions(b.ctx())).find((a) => a.libelle === 'Sortie des petits');
		expect(groupeDe(petits)).toBe('Évènements');
	});

	it('s’applique deux fois sans doublon, et ignore l’inconnu', () => {
		const choix = { groupes: ['Évènements', 'Inconnu'], natures: ['Transport'], actions: [] };
		valeur(p.appliquerListeType(b.ctx(), choix));
		expect(valeur(p.appliquerListeType(b.ctx(), choix))).toEqual({
			groupes: 0,
			natures: 0,
			actions: 0
		});
		expect(noms()).toEqual(['Évènements', 'Fonctionnement']);
	});

	it('range une création à la volée comme la liste type', () => {
		valeur(p.appliquerListeType(b.ctx(), { ...RIEN, groupes: ['Subventions'] }));
		valeur(p.renommerGroupe(b.ctx(), groupe('Fonctionnement'), 'Vie associative'));
		valeur(p.creerNatureVolee(b.ctx(), 'Reprographie'));
		valeur(p.creerActionVolee(b.ctx(), 'Carnaval'));
		const nature = valeur(p.natures(b.ctx())).find((n) => n.libelle === 'Reprographie');
		expect(groupeDe(nature)).toBe('Vie associative');
		expect(groupeDe(valeur(p.actions(b.ctx()))[0])).toBe('Vie associative');

		valeur(p.creerGroupe(b.ctx(), 'Évènements'));
		valeur(p.creerActionVolee(b.ctx(), 'Vide-grenier'));
		const action = valeur(p.actions(b.ctx())).find((a) => a.libelle === 'Vide-grenier');
		expect(groupeDe(action)).toBe('Évènements');
	});

	it('n’ajoute un Groupe qu’à la fin quand la liste a déjà vécu', () => {
		valeur(p.creerGroupe(b.ctx(), 'Tiers-lieu'));
		valeur(p.appliquerListeType(b.ctx(), { ...RIEN, groupes: ['Évènements'] }));
		expect(noms()).toEqual(['Fonctionnement', 'Tiers-lieu', 'Évènements']);
	});

	it('exige une association décrite', () => {
		const vide = banc();
		const r = vide.app.parametrage.appliquerListeType(vide.ctx(), RIEN);
		expect(!r.ok && r.erreur.code).toBe('association_absente');
	});
});

describe('instance installée avant la 1.2.0', () => {
	beforeEach(() => {
		poserGroupesAvant12(b.app.socle.depots.parametrage);
		pret();
	});
	const etat = () => [valeur(p.groupes(b.ctx())), valeur(p.natures(b.ctx()))];

	it('enregistrer l’identité n’ajoute ni ne retire rien', () => {
		valeur(p.renommerGroupe(b.ctx(), groupe('Fonctionnement'), 'Vie associative'));
		valeur(p.renommerGroupe(b.ctx(), groupe('Communes'), 'Villages'));
		valeur(p.supprimerGroupe(b.ctx(), groupe('Maternelle')));
		const avant = etat();
		pret();
		expect(etat()).toEqual(avant);
	});

	it('repasser par l’assistant reconnaît Fonctionnement, même renommé', () => {
		valeur(p.renommerGroupe(b.ctx(), groupe('Fonctionnement'), 'Vie associative'));
		const id = groupe('Vie associative');
		valeur(
			p.appliquerListeType(b.ctx(), {
				groupes: ['Fonctionnement'],
				natures: ['Transport'],
				actions: []
			})
		);
		expect(groupe('Fonctionnement')).toBeUndefined();
		expect(valeur(p.natures(b.ctx())).find((n) => n.libelle === 'Transport')?.groupeId).toBe(id);
	});
});
