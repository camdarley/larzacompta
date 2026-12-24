<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { Plus, Tags } from '@lucide/svelte';
	import { tick } from 'svelte';
	import {
		controlerNumero,
		decrireNumeros,
		proposerNumeros,
		sensManquant,
		signature
	} from '#lib/domaine/numeros.ts';
	import type { RoleNature } from '#lib/domaine/parametrage.ts';
	import Bandeau from '#lib/ui/Bandeau.svelte';
	import Bouton from '#lib/ui/Bouton.svelte';
	import CaseACocher from '#lib/ui/CaseACocher.svelte';
	import Champ from '#lib/ui/Champ.svelte';
	import ChampListe from '#lib/ui/ChampListe.svelte';
	import Dialogue from '#lib/ui/Dialogue.svelte';
	import EnTete from '#lib/ui/EnTete.svelte';
	import { creerEnvoi } from '#lib/ui/envoi.svelte.ts';
	import EtatVide from '#lib/ui/EtatVide.svelte';
	import Panneau from '#lib/ui/Panneau.svelte';
	import Pastille from '#lib/ui/Pastille.svelte';
	import Tableau from '#lib/ui/Tableau.svelte';
	import { changerUrl, urlAvec } from '#lib/ui/url.ts';

	let { data, form } = $props();

	const parametre = $derived(page.url.searchParams.get('nature'));
	const nouveau = $derived(parametre === 'nouvelle');
	const nature = $derived(data.natures.find((n) => String(n.id) === parametre) ?? null);
	const fermer = () => changerUrl({ nature: null });
	const envoi = creerEnvoi({ apres: fermer });
	const envoiEtat = creerEnvoi({ apres: fermer });

	const listePropositions = $derived(page.url.searchParams.get('numeros') === 'proposes');
	const fermerPropositions = () => changerUrl({ numeros: null });
	let propositions = $state<HTMLElement | null>(null);
	/** La rangée confirmée disparaît : le focus passe à celle qui prend sa place. */
	let rangConfirme = 0;
	const envoiNumero = creerEnvoi({
		async apres() {
			await tick();
			const suivants = propositions?.querySelectorAll<HTMLElement>('li button') ?? [];
			(suivants[Math.min(rangConfirme, suivants.length - 1)] ?? propositions)?.focus();
		}
	});
	const envoiNumeros = creerEnvoi({ apres: fermerPropositions, surRefus: invalidateAll });
	const propose = (id: number) =>
		data.proposes.find((p) => p.type === 'nature' && p.id === id) ?? null;
	const numerosDe = (n: { numeroDepense?: string | null; numeroRecette?: string | null }) => ({
		depense: n.numeroDepense ?? null,
		recette: n.numeroRecette ?? null
	});
	const texteDe = (p: (typeof data.proposes)[number]) =>
		p.type === 'nature' ? decrireNumeros(p.numeros) : p.numero;

	let confirmerSuppression = $state(false);

	const saisie = $derived((form?.saisie ?? {}) as Record<string, string>);
	const erreurs = $derived(form?.erreur?.champs ?? {});
	const groupes = $derived(data.groupes.map((g) => ({ valeur: String(g.id), libelle: g.libelle })));
	const nomGroupe = (id: number) => data.groupes.find((g) => g.id === id)?.libelle ?? '—';

	// Le panneau suit la frappe : le nom change, la proposition aussi. Rien ne se remplit seul.
	// `parametre` y est lu : une saisie abandonnée ne revient pas à la réouverture.
	const depart = $derived({
		parametre,
		libelle: saisie.libelle ?? nature?.libelle ?? '',
		neutre: nature?.neutre ?? false,
		role: saisie.role ?? nature?.role ?? '',
		depense: saisie.numeroDepense ?? nature?.numeroDepense ?? '',
		recette: saisie.numeroRecette ?? nature?.numeroRecette ?? ''
	});
	let libelle = $derived(depart.libelle);
	let role = $derived(depart.role);
	const AIDES_ROLE: Record<string, string> = {
		immobilisation: 'Le coût d’un bien se répartit sur ses années d’usage.',
		subvention_investissement:
			'Reçue pour acheter un bien durable, elle compte au même rythme que lui.',
		emprunt:
			'Une Nature par emprunt : la somme reçue et le capital remboursé restent hors du résultat.'
	};
	let coche = $derived(depart.neutre);
	const neutre = $derived(coche || role !== '');
	let numeroDepense = $derived(depart.depense);
	let numeroRecette = $derived(depart.recette);
	let modifie = $state(false);
	const usage = $derived(neutre ? 'neutre' : 'resultat');
	/** Vide, d'une classe que la case « neutre » vient d'exclure, ou d'une somme neutre sans rôle. */
	const aRevoir = $derived(
		[numeroDepense, numeroRecette].every(
			(n) =>
				n.trim() === '' ||
				(role !== '' && n.trim() === '467') ||
				!controlerNumero(n.trim(), usage, '').ok
		)
	);
	const suggestion = $derived(
		proposerNumeros({ libelle, neutre, role: role === '' ? null : (role as RoleNature) })
	);
	const texteSuggestion = $derived(aRevoir ? decrireNumeros(suggestion) : '');

	function reprendreSuggestion() {
		numeroDepense = suggestion.depense ?? '';
		numeroRecette = suggestion.recette ?? '';
		modifie = true;
	}
