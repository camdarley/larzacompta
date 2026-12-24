<script lang="ts">
	import { page } from '$app/state';
	import { Warehouse } from '@lucide/svelte';
	import { formaterDateCourte } from '#lib/domaine/dates.ts';
	import { formaterMontant } from '#lib/domaine/montant.ts';
	import EnTete from '#lib/ui/EnTete.svelte';
	import EtatVide from '#lib/ui/EtatVide.svelte';
	import Pastille from '#lib/ui/Pastille.svelte';
	import Tableau from '#lib/ui/Tableau.svelte';

	let { data } = $props();

	const rangees = $derived(data.suivi?.rangees ?? []);
	const lien = (id: number) => {
		const choisi = page.url.searchParams.get('exercice');
		return `/immobilisations/${id}${choisi ? `?exercice=${encodeURIComponent(choisi)}` : ''}`;
	};
</script>

<EnTete
	titre="Immobilisations"
	sousTitre="Les biens durables à la fin de {data.exercice
		?.libelle}. Chaque année compte sa part du coût, calculée par l’outil."
	aide={{ ancre: 'bien', texte: 'Qu’est-ce qu’un bien durable ?' }}
/>

<div class="corps">
	{#if rangees.length === 0}
		<EtatVide
			icone={Warehouse}
			titre="Aucun bien durable"
			phrase="Un bien se crée en saisissant sa Dépense, avec une Nature qui suit des biens durables."
		/>
	{:else}
		<Tableau legende="Biens durables">
			<thead>
				<tr>
					<th scope="col">Bien</th>
					<th scope="col">Mise en service</th>
					<th scope="col">Durée</th>
					<th scope="col" class="droite">Coût</th>
					<th scope="col" class="droite">Part de l’année</th>
					<th scope="col" class="droite">Déjà amorti</th>
					<th scope="col" class="droite">Reste</th>
				</tr>
			</thead>
			<tbody>
				{#each rangees as b (b.id)}
					<tr>
						<td class="principale">
							<a href={lien(b.id)}>{b.libelle}</a>
							<span class="t-caption t-muted">{b.action ?? 'Sans Action'}</span>
						</td>
						<td>
							{#if b.sortieLe}
								<span class="t-caption">Sorti le {formaterDateCourte(b.sortieLe)}</span>
							{:else if b.sansAchat}
								<Pastille etat="a_completer" texte="Sans facture" />
							{:else if b.miseEnService}
								{formaterDateCourte(b.miseEnService)}
							{:else}
								<Pastille etat="a_completer" texte="À indiquer" />
							{/if}
						</td>
						<td>{b.dureeAnnees} {b.dureeAnnees === 1 ? 'an' : 'ans'}</td>
						<td class="montant">{formaterMontant(b.cout)}</td>
						<td class="montant">{formaterMontant(b.part)}</td>
						<td class="montant">{formaterMontant(b.amorti)}</td>
						<td class="montant">{formaterMontant(b.reste)}</td>
					</tr>
				{/each}
			</tbody>
			{#if data.suivi && rangees.length > 1}
				<tfoot>
					<tr>
						<th scope="row" colspan="3">Total</th>
						<td class="montant">{formaterMontant(data.suivi.totaux.cout)}</td>
						<td class="montant">{formaterMontant(data.suivi.totaux.part)}</td>
						<td class="montant">{formaterMontant(data.suivi.totaux.amorti)}</td>
						<td class="montant">{formaterMontant(data.suivi.totaux.reste)}</td>
					</tr>
				</tfoot>
			{/if}
		</Tableau>
	{/if}
</div>

<style>
	.corps {
		margin-top: var(--espace-4);
	}

	.principale .t-caption {
		display: block;
	}

	tfoot td,
	tfoot th {
		border-top: 1px solid var(--border);
		font-weight: var(--typo-label-graisse);
	}
</style>
