import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { coutDuBien } from '#lib/domaine/biens/index.ts';
import { compteDeResultat } from '#lib/domaine/etats/resultat.ts';
import { centimes } from '#lib/domaine/montant.ts';
import type { EntreeCreation } from '#lib/server/application/operations/index.ts';
import { instancePrete, valeur } from './aides/instance.ts';

const code = (r: { ok: boolean; erreur?: { code: string } }) => (r.ok ? 'ok' : r.erreur?.code);

function avecMateriel() {
	const i = instancePrete();
	const depot = i.app.socle.depots;
	const groupeId = depot.parametrage.groupes()[0]!.id;
	const materiel = valeur(
		i.app.parametrage.creerNature(i.ctx(), {
			libelle: 'Matériel',
			groupeId,
			neutre: true,
			role: 'immobilisation'
		})
	);
	const creerBien = (libelle: string, partiel: object = {}) =>
		i.app.biens.creer(i.ctx(), {
			libelle,
			miseEnService: '2026-10-05',
			dureeAnnees: 5,
			actionId: i.actionId,
			...partiel
		});
	const saisie = (euros: number, partiel: object = {}, ligne: object = {}) =>
		({
			forme: 'standard',
			intention: 'depense',
			libelle: 'Four fictif',
			reference: null,
			modePaiement: 'virement',
			note: null,
			tiers: null,
			compteId: i.compteId,
			date: '2026-10-05',
			montant: centimes(euros * 100),
			lignes: [
				{
					montant: centimes(euros * 100),
					contraire: false,
					reduction: false,
					natureId: materiel,
					actionId: null,
					exerciceRattachementId: null,
					note: null,
					...ligne
				}
			],
			...partiel
		}) as EntreeCreation;
	const acheter = (euros: number, partiel: object = {}, ligne: object = {}) =>
		i.app.operations.creer(i.ctx(), saisie(euros, partiel, ligne));
	const exercice = depot.exercices.lister().find((e) => e.statut === 'ouvert')!;
	const resultat = () =>
		compteDeResultat(depot.operations.journal(), exercice, {
			groupes: depot.parametrage.groupes(),
			natures: depot.parametrage.natures(),
			actions: depot.parametrage.actions(),
			comptes: depot.parametrage.comptes()
		} as never).resultat;
	return { i, depot, materiel, creerBien, saisie, acheter, exercice, resultat };
}

describe('B1 : la dépense désigne son bien', () => {
	it('le réclame, et refuse un bien là où la Nature n’en suit pas', () => {
		const { i, creerBien, acheter } = avecMateriel();
		expect(acheter(3000)).toMatchObject({
			ok: false,
			erreur: { code: 'bien_requis', details: { champ: 'lignes.0.bien' } }
		});
		const four = valeur(creerBien('Four')).id;
		expect(code(acheter(3000, {}, { immobilisationId: 999 }))).toBe('element_introuvable');
		expect(code(acheter(10, {}, { natureId: i.natureId, immobilisationId: four }))).not.toBe('ok');
		expect(code(acheter(3000, {}, { immobilisationId: four }))).toBe('ok');
	});

	it('trois factures font un seul bien, dont le coût est leur somme', () => {
		const { depot, creerBien, acheter } = avecMateriel();
		const four = valeur(creerBien('Four')).id;
		for (const euros of [2500, 300, 200]) valeur(acheter(euros, {}, { immobilisationId: four }));
		expect(coutDuBien(depot.operations.journal(), four)).toBe(3000_00);
		expect(depot.biens.biens()).toHaveLength(1);
	});
});

it('hors du résultat, mais la Pièce est réclamée (F6)', () => {
	const { i, exercice, creerBien, acheter, resultat } = avecMateriel();
	const four = valeur(creerBien('Four', { miseEnService: null })).id;
	const id = valeur(acheter(3000, {}, { immobilisationId: four })).id;
	const rangees = valeur(i.app.pieces.manquantes(i.ctx(), exercice));
	expect(rangees.map((r) => r.id)).toEqual([id]);
	expect(resultat()).toBe(0);
	expect(valeur(i.app.etats.verifier(i.app.ctx(null)))).toEqual([]);
});

