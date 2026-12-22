<script lang="ts">
	import { page } from '$app/state';
	import { Check, ChevronsUpDown } from '@lucide/svelte';
	import {
		capitaliser,
		formaterDateCourte,
		formaterJourMois,
		formaterMois
	} from '#lib/domaine/dates.ts';
	import type { MoisCompte } from '#lib/domaine/etats/compte.ts';
	import {
		centimes,
		formaterMontant,
		formaterMontantSigne,
		lectureMontant
	} from '#lib/domaine/montant.ts';
	import EnTete from '#lib/ui/EnTete.svelte';
	import Menu from '#lib/ui/Menu.svelte';
	import Pastille from '#lib/ui/Pastille.svelte';
	import Tableau from '#lib/ui/Tableau.svelte';
	import { changerUrl, urlAvec } from '#lib/ui/url.ts';

	let { data } = $props();

	const b = $derived(data.banque);
	const exerciceChoisi = $derived.by(() => {
		const e = page.url.searchParams.get('exercice');
		return e ? `?exercice=${encodeURIComponent(e)}` : '';
	});

	const titre = (m: MoisCompte) => capitaliser(formaterMois(m.du));
	const ancre = (m: MoisCompte) => `mois-${m.du.slice(0, 7)}`;
	const libelleFin = (m: MoisCompte) => {
		if (m.prevu) return `Solde prévu au ${formaterJourMois(m.au)}`;
		return m.enCours ? 'Solde à ce jour' : `Solde au ${formaterJourMois(m.au)}`;
	};

	/** Toute la rangée ouvre le panneau. Le focus part du lien : il y revient à la fermeture. */
	function ouvrir(e: MouseEvent, id: number) {
		if ((e.target as HTMLElement).closest('a, button')) return;
		(e.currentTarget as HTMLElement).querySelector<HTMLElement>('a')?.focus();
		changerUrl({ op: String(id) });
	}
</script>

<EnTete
	titre="Banque"
	onglet={b.compte.libelle}
	sousTitre="Les Opérations d’un Compte et son solde, mois par mois, à comparer à votre relevé."
/>