</script>

<EnTete
	titre="Plan de comptes"
	aide={{ ancre: 'nature', texte: 'Qu’est-ce qu’une Nature ?' }}
	contexte="Réglages"
	sousTitre="La catégorie de chaque recette ou dépense. Une Nature n’a pas de sens : la même peut servir aux deux."
>
	{#snippet actions()}
		<span class="seulement-ordinateur">
			<Bouton href={urlAvec({ nature: 'nouvelle' })} conserverFocus>
				<Plus size={20} strokeWidth={1.75} aria-hidden="true" />
				Créer une Nature
			</Bouton>
		</span>
	{/snippet}
</EnTete>

{#if form?.erreur && Object.keys(form.erreur.champs).length === 0}
	<Bandeau ton="erreur" alerte>{form.erreur.message}</Bandeau>
{/if}

{#if data.proposes.length > 0}
	<Bandeau>
		L’outil propose un numéro du plan comptable pour {data.proposes.length === 1
			? '1 élément'
			: `${data.proposes.length} éléments`}, d’après leur nom ou leur type. Rien n’est enregistré
		sans vous.
		{#snippet action()}
			<Bouton variante="secondaire" href={urlAvec({ numeros: 'proposes' })} conserverFocus>
				Voir les propositions
			</Bouton>
		{/snippet}
	</Bandeau>
{/if}

{#if data.natures.length === 0}
	<EtatVide
		icone={Tags}
		titre="Pas encore de Nature"
		phrase={data.groupes.length === 0
			? 'Décrivez d’abord votre association : l’assistant vous propose ensuite des Natures.'
			: 'Créez-en une ici, ou au fil de la saisie d’une Opération.'}
	/>
{:else}
	<Tableau legende="Natures">
		<thead>
			<tr>
				<th scope="col">Nature</th>
				<th scope="col">Numéro</th>
				<th scope="col">Groupe</th>
				<th scope="col">État</th>
			</tr>
		</thead>
		<tbody>
			{#each data.natures as n (n.id)}
				<tr>
					<td class="principale">
						<a href={urlAvec({ nature: String(n.id) })} data-sveltekit-reset="false">{n.libelle}</a>
					</td>
					<td>
						{#if n.numeroDepense || n.numeroRecette}
							{@const manque = sensManquant(n)}
							{decrireNumeros(numerosDe(n))}
							{#if manque}<Pastille etat="a_completer" texte="Sans numéro en {manque}" />{/if}
						{:else}
							{@const p = propose(n.id)}
							<Pastille etat="a_completer" texte="À numéroter" />
							{#if p}<span class="t-caption t-muted">Proposé : {texteDe(p)}</span>{/if}
						{/if}
					</td>
					<td>{nomGroupe(n.groupeId)}</td>
					<td class="t-caption t-muted">
						{#if n.role === 'immobilisation'}Biens durables{:else if n.role === 'subvention_investissement'}Subventions
							d’investissement{:else if n.role === 'emprunt'}Emprunt{:else if n.neutre}Hors résultat{/if}
						{#if !n.actif}Désactivée{/if}
					</td>
				</tr>
			{/each}
		</tbody>
	</Tableau>
{/if}

<Panneau
	ouvert={nouveau || nature !== null}
	titre={nouveau ? 'Nouvelle Nature' : (nature?.libelle ?? '')}
	{fermer}
	bind:modifie
>
	{#key parametre}
		<form
			id="form-nature"
			method="post"
			action={nouveau ? '?/creer' : '?/modifier'}
			class="pile"
			use:enhance={envoi.soumettre}
		>
			{#if nature}<input type="hidden" name="id" value={nature.id} />{/if}
			<Champ
				etiquette="Nom de la Nature"
				name="libelle"
				required
				bind:valeur={libelle}
				erreur={erreurs.libelle}
			/>
			<ChampListe
				etiquette="Groupe"
				name="groupeId"
				options={groupes}
				valeur={saisie.groupeId ?? String(nature?.groupeId ?? groupes[0]?.valeur ?? '')}
				erreur={erreurs.groupeId}
			/>
			<ChampListe
				etiquette="Ce que suit cette Nature"
				name="role"
				options={[
					{ valeur: '', libelle: 'Des recettes ou des dépenses' },
					{ valeur: 'immobilisation', libelle: 'Des biens durables' },
					{ valeur: 'subvention_investissement', libelle: 'Des subventions d’investissement' },
					{ valeur: 'emprunt', libelle: 'Un emprunt' }
				]}
				bind:valeur={role}
				erreur={erreurs.role}
				aide={AIDES_ROLE[role]}
			/>
			{#if role === ''}
				<CaseACocher
					name="neutre"
					bind:coche
					aide="Reçu puis rendu, par exemple : la somme reste hors du résultat."
				>
					Somme neutre
				</CaseACocher>
			{/if}
			<fieldset class="numeros">
				<legend class="t-label">Plan comptable</legend>
				<div class="paire">
					<Champ
						etiquette="Numéro en dépense"
						name="numeroDepense"
						inputmode="numeric"
						autocomplete="off"
						bind:valeur={numeroDepense}
						erreur={erreurs.numeroDepense}
					/>
					<Champ
						etiquette="Numéro en recette"
						name="numeroRecette"
						inputmode="numeric"
						autocomplete="off"
						bind:valeur={numeroRecette}
						erreur={erreurs.numeroRecette}
					/>
				</div>
				{#if texteSuggestion}
					<p class="suggestion">
						<Pastille etat="suggestion" />
						<span>{texteSuggestion}</span>
						<Bouton variante="discret" onclick={reprendreSuggestion}>Reprendre</Bouton>
					</p>
				{/if}
				<p class="t-caption t-muted">
					Facultatif : il sert à la personne qui suit vos comptes, et n’apparaît pas à la saisie.
				</p>
			</fieldset>
		</form>
	{/key}
	{#if nature}
		<div class="zone-etat">
			<div class="boutons">
				<form method="post" action="?/activer" use:enhance={envoiEtat.soumettre}>
					<input type="hidden" name="id" value={nature.id} />
					<input type="hidden" name="actif" value={nature.actif ? '0' : '1'} />
					<Bouton variante="secondaire" type="submit" occupe={envoiEtat.occupe}>
						{nature.actif ? 'Désactiver' : 'Réactiver'}
					</Bouton>
				</form>
				{#if !nature.utilisee}
					<Bouton variante="discret" onclick={() => (confirmerSuppression = true)}>Supprimer</Bouton
					>
				{/if}
			</div>
			{#if nature.utilisee}
				<p class="t-caption t-muted">
					Cette Nature est utilisée : elle se désactive, mais ne se supprime pas.
				</p>
			{/if}
		</div>
	{/if}
	{#snippet pied()}
		<Bouton type="submit" form="form-nature" occupe={envoi.occupe}>Enregistrer</Bouton>
	{/snippet}
</Panneau>

<Panneau
	ouvert={listePropositions}
	titre="Numéros proposés"
	fermer={fermerPropositions}
	sansConfirmation
	lecture
>
	{#if form?.erreur}<Bandeau ton="erreur" alerte>{form.erreur.message}</Bandeau>{/if}
	{#if data.proposes.length === 0}
		<p bind:this={propositions} tabindex="-1">Il ne reste rien à confirmer.</p>
	{:else}
		<p>Confirmez ce qui vous convient. Un numéro se change ensuite dans la fiche.</p>
		<ul class="propositions" bind:this={propositions} tabindex="-1">
			{#each data.proposes as p, i (`${p.type}-${p.id}`)}
				<li>
					<span class="nom">
						{p.libelle}
						<span class="t-caption t-muted">
							{p.type === 'compte' ? 'Compte, ' : ''}{texteDe(p)}
						</span>
					</span>
					<form method="post" action="?/confirmer" use:enhance={envoiNumero.soumettre}>
						<input type="hidden" name="propositions" value={signature(p)} />
						<Bouton
							variante="discret"
							type="submit"
							occupe={envoiNumero.occupe}
							onclick={() => (rangConfirme = i)}
							aria-label="Confirmer {p.libelle}">Confirmer</Bouton
						>
					</form>
				</li>
			{/each}
		</ul>
	{/if}
	{#snippet pied()}
		{#if data.proposes.length > 0}
			<form method="post" action="?/confirmer" use:enhance={envoiNumeros.soumettre}>
				<input type="hidden" name="propositions" value={data.proposes.map(signature).join(',')} />
				<Bouton type="submit" occupe={envoiNumeros.occupe}>Tout confirmer</Bouton>
			</form>
		{/if}
	{/snippet}
</Panneau>

<Dialogue
	ouvert={confirmerSuppression}
	titre="Supprimer {nature?.libelle} ?"
	libelleAction="Supprimer"
	danger
	confirmer={() => {}}
	revenir={() => (confirmerSuppression = false)}
>
	Cette Nature n’a jamais servi : elle disparaît de la liste.
	{#snippet actionPerso()}
		<form
			method="post"
			action="?/supprimer"
			use:enhance={() =>
				async ({ update, result }) => {
					await update({ reset: false, navigate: false });
					confirmerSuppression = false;
					if (result.type === 'success') fermer();
				}}
		>
			<input type="hidden" name="id" value={nature?.id} />
			<Bouton type="submit" variante="danger">Supprimer</Bouton>
		</form>
	{/snippet}
</Dialogue>

<style>
	.pile {
		display: grid;
		gap: var(--espace-4);
	}

	.numeros {
		display: grid;
		gap: var(--espace-2);
		margin: 0;
		padding: 0;
		border: 0;
	}

	.numeros legend {
		padding: 0;
		margin-bottom: var(--espace-2);
	}

	.paire {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
		gap: var(--espace-3);
		align-items: start;
	}

	.suggestion {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--espace-2);
	}

	.propositions {
		display: grid;
		margin: var(--espace-3) 0 0;
		padding: 0;
		list-style: none;
	}

	.propositions li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--espace-3);
		padding: var(--espace-2) 0;
		border-bottom: 1px solid var(--border);
	}

	.nom {
		display: grid;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.zone-etat {
		display: grid;
		gap: var(--espace-2);
		margin-top: var(--espace-6);
		padding-top: var(--espace-4);
		border-top: 1px solid var(--border);
	}

	.boutons {
		display: flex;
		flex-wrap: wrap;
		gap: var(--espace-2);
	}
</style>