it('à régler, elle entre dans les Dettes', () => {
	const { i, depot, creerBien, acheter } = avecMateriel();
	const four = valeur(creerBien('Four')).id;
	valeur(
		acheter(
			3000,
			{ compteId: null, modePaiement: null, tiers: 'Fournisseur fictif' },
			{ immobilisationId: four }
		)
	);
	expect(depot.operations.journal().creancesDettes).toMatchObject([
		{ sens: 'dette', montant: 3000_00 }
	]);
	expect(valeur(i.app.etats.verifier(i.app.ctx(null)))).toEqual([]);
});

it('changer la Nature d’un achat déjà saisi suffit, et l’inverse aussi', () => {
	const { i, depot, creerBien, saisie } = avecMateriel();
	const four = valeur(creerBien('Four')).id;
	const ordinaire = { natureId: i.natureId };
	const id = valeur(i.app.operations.creer(i.ctx(), saisie(3000, {}, ordinaire))).id;
	const lire = () => depot.operations.parId(id)!;
	const modifier = (ligne: object) =>
		i.app.operations.modifier(i.ctx(), {
			id,
			version: lire().version,
			saisie: saisie(3000, {}, ligne)
		});
	valeur(modifier({ immobilisationId: four }));
	expect(lire().lignes[0]!.immobilisationId).toBe(four);
	valeur(modifier(ordinaire));
	expect(lire().lignes[0]!.immobilisationId).toBeNull();
});

describe('B2', () => {
	it('durée de 1 à 50 ans', () => {
		const { creerBien } = avecMateriel();
		for (const dureeAnnees of [0, 51, 2.5]) {
			expect(code(creerBien('Four', { dureeAnnees }))).toBe('bien_invalide');
		}
	});

	it('la mise en service ne précède pas le premier achat, mais peut attendre', () => {
		const { creerBien, acheter } = avecMateriel();
		const tot = valeur(creerBien('Four', { miseEnService: '2026-10-04' })).id;
		expect(code(acheter(100, {}, { immobilisationId: tot }))).toBe('mise_en_service_anterieure');
		const attend = valeur(creerBien('Sono', { miseEnService: null })).id;
		expect(code(acheter(100, {}, { immobilisationId: attend }))).toBe('ok');
	});

	it('les remboursements ne dépassent pas les achats', () => {
		const { i, creerBien, acheter } = avecMateriel();
		const four = valeur(creerBien('Four')).id;
		const achat = valeur(acheter(100, {}, { immobilisationId: four })).id;
		const recette = { intention: 'recette' };
		expect(code(acheter(150, recette, { immobilisationId: four }))).toBe('cout_negatif');
		valeur(acheter(40, recette, { immobilisationId: four }));
		expect(code(i.app.operations.annuler(i.ctx(), achat))).toBe('cout_negatif');
	});
});

describe('la fiche', () => {
	it('les Natures calculées naissent avec le premier bien, une seule fois', () => {
		const { depot, creerBien } = avecMateriel();
		const codes = () => depot.parametrage.natures().flatMap((n) => n.codeSysteme ?? []);
		expect(codes()).toHaveLength(4);
		valeur(creerBien('Four'));
		valeur(creerBien('Sono'));
		expect(codes()).toHaveLength(7);
	});

	it('un nom déjà pris par l’association lui reste', () => {
		const { i, depot, creerBien } = avecMateriel();
		const groupeId = depot.parametrage.groupes()[0]!.id;
		valeur(
			i.app.parametrage.creerNature(i.ctx(), { libelle: 'amortissement', groupeId, neutre: false })
		);
		valeur(creerBien('Four'));
		const nature = depot.parametrage.natures().find((n) => n.codeSysteme === 'amortissement');
		expect(nature?.libelle).toBe('Amortissement (calcul de l’outil)');
	});

	it('ne se range pas dans une Action désactivée', () => {
		const { i, creerBien } = avecMateriel();
		valeur(i.app.parametrage.activerAction(i.ctx(), i.actionId, false));
		expect(code(creerBien('Four'))).toBe('element_introuvable');
	});

	it('un nom ne sert qu’une fois, un bien sans facture se retire', () => {
		const { i, creerBien, acheter } = avecMateriel();
		const four = valeur(creerBien('Four')).id;
		expect(code(creerBien('four'))).toBe('libelle_deja_utilise');
		valeur(i.app.biens.retirer(i.ctx(), four));
		const autre = valeur(creerBien('Four')).id;
		valeur(acheter(100, {}, { immobilisationId: autre }));
		expect(code(i.app.biens.retirer(i.ctx(), autre))).toBe('element_utilise');
	});
});

