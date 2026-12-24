<script lang="ts">
	import { message } from '#lib/messages.ts';
	import AideTerme from '#lib/ui/AideTerme.svelte';
	import Bouton from '#lib/ui/Bouton.svelte';
	import Champ from '#lib/ui/Champ.svelte';
	import SelecteurRecherche, { type OptionRecherche } from '#lib/ui/SelecteurRecherche.svelte';
	import type { LigneEtat } from './saisie.svelte.ts';

	export type NouveauBien = {
		libelle: string;
		miseEnService: string;
		dureeAnnees: string;
		actionId: number | null;
	};

	type Props = {
		ligne: LigneEtat;
		/** « ligne 1 » */
		nom: string;
		biens: readonly OptionRecherche[];
		/** Date de l'Opération, proposée comme mise en service. */
		date: string;
		erreur: string | undefined;
		/** Rend l'identifiant, ou les erreurs par champ. */
		creer: (b: NouveauBien) => Promise<number | Record<string, string>>;
	};

	let { ligne, nom, biens, date, erreur, creer }: Props = $props();

	let ouvert = $state(false);
	let libelle = $state('');
	let miseEnService = $state('');
	let duree = $state('');
	let erreurs = $state<Record<string, string>>({});
	let occupe = $state(false);
	const id = $derived(`ligne-${ligne.cle}-bien`);

	function ouvrir(nomPropose = '') {
		libelle = nomPropose;
		miseEnService = date;
		duree = '';
		erreurs = {};
		ouvert = true;
		queueMicrotask(() => document.getElementById(`${id}-${nomPropose ? 'duree' : 'nom'}`)?.focus());
	}

	async function valider() {
		if (occupe) return;
		erreurs = {};
		if (libelle.trim() === '') erreurs.libelle = message('champ_requis');
		if (duree.trim() === '') erreurs.dureeAnnees = message('champ_requis');
		if (Object.keys(erreurs).length > 0) return;
		occupe = true;
		const r = await creer({
			libelle: libelle.trim(),
			miseEnService,
			dureeAnnees: duree.trim(),
			actionId: ligne.actionId
		});
		occupe = false;
		if (typeof r !== 'number') {
			erreurs = r;
			return;
		}
		ligne.bienId = r;
		ouvert = false;
		queueMicrotask(() => document.getElementById(id)?.focus());
	}
</script>

<div class="bien">
	{#if !ouvert}
		<SelecteurRecherche
			etiquette="Bien durable de la {nom}"
			{id}
			options={biens}
			bind:valeur={ligne.bienId}
			placeholder={biens.length === 0 ? 'Écrivez le nom du bien pour le créer' : 'Bien durable'}
			creer={(t) => {
				ouvrir(t);
				return Promise.resolve(null);
			}}
			libelleCreer={(t) => `Créer le bien ${t}`}
			{erreur}
			aide="Son coût ne compte pas en entier cette année : il se répartit sur sa durée."
		>
			{#snippet terme()}<AideTerme ancre="bien">Bien durable</AideTerme>{/snippet}
		</SelecteurRecherche>
	{:else}
		<div class="nouveau" role="group" aria-label="Nouveau bien durable">
			<Champ
				etiquette="Nom du bien"
				id="{id}-nom"
				name="{id}-nom"
				bind:valeur={libelle}
				erreur={erreurs.libelle}
				autocomplete="off"
			/>
			<div class="deux">
				<Champ
					etiquette="Mise en service"
					id="{id}-service"
					name="{id}-service"
					type="date"
					bind:valeur={miseEnService}
					erreur={erreurs.miseEnService}
					aide="Vide s’il ne sert pas encore."
				/>
				<Champ
					etiquette="Durée d’usage, en années"
					id="{id}-duree"
					name="{id}-duree"
					inputmode="numeric"
					autocomplete="off"
					bind:valeur={duree}
					erreur={erreurs.dureeAnnees}
					aide="À décider avec une personne comptable."
				/>
			</div>
			{#if erreur}
				<p class="inacheve" role="alert">Créez ce bien, puis enregistrez l’Opération.</p>
			{/if}
			<p class="t-caption t-muted">
				{ligne.actionId === null
					? 'La part de chaque année comptera sans Action.'
					: 'La part de chaque année comptera dans l’Action de cette Ligne.'}
			</p>
			<div class="boutons">
				<Bouton variante="secondaire" {occupe} onclick={valider}>Créer le bien</Bouton>
				<Bouton variante="discret" onclick={() => (ouvert = false)}>Annuler</Bouton>
			</div>
		</div>
	{/if}
</div>

<style>
	.bien {
		flex: 1;
		min-width: 0;
		color: var(--ink);
	}

	.nouveau {
		display: grid;
		gap: var(--espace-3);
		padding: var(--espace-3);
		border: 1px solid var(--border);
		border-radius: var(--rayon-md);
	}

	.deux {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
		gap: var(--espace-3);
		align-items: start;
	}

	.inacheve {
		color: var(--danger);
	}

	.boutons {
		display: flex;
		flex-wrap: wrap;
		gap: var(--espace-2);
	}
</style>
