<script lang="ts">
	import { page } from '$app/state';
	import { setContext } from 'svelte';
	import { CLE_ONGLETS, type OngletsDePage } from '#lib/ui/Onglets.svelte';

	let { children } = $props();

	const onglets = $derived.by(() => {
		const choisi = page.url.searchParams.get('exercice');
		const q = choisi ? `?exercice=${encodeURIComponent(choisi)}` : '';
		return [
			{ libelle: 'Compte de résultat', href: `/etats${q}` },
			{ libelle: 'État de trésorerie', href: `/etats/tresorerie${q}` },
			{ libelle: 'Document d’AG', href: `/etats/document-ag${q}` },
			{ libelle: 'Balance', href: `/etats/balance${q}` }
		];
	});
	setContext<OngletsDePage>(CLE_ONGLETS, () => ({ nom: 'États', onglets }));
</script>

<div class="etats">
	{@render children()}
</div>

<style>
	.etats {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--espace-5);
		min-width: 0;
	}
</style>
