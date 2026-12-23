/** Saisir une dépense ou une recette pas encore réglée (story 12.2, FR-4, FR-25, FR-27). */
import { beforeEach, describe, expect, it } from 'vitest';
import { centimes } from '#lib/domaine/montant.ts';
import { schemaCreation } from '#lib/schemas/operations.ts';
import type { EntreeCreation } from '#lib/server/application/operations/index.ts';
import { depenseSimple, instanceFictive, type InstanceFictive } from './aides/fictive.ts';

const c = centimes;
function valeur<T>(r: { ok: true; valeur: T } | { ok: false; erreur: { code: string } }): T {
	if (!r.ok) throw new Error(r.erreur.code);
	return r.valeur;
}
const erreur = (r: { ok: boolean; erreur?: { code: string; details?: unknown } }) =>
	r.ok ? 'ok' : r.erreur;

let i: InstanceFictive;
beforeEach(() => {
	i = instanceFictive('2026-11-04T10:00:00.000Z');
});

const aRegler = (partiel: Partial<EntreeCreation> = {}) =>
	depenseSimple(i, {
		compteId: null,
		tiers: 'Autocars fictifs',
		libelle: 'Facture d’autocar fictive',
		...partiel
	} as never) as EntreeCreation;
const creer = (partiel: Partial<EntreeCreation> = {}) =>
	valeur(i.app.operations.creer(i.ctx(), aRegler(partiel))).id;
const detail = (id: number) => valeur(i.app.operations.detail(i.ctx(), id));
const journal = () => i.app.socle.depots.operations.journal();
const somme = (id: number) => journal().creancesDettes.find((x) => x.operationId === id)!;
const modifier = (id: number, partiel: Partial<EntreeCreation>) =>
	i.app.operations.modifier(i.ctx(), {
		id,
		version: detail(id).operation.version,
		saisie: aRegler(partiel) as never
	});
const lignes = (montant: number, actionId: number | null = null) => {
	const [l] = (depenseSimple(i) as { lignes: object[] }).lignes;
	return [{ ...l, montant: c(montant), actionId }];
};
const annee = () => i.exercice('2026-2027');
const resultat = () => valeur(i.app.etats.compteDeResultat(i.ctx(), annee())).resultat;
const soldes = () => valeur(i.app.operations.soldes(i.ctx(), annee())).map((s) => s.solde);
const suivi = () => valeur(i.app.creances.suivi(i.ctx(), annee()));
const rechercher = (f = {}) => valeur(i.app.operations.rechercher(i.ctx(), f, 1)).rangees;

function payer(id: number, montant: number) {
	const saisie = { ...depenseSimple(i, { montant: c(montant) } as never), lignes: [] };
	return valeur(
		i.app.creances.solder(i.ctx(), {
			parts: [{ creanceId: somme(id).id, montant: c(montant) }],
			saisie: saisie as never
		})
	).id;
}

