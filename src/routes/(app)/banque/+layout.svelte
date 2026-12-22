<script lang="ts">
	import { poserOngletsBanque } from '#lib/ui/banque/onglets.ts';

	let { children } = $props();

	poserOngletsBanque();
</script>

<div class="banque">
	{@render children()}
</div>

<style>
	.banque {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--espace-5);
		min-width: 0;
	}
</style>
