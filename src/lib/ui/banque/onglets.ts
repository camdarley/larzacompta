import { page } from '$app/state';
import { setContext } from 'svelte';
import { CLE_ONGLETS, type OngletsDePage } from '#lib/ui/Onglets.svelte';

/**
 * Onglets de Banque, communs à `/banque` et `/pointage` : le Compte et l'Exercice regardés suivent.
 * Sans droit de saisie, l'onglet Pointage n'existe pas, et `EnTete` ne montre pas de rangée.
 */
export function poserOngletsBanque() {
	setContext<OngletsDePage>(CLE_ONGLETS, () => {
		const choisi = page.url.searchParams.get('exercice');
		const q = choisi ? `?exercice=${encodeURIComponent(choisi)}` : '';
		const compte = page.params.compte ? `/${page.params.compte}` : '';
		// Un Compte désactivé ne se pointe plus : l'onglet mène au premier qui se pointe.
		const pointable = page.data.banque?.compte.actif === false ? '' : compte;
		return {
			nom: 'Banque',
			onglets: [
				{ libelle: 'Opérations', href: `/banque${compte}${q}` },
				...(page.data.peutSaisir
					? [
							{
								libelle: 'Pointage',
								href: `/pointage${pointable}${q}`,
								// Le même nombre que l'entrée Banque : il dit où ce travail se trouve.
								compteur: page.data.compteurs?.banque || undefined
							}
						]
					: [])
			]
		};
	});
}
