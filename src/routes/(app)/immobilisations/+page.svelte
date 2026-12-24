<script lang="ts">
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { Warehouse } from '@lucide/svelte';
	import { formaterDateCourte } from '#lib/domaine/dates.ts';
	import { formaterMontant } from '#lib/domaine/montant.ts';
	import Bandeau from '#lib/ui/Bandeau.svelte';
	import Bouton from '#lib/ui/Bouton.svelte';
	import Champ from '#lib/ui/Champ.svelte';
	import EnTete from '#lib/ui/EnTete.svelte';
	import { creerEnvoi } from '#lib/ui/envoi.svelte.ts';
	import EtatVide from '#lib/ui/EtatVide.svelte';
	import Panneau from '#lib/ui/Panneau.svelte';
	import Pastille from '#lib/ui/Pastille.svelte';
	import Tableau from '#lib/ui/Tableau.svelte';
	import { changerUrl, urlAvec } from '#lib/ui/url.ts';

	let { data, form } = $props();

	const rangees = $derived(data.suivi?.rangees ?? []);
	const sortis = $derived(data.suivi?.sortis ?? []);
	const subventions = $derived(data.suivi?.subventions ?? []);
	const choisie = $derived(
		subventions.find((s) => String(s.id) === page.url.searchParams.get('subvention'))
	);
	const fermer = () => changerUrl({ subvention: null });
	const envoi = creerEnvoi({ apres: fermer });
	let modifie = $state(false);
	const saisie = $derived((form?.saisie ?? {}) as Record<string, string>);
	const erreurs = $derived(form?.erreur?.champs ?? {});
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

{#if form?.erreur && Object.keys(form.erreur.champs).length === 0}
	<Bandeau ton="erreur" alerte>{form.erreur.message}</Bandeau>
{/if}

<div class="corps">
	{#if rangees.length === 0 && sortis.length === 0}
		<EtatVide
			icone={Warehouse}
			titre="Aucun bien durable"
			phrase="Un bien se crée en saisissant sa Dépense, avec une Nature qui suit des biens durables."
		/>
	{:else if rangees.length > 0}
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
							{#if b.sansAchat}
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

	{#if sortis.length > 0}
		<section aria-labelledby="titre-sortis">
			<h2 id="titre-sortis" class="t-heading">Vendus ou mis au rebut</h2>
			<Tableau legende="Biens sortis dans l’année">
				<thead>
					<tr>
						<th scope="col">Bien</th>
						<th scope="col">Sortie</th>
						<th scope="col" class="droite">Part de l’année</th>
						<th scope="col" class="droite">Valeur restante, en dépense</th>
					</tr>
				</thead>
				<tbody>
					{#each sortis as b (b.id)}
						<tr>
							<td class="principale"><a href={lien(b.id)}>{b.libelle}</a></td>
							<td>
								{b.motif === 'vente' ? 'Vendu' : 'Mis au rebut'} le {formaterDateCourte(b.le)}
							</td>
							<td class="montant">{formaterMontant(b.part)}</td>
							<td class="montant">{formaterMontant(b.restant)}</td>
						</tr>
					{/each}
				</tbody>
			</Tableau>
		</section>
	{/if}

	{#if subventions.length > 0}
		<section aria-labelledby="titre-subventions">
			<h2 id="titre-subventions" class="t-heading">Subventions d’investissement</h2>
			<Tableau legende="Subventions d’investissement">
				<thead>
					<tr>
						<th scope="col">Subvention</th>
						<th scope="col" class="droite">Accordé</th>
						<th scope="col" class="droite">Affecté à un bien</th>
						<th scope="col" class="droite">À affecter</th>
						{#if data.peutSaisir}<th scope="col"><span class="visuellement-cache">Agir</span></th
							>{/if}
					</tr>
				</thead>
				<tbody>
					{#each subventions as s (s.id)}
						<tr>
							<td class="principale">
								{s.libelle}
								{#if s.sansRecette}
									<Pastille etat="a_completer" texte="Sans recette" />
								{:else if s.reste > 0}
									<Pastille etat="a_completer" texte="À affecter" />
								{/if}
							</td>
							<td class="montant">{formaterMontant(s.montant)}</td>
							<td class="montant">{formaterMontant(s.affecte)}</td>
							<td class="montant">{formaterMontant(s.reste)}</td>
							{#if data.peutSaisir}
								<td class="agir">
									{#if s.supprimable}
										<form method="post" action="?/supprimer" use:enhance>
											<input type="hidden" name="id" value={s.id} />
											<Bouton variante="discret" type="submit">
												Supprimer<span class="visuellement-cache"> {s.libelle}</span>
											</Bouton>
										</form>
									{:else}
										<Bouton
											variante="discret"
											href={urlAvec({ subvention: String(s.id) })}
											conserverFocus
										>
											Renommer<span class="visuellement-cache"> {s.libelle}</span>
										</Bouton>
									{/if}
								</td>
							{/if}
						</tr>
					{/each}
				</tbody>
			</Tableau>
			{#if subventions.some((s) => s.reste > 0)}
				<p class="t-caption t-muted">
					Ce qui n’est pas affecté ne compte pas encore dans le résultat. Ouvrez le bien que la
					subvention finance pour l’affecter.
				</p>
			{/if}
		</section>
	{/if}
</div>

{#if data.peutSaisir}
	<Panneau
		ouvert={choisie !== undefined}
		titre="Renommer {choisie?.libelle ?? ''}"
		{fermer}
		bind:modifie
	>
		<form id="form-subvention" method="post" action="?/renommer" use:enhance={envoi.soumettre}>
			<input type="hidden" name="id" value={choisie?.id ?? ''} />
			<Champ
				etiquette="Nom de la subvention"
				name="libelle"
				required
				valeur={saisie.libelle ?? choisie?.libelle ?? ''}
				erreur={erreurs.libelle}
				autocomplete="off"
			/>
		</form>
		{#snippet pied()}
			<Bouton type="submit" form="form-subvention" occupe={envoi.occupe}>Enregistrer</Bouton>
		{/snippet}
	</Panneau>
{/if}

<style>
	.corps,
	section {
		display: grid;
		gap: var(--espace-3);
	}

	.corps {
		gap: var(--espace-5);
		margin-top: var(--espace-4);
	}

	.agir {
		text-align: right;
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
