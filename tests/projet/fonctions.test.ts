import { describe, expect, it } from 'vitest';
import {
	entreesMobile,
	entreesPalette,
	fonctionLivree,
	fonctionsSuivies,
	navigation,
	rolesLivres,
	type Fonction
} from '#lib/fonctions.ts';

describe('#lib/fonctions', () => {
	it('ne montre que les fonctions livrées', () => {
		const n = navigation('tresorier', new Set<Fonction>(['aide']));
		expect(n.groupes).toEqual([]);
		expect(n.bas.map((e) => e.libelle)).toEqual(['Aide']);
	});

	it('ne montre que les entrées autorisées', () => {
		const toutes = new Set<Fonction>(['reglages', 'journal', 'aide', 'pointage', 'caisses']);
		const lecteur = navigation('lecteur', toutes);
		expect(lecteur.bas.map((e) => e.libelle)).toEqual(['Journal', 'Aide']);
		expect(lecteur.groupes.flatMap((g) => g.entrees).map((e) => e.libelle)).toEqual(['Caisses']);
		const compteur = navigation('compteur', toutes);
		expect(compteur.bas.map((e) => e.libelle)).toEqual(['Aide']);
		expect(compteur.groupes).toEqual([]);
	});

	it('ouvre Pièces et Créances au·à la lecteur·rice, et la Photo à qui saisit', () => {
		const suivi = navigation('lecteur').groupes.find((g) => g.titre === 'Suivi');
		expect(suivi?.entrees.map((e) => e.libelle)).toEqual([
			'Créances et Dettes',
			'Pièces',
			'Immobilisations'
		]);
		expect(entreesMobile('tresorier').map((e) => e.libelle)).toContain('Photo');
		expect(entreesMobile('lecteur').map((e) => e.libelle)).toContain('Pièces');
		expect(entreesMobile('lecteur').map((e) => e.libelle)).not.toContain('Photo');
	});

	it('liste toutes les fonctions de la v1, chacune atteinte par la navigation ou la recherche globale', () => {
		const toutes: Fonction[] = [
			'tableau_controle',
			'operations',
			'banque',
			'pointage',
			'caisses',
			'cheques',
			'creances_dettes',
			'pieces',
			'factures',
			'immobilisations',
			'actions',
			'etats',
			'budget',
			'reglages',
			'journal',
			'aide'
		];
		const presentes = entreesPalette('tresorier').map((e) => e.fonction);
		expect(toutes.filter((f) => !fonctionLivree(f))).toEqual([]);
		expect([...presentes].sort()).toEqual([...toutes].sort());
	});

	it('Immobilisations n’apparaît que si l’association suit des biens', () => {
		const libelles = (avec: boolean) =>
			entreesPalette('tresorier', fonctionsSuivies(avec)).map((e) => e.libelle);
		expect(libelles(true)).toContain('Immobilisations');
		expect(libelles(false)).not.toContain('Immobilisations');
		expect(libelles(true)).toHaveLength(libelles(false).length + 1);
	});

	it('ouvre Banque en lecture, et garde le Pointage à qui saisit', () => {
		const libelles = (role: 'tresorier' | 'lecteur') => entreesPalette(role).map((e) => e.libelle);
		expect(libelles('tresorier')).toEqual(expect.arrayContaining(['Banque', 'Pointage']));
		expect(libelles('lecteur')).toContain('Banque');
		expect(libelles('lecteur')).not.toContain('Pointage');
		const barre = navigation('tresorier').groupes.flatMap((g) => g.entrees);
		expect(barre.map((e) => e.libelle)).not.toContain('Pointage');
	});

	it('expose les fonctions et rôles livrés', () => {
		expect(fonctionLivree('budget')).toBe(true);
		expect(fonctionLivree('journal')).toBe(true);
		expect(rolesLivres()).toEqual(['tresorier', 'lecteur', 'compteur']);
	});
});
