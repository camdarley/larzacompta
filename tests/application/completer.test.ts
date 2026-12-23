/** Compléter une somme saisie avant la 1.3.0 (story 12.6, FR-25). */
import { beforeEach, describe, expect, it } from 'vitest';
import { centimes as c } from '#lib/domaine/montant.ts';
import type { EntreeCreance } from '#lib/domaine/creances/index.ts';
import { depenseSimple, instanceFictive, type InstanceFictive } from './aides/fictive.ts';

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
const annee = (libelle = '2026-2027') => i.exercice(libelle);
const resultat = () => valeur(i.app.etats.compteDeResultat(i.ctx(), annee())).resultat;
const verifier = () => valeur(i.app.etats.verifier(i.ctx()));
const tuile = () =>
	valeur(i.app.etats.tableau(i.ctx(), annee())).taches.find((t) => t.id === 'a_completer')
		?.compteur ?? 0;
const somme = (id: number) => journal().creancesDettes.find((x) => x.id === id)!;

const ancienne = (plus: Partial<EntreeCreance> = {}) =>
	valeur(
		i.app.creances.ajouter(i.ctx(), {
			sens: 'dette',
			tiers: 'Autocars fictifs',
			motif: 'Sortie au lac',
			montant: c(100_00),
			date: '2026-10-05',
			actionId: null,
			note: null,
			...plus
		})
	).id;

/** Un règlement d'avant : il porte sa Ligne, et compte lui-même. */
const reglerAvant = (id: number, montant: number) =>
	valeur(
		i.app.creances.solder(i.ctx(), {
			parts: [{ creanceId: id, montant: c(montant) }],
			saisie: depenseSimple(i, {
				date: '2026-10-20',
				montant: c(montant),
				lignes: [
					{
						montant: c(montant),
						contraire: false,
						reduction: false,
						natureId: i.nature('Transport'),
						actionId: null,
						exerciceRattachementId: null,
						note: null
					}
				]
			} as never) as never
		})
	);

const payer = (id: number, montant: number) =>
	i.app.creances.solder(i.ctx(), {
		parts: [{ creanceId: id, montant: c(montant) }],
		saisie: depenseSimple(i, {
			date: '2026-11-02',
			montant: c(montant),
			lignes: []
		} as never) as never
	});

const completer = (id: number, natureId = i.nature('Transport')) =>
	i.app.creances.completer(i.ctx(), id, natureId);

