import { describe, expect, it } from 'vitest';
import { NATURES_SYSTEME, NATURES_TYPE } from '#lib/domaine/liste-type.ts';
import {
	controlerNumero,
	decrireNumeros,
	lireNumero,
	numeroDe,
	numerosProposes,
	proposerNumeroCompte,
	proposerNumeros,
	sensManquant
} from '#lib/domaine/numeros.ts';

const lu = (t: string) => {
	const r = lireNumero(t);
	return r.ok ? r.valeur : r.erreur.code;
};
const pour = (libelle: string, neutre = false) => {
	const n = proposerNumeros({ libelle, neutre });
	return [n.depense, n.recette];
};

describe('N1 : lire un numéro', () => {
	it('retire tirets et espaces', () => {
		expect(lu('512-1')).toBe('5121');
		expect(lu(' 60 63 ')).toBe('6063');
		expect(lu('512\u00a01')).toBe('5121');
		expect(lu('512–1')).toBe('5121');
	});

	it('vide veut dire sans numéro', () => {
		expect(lu('')).toBeNull();
		expect(lu('  ')).toBeNull();
	});

	it('refuse ce qui n’a pas 2 à 8 chiffres, ou ne commence pas par 1 à 7', () => {
		for (const t of ['6', '612345678', '816', '016', '61a', '6.16', '-', '٦١٦'])
			expect(lu(t), t).toBe('numero_invalide');
		expect(lu('61')).toBe('61');
		expect(lu('61234567')).toBe('61234567');
	});

	it('garde chaque numéro dans la classe de ce qu’il compte', () => {
		expect(controlerNumero('616', 'resultat', 'n').ok).toBe(true);
		expect(controlerNumero('707', 'resultat', 'n').ok).toBe(true);
		expect(controlerNumero(null, 'resultat', 'n').ok).toBe(true);
		expect(controlerNumero('467', 'neutre', 'n').ok).toBe(true);
		expect(controlerNumero('5121', 'compte', 'n').ok).toBe(true);
		const r = controlerNumero('512', 'resultat', 'numeroDepense');
		expect(r).toEqual({
			ok: false,
			erreur: {
				code: 'numero_hors_classe',
				details: { champ: 'numeroDepense', classes: '6 ou 7' }
			}
		});
		expect(controlerNumero('616', 'neutre', 'n').ok).toBe(false);
		expect(controlerNumero('401', 'compte', 'n').ok).toBe(false);
	});
});

describe('proposer un numéro', () => {
	it.each([
		['Achats de marchandises', '607', null],
		['Assurance', '616', null],
		['Billetterie', null, '706'],
		['Buvette', '607', '707'],
		['Communication', '623', null],
		['Cotisations', null, '756'],
		['Dons', null, '7541'],
		['Frais bancaires', '627', null],
		['Fournitures', '6064', null],
		['Intérêts', null, '768'],
		['Location', '613', null],
		['Location de salle ou de matériel', null, '7083'],
		['Petit équipement', '6063', null],
		['Prestations', null, '706'],
		['Subvention', null, '741'],
		['Transport', '624', null],
		['Ventes', null, '707']
	])('%s, comme au schéma', (libelle, depense, recette) => {
		expect(pour(libelle)).toEqual([depense, recette]);
	});

	it('couvre toute la liste type', () => {
		for (const n of NATURES_TYPE) expect(pour(n.libelle), n.libelle).not.toEqual([null, null]);
	});

	it('reconnaît un libellé proche, sans accent ni casse, au mot entier', () => {
		expect(pour('ASSURANCES du local')).toEqual(['616', null]);
		expect(pour('Vente de gâteaux')).toEqual([null, '707']);
		expect(pour('Interets du livret')).toEqual([null, '768']);
		expect(pour('Location de salle')).toEqual(['613', '7083']);
		expect(pour('Location de la salle')).toEqual(['613', '7083']);
		expect(pour('Locations reçues')).toEqual([null, '7083']);
		expect(pour('Frais de banque')).toEqual(['627', null]);
		expect(pour('Donjon')).toEqual([null, null]);
		expect(pour('Éventail')).toEqual([null, null]);
	});

	it('ne devine pas ce que le schéma réserve aux biens et aux emprunts', () => {
		expect(pour('Subvention d’investissement')).toEqual([null, null]);
		expect(pour('Emprunt du four')).toEqual([null, null]);
		expect(pour('Intérêts d’emprunt')).toEqual(['661', null]);
		expect(pour('Intérêts de l’emprunt')).toEqual(['661', null]);
		// Donné ou reversé : la proposition dirait le contraire.
		for (const l of ['Dons aux associations', 'Reversement de subvention', 'Subvention versée'])
			expect(pour(l), l).toEqual([null, null]);
	});

	it('range une somme neutre chez les autres tiers, quel que soit son nom', () => {
		expect(pour('Caution', true)).toEqual(['467', '467']);
		expect(pour('Assurance', true)).toEqual(['467', '467']);
	});

	it('propose un numéro par type de Compte', () => {
		expect(proposerNumeroCompte('banque')).toBe('512');
		expect(proposerNumeroCompte('epargne')).toBe('5121');
		expect(proposerNumeroCompte('caisse')).toBe('53');
		expect(proposerNumeroCompte('cheques_a_remettre')).toBe('5112');
	});

	it('chaque proposition passe le contrôle de sa classe', () => {
		for (const n of NATURES_TYPE) {
			const p = proposerNumeros({ libelle: n.libelle, neutre: false });
			for (const x of [p.depense, p.recette])
				expect(controlerNumero(x, 'resultat', 'n').ok).toBe(true);
		}
		for (const n of NATURES_SYSTEME)
			for (const x of [n.numeroDepense, n.numeroRecette])
				expect(controlerNumero(x, n.neutre ? 'neutre' : 'resultat', 'n').ok).toBe(true);
	});
});