describe('« Pas encore réglé »', () => {
	it('compte dans le résultat et se doit, sans toucher la trésorerie', () => {
		const avant = soldes();
		const id = creer();
		const op = detail(id);
		expect([op.operation.cotes, op.operation.modePaiement]).toEqual([[], null]);
		expect(op.intention).toBe('depense');
		expect(op.reglement).toEqual({ etat: 'a_regler', reste: 100_00 });
		expect(soldes()).toEqual(avant);
		expect(resultat().depenses).toBe(100_00);
		const { aPayer, aRecevoir } = suivi();
		expect(aPayer.rangees).toMatchObject([
			{ tiers: 'Autocars fictifs', reste: 100_00, operationId: id }
		]);
		expect(aRecevoir.rangees).toEqual([]);
		expect(valeur(i.app.etats.verifier(i.ctx()))).toEqual([]);
	});

	it('une Recette fait naître une Créance, avec l’Action de ses Lignes', () => {
		const actionId = i.app.socle.depots.parametrage.actions()[0]!.id;
		const id = creer({ intention: 'recette', lignes: lignes(100_00, actionId) } as never);
		expect(somme(id)).toMatchObject({ sens: 'creance', montant: 100_00, actionId });
		expect(resultat().recettes).toBe(100_00);
		expect(rechercher()[0]?.montant).toBe(100_00);
	});

	it('demande un tiers, et des Lignes qui font le total : sinon rien n’est écrit', () => {
		const sansTiers = i.app.operations.creer(i.ctx(), aRegler({ tiers: null } as never));
		expect(erreur(sansTiers)).toEqual({ code: 'champ_requis', details: { champ: 'tiers' } });
		const partiel = i.app.operations.creer(i.ctx(), aRegler({ lignes: lignes(60_00) } as never));
		expect(erreur(partiel)).toMatchObject({ code: 'ventilation_incomplete' });
		expect([journal().operations, journal().creancesDettes]).toEqual([[], []]);
	});

	it('ne rend pas une somme, et un Compte oublié reste une erreur', () => {
		const rendu = i.app.operations.creer(i.ctx(), aRegler({ rendDe: 1 }));
		expect(erreur(rendu)).toMatchObject({ code: 'forme_invalide' });
		const sansCompte = { ...aRegler(), compteId: undefined };
		expect(schemaCreation.safeParse(sansCompte).success).toBe(false);
		expect(schemaCreation.safeParse(aRegler()).success).toBe(true);
	});

	it('se lit comme une Dépense au Journal, dans l’export et à la recherche', () => {
		const id = creer();
		creer({ compteId: i.banque, libelle: 'Payée fictive' } as never);
		expect(i.journal().map((e) => e.resume)).toEqual(
			expect.arrayContaining([
				expect.stringMatching(/a enregistré la Dépense « Facture d’autocar fictive » de 100,00/),
				expect.stringMatching(/a enregistré la Dette « Autocars fictifs, Facture/)
			])
		);
		expect(rechercher({ aRegler: true })).toMatchObject([
			{ id, montant: -100_00, reglement: 'a_regler', etat: null }
		]);
		expect(rechercher()).toHaveLength(2);
		const csv = valeur(i.app.operations.exporter(i.ctx(), { aRegler: true }));
		expect(csv).toContain('À régler');
		expect(csv).not.toContain('Payée fictive');
	});

	it('réclame sa Pièce une seule fois, à un seul endroit', () => {
		const id = creer();
		const manquantes = () => valeur(i.app.pieces.manquantes(i.ctx(), annee())).map((d) => d.id);
		expect(manquantes()).toEqual([id]);
		expect(valeur(i.app.pieces.dettesSansPiece(i.ctx()))).toEqual([]);
		expect(suivi().aPayer.rangees[0]?.sansPiece).toBe(true);
		valeur(
			i.app.pieces.deposer(i.ctx(), {
				nomOriginal: 'facture.pdf',
				octets: new TextEncoder().encode('%PDF-1.4\n'),
				operationId: null,
				creanceId: somme(id).id
			})
		);
		expect(detail(id).pieces).toHaveLength(1);
		expect(manquantes()).toEqual([]);
		expect(suivi().aPayer.rangees[0]).toMatchObject({ sansPiece: false, pieces: [{}] });
	});
});

