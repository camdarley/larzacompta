/** Régler et abandonner une somme née dans l'outil (story 12.3, FR-14, FR-25). */
import { beforeEach, describe, expect, it } from 'vitest';
import { centimes } from '#lib/domaine/montant.ts';
import { sommesSignalees } from '#lib/domaine/releve/proposer.ts';
import { depenseSimple, instanceFictive, type InstanceFictive } from './aides/fictive.ts';

const c = centimes;
function valeur<T>(r: { ok: true; valeur: T } | { ok: false; erreur: { code: string } }): T {
	if (!r.ok) throw new Error(r.erreur.code);
	return r.valeur;
}
const code = (r: { ok: boolean; erreur?: { code: string } }) => (r.ok ? 'ok' : r.erreur?.code);

let i: InstanceFictive;
beforeEach(() => {
	i = instanceFictive('2026-11-04T10:00:00.000Z');
});

const journal = () => i.app.socle.depots.operations.journal();
const detail = (id: number) => valeur(i.app.operations.detail(i.ctx(), id));
const sommeDe = (op: number) => journal().creancesDettes.find((x) => x.operationId === op)!;
const verifier = () => valeur(i.app.etats.verifier(i.ctx()));
const annee = (libelle = '2026-2027') => i.exercice(libelle);
const resultat = (libelle?: string) =>
	valeur(i.app.etats.compteDeResultat(i.ctx(), annee(libelle))).resultat;
const ligne = (montant: number, plus = {}) => ({
	montant: c(montant),
	contraire: false,
	reduction: false,
	natureId: i.nature('Transport'),
	actionId: null,
	exerciceRattachementId: null,
	note: null,
	...plus
});

function due(montant: number, partiel = {}) {
	const saisie = depenseSimple(i, {
		compteId: null,
		tiers: 'Autocars fictifs',
		date: '2026-10-05',
		montant: c(montant),
		lignes: [ligne(montant)],
		...partiel
	} as never);
	const operationId = valeur(i.app.operations.creer(i.ctx(), saisie as never)).id;
	return { operationId, id: sommeDe(operationId).id };
}
const creance = (montant: number, partiel = {}) =>
	due(montant, { intention: 'recette', tiers: 'Mairie imaginaire', ...partiel });

const regler = (parts: [number, number][], total: number, partiel = {}) =>
	i.app.creances.solder(i.ctx(), {
		parts: parts.map(([creanceId, montant]) => ({ creanceId, montant: c(montant) })),
		saisie: depenseSimple(i, {
			date: '2026-11-02',
			montant: c(total),
			lignes: [],
			...partiel
		} as never) as never
	});