describe('ce qui attend une confirmation', () => {
	const nature = (id: number, libelle: string, x: object = {}) => ({
		id,
		libelle,
		neutre: false,
		codeSysteme: null,
		actif: true,
		numeroDepense: null,
		numeroRecette: null,
		...x
	});

	it('liste Natures et Comptes sans aucun numéro, jamais ceux que l’association a choisis', () => {
		const p = numerosProposes(
			[
				nature(1, 'Assurance'),
				nature(2, 'Buvette', { numeroDepense: '6071' }),
				nature(3, 'Spectacle'),
				nature(5, 'Transport', { actif: false }),
				nature(4, 'Écart de caisse', { codeSysteme: 'ecart_caisse' })
			],
			[
				{ id: 1, libelle: 'CCP', type: 'banque' as const, actif: true, numero: null },
				{ id: 2, libelle: 'Livret', type: 'epargne' as const, actif: true, numero: '517' }
			]
		);
		expect(p).toEqual([
			{ type: 'nature', id: 1, libelle: 'Assurance', numeros: { depense: '616', recette: null } },
			{ type: 'compte', id: 1, libelle: 'CCP', numero: '512' }
		]);
	});

	it('signale le sens que l’outil sait numéroter et qui manque', () => {
		expect(sensManquant(nature(1, 'Buvette', { numeroDepense: '6071' }))).toBe('recettes');
		expect(sensManquant(nature(1, 'Buvette', { numeroRecette: '707' }))).toBe('dépenses');
		expect(sensManquant(nature(1, 'Assurance', { numeroDepense: '616' }))).toBeNull();
		expect(sensManquant(nature(1, 'Buvette'))).toBeNull();
	});

	it('dit à quel sens va chaque numéro', () => {
		expect(decrireNumeros({ depense: '607', recette: '707' })).toBe('dépenses 607, recettes 707');
		expect(decrireNumeros({ depense: '616', recette: null })).toBe('dépenses 616');
		expect(decrireNumeros({ depense: null, recette: '741' })).toBe('recettes 741');
		expect(decrireNumeros({ depense: '467', recette: '467' })).toBe('467');
		expect(decrireNumeros({ depense: null, recette: null })).toBe('');
	});
});

describe('numéro d’une Ligne', () => {
	it('suit la colonne, sans emprunter celui de l’autre sens', () => {
		const n = { neutre: false, numeroDepense: '607', numeroRecette: null };
		expect(numeroDe(n, 'depense')).toBe('607');
		expect(numeroDe(n, 'recette')).toBeNull();
	});

	it('d’une somme neutre, l’un vaut pour l’autre', () => {
		expect(numeroDe({ neutre: true, numeroDepense: '467' }, 'recette')).toBe('467');
	});

	it('écarte un numéro d’une autre classe', () => {
		expect(numeroDe({ neutre: true, numeroDepense: '616' }, 'depense')).toBeNull();
	});
});
