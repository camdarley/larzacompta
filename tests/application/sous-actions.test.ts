import { describe, expect, it } from 'vitest';
import { instancePrete, valeur } from './aides/instance.ts';

const code = (r: { ok: boolean; erreur?: { code: string } }) => (r.ok ? 'ok' : r.erreur?.code);

function avecJeux() {
	const i = instancePrete();
	const p = i.app.parametrage;
	const depot = i.app.socle.depots.parametrage;
	const [g1, g2] = depot.groupes();
	const creer = (libelle: string, parentId?: number, groupeId = g1!.id) =>
		p.creerAction(i.ctx(), { libelle, groupeId, avecCaisse: false, parentId });
	const jeux = valeur(creer('Jeux et gourmandises'));
	const lire = (id: number) => depot.actions().find((a) => a.id === id)!;
	const modifier = (id: number, partiel: object) =>
		p.modifierAction(i.ctx(), { ...lire(id), id, ...partiel });
	const resume = () => i.journal().at(-1)?.resume;
	return { i, p, creer, jeux, lire, modifier, resume, g1: g1!.id, g2: g2!.id };
}

describe('N2 : un seul niveau, dans le Groupe de l’Action', () => {
	it('une sous-action prend le Groupe de son Action, et le suit', () => {
		const { creer, jeux, lire, modifier, resume, g1, g2 } = avecJeux();
		const fevrier = valeur(creer('Jeux et gourmandises, février 2027', jeux, g2));
		expect(lire(fevrier)).toMatchObject({ parentId: jeux, groupeId: g1 });
		expect(resume()).toContain('dans l’Action Jeux et gourmandises');
		valeur(modifier(jeux, { groupeId: g2 }));
		expect(lire(fevrier).groupeId).toBe(g2);
	});

	it('refuse une sous-action de sous-action, dans les deux sens', () => {
		const { i, creer, jeux, modifier } = avecJeux();
		const fevrier = valeur(creer('Février', jeux));
		expect(code(creer('Matin', fevrier))).toBe('sous_action_invalide');
		expect(code(modifier(jeux, { parentId: i.actionId }))).toBe('sous_action_invalide');
		expect(code(modifier(i.actionId, { parentId: i.actionId }))).toBe('sous_action_invalide');
		expect(code(creer('Perdue', 999))).toBe('element_introuvable');
	});

	it('une Action existante devient sous-action, puis redevient une Action', () => {
		const { i, jeux, lire, modifier, resume } = avecJeux();
		valeur(modifier(i.actionId, { parentId: jeux }));
		expect(lire(i.actionId).parentId).toBe(jeux);
		expect(resume()).toContain('comme sous-action');
		// Sans le dire, rien ne change.
		valeur(modifier(i.actionId, { parentId: undefined, libelle: 'Fête' }));
		expect(lire(i.actionId)).toMatchObject({ parentId: jeux, libelle: 'Fête' });
		valeur(modifier(i.actionId, { parentId: null }));
		expect(lire(i.actionId).parentId).toBeNull();
		expect(resume()).toContain('une Action à part entière');
	});

	it('le début de nom prérempli ne suffit pas', () => {
		const { creer, jeux } = avecJeux();
		expect(code(creer('Jeux et gourmandises, ', jeux))).toBe('sous_action_sans_nom');
		expect(code(creer(', ', jeux))).toBe('sous_action_sans_nom');
	});
});

it('renommer une Action renomme ses sous-actions qui répétaient son nom', () => {
	const { creer, jeux, lire, modifier } = avecJeux();
	const fevrier = valeur(creer('Jeux et gourmandises, février', jeux));
	const autre = valeur(creer('Édition de mai', jeux));
	valeur(modifier(jeux, { libelle: 'Loto' }));
	expect(lire(fevrier).libelle).toBe('Loto, février');
	expect(lire(autre).libelle).toBe('Édition de mai');
});

describe('N3 : une sous-action ne sert pas sans son Action', () => {
	it('désactiver l’Action désactive ses sous-actions, réactiver l’une rappelle l’Action', () => {
		const { i, p, creer, jeux, lire, resume } = avecJeux();
		const fevrier = valeur(creer('Février', jeux));
		const novembre = valeur(creer('Novembre', jeux));
		valeur(p.activerAction(i.ctx(), jeux, false));
		expect([jeux, fevrier, novembre].map((id) => lire(id).actif)).toEqual([false, false, false]);
		expect(resume()).toContain('et ses 2 sous-actions');
		expect(code(creer('Mars', jeux))).toBe('reference_inactive');
		valeur(p.activerAction(i.ctx(), fevrier, true));
		expect([jeux, fevrier, novembre].map((id) => lire(id).actif)).toEqual([true, true, false]);
		valeur(p.activerAction(i.ctx(), jeux, false));
		valeur(p.activerAction(i.ctx(), jeux, true));
		expect([jeux, fevrier].map((id) => lire(id).actif)).toEqual([true, false]);
	});

	it('une Action qui a des sous-actions ne se supprime pas', () => {
		const { i, p, creer, jeux } = avecJeux();
		const fevrier = valeur(creer('Février', jeux));
		expect(code(p.supprimerAction(i.ctx(), jeux))).toBe('element_utilise');
		valeur(p.supprimerAction(i.ctx(), fevrier));
		valeur(p.supprimerAction(i.ctx(), jeux));
	});

	it('une Action prévue au Budget ne se supprime pas non plus', () => {
		const { i, p, jeux } = avecJeux();
		valeur(
			i.app.budget.enregistrer(i.ctx(), {
				exerciceId: i.courant.id,
				actionId: jeux,
				natureId: i.natureId,
				sens: 'depense',
				montant: 10_00 as never
			})
		);
		expect(code(p.supprimerAction(i.ctx(), jeux))).toBe('element_utilise');
	});
});

it('filtrer les Opérations par une Action montre celles de ses sous-actions', () => {
	const { i, jeux, modifier } = avecJeux();
	const saisie = i.saisie('depense', 40_00);
	valeur(
		i.app.operations.creer(i.ctx(), {
			...saisie,
			lignes: saisie.lignes.map((l) => ({ ...l, actionId: i.actionId }))
		} as never)
	);
	const trouver = (actionId: number) =>
		valeur(i.app.operations.rechercher(i.ctx(), { actionId }, 1)).total;
	expect(trouver(jeux)).toBe(0);
	valeur(modifier(i.actionId, { parentId: jeux }));
	expect(trouver(jeux)).toBe(1);
	const fiche = valeur(i.app.etats.action(i.ctx(), i.courant, i.actionId));
	expect(fiche.parent?.id).toBe(jeux);
});
