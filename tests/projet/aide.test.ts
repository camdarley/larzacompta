import { describe, expect, it } from 'vitest';
import { ARTICLES, ARTICLES_ETATS, GLOSSAIRE, PREMIERE_ANNEE } from '#lib/aide.ts';

const AIDE = JSON.stringify([ARTICLES, ARTICLES_ETATS, GLOSSAIRE, PREMIERE_ANNEE]);

describe('aide', () => {
	it('convient à une association en année civile', () => {
		expect(AIDE).not.toMatch(/septembre|31 août/i);
		expect(PREMIERE_ANNEE[0]?.titre).toBe('En début d’Exercice');
	});

	it('nomme les onglets des Réglages, et plus le tableau retiré de l’État de trésorerie', () => {
		for (const onglet of ['Trésorerie', 'Plan de comptes', 'Groupes des états']) {
			expect(AIDE).toContain(`« ${onglet} »`);
		}
		expect(AIDE).not.toContain('Explication résultat et variation');
	});
});
