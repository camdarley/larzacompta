<script lang="ts">
	import { formaterMontant, formaterMontantSigne } from '#lib/domaine/montant.ts';
	import AideTerme from '#lib/ui/AideTerme.svelte';
	import Bandeau from '#lib/ui/Bandeau.svelte';
	import EnTete from '#lib/ui/EnTete.svelte';
	import Exporter from '#lib/ui/etats/Exporter.svelte';
	import TableauDepliable from '#lib/ui/etats/TableauDepliable.svelte';
	import { tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { basculer, lireOuvertes } from '#lib/domaine/etats/arbre.ts';
	import { urlAvec } from '#lib/ui/url.ts';

	let { data } = $props();

	const b = $derived(data.etat);
	const ouvertes = $derived(lireOuvertes(page.url.searchParams.get('ouvert')));
	const urlANumeroter = $derived(
		urlAvec({ ouvert: ouvertes.has('bx') ? [...ouvertes].join(',') : basculer(ouvertes, 'bx') })
	);

	/** La section est en bas d'un long tableau : le focus y mène, et la page suit. */
	async function voirANumeroter(e: MouseEvent) {
		if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
		e.preventDefault();
		await goto(urlANumeroter, { reset: false, replaceState: true });
		await tick();
		document.querySelector<HTMLElement>('tr[data-cle="bx"]')?.focus();
	}
</script>

<EnTete
	titre="Balance des comptes"
	contexte="États"
	sousTitre="Chaque compte du plan comptable, de son ouverture à la fin de l’Exercice."
>
	{#snippet actions()}
		{#if b}<Exporter etat="balance" />{/if}
	{/snippet}
</EnTete>

<p class="aide t-muted">
	La <AideTerme ancre="balance-des-comptes">Balance</AideTerme> sert à la personne qui suit vos comptes.
	L’outil la déduit de vos Opérations : il n’y a rien à saisir. Débit et crédit comprennent les soldes
	d’ouverture, et le solde est leur différence.
</p>

{#each b?.anomalies ?? [] as a (a)}
	<Bandeau ton="erreur" alerte>{a}</Bandeau>
{/each}

{#if b}
	{#if b.aNumeroter > 0}
		<Bandeau ton="regarder">
			{b.aNumeroter === 1 ? '1 élément n’a' : `${b.aNumeroter} éléments n’ont`} pas de numéro. Les totaux
			les comptent.{#if !b.reglable}
				Le·la trésorier·e peut les numéroter dans les Réglages.{/if}
			{#snippet action()}
				<a class="lien-cible" href={urlANumeroter} onclick={voirANumeroter}>Voir « À numéroter »</a>
			{/snippet}
		</Bandeau>
	{/if}
	{#if b.noeuds.length === 0}
		<p class="t-muted">Aucun mouvement ni solde de départ sur cet Exercice.</p>
	{:else}
		<TableauDepliable
			noeuds={b.noeuds}
			legende="Balance des comptes de {data.exercice?.libelle}"
			titres={{ libelle: 'Numéro et libellé', gauche: 'Débit', droite: 'Crédit', solde: 'Solde' }}
		/>
		<dl class="pied">
			<div>
				<dt>Total des débits</dt>
				<dd class="montant">{formaterMontant(b.totaux.debit)}</dd>
			</div>
			<div>
				<dt>Total des crédits</dt>
				<dd class="montant">{formaterMontant(b.totaux.credit)}</dd>
			</div>
			<div>
				<dt>Produits</dt>
				<dd class="montant">{formaterMontant(b.totaux.produits)}</dd>
			</div>
			<div>
				<dt>Charges</dt>
				<dd class="montant">{formaterMontant(b.totaux.charges)}</dd>
			</div>
			<div class="resultat">
				<dt>Résultat de l’Exercice</dt>
				<dd class="montant">{formaterMontantSigne(b.totaux.resultat)}</dd>
			</div>
		</dl>
	{/if}
{/if}

<style>
	.aide {
		max-width: var(--espace-reading-max);
	}

	.pied {
		display: grid;
		gap: var(--espace-1);
		padding: var(--espace-3);
		border-top: 1px solid var(--ink);
	}

	.pied > div {
		display: flex;
		justify-content: space-between;
		gap: var(--espace-3);
	}

	.pied .resultat {
		margin-top: var(--espace-2);
		font-weight: var(--typo-body-strong-graisse);
	}
</style>