<div class="tete">
	{#if b.comptes.length > 1}
		<Menu nom="{b.compte.libelle}, changer de Compte" classe="choix-compte">
			{#snippet bouton()}
				<span class="t-heading">{b.compte.libelle}</span>
				<ChevronsUpDown size={16} strokeWidth={1.75} aria-hidden="true" />
			{/snippet}
			{#each b.comptes as c (c.id)}
				<a
					href="/banque/{c.id}{exerciceChoisi}"
					aria-current={c.id === b.compte.id ? 'true' : undefined}
				>
					<span class="option">{c.libelle}</span>
					{#if c.id === b.compte.id}<Check size={16} strokeWidth={2} aria-hidden="true" />{/if}
				</a>
			{/each}
		</Menu>
	{:else}
		<p class="t-heading">{b.compte.libelle}</p>
	{/if}

	{#if b.mois.length > 1}
		<nav aria-label="Aller à un mois">
			<ul class="sommaire">
				{#each b.mois as m (m.du)}
					<li><a class="t-label" href="#{ancre(m)}">{titre(m)}</a></li>
				{/each}
			</ul>
		</nav>
	{/if}
</div>

{#each b.mois as m (m.du)}
	<section id={ancre(m)} aria-labelledby="titre-{ancre(m)}">
		<header>
			<h2 class="t-title" id="titre-{ancre(m)}">{titre(m)}</h2>
			<p class="fin">
				<span class="t-label t-muted">{libelleFin(m)}</span>
				<span class="montant-lg">{formaterMontant(m.fin)}</span>
			</p>
		</header>

		{#each m.constats as c (c.date)}
			<p class="constat">
				{#if c.ecart === 0}
					<Pastille etat="pointe" texte="Tombe juste" />
				{:else}
					<Pastille etat="ecart" texte="Écart de {formaterMontant(centimes(Math.abs(c.ecart)))}" />
				{/if}
				<span>
					Relevé au {formaterJourMois(c.date)} : {formaterMontant(c.constate)}{#if c.ecart !== 0}.
						Solde calculé ce jour-là : {formaterMontant(c.calcule)}{/if}.
				</span>
				{#if c.ecart !== 0 && data.peutSaisir && b.compte.actif}<a
						href="/pointage/{b.compte.id}{exerciceChoisi}">Chercher la cause dans le Pointage</a
					>{/if}
			</p>
		{/each}

		{#if m.mouvements.length === 0}
			<p class="t-muted">Aucune Opération.</p>
		{:else}
			<Tableau
				legende="{b.compte.libelle}, {formaterMois(m.du)}, de la plus ancienne à la plus récente"
			>
				<thead>
					<tr>
						<th scope="col" class="col-date">Date</th>
						<th scope="col">Libellé</th>
						<th scope="col" class="col-detail">Natures et Actions</th>
						<th scope="col" class="droite col-montant">Montant</th>
						<th scope="col" class="droite col-montant">Solde</th>
					</tr>
				</thead>
				<tbody>
					<tr class="depart">
						<td class="date t-caption t-muted">{formaterDateCourte(m.du)}</td>
						<td class="principale">Solde de départ</td>
						<td class="vide"></td>
						<td class="vide"></td>
						<td class="montant">{formaterMontant(m.depart)}</td>
					</tr>
					{#each m.mouvements as o (o.coteId)}
						<tr class="cliquable" onclick={(e) => ouvrir(e, o.operationId)}>
							<td class="date t-caption t-muted">{formaterDateCourte(o.date)}</td>
							<td class="principale">
								<a href={urlAvec({ op: String(o.operationId) })} data-sveltekit-reset="false"
									>{o.libelle}</a
								>
							</td>
							<td class="t-caption t-muted">
								{o.detail}{#if o.actions}, {o.actions}{/if}
							</td>
							<td class="montant">
								<span class="visuellement-cache">{lectureMontant(o.montant)}</span>
								<span aria-hidden="true">{formaterMontantSigne(o.montant)}</span>
							</td>
							<td class="solde">
								<span class="seulement-telephone">Solde</span>
								{formaterMontant(o.solde)}
							</td>
						</tr>
					{/each}
				</tbody>
			</Tableau>
		{/if}
	</section>
{/each}

<style>
	.tete {
		display: grid;
		justify-items: start;
		gap: var(--espace-2);
	}

	.tete :global(.choix-compte) {
		margin-left: calc(-1 * var(--espace-2));
	}

	.tete :global(.choix-compte:hover) {
		background: var(--surface-sunken);
	}

	/* Mêmes largeurs d'un mois à l'autre : les colonnes se suivent du regard. */
	.col-date {
		width: 7rem;
	}

	.col-detail {
		width: 32%;
	}

	.col-montant {
		width: 8.5rem;
	}

	@media (min-width: 640px) {
		.tete :global(.choix-compte .t-heading) {
			white-space: nowrap;
		}
	}

	.option {
		flex: 1;
	}

	.sommaire {
		display: flex;
		flex-wrap: wrap;
		gap: 0 var(--espace-4);
	}

	.sommaire a {
		display: inline-flex;
		align-items: center;
		min-height: 32px;
	}

	section {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--espace-2);
		min-width: 0;
		scroll-margin-top: var(--espace-8);
	}

	header,
	.fin,
	.constat {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: var(--espace-1) var(--espace-3);
	}

	header {
		justify-content: space-between;
	}

	.solde {
		font-variant-numeric: tabular-nums lining-nums;
		text-align: right;
		white-space: nowrap;
	}

	.date {
		white-space: nowrap;
	}

	.cliquable {
		cursor: pointer;
	}

	.depart .principale {
		color: var(--ink-muted);
	}

	.principale a {
		color: var(--ink);
		font-weight: var(--typo-body-strong-graisse);
		text-decoration: none;
	}

	.principale a:hover {
		color: var(--primary);
		text-decoration: underline;
	}

	@media (max-width: 639.98px) {
		.tete {
			justify-items: stretch;
		}

		.vide {
			display: none;
		}

		.sommaire a {
			min-height: var(--espace-touch);
		}

		.solde {
			margin-left: auto;
		}
	}
</style>
