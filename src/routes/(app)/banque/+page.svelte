<script lang="ts">
	import { Landmark } from '@lucide/svelte';
	import Bouton from '#lib/ui/Bouton.svelte';
	import EnTete from '#lib/ui/EnTete.svelte';
	import EtatVide from '#lib/ui/EtatVide.svelte';

	let { data } = $props();
</script>

<EnTete titre="Banque" />

<EtatVide
	icone={Landmark}
	titre="Aucun Compte en banque"
	phrase={data.peutSaisir
		? 'Cette page suit les Comptes banque et épargne. Ajoutez-en un dans Réglages, Trésorerie.'
		: 'Cette page suit les Comptes banque et épargne.'}
>
	{#snippet action()}
		{#if data.peutSaisir}<Bouton href="/reglages/comptes">Ouvrir les Comptes</Bouton>{/if}
	{/snippet}
</EtatVide>
