/** État du `panneau` Opération quand il règle des sommes (story 12.3). */
import { describe, expect, it } from 'vitest';
import type { SommeASolder } from '#lib/domaine/creances/index.ts';
import { centimes as c } from '#lib/domaine/montant.ts';
import { Saisie } from '#lib/ui/operation/saisie.svelte.ts';

const nee = (id: number, reste: number, plus: Partial<SommeASolder> = {}) =>
	({
		id,
		nee: true,
		sens: 'dette',
		tiers: `Tiers ${id}`,
		motif: 'motif',
		actionId: null,
		reste: c(reste),
		rattachementId: null,
		exerciceOrigine: null,
		numero: null,
		pieces: [],
		...plus
	}) as SommeASolder;
/** Reprise d'avant l'outil : son règlement porte une Ligne, rattachée à son Exercice. */
const avant = (id: number, reste: number, plus: Partial<SommeASolder> = {}) =>
	nee(id, reste, { nee: false, actionId: 7, rattachementId: 3, ...plus });

function saisie(montant = '') {
	const s = new Saisie('2026-11-02', 1);
	s.montant = montant;
	s.surMontant();
	return s;
}
const parts = (s: Saisie) => s.sommes.map((p) => p.montant);
const lignes = (s: Saisie) => s.lignes.map((l) => [l.montant, l.actionId, l.rattachementId]);

describe('depuis une ligne de relevé', () => {
	it('une somme d’avant l’outil, ajoutée à une somme née, apporte sa Ligne rattachée', () => {
		const s = saisie('150,00');
		s.reprendreSommeDeLigne(nee(1, 100_00));
		s.ajouterSomme(avant(2, 50_00), true);
		expect(parts(s)).toEqual(['100,00', '50,00']);
		expect(lignes(s)).toEqual([['50,00', 7, 3]]);
		expect(s.reste).toBe(0);
	});

	it('une somme née, ajoutée à une somme d’avant l’outil, prend ce qui est libre', () => {
		const s = saisie('150,00');
		s.reprendreSommeDeLigne(avant(2, 50_00));
		s.ajouterSomme(nee(1, 100_00), true);
		expect(parts(s)).toEqual(['50,00', '100,00']);
		expect(lignes(s)).toEqual([['50,00', 7, 3]]);
		expect(s.reste).toBe(0);
	});

	it('deux sommes du même Exercice d’avant l’outil partagent une Ligne', () => {
		const s = saisie('150,00');
		s.reprendreSommeDeLigne(avant(1, 100_00));
		s.ajouterSomme(avant(2, 50_00), true);
		expect(parts(s)).toEqual(['100,00', '50,00']);
		expect(lignes(s)).toEqual([['150,00', 7, 3]]);
		s.retirerSomme(1);
		expect(s.lignes).toHaveLength(1);
	});
});

describe('une nouvelle Opération', () => {
	it('changer de sens ou retirer la somme emporte sa Ligne, son tiers et son libellé', () => {
		for (const geste of ['vider', 'retirer'] as const) {
			const s = saisie();
			s.ajouterSomme(avant(2, 100_00));
			expect(s.tiers).toBe('Tiers 2');
			if (geste === 'vider') s.viderSommes();
			else s.retirerSomme(2);
			expect(s.sommes).toEqual([]);
			expect(lignes(s)).toEqual([['100,00', null, null]]);
			expect([s.tiers, s.libelle]).toEqual(['', '']);
		}
	});

	it('repasser par Montant ne change pas la part quand une autre Ligne existe', () => {
		const s = saisie('130,00');
		s.ajouterSomme(avant(2, 100_00));
		s.ajouterLigne(c(30_00));
		s.surMontant();
		expect(parts(s)).toEqual(['100,00']);
		expect(s.partSuitLeTotal).toBe(false);
	});

	it('un paiement partiel se saisit d’un seul geste', () => {
		const ancienne = saisie();
		ancienne.ajouterSomme(avant(2, 100_00));
		const outil = saisie();
		outil.ajouterSomme(nee(1, 100_00));
		for (const s of [ancienne, outil]) {
			s.montant = '40,00';
			s.surMontant();
			expect(parts(s)).toEqual(['40,00']);
			expect(s.reste).toBe(0);
		}
	});
});