describe('compléter', () => {
	it('se signale, puis compte à sa date, et son règlement ne recompte pas', () => {
		const base = tuile();
		const avant = resultat();
		const id = ancienne();
		expect(resultat()).toEqual(avant);
		expect(tuile()).toBe(base + 1);
		const { aPayer } = valeur(i.app.creances.suivi(i.ctx(), annee()));
		expect(aPayer.rangees.find((r) => r.id === id)?.completion).toMatchObject({
			reste: 100_00,
			regle: 0,
			exercice: { libelle: '2026-2027' }
		});

		const op = valeur(completer(id)).id;
		expect(somme(id)).toMatchObject({ operationId: op, montant: 100_00 });
		expect(resultat().depenses).toBe(avant.depenses + 100_00);
		expect(tuile()).toBe(base);
		expect(code(completer(id))).toBe('completion_invalide');
		valeur(payer(id, 100_00));
		expect(resultat().depenses).toBe(avant.depenses + 100_00);
		expect(verifier()).toEqual([]);
	});

	it('réglée en partie : la part réglée garde ses Lignes, le reste devient une somme à régler', () => {
		const avant = resultat();
		const id = ancienne();
		const paiement = reglerAvant(id, 40_00).id;
		const lignes = i.app.socle.depots.operations.parId(paiement)!.lignes;
		expect(resultat().depenses).toBe(avant.depenses + 40_00);

		const op = valeur(completer(id)).id;
		expect(resultat().depenses).toBe(avant.depenses + 100_00);
		expect(i.app.socle.depots.operations.parId(paiement)!.lignes).toEqual(lignes);
		expect(somme(id)).toMatchObject({ montant: 40_00 });
		const reste = journal().creancesDettes.find((x) => x.operationId === op)!;
		expect(reste).toMatchObject({ montant: 60_00, tiers: 'Autocars fictifs', sens: 'dette' });
		valeur(payer(reste.id, 60_00));
		expect(resultat().depenses).toBe(avant.depenses + 100_00);
		expect(verifier()).toEqual([]);
	});

	it('une Créance fait monter le résultat ; « Somme à rendre » ne change rien', () => {
		const avant = resultat();
		valeur(completer(ancienne({ sens: 'creance' })));
		expect(resultat().recettes).toBe(avant.recettes + 100_00);
		const milieu = resultat();
		const natures = i.app.socle.depots.parametrage.natures();
		const aRendre = natures.find((n) => n.codeSysteme === 'somme_a_rendre')!.id;
		valeur(completer(ancienne(), aRendre));
		expect(resultat().recettes).toBe(milieu.recettes);
		expect(resultat().depenses).toBe(milieu.depenses);
		const reservee = natures.find(
			(n) => n.codeSysteme !== null && n.codeSysteme !== 'somme_a_rendre'
		)!;
		expect(code(completer(ancienne(), reservee.id))).toBe('reference_inactive');
		expect(verifier()).toEqual([]);
	});

	it('« Somme à rendre » ne se dit pas d’une Créance', () => {
		expect(code(completer(ancienne({ sens: 'creance' }), i.sommeARendre))).toBe(
			'reference_inactive'
		);
	});

	it('une caution complétée, puis gardée, devient une recette', () => {
		const natures = i.app.socle.depots.parametrage.natures();
		const id = ancienne();
		valeur(completer(id, i.sommeARendre));
		const avant = resultat();
		expect(code(i.app.creances.abandonner(i.ctx(), id))).toBe('champ_requis');
		const { aPayer } = valeur(i.app.creances.suivi(i.ctx(), annee()));
		expect(aPayer.rangees.find((r) => r.id === id)?.abandon).toMatchObject({
			demandeNature: true,
			effets: [{ effet: 100_00 }]
		});
		const dons = natures.find((n) => n.actif && !n.neutre && n.codeSysteme === null)!.id;
		const op = valeur(i.app.creances.abandonner(i.ctx(), id, dons)).id;
		expect(resultat().recettes).toBe(avant.recettes + 100_00);
		expect(resultat().depenses).toBe(avant.depenses);
		expect(valeur(i.app.operations.detail(i.ctx(), op)).gardee).toBe(true);
		expect(verifier()).toEqual([]);
	});

	it('ses Pièces passent à l’Opération, et à elle seule', () => {
		const p = valeur(
			i.app.pieces.deposer(i.ctx(), {
				nomOriginal: 'facture.pdf',
				octets: new TextEncoder().encode('%PDF-1.7 facture fictive'),
				operationId: null,
				creanceId: null
			})
		);
		const id = ancienne({ pieces: [p.id] } as never);
		const op = valeur(completer(id)).id;
		expect(valeur(i.app.operations.detail(i.ctx(), op)).pieces.map((x) => x.id)).toEqual([p.id]);
		expect(somme(id).pieces ?? []).toEqual([]);
	});

	it('ne demande rien pour une somme soldée, annulée ou d’avant l’outil', () => {
		const base = tuile();
		const soldee = ancienne();
		reglerAvant(soldee, 100_00);
		const annulee = ancienne();
		valeur(i.app.creances.annuler(i.ctx(), annulee));
		const reprise = ancienne({ date: '2020-08-31' });
		expect(tuile()).toBe(base);
		for (const id of [soldee, annulee, reprise]) {
			expect(code(completer(id))).toBe('completion_invalide');
		}
	});

	it('ne demande rien dans un Exercice clôturé', () => {
		i = instanceFictive('2027-10-15T10:00:00.000Z');
		valeur(i.app.exercices.ouvrirSuivant(i.ctx()));
		const id = ancienne();
		expect(valeur(i.app.exercices.recapitulatifCloture(i.ctx(), annee().id)).aCompleter).toBe(1);
		valeur(i.app.exercices.cloturer(i.ctx(), annee().id));
		expect(code(completer(id))).toBe('completion_invalide');
		expect(verifier()).toEqual([]);
	});

	it('un·e lecteur·rice voit « À compléter », et ne complète pas', () => {
		const id = ancienne();
		const ctx = i.ctx();
		const lecteur = { ...ctx, acces: { ...ctx.acces!, role: 'lecteur' as const } };
		expect(code(i.app.creances.completer(lecteur, id, i.nature('Transport')))).toBe('acces_refuse');
	});
});