it('une Nature utilisée garde son rôle', () => {
	const { i, depot, materiel, creerBien, acheter } = avecMateriel();
	const modifier = (partiel: object) => {
		const n = depot.parametrage.natures().find((x) => x.id === materiel)!;
		return i.app.parametrage.modifierNature(i.ctx(), { ...n, ...partiel });
	};
	valeur(modifier({ role: null }));
	valeur(modifier({ role: 'immobilisation' }));
	const four = valeur(creerBien('Four')).id;
	valeur(acheter(100, {}, { immobilisationId: four }));
	expect(code(modifier({ role: null }))).toBe('role_fige');
	expect(code(modifier({ libelle: 'Gros matériel' }))).toBe('ok');
});

it('B4 : un bien compté dans un Exercice clôturé n’accepte plus de dépense', () => {
	const { i, depot, creerBien, acheter, exercice } = avecMateriel();
	const four = valeur(creerBien('Four')).id;
	valeur(acheter(3000, {}, { immobilisationId: four }));
	i.horloge.instant = '2027-10-05T10:00:00.000Z';
	valeur(i.app.exercices.ouvrirSuivant(i.ctx()));
	valeur(i.app.exercices.cloturer(i.ctx(), exercice.id));
	const r = acheter(100, { date: '2027-09-05' }, { immobilisationId: four });
	expect(code(r)).toBe('bien_fige');
	expect(r).toMatchObject({ erreur: { details: { champ: 'lignes.0.bien' } } });
	expect(depot.operations.journal().operations).toHaveLength(1);

	// Un remboursement tardif s'accepte, et s'annule s'il était faux.
	const rembourse = { intention: 'recette', date: '2027-09-05' };
	const erreur = valeur(acheter(50, rembourse, { immobilisationId: four })).id;
	expect(code(i.app.operations.annuler(i.ctx(), erreur))).toBe('ok');
});

