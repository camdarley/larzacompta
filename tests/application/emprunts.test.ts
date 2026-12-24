import { describe, expect, it } from 'vitest';
import { balance } from '#lib/domaine/etats/balance.ts';
import { compteDeResultat } from '#lib/domaine/etats/resultat.ts';
import { etatTresorerie } from '#lib/domaine/etats/tresorerie.ts';
import { centimes } from '#lib/domaine/montant.ts';
import { parametrageCourant } from '#lib/server/application/etats/index.ts';
import { instancePrete, valeur } from './aides/instance.ts';

/** FR-51 : l'argent prêté n'est pas une recette, son remboursement n'est pas une dépense. */
function avecEmprunt(libelle = 'Emprunt du four') {
	const i = instancePrete();
	const depots = i.app.socle.depots;
	const groupeId = depots.parametrage.groupes()[0]!.id;
	const creer = (nom: string, role: 'emprunt' | null) =>
		valeur(
			i.app.parametrage.creerNature(i.ctx(), {
				libelle: nom,
				groupeId,
				neutre: role !== null,
				role
			})
		);
	const emprunt = creer(libelle, 'emprunt');
	const interets = creer('Intérêts d’emprunt', null);
	const ligne = (euros: number, natureId: number) => ({
		montant: centimes(euros * 100),
		contraire: false,
		reduction: false,
		natureId,
		actionId: null,
		exerciceRattachementId: null,
		note: null
	});
	const recevoir = (euros: number, natureId = emprunt) =>
		valeur(
			i.app.operations.creer(
				i.ctx(),
				i.saisie('recette', euros * 100, { lignes: [ligne(euros, natureId)] })
			)
		);
	const rembourser = (capital: number, cout: number, natureId = emprunt) =>
		valeur(
			i.app.operations.creer(
				i.ctx(),
				i.saisie('depense', (capital + cout) * 100, {
					lignes: [ligne(capital, natureId), ...(cout > 0 ? [ligne(cout, interets)] : [])]
				})
			)
		);
	const etats = () => {
		const j = depots.operations.journal();
		const p = parametrageCourant(depots);
		return {
			resultat: compteDeResultat(j, i.courant, p).resultat,
			fin: etatTresorerie(j, i.courant, p).comptes[0]!.fin,
			balance: balance(j, i.courant, p)
		};
	};
	const suivi = () => valeur(i.app.creances.emprunts(i.ctx(), i.courant));
	return { i, creer, emprunt, recevoir, rembourser, etats, suivi };
}

describe('FR-51 : emprunts', () => {
	it('la somme reçue monte la trésorerie sans toucher au résultat', () => {
		const { recevoir, etats, suivi } = avecEmprunt();
		recevoir(2000);
		expect(etats()).toMatchObject({ resultat: 0, fin: 3000_00 });
		expect(suivi()).toMatchObject([{ recu: 2000_00, rembourse: 0, reste: 2000_00 }]);
	});

	it('une échéance de 210 € ne compte que ses 10 € d’intérêts', () => {
		const { recevoir, rembourser, etats, suivi } = avecEmprunt();
		recevoir(2000);
		rembourser(200, 10);
		expect(etats()).toMatchObject({ resultat: -10_00, fin: 2790_00 });
		expect(suivi()).toMatchObject([{ rembourse: 200_00, reste: 1800_00 }]);
		expect(etats().balance.debit).toBe(etats().balance.credit);
	});

	it('deux emprunts se lisent séparément, un emprunt soldé disparaît', () => {
		const { creer, recevoir, rembourser, suivi } = avecEmprunt();
		const autre = creer('Emprunt de la sono', 'emprunt');
		recevoir(500);
		recevoir(300, autre);
		rembourser(100, 0, autre);
		expect(suivi().map((r) => [r.libelle, r.reste])).toEqual([
			['Emprunt de la sono', 200_00],
			['Emprunt du four', 500_00]
		]);
		rembourser(500, 0);
		expect(suivi().map((r) => r.libelle)).toEqual(['Emprunt de la sono']);
	});

	it('accordé mais pas encore versé : déjà dû, comme dans la Balance', () => {
		const { i, emprunt, etats, suivi } = avecEmprunt();
		valeur(
			i.app.operations.creer(
				i.ctx(),
				i.saisie('recette', 2000_00, {
					compteId: null,
					tiers: 'Banque fictive',
					modePaiement: null,
					lignes: [{ ...i.saisie('recette', 2000_00).lignes[0]!, natureId: emprunt }]
				})
			)
		);
		expect(suivi()).toMatchObject([{ reste: 2000_00 }]);
		expect(etats()).toMatchObject({ resultat: 0, fin: 1000_00 });
		expect(etats().balance.debit).toBe(etats().balance.credit);
	});

	it('trop remboursé : signalé, jamais bloqué', () => {
		const { recevoir, rembourser, suivi } = avecEmprunt();
		recevoir(100);
		rembourser(150, 0);
		expect(suivi()).toMatchObject([{ reste: -50_00 }]);
	});
});
