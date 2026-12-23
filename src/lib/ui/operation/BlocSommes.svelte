<script lang="ts">
	import { Plus, X } from '@lucide/svelte';
	import { tick } from 'svelte';
	import type { SommeASolder } from '#lib/domaine/creances/index.ts';
	import { formaterMontant } from '#lib/domaine/montant.ts';
	import Bouton from '#lib/ui/Bouton.svelte';
	import ChampMontant from '#lib/ui/ChampMontant.svelte';
	import SelecteurRecherche, { type OptionRecherche } from '#lib/ui/SelecteurRecherche.svelte';
	import type { Saisie } from './saisie.svelte.ts';

	type Props = {
		saisie: Saisie;
		/** Sommes ouvertes : une même Opération peut en solder plusieurs. */
		sommes: readonly SommeASolder[];
		erreurs: Record<string, string>;
		/** Depuis le relevé : le montant est celui de la banque, une autre somme le partage. */
		montantFixe?: boolean;
		/** Ouvert depuis une somme : elle est l'objet de la saisie, et y reste. */
		depart?: boolean;
	};

	let { saisie, sommes, erreurs, montantFixe = false, depart = false }: Props = $props();

	const sens = $derived(
		saisie.sommes[0]?.somme.sens ?? (saisie.choix === 'recette' ? 'creance' : 'dette')
	);
	const restantes = $derived(
		sommes.filter((s) => s.sens === sens && !saisie.sommes.some((p) => p.somme.id === s.id))
	);
	const options = $derived(
		restantes.map((s): OptionRecherche => ({
			id: s.id,
			libelle: `${s.tiers}, ${s.motif}`,
			detail: formaterMontant(s.reste)
		}))
	);
	const titre = $derived(sens === 'creance' ? 'À recevoir' : 'À payer');
	const vide = $derived(saisie.sommes.length === 0);
	const nee = $derived(saisie.sommes.some((p) => p.somme.nee));
	/** Seule et sans Ligne à côté, la part est le montant de l'Opération : un seul champ suffit. */
	const partVisible = $derived(
		saisie.sommes.length > 1 || (nee ? saisie.lignes.length > 0 : !saisie.partSuitLeTotal)
	);
	const origine = $derived(saisie.sommes.find((p) => p.somme.exerciceOrigine)?.somme);

	let ajout = $state(false);
	let choisie = $state<number | null>(null);

	function ajouter(id: number | null) {
		const s = restantes.find((x) => x.id === id);
		if (s) saisie.ajouterSomme(s, montantFixe);
		choisie = null;
		fermer();
	}

	let section = $state<HTMLElement>();
	/** La rangée ou le sélecteur vient de partir : le focus revient au bouton d'ajout. */
	function fermer() {
		ajout = false;
		tick().then(() => section?.querySelector<HTMLElement>('.ajouter button')?.focus());
	}

	function retirer(id: number) {
		saisie.retirerSomme(id);
		fermer();
	}
</script>

{#if !vide || ajout || restantes.length > 0}
	<section bind:this={section} class="sommes" class:nue={vide} aria-label="Sommes réglées">
		{#if !vide}
			<h3 class="t-heading">Cette Opération règle</h3>
			<ul>
				{#each saisie.sommes as p, i (p.somme.id)}
					<li>
						<div class="somme">
							<p>{p.somme.tiers}, {p.somme.motif}</p>
							<p class="t-caption t-muted">{titre}, reste {formaterMontant(p.somme.reste)}</p>
						</div>
						{#if partVisible}
							<div class="part">
								<ChampMontant
									etiquette="Part de {p.somme.tiers}"
									id="part-{p.somme.id}"
									name="part-{i}"
									masquerEtiquette
									bind:valeur={p.montant}
									erreur={erreurs[`parts.${i}`]}
								/>
							</div>
						{/if}
						{#if !depart || saisie.sommes.length > 1}
							<button
								class="retirer"
								type="button"
								aria-label="Ne plus régler {p.somme.tiers}"
								onclick={() => retirer(p.somme.id)}
							>
								<X size={20} strokeWidth={1.75} aria-hidden="true" />
							</button>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
		{#if nee}
			<p class="t-caption t-muted">
				Déjà comptée à sa date : son règlement ne demande ni Nature, ni Action.
			</p>
		{/if}
		{#if ajout}
			<SelecteurRecherche
				etiquette={vide ? 'Somme à régler' : 'Autre somme à régler'}
				id="op-autre-somme"
				{options}
				bind:valeur={choisie}
				listerAOuverture
				onchange={ajouter}
			/>
			<div>
				<Bouton variante="discret" onclick={fermer}>Ne pas en ajouter</Bouton>
			</div>
		{:else if restantes.length > 0}
			<div class="ajouter">
				<Bouton variante="discret" onclick={() => (ajout = true)}>
					<Plus size={20} strokeWidth={1.75} aria-hidden="true" />
					{vide ? 'Régler une somme' : 'Régler une autre somme'}
				</Bouton>
			</div>
		{/if}
		{#if origine}
			<p class="t-caption t-muted">
				Cette somme date de {origine.exerciceOrigine} : sa Ligne s’y rattache, elle ne compte pas dans
				le résultat de l’Exercice en cours.
			</p>
		{/if}
	</section>
{/if}

<style>
	.sommes {
		display: grid;
		gap: var(--espace-2);
		margin-bottom: var(--espace-4);
		padding: var(--espace-3);
		border-radius: var(--rayon-md);
		background: var(--surface-sunken);
	}

	.nue {
		margin-bottom: 0;
		padding: 0;
		background: transparent;
	}

	li {
		display: flex;
		align-items: center;
		gap: var(--espace-2);
		padding: var(--espace-1) 0;
	}

	li + li {
		border-top: 1px solid var(--border);
	}

	.somme {
		flex: 1;
		min-width: 0;
	}

	.part {
		flex: 0 0 9rem;
	}

	.retirer {
		display: inline-grid;
		place-items: center;
		flex: none;
		width: var(--espace-row);
		height: var(--espace-row);
		border: 0;
		border-radius: var(--rayon-md);
		background: transparent;
		color: var(--ink-muted);
		cursor: pointer;
	}

	.retirer:hover {
		color: var(--ink);
	}
</style>