describe('la fiche se corrige', () => {
	const fiche = { libelle: 'Four', miseEnService: '2026-10-05', dureeAnnees: 5, actionId: null };

	it('mise en service, durée et Action, tant qu’aucune clôture ne les compte', () => {
		const { i, creerBien, acheter, exercice } = avecMateriel();
		const id = valeur(creerBien('Four', { miseEnService: null })).id;
		valeur(acheter(3000, {}, { immobilisationId: id }));
		const part = () => valeur(i.app.biens.liste(i.ctx(), exercice)).totaux.part;
		expect(part()).toBe(0);
		valeur(i.app.biens.modifier(i.ctx(), { ...fiche, id }));
		expect(part()).toBe(543_33);
		expect(
			i.app.biens.modifier(i.ctx(), { ...fiche, id, miseEnService: '2026-10-04' })
		).toMatchObject({
			erreur: { code: 'mise_en_service_anterieure', details: { champ: 'miseEnService' } }
		});
		valeur(i.app.biens.modifier(i.ctx(), { ...fiche, id, dureeAnnees: 1 }));
		expect(valeur(i.app.biens.fiche(i.ctx(), id)).plan).toHaveLength(2);
		expect(valeur(i.app.etats.verifier(i.app.ctx(null)))).toEqual([]);
	});

	it('refuse une mise en service dans un avenir absurde', () => {
		const { creerBien } = avecMateriel();
		expect(code(creerBien('Four', { miseEnService: '9999-01-01' }))).toBe(
			'mise_en_service_lointaine'
		);
	});

	it('B4 : un achat remboursé avant la clôture fige aussi, comme le trigger', () => {
		const { i, creerBien, acheter, exercice } = avecMateriel();
		const id = valeur(creerBien('Four', { actionId: null })).id;
		valeur(acheter(500, {}, { immobilisationId: id }));
		const rendu = { intention: 'recette', libelle: 'Avoir' };
		valeur(acheter(500, rendu, { immobilisationId: id, reduction: true }));
		i.horloge.instant = '2027-10-05T10:00:00.000Z';
		valeur(i.app.exercices.ouvrirSuivant(i.ctx()));
		valeur(i.app.exercices.cloturer(i.ctx(), exercice.id));
		expect(valeur(i.app.biens.fiche(i.ctx(), id)).figePar).toBe(exercice.libelle);
		expect(code(i.app.biens.modifier(i.ctx(), { ...fiche, id, dureeAnnees: 4 }))).toBe(
			'bien_deja_compte'
		);
	});

	it('B4 : une clôture fige tout sauf le nom, et garde ses chiffres', () => {
		const { i, creerBien, acheter, exercice } = avecMateriel();
		const id = valeur(creerBien('Four', { actionId: null })).id;
		const attend = valeur(creerBien('Sono', { miseEnService: null })).id;
		valeur(acheter(3000, {}, { immobilisationId: id }));
		valeur(acheter(500, {}, { immobilisationId: attend }));
		i.horloge.instant = '2027-10-05T10:00:00.000Z';
		valeur(i.app.exercices.ouvrirSuivant(i.ctx()));
		valeur(i.app.exercices.cloturer(i.ctx(), exercice.id));
		const modifier = (partiel: object) =>
			code(i.app.biens.modifier(i.ctx(), { ...fiche, id, ...partiel }));
		expect(modifier({ dureeAnnees: 6 })).toBe('bien_deja_compte');
		expect(modifier({ miseEnService: null })).toBe('bien_deja_compte');
		expect(modifier({ actionId: i.actionId })).toBe('bien_deja_compte');
		expect(modifier({ libelle: 'Four à pain' })).toBe('ok');
		const sono = (miseEnService: string) =>
			code(i.app.biens.modifier(i.ctx(), { ...fiche, libelle: 'Sono', id: attend, miseEnService }));
		expect(sono('2027-01-01')).toBe('mise_en_service_close');
		expect(sono('2027-09-15')).toBe('ok');
		// L'empreinte et le paramétrage figé tiennent : rien n'a bougé dans l'Exercice clos.
		expect(valeur(i.app.etats.verifier(i.app.ctx(null)))).toEqual([]);
		const clos = i.app.socle.depots.exercices.lister().find((e) => e.id === exercice.id)!;
		expect(valeur(i.app.etats.compteDeResultat(i.ctx(), clos)).resultat).toMatchObject({
			resultat: -543_33,
			anomalies: []
		});
	});
});