describe('régler', () => {
	it('se propose sans Nature ni rattachement, et le reste dû baisse', () => {
		const { id, operationId } = due(100_00);
		expect(valeur(i.app.creances.aSolder(i.ctx(), id))).toMatchObject({
			nee: true,
			reste: 100_00,
			rattachementId: null
		});
		const avant = resultat();
		const paiement = valeur(regler([[id, 40_00]], 40_00)).id;
		expect(detail(operationId).reglement).toEqual({ etat: 'partielle', reste: 60_00 });
		expect(resultat()).toEqual(avant);
		expect(detail(paiement)).toMatchObject({ abandon: false, soldes: [{ nee: true }] });
		const rangees = valeur(i.app.operations.rechercher(i.ctx(), {}, 1)).rangees;
		expect(rangees.find((r) => r.id === paiement)?.natures).toBe('Règlement');
		expect(valeur(i.app.operations.exporter(i.ctx(), {}))).toContain('Règlement');
		valeur(i.app.operations.annuler(i.ctx(), paiement));
		expect(detail(operationId).reglement?.etat).toBe('a_regler');
		expect(verifier()).toEqual([]);
	});

	it('un virement règle deux sommes et porte une dépense de plus', () => {
		const [a, b] = [due(100_00), due(50_00)];
		const parts: [number, number][] = [
			[a.id, 100_00],
			[b.id, 50_00]
		];
		expect(code(regler(parts, 170_00))).toBe('ventilation_incomplete');
		valeur(regler(parts, 170_00, { lignes: [ligne(20_00)] }));
		expect(resultat().depenses).toBe(170_00);
		expect([a, b].map((x) => detail(x.operationId).reglement?.etat)).toEqual(['reglee', 'reglee']);
		expect(verifier()).toEqual([]);
	});

	it('par chèque, il entre au registre des Chèques émis', () => {
		const { id } = due(100_00);
		const cheque = { modePaiement: 'cheque', tiers: 'Autocars fictifs' };
		expect(code(regler([[id, 100_00]], 100_00, cheque))).toBe('numero_cheque_requis');
		valeur(regler([[id, 100_00]], 100_00, { ...cheque, reference: '0000123' }));
		expect(journal().chequesEmis).toMatchObject([{ numero: '0000123' }]);
	});

	it('se signale depuis le relevé, et une ligne de relevé la règle et se pointe', () => {
		const { id, operationId } = due(100_00);
		const montant = c(-100_00);
		const entree = { compteId: i.banque, date: '2026-11-02', libelle: 'VIR AUTOCARS', montant };
		valeur(i.app.pointage.saisirLigne(i.ctx(), entree));
		const [releve] = journal().lignesReleve;
		expect(sommesSignalees(journal(), releve!)).toMatchObject([{ creanceId: id }]);
		// F9 : payée avant la date de la somme, elle ne pourrait pas s'enregistrer.
		expect(sommesSignalees(journal(), { ...releve!, date: '2026-10-04' })).toEqual([]);
		valeur(
			i.app.pointage.creerDepuisLigne(i.ctx(), {
				ligneId: releve!.id,
				parts: [{ creanceId: id, montant: c(100_00) }],
				saisie: depenseSimple(i, {
					date: '2026-11-02',
					montant: c(100_00),
					lignes: []
				} as never) as never
			})
		);
		expect(detail(operationId).reglement?.etat).toBe('reglee');
		expect(journal().pointages).toHaveLength(1);
	});
});