describe('corriger, annuler', () => {
	it('la somme suit : montant, sens, tiers, libellé et date', () => {
		const id = creer();
		valeur(
			modifier(id, {
				intention: 'recette',
				montant: c(80_00),
				lignes: lignes(80_00),
				tiers: 'Mairie imaginaire',
				libelle: 'Aide fictive',
				date: '2026-10-12'
			} as never)
		);
		expect(somme(id)).toMatchObject({
			sens: 'creance',
			montant: 80_00,
			tiers: 'Mairie imaginaire',
			motif: 'Aide fictive',
			date: '2026-10-12'
		});
		expect(valeur(i.app.etats.verifier(i.ctx()))).toEqual([]);
	});

	it('réglée en partie, elle garde montant, date et sens, mais son libellé se corrige', () => {
		const id = creer();
		const paiement = payer(id, 40_00);
		expect(detail(id).reglement).toEqual({ etat: 'partielle', reste: 60_00 });
		const refus = (champ: string) => ({ code: 'somme_reglee', details: { champ } });
		expect(erreur(modifier(id, { montant: c(90_00), lignes: lignes(90_00) } as never))).toEqual(
			refus('montant')
		);
		expect(erreur(modifier(id, { date: '2026-10-04' } as never))).toEqual(refus('date'));
		expect(erreur(modifier(id, { intention: 'recette' } as never))).toEqual(refus('montant'));
		expect(erreur(i.app.operations.annuler(i.ctx(), id))).toMatchObject({ code: 'somme_reglee' });
		valeur(modifier(id, { libelle: 'Libellé corrigé' } as never));
		expect(somme(id).motif).toBe('Libellé corrigé');
		valeur(i.app.operations.annuler(i.ctx(), paiement));
		expect(detail(id).reglement?.etat).toBe('a_regler');
	});

	it('réglée en entier, elle sort du filtre', () => {
		const id = creer();
		payer(id, 100_00);
		expect(detail(id).reglement).toEqual({ etat: 'reglee', reste: 0 });
		expect(rechercher({ aRegler: true })).toEqual([]);
		expect(rechercher().every((o) => o.reglement === null)).toBe(true);
	});

	it('annulée, elle sort du résultat, des sommes et du filtre', () => {
		const id = creer();
		valeur(i.app.operations.annuler(i.ctx(), id));
		expect(resultat().depenses).toBe(0);
		expect(suivi().aPayer.rangees).toEqual([]);
		expect(rechercher({ aRegler: true })).toEqual([]);
		expect(detail(id).reglement).toBeNull();
	});

	it('renvoyée après une coupure, elle ne naît qu’une fois', () => {
		const cle = 'cle-de-saisie-fictive';
		expect(creer({ cle })).toBe(creer({ cle }));
		expect(journal().creancesDettes).toHaveLength(1);
	});

	it('née l’an passé et toujours sans Pièce, la clôture suivante la signale', () => {
		i = instanceFictive('2027-10-15T10:00:00.000Z');
		valeur(i.app.exercices.ouvrirSuivant(i.ctx()));
		const id = creer();
		const bilan = (libelle: string) => {
			const b = valeur(i.app.exercices.recapitulatifCloture(i.ctx(), i.exercice(libelle).id));
			return [b.pieces, b.dettes];
		};
		expect(bilan('2026-2027')).toEqual([1, 0]);
		expect(bilan('2027-2028')).toEqual([0, 1]);
		valeur(i.app.exercices.cloturer(i.ctx(), annee().id));
		expect(erreur(modifier(id, { libelle: 'Trop tard' } as never))).toMatchObject({
			code: 'exercice_cloture'
		});
		expect(erreur(i.app.operations.annuler(i.ctx(), id))).toMatchObject({
			code: 'exercice_cloture'
		});
	});

	it('ne passe pas de « Pas encore réglé » à un Compte, ni l’inverse', () => {
		const due = creer();
		const payee = creer({ compteId: i.banque } as never);
		expect(erreur(modifier(due, { compteId: i.banque } as never))).toMatchObject({
			code: 'forme_invalide'
		});
		expect(erreur(modifier(payee, {}))).toMatchObject({ code: 'forme_invalide' });
	});

	it('tant que son règlement n’a pas d’écran, « Solder » ne la propose pas', () => {
		const id = creer();
		expect(valeur(i.app.creances.ouvertes(i.ctx()))).toEqual([]);
		expect(i.app.creances.aSolder(i.ctx(), somme(id).id).ok).toBe(false);
	});
});