describe('FR-48 : subvention d’investissement', () => {
	function avecAide() {
		const m = avecMateriel();
		const { i } = m;
		const natureId = valeur(
			i.app.parametrage.creerNature(i.ctx(), {
				libelle: 'Aide à l’équipement',
				groupeId: i.app.socle.depots.parametrage.groupes()[0]!.id,
				neutre: true,
				role: 'subvention_investissement'
			})
		);
		const aide = valeur(i.app.biens.creerSubvention(i.ctx(), 'Mairie fictive')).id;
		const bien = valeur(m.creerBien('Friteuse')).id;
		valeur(m.acheter(3000, {}, { immobilisationId: bien }));
		const recevoir = (euros: number, partiel: object = {}) =>
			m.acheter(
				euros,
				{ intention: 'recette', libelle: 'Aide', ...partiel },
				{
					natureId,
					subventionId: aide
				}
			);
		const affecter = (euros: number, bienId = bien) =>
			i.app.biens.affecter(i.ctx(), {
				bienId,
				subventionId: aide,
				montant: centimes(euros * 100)
			});
		const suivi = () => valeur(i.app.biens.liste(i.ctx(), m.exercice)).subventions[0]!;
		return { ...m, natureId, aide, bien, recevoir, affecter, suivi };
	}

	it('hors du résultat tant qu’elle n’est pas affectée, puis au rythme du bien', () => {
		const { i, bien, recevoir, affecter, suivi, resultat } = avecAide();
		expect(code(affecter(1800))).toBe('affectation_subvention');
		valeur(recevoir(1800));
		expect(resultat()).toBe(-543_33);
		expect(suivi()).toMatchObject({ montant: 1800_00, affecte: 0, reste: 1800_00 });
		valeur(affecter(1800));
		expect(resultat()).toBe(-543_33 + 326_00);
		expect(suivi().reste).toBe(0);
		const { plan } = valeur(i.app.biens.fiche(i.ctx(), bien));
		expect(plan[1]).toMatchObject({ part: 600_00, reprise: 360_00 });
		expect(plan.reduce((t, a) => t + a.reprise, 0)).toBe(1800_00);
		expect(valeur(i.app.etats.verifier(i.app.ctx(null)))).toEqual([]);
	});

	it('accordée mais pas encore reçue, elle est une Créance sans effet au résultat', () => {
		const { i, exercice, recevoir, affecter, resultat } = avecAide();
		valeur(recevoir(1800, { compteId: null, modePaiement: null, tiers: 'Mairie fictive' }));
		expect(resultat()).toBe(-543_33);
		const t = valeur(i.app.etats.tresorerie(i.ctx(), exercice));
		expect(JSON.stringify(t)).toContain('180000');
		valeur(affecter(1800));
		expect(resultat()).toBe(-543_33 + 326_00);
	});

	it('au-delà du coût, l’excédent se signale jusqu’à ce qu’il soit rendu', () => {
		const { i, exercice, recevoir, affecter, suivi } = avecAide();
		valeur(recevoir(3500));
		valeur(affecter(3000));
		const signalees = () =>
			valeur(i.app.exercices.recapitulatifCloture(i.ctx(), exercice.id)).biens.subventions;
		expect(suivi().reste).toBe(500_00);
		expect(signalees()).toBe(1);
		valeur(recevoir(500, { intention: 'depense', libelle: 'Aide rendue' }));
		expect(suivi().reste).toBe(0);
		expect(signalees()).toBe(0);
	});

	it('une subvention pour deux biens, chacun à son rythme', () => {
		const { i, creerBien, acheter, recevoir, affecter, suivi } = avecAide();
		const sono = valeur(creerBien('Sono', { dureeAnnees: 1 })).id;
		valeur(acheter(500, {}, { immobilisationId: sono }));
		valeur(recevoir(1800));
		expect(affecter(600, sono)).toMatchObject({ erreur: { code: 'affectation_cout' } });
		valeur(affecter(200, sono));
		valeur(affecter(100, sono));
		valeur(affecter(1500));
		expect(code(affecter(1))).toBe('affectation_subvention');
		expect(suivi().reste).toBe(0);
		const fiche = valeur(i.app.biens.fiche(i.ctx(), sono));
		expect(fiche.financements.map((f) => f.montant)).toEqual([300_00]);
		expect(fiche.plan[0]).toMatchObject({ part: 452_78, reprise: 271_67 });
	});

	it('B3 : ni la recette ni le coût ne descendent sous la part affectée', () => {
		const { i, acheter, bien, recevoir, affecter } = avecAide();
		const recette = valeur(recevoir(1800)).id;
		valeur(affecter(1800));
		expect(code(i.app.operations.annuler(i.ctx(), recette))).toBe('subvention_affectee');
		const rendre = { intention: 'recette', libelle: 'Avoir du magasin' };
		expect(
			code(acheter(1300, rendre, { immobilisationId: bien, contraire: false, reduction: true }))
		).toBe('bien_finance');
		const part = valeur(i.app.biens.fiche(i.ctx(), bien)).financements[0]!;
		valeur(i.app.biens.desaffecter(i.ctx(), part.id));
		expect(code(i.app.operations.annuler(i.ctx(), recette))).toBe('ok');
	});

	it('après une clôture, la part comptée tient et un ajout rattrape dans l’Exercice ouvert', () => {
		const { i, bien, exercice, recevoir, affecter } = avecAide();
		valeur(recevoir(1800));
		valeur(affecter(1000));
		i.horloge.instant = '2027-10-05T10:00:00.000Z';
		valeur(i.app.exercices.ouvrirSuivant(i.ctx()));
		valeur(i.app.exercices.cloturer(i.ctx(), exercice.id));
		const fiche = () => valeur(i.app.biens.fiche(i.ctx(), bien));
		const avant = fiche().plan[0]!.reprise;
		expect(code(i.app.biens.desaffecter(i.ctx(), fiche().financements[0]!.id))).toBe(
			'affectation_comptee'
		);
		valeur(affecter(800));
		expect(fiche().financements).toHaveLength(2);
		expect(fiche().plan[0]!.reprise).toBe(avant);
		expect(fiche().plan.reduce((t, a) => t + a.reprise, 0)).toBe(1800_00);
		expect(valeur(i.app.etats.verifier(i.app.ctx(null)))).toEqual([]);
	});

	it('réduite après une clôture, elle s’enregistre et l’Exercice ouvert la corrige', () => {
		const { i, bien, acheter, natureId, aide, exercice, recevoir, affecter } = avecAide();
		valeur(recevoir(1800));
		valeur(affecter(1800));
		i.horloge.instant = '2027-10-05T10:00:00.000Z';
		valeur(i.app.exercices.ouvrirSuivant(i.ctx()));
		valeur(i.app.exercices.cloturer(i.ctx(), exercice.id));
		const rendre = acheter(
			300,
			{ libelle: 'Trop-perçu rendu', date: '2027-10-05' },
			{ natureId, subventionId: aide }
		);
		expect(code(rendre)).toBe('ok');
		const { plan } = valeur(i.app.biens.fiche(i.ctx(), bien));
		expect(plan[0]!.reprise).toBe(326_00);
		expect(plan.reduce((t, a) => t + a.reprise, 0)).toBe(1500_00);
		expect(valeur(i.app.etats.verifier(i.app.ctx(null)))).toEqual([]);
	});

	it('affectée à un bien qui ne servait pas encore, elle se retire même après une clôture', () => {
		const { i, creerBien, acheter, exercice, recevoir, affecter } = avecAide();
		const sono = valeur(creerBien('Sono', { miseEnService: null })).id;
		valeur(acheter(500, {}, { immobilisationId: sono }));
		valeur(recevoir(1800));
		valeur(affecter(400, sono));
		i.horloge.instant = '2027-10-05T10:00:00.000Z';
		valeur(i.app.exercices.ouvrirSuivant(i.ctx()));
		valeur(i.app.exercices.cloturer(i.ctx(), exercice.id));
		const [part] = valeur(i.app.biens.fiche(i.ctx(), sono)).financements;
		expect(part!.figeePar).toBeNull();
		expect(code(i.app.biens.desaffecter(i.ctx(), part!.id))).toBe('ok');
		expect(valeur(i.app.etats.verifier(i.app.ctx(null)))).toEqual([]);
	});

	it('se renomme, et ne se supprime que si rien ne la désigne', () => {
		const { i, aide, recevoir, suivi } = avecAide();
		valeur(i.app.biens.renommerSubvention(i.ctx(), { id: aide, libelle: 'Région fictive' }));
		expect(suivi()).toMatchObject({ libelle: 'Région fictive', supprimable: true });
		const op = valeur(recevoir(100)).id;
		valeur(i.app.operations.annuler(i.ctx(), op));
		expect(code(i.app.biens.retirerSubvention(i.ctx(), aide))).toBe('element_utilise');
		const autre = valeur(i.app.biens.creerSubvention(i.ctx(), 'Autre')).id;
		expect(code(i.app.biens.retirerSubvention(i.ctx(), autre))).toBe('ok');
	});
});

