<script lang="ts">
	import { page } from '$app/state';
	import { TEXTES } from '#lib/messages.ts';
	import Bandeau from '#lib/ui/Bandeau.svelte';
	import Onglets from '#lib/ui/Onglets.svelte';
	import ReserveOrdinateur from '#lib/ui/ReserveOrdinateur.svelte';

	let { children, data } = $props();

	/** Rien à y travailler : ces deux sections se lisent et se téléchargent aussi sur téléphone. */
	const consultation = $derived(
		['/reglages/sauvegardes', '/reglages/a-propos'].some((c) => page.url.pathname.startsWith(c))
	);

	const onglets = [
		{ libelle: 'Association', href: '/reglages' },
		{ libelle: 'Trésorerie', href: '/reglages/comptes' },
		{ libelle: 'Plan de comptes', href: '/reglages/natures' },
		{ libelle: 'Actions', href: '/reglages/actions' },
		{ libelle: 'Groupes des états', href: '/reglages/groupes' },
		{ libelle: 'Accès', href: '/reglages/acces' },
		{ libelle: 'Exercices', href: '/reglages/exercices' },
		{ libelle: 'Sauvegardes', href: '/reglages/sauvegardes' },
		{ libelle: 'À propos', href: '/reglages/a-propos' }
	];
</script>

<div class="reglages">
	<aside class="sections">
		<Onglets nom="Sections des Réglages" {onglets} vertical />
	</aside>
	<div class="contenu">
		{#if data.versionObsolete}
			<Bandeau ton="regarder">{TEXTES.version_obsolete}</Bandeau>
		{/if}
		{#if !consultation}<ReserveOrdinateur />{/if}
		{@render children()}
	</div>
</div>

<style>
	.reglages {
		display: grid;
		grid-template-columns: 200px minmax(0, 1fr);
		gap: var(--espace-6);
		align-items: start;
	}

	.sections {
		position: sticky;
		top: var(--espace-page-desktop);
	}

	.contenu {
		display: grid;
		gap: var(--espace-5);
		min-width: 0;
	}

	/* Entre 1024 et 1200 px, la barre latérale serre déjà : les tableaux gardent leur dernière colonne. */
	@media (max-width: 1199.98px) {
		.reglages {
			grid-template-columns: 148px minmax(0, 1fr);
			gap: var(--espace-3);
		}
	}

	@media (max-width: 1023.98px) {
		.reglages {
			grid-template-columns: minmax(0, 1fr);
			gap: var(--espace-4);
		}

		.sections {
			position: static;
		}
	}
</style>