describe('abandonner', () => {
	it('retire le reste dû du résultat, dans la même Nature, sans toucher un Compte', () => {
		const { id, operationId } = creance(100_00, {
			lignes: [ligne(70_00), ligne(30_00, { natureId: i.nature('Buvette') })]
		});
		valeur(regler([[id, 33_33]], 33_33, { intention: 'recette' }));
		const perdu = valeur(i.app.creances.abandonner(i.ctx(), id)).id;
		const op = detail(perdu);
		expect(op).toMatchObject({ abandon: true, annulee: false });
		expect(op.operation.cotes).toEqual([]);
		expect(op.operation.lignes.map((l) => l.montant)).toEqual([-46_67, -20_00]);
		expect(resultat()).toMatchObject({ recettes: 33_33, depenses: 0 });
		expect(detail(operationId).reglement?.etat).toBe('reglee');
		expect(i.journal().map((e) => e.evenement)).toContain('creance.abandonnee');
		expect(i.journal().map((e) => e.resume)).toContainEqual(expect.stringMatching(/l’abandon «/));
		expect(valeur(i.app.pieces.manquantes(i.ctx(), annee()))).toEqual([]);
		expect(verifier()).toEqual([]);

		expect(code(i.app.creances.abandonner(i.ctx(), id))).toBe('abandon_invalide');
		valeur(i.app.operations.annuler(i.ctx(), perdu));
		expect(resultat().recettes).toBe(100_00);
	});

	it('une Dette abandonnée réduit la dépense', () => {
		const { id } = due(100_00);
		valeur(i.app.creances.abandonner(i.ctx(), id));
		expect(resultat()).toMatchObject({ recettes: 0, depenses: 0 });
	});

	it('née dans un Exercice clôturé, elle sort du résultat de l’Exercice ouvert', () => {
		i = instanceFictive('2027-10-15T10:00:00.000Z');
		valeur(i.app.exercices.ouvrirSuivant(i.ctx()));
		const { id } = creance(100_00);
		valeur(i.app.exercices.cloturer(i.ctx(), annee().id));
		const { aRecevoir } = valeur(i.app.creances.suivi(i.ctx(), annee('2027-2028')));
		expect(aRecevoir.rangees[0]?.abandon).toEqual({
			reste: 100_00,
			effets: [{ exercice: '2027-2028', effet: -100_00 }],
			demandeNature: false
		});
		valeur(i.app.creances.abandonner(i.ctx(), id));
		expect(resultat().recettes).toBe(100_00);
		expect(resultat('2027-2028').recettes).toBe(-100_00);
		expect(verifier()).toEqual([]);
	});

	it('l’effet annoncé suit le reste d’aujourd’hui, même vu depuis l’Exercice précédent', () => {
		i = instanceFictive('2027-10-15T10:00:00.000Z');
		valeur(i.app.exercices.ouvrirSuivant(i.ctx()));
		const { id } = creance(100_00);
		valeur(regler([[id, 40_00]], 40_00, { intention: 'recette', date: '2027-10-01' }));
		const { aRecevoir } = valeur(i.app.creances.suivi(i.ctx(), annee()));
		expect(aRecevoir.rangees[0]).toMatchObject({
			reste: 100_00,
			abandon: {
				reste: 60_00,
				effets: [{ exercice: '2027-2028', effet: -60_00 }],
				demandeNature: false
			}
		});
	});

	it('dans une Nature neutre, il ne change pas le résultat, et le dit', () => {
		const groupeId = i.app.socle.depots.parametrage.groupes()[0]!.id;
		valeur(i.app.parametrage.creerNature(i.ctx(), { libelle: 'Caution', groupeId, neutre: true }));
		due(30_00, { lignes: [ligne(30_00, { natureId: i.nature('Caution') })] });
		const { aPayer } = valeur(i.app.creances.suivi(i.ctx(), annee()));
		expect(aPayer.rangees[0]?.abandon).toMatchObject({ reste: 30_00, effets: [] });
	});

	it('ni un règlement, ni un abandon ne passe pour la dépense d’un remboursement', () => {
		const { id } = due(100_00);
		valeur(regler([[id, 100_00]], 100_00, { libelle: 'Paiement fictif' }));
		valeur(i.app.creances.abandonner(i.ctx(), creance(50_00).id));
		const trouve = (q: string) =>
			valeur(i.app.operations.candidats(i.ctx(), q, 'depense', null)).map((r) => r.libelle);
		expect(trouve('Paiement fictif')).toEqual([]);
		expect(trouve('Abandon')).toEqual([]);
	});

	it('sans Opération d’origine, elle s’annule plutôt', () => {
		const { id } = valeur(
			i.app.creances.ajouter(i.ctx(), {
				sens: 'dette',
				tiers: 'Alex Fictif',
				motif: 'Avance',
				montant: c(40_00),
				date: '2026-08-31',
				actionId: null,
				note: null
			})
		);
		expect(code(i.app.creances.abandonner(i.ctx(), id))).toBe('abandon_invalide');
	});
});