describe('FR-47 : vendre un bien ou le mettre au rebut', () => {
	function enService() {
		const m = avecMateriel();
		const { i } = m;
		const id = valeur(m.creerBien('Four', { actionId: null })).id;
		valeur(m.acheter(3000, {}, { immobilisationId: id }));
		i.horloge.instant = '2027-04-10T10:00:00.000Z';
		const sortir = (partiel: object = {}) =>
			i.app.biens.sortir(i.ctx(), {
				id,
				le: '2027-04-05',
				motif: 'rebut',
				note: null,
				venteOperationId: null,
				...partiel
			});
		const vendre = (euros: number) =>
			valeur(
				m.acheter(
					euros,
					{ intention: 'recette', libelle: 'Vente du four', date: '2027-04-05' },
					{ natureId: i.natureId }
				)
			).id;
		const fiche = () => valeur(i.app.biens.fiche(i.ctx(), id));
		const verifier = () => expect(valeur(i.app.etats.verifier(i.app.ctx(null)))).toEqual([]);
		return { ...m, id, sortir, vendre, fiche, verifier };
	}

	it('la part s’arrête à la date, le reste compte en une fois, et la sortie s’annule', () => {
		const { i, id, exercice, sortir, fiche, resultat, verifier } = enService();
		valeur(sortir());
		// Six mois amortis, le reste perdu : tout le coût est dans l'année.
		expect(resultat()).toBe(-3000_00);
		expect(fiche().sortie).toMatchObject({ restant: 2700_00, vente: null, figeePar: null });
		const suivi = valeur(i.app.biens.liste(i.ctx(), exercice));
		expect(suivi.rangees).toEqual([]);
		expect(suivi.sortis).toMatchObject([{ part: 300_00, restant: 2700_00 }]);
		verifier();
		valeur(i.app.biens.annulerSortie(i.ctx(), id));
		expect(resultat()).toBe(-543_33);
		expect(fiche().sortie).toBeNull();
	});

	it('la vente est une recette ordinaire, et la fiche montre l’écart', () => {
		const { i, sortir, vendre, fiche, resultat } = enService();
		const vente = vendre(2000);
		expect(fiche().recettes).toMatchObject([{ id: vente, prix: 2000_00 }]);
		expect(code(sortir({ venteOperationId: vente }))).toBe('vente_invalide');
		valeur(sortir({ motif: 'vente', venteOperationId: vente }));
		expect(resultat()).toBe(-1000_00);
		expect(fiche().sortie!.vente).toMatchObject({ prix: 2000_00, ecart: -700_00 });
		valeur(i.app.operations.annuler(i.ctx(), vente));
		expect(fiche().sortie!.vente).toBeNull();
	});

	it('refuse une date impossible et une dépense après la sortie', () => {
		const { id, sortir, acheter, creerBien, i } = enService();
		expect(code(sortir({ le: '2027-04-11' }))).toBe('sortie_future');
		expect(code(sortir({ le: '2026-10-04' }))).toBe('sortie_avant_service');
		const vide = valeur(creerBien('Sono')).id;
		expect(code(sortir({ id: vide }))).toBe('sortie_sans_achat');
		valeur(sortir());
		expect(code(acheter(10, { date: '2027-04-06' }, { immobilisationId: id }))).toBe('bien_sorti');
		expect(
			code(
				i.app.biens.modifier(i.ctx(), {
					id,
					libelle: 'Four',
					miseEnService: '2027-04-06',
					dureeAnnees: 5,
					actionId: null
				})
			)
		).toBe('mise_en_service_apres_sortie');
	});

	it('hors de tout Exercice, elle ne compterait nulle part', () => {
		const { i, sortir } = enService();
		i.horloge.instant = '2027-10-05T10:00:00.000Z';
		expect(code(sortir({ le: '2027-10-02' }))).toBe('sortie_hors_exercice');
	});

	it('une recette ne donne le prix que d’un bien', () => {
		const { i, creerBien, acheter, sortir, vendre, fiche } = enService();
		const sono = valeur(creerBien('Sono')).id;
		valeur(acheter(500, {}, { immobilisationId: sono }));
		const vente = vendre(1000);
		valeur(sortir({ motif: 'vente', venteOperationId: vente }));
		const double = sortir({ id: sono, motif: 'vente', venteOperationId: vente });
		expect(code(double)).toBe('vente_deja_choisie');
		expect(valeur(i.app.biens.fiche(i.ctx(), sono)).recettes).toEqual([]);
		expect(fiche().recettes).toHaveLength(1);
	});

	it('jeté sans avoir servi, puis clôturé : son Action ne change plus', () => {
		const { i, creerBien, acheter, exercice, sortir, verifier } = enService();
		const sono = valeur(creerBien('Sono', { miseEnService: null })).id;
		valeur(acheter(500, {}, { immobilisationId: sono }));
		valeur(sortir({ id: sono }));
		i.horloge.instant = '2027-10-05T10:00:00.000Z';
		const suivant = valeur(i.app.exercices.ouvrirSuivant(i.ctx()));
		valeur(i.app.exercices.cloturer(i.ctx(), exercice.id));
		const change = i.app.biens.modifier(i.ctx(), {
			id: sono,
			libelle: 'Sono',
			miseEnService: null,
			dureeAnnees: 5,
			actionId: null
		});
		expect(code(change)).toBe('bien_deja_compte');
		// Un remboursement tardif se saisit, et l'écran de l'année le montre.
		const rendu = { intention: 'recette', libelle: 'Avoir', date: '2027-10-05' };
		valeur(acheter(50, rendu, { immobilisationId: sono, reduction: true }));
		const suivi = valeur(i.app.biens.liste(i.ctx(), suivant));
		expect(suivi.sortis).toMatchObject([{ libelle: 'Sono', restant: -50_00 }]);
		verifier();
	});

	it('close, elle garde sa date mais reçoit encore sa vente', () => {
		const { i, id, exercice, sortir, vendre, fiche, verifier } = enService();
		const vente = vendre(500);
		valeur(sortir({ motif: 'vente' }));
		i.horloge.instant = '2027-10-05T10:00:00.000Z';
		valeur(i.app.exercices.ouvrirSuivant(i.ctx()));
		valeur(i.app.exercices.cloturer(i.ctx(), exercice.id));
		expect(code(i.app.biens.annulerSortie(i.ctx(), id))).toBe('sortie_close');
		expect(code(sortir({ motif: 'rebut' }))).toBe('sortie_close');
		valeur(sortir({ motif: 'vente', venteOperationId: vente }));
		expect(fiche().sortie).toMatchObject({ figeePar: exercice.libelle, vente: { prix: 500_00 } });
		verifier();
	});
});

describe('clôture et export', () => {
	it('le récapitulatif signale sans bloquer', () => {
		const { i, creerBien, acheter, exercice } = avecMateriel();
		const id = valeur(creerBien('Four', { miseEnService: null })).id;
		valeur(acheter(3000, {}, { immobilisationId: id }));
		const recap = () => valeur(i.app.exercices.recapitulatifCloture(i.ctx(), exercice.id));
		expect(recap()).toMatchObject({ biens: { sansService: 1, subventions: 0 }, refus: null });
		valeur(
			i.app.biens.modifier(i.ctx(), {
				id,
				libelle: 'Four',
				miseEnService: '2026-10-05',
				dureeAnnees: 5,
				actionId: null
			})
		);
		expect(recap().biens.sansService).toBe(0);
	});

	it('lignes.csv, biens compris, redonne le résultat', async () => {
		const { i, creerBien, acheter, resultat } = avecMateriel();
		const id = valeur(creerBien('Four')).id;
		valeur(acheter(3000, {}, { immobilisationId: id }));
		const { flux } = valeur(i.app.etats.exportComplet(i.ctx()));
		const archive = unzipSync(new Uint8Array(await new Response(flux).arrayBuffer()));
		const table = (nom: string) => {
			const [entete, ...lignes] = strFromU8(archive[nom]!)
				.replace(/^\uFEFF/, '')
				.trim()
				.split('\r\n')
				.map((l) => l.split(';'));
			return lignes.map((l) => Object.fromEntries(entete!.map((c, n) => [c, l[n]])));
		};
		const lignes = table('lignes.csv').filter(
			(l) => l['Compte dans le résultat de'] === '2026-2027'
		);
		expect(lignes).toMatchObject([
			{ 'N° d’Opération': '', 'Bien durable': 'Four', Action: 'Kermesse' }
		]);
		const montant = Number(lignes[0]!['Montant de la Ligne']!.replace(/^'/, '').replace(',', ''));
		expect(montant).toBe(resultat());
		expect(table('biens.csv')).toMatchObject([
			{ 'Bien durable': 'Four', Coût: '3000,00', 'Durée en années': '5' }
		]);
	});
});