describe('Chèque reçu', () => {
	const recevoir = (parts: [number, number][], montant: number, lignes: object[] = []) =>
		i.app.cheques.enregistrerRecu(i.ctx(), {
			emetteur: 'Mairie imaginaire',
			banque: null,
			numero: '42',
			date: '2026-11-02',
			montant: c(montant),
			lignes: lignes as never,
			parts: parts.map(([creanceId, m]) => ({ creanceId, montant: c(m) }))
		});

	it('règle la somme, et son rejet la fait renaître sans changer le résultat', () => {
		const [kermesse, autre] = i.app.socle.depots.parametrage.actions();
		const { id, operationId } = creance(100_00, {
			lignes: [ligne(100_00, { actionId: kermesse!.id })]
		});
		const surplus = [ligne(20_00, { actionId: autre!.id })];
		const cheque = valeur(recevoir([[id, 100_00]], 120_00, surplus)).id;
		expect(detail(operationId).reglement?.etat).toBe('reglee');
		expect(resultat().recettes).toBe(120_00);
		valeur(i.app.cheques.rejeter(i.ctx(), { id: cheque, date: '2026-11-03' }));
		expect(resultat().recettes).toBe(100_00);
		const { aRecevoir } = valeur(i.app.creances.suivi(i.ctx(), annee()));
		expect(aRecevoir.rangees).toMatchObject([
			{ tiers: 'Mairie imaginaire', reste: 100_00, action: kermesse!.libelle }
		]);
		expect(verifier()).toEqual([]);
		valeur(i.app.cheques.annulerRejet(i.ctx(), cheque));
		expect(valeur(i.app.creances.suivi(i.ctx(), annee())).aRecevoir.rangees).toEqual([]);
		expect(verifier()).toEqual([]);
	});

	it('la Créance renaissante s’abandonne aussi, dans les Natures d’origine', () => {
		const { id } = creance(100_00);
		const cheque = valeur(recevoir([[id, 100_00]], 100_00)).id;
		valeur(i.app.cheques.rejeter(i.ctx(), { id: cheque, date: '2026-11-03' }));
		const { rangees } = valeur(i.app.operations.rechercher(i.ctx(), {}, 1));
		expect(rangees.map((r) => r.natures)).toContain('Chèque rejeté');
		const [renee] = valeur(i.app.creances.ouvertes(i.ctx()));
		valeur(i.app.creances.abandonner(i.ctx(), renee!.id));
		expect(resultat().recettes).toBe(0);
		expect(verifier()).toEqual([]);
	});

	it('vide de Ligne et de somme, il est refusé', () => {
		expect(code(recevoir([], 100_00))).toBe('forme_invalide');
	});
});

describe('somme à rendre (story 12.5, FR-8)', () => {
	const saisieARendre = (montant: number, plus = {}) =>
		depenseSimple(i, {
			intention: 'recette',
			aRendre: true,
			tiers: 'Famille Imaginaire',
			libelle: 'Caution fictive',
			date: '2026-10-05',
			montant: c(montant),
			lignes: [],
			...plus
		} as never) as never;
	const recevoir = (montant: number, plus = {}) => {
		const operationId = valeur(i.app.operations.creer(i.ctx(), saisieARendre(montant, plus))).id;
		return { operationId, id: sommeDe(operationId).id };
	};
	const banque = () => {
		const compteId = (depenseSimple(i) as { compteId: number }).compteId;
		return journal()
			.operations.flatMap((o) => o.cotes)
			.filter((x) => x.compteId === compteId)
			.reduce((t, x) => t + x.montant, 0);
	};

	it('la trésorerie monte, le résultat ne bouge pas, la Dette apparaît', () => {
		const [solde, avant] = [banque(), resultat()];
		const { operationId } = recevoir(100_00);
		expect(banque()).toBe(solde + 100_00);
		expect(resultat()).toEqual(avant);
		expect(sommeDe(operationId)).toMatchObject({
			sens: 'dette',
			montant: 100_00,
			tiers: 'Famille Imaginaire',
			motif: 'Caution fictive'
		});
		expect(detail(operationId)).toMatchObject({
			aRendre: true,
			sommeNee: sommeDe(operationId).id,
			reglement: { etat: 'a_regler', reste: 100_00 }
		});
		expect(verifier()).toEqual([]);
	});

	it('se rend en plusieurs fois, jamais plus que reçu', () => {
		const avant = resultat();
		const { id, operationId } = recevoir(100_00);
		valeur(regler([[id, 40_00]], 40_00));
		expect(code(regler([[id, 70_00]], 70_00))).toBe('reglement_excessif');
		valeur(regler([[id, 60_00]], 60_00));
		expect(detail(operationId).reglement?.etat).toBe('reglee');
		expect(resultat()).toEqual(avant);
		expect(verifier()).toEqual([]);
	});

	it('demande un tiers et un Compte, et refuse toute Ligne', () => {
		const creer = (plus: object) =>
			code(i.app.operations.creer(i.ctx(), saisieARendre(1_00, plus)));
		expect(creer({ tiers: null })).toBe('champ_requis');
		expect(creer({ compteId: null })).toBe('forme_invalide');
		expect(creer({ lignes: [ligne(1_00)] })).toBe('forme_invalide');
		expect(creer({ intention: 'depense' })).toBe('forme_invalide');
	});

	it('se corrige et s’annule avec sa Dette, tant que rien n’est rendu', () => {
		const { id, operationId } = recevoir(100_00);
		const version = () => i.app.socle.depots.operations.parId(operationId)!.version;
		const modifier = (saisie: never) =>
			i.app.operations.modifier(i.ctx(), { id: operationId, version: version(), saisie } as never);
		valeur(modifier(saisieARendre(80_00)));
		expect(sommeDe(operationId).montant).toBe(80_00);
		// Elle ne devient ni une recette, ni une somme pas encore réglée.
		expect(code(modifier(saisieARendre(80_00, { aRendre: false, lignes: [ligne(80_00)] })))).toBe(
			'forme_invalide'
		);
		const rendu = valeur(regler([[id, 80_00]], 80_00)).id;
		expect(code(i.app.operations.annuler(i.ctx(), operationId))).toBe('somme_reglee');
		valeur(i.app.operations.annuler(i.ctx(), rendu));
		valeur(i.app.operations.annuler(i.ctx(), operationId));
		expect(verifier()).toEqual([]);
	});

	it('gardée, elle devient une recette, dont la Nature se choisit', () => {
		const avant = resultat().recettes;
		const { id } = recevoir(100_00);
		valeur(regler([[id, 30_00]], 30_00));
		const { aPayer } = valeur(i.app.creances.suivi(i.ctx(), annee()));
		expect(aPayer.rangees.find((r) => r.id === id)?.abandon).toMatchObject({
			demandeNature: true,
			reste: 70_00,
			effets: [{ effet: 70_00 }]
		});
		expect(code(i.app.creances.abandonner(i.ctx(), id))).toBe('champ_requis');
		const neutre = i.app.socle.depots.parametrage.natures().find((n) => n.neutre)!;
		expect(code(i.app.creances.abandonner(i.ctx(), id, neutre.id))).toBe('reference_inactive');
		const garde = valeur(i.app.creances.abandonner(i.ctx(), id, i.nature('Transport'))).id;
		expect(detail(garde)).toMatchObject({ abandon: true, gardee: true });
		expect(detail(garde).operation.libelle).toBe(
			'Somme gardée : Famille Imaginaire, Caution fictive'
		);
		expect(resultat().recettes).toBe(avant + 70_00);
		expect(verifier()).toEqual([]);
	});

	it('se dit « Somme à rendre », et aucune Pièce n’est réclamée', () => {
		const avant = valeur(i.app.pieces.compterManquantes(i.ctx(), annee()));
		const { id } = recevoir(100_00);
		const { aPayer } = valeur(i.app.creances.suivi(i.ctx(), annee()));
		expect(aPayer.rangees.find((r) => r.id === id)).toMatchObject({ sansPiece: false });
		expect(valeur(i.app.pieces.compterManquantes(i.ctx(), annee()))).toBe(avant);
	});

	it('ne se rend pas aussi par l’ancienne liaison : elle partirait deux fois', () => {
		const { operationId } = recevoir(100_00);
		const natureId = i.app.socle.depots.parametrage
			.natures()
			.find((n) => n.codeSysteme === 'somme_a_rendre')!.id;
		const rendre = depenseSimple(i, {
			date: '2026-10-06',
			montant: c(100_00),
			lignes: [ligne(100_00, { natureId })]
		} as never);
		expect(code(i.app.operations.creer(i.ctx(), { ...rendre, rendDe: operationId } as never))).toBe(
			'forme_invalide'
		);
	});

	it('rendue en partie, sa date se corrige jusqu’au premier règlement', () => {
		const { id, operationId } = recevoir(100_00);
		valeur(regler([[id, 40_00]], 40_00));
		const dater = (date: string) =>
			code(
				i.app.operations.modifier(i.ctx(), {
					id: operationId,
					version: i.app.socle.depots.operations.parId(operationId)!.version,
					saisie: saisieARendre(100_00, { date })
				} as never)
			);
		expect(dater('2026-10-07')).toBe('ok');
		expect(dater('2026-11-03')).toBe('somme_reglee');
		expect(sommeDe(operationId).date).toBe('2026-10-07');
		expect(verifier()).toEqual([]);
	});
});
