<script lang="ts">
	import { CornerUpLeft, Ellipsis, Plus } from '@lucide/svelte';
	import { centimes } from '#lib/domaine/montant.ts';
	import { montantPourSolder } from '#lib/domaine/operations/ventilation.ts';
	import AideTerme from '#lib/ui/AideTerme.svelte';
	import ChampListe from '#lib/ui/ChampListe.svelte';
	import ChampMontant from '#lib/ui/ChampMontant.svelte';
	import Champ from '#lib/ui/Champ.svelte';
	import Menu from '#lib/ui/Menu.svelte';
	import Pastille from '#lib/ui/Pastille.svelte';
	import SelecteurRecherche, { type OptionRecherche } from '#lib/ui/SelecteurRecherche.svelte';
	import { afficherToast } from '#lib/ui/toasts.svelte.ts';
	import BienLigne, { type NouveauBien } from './BienLigne.svelte';
	import type { LigneEtat, Saisie } from './saisie.svelte.ts';

	type Props = {
		saisie: Saisie;
		natures: readonly OptionRecherche[];
		actions: readonly OptionRecherche[];
		recentsNatures: readonly number[];
		recentsActions: readonly number[];
		/** Les autres Exercices permis (O6). Null : la Ligne ne quitte pas le sien. */
		rattachables: readonly { id: number; libelle: string }[] | null;
		/** Ce qu'il faut faire d'abord pour viser l'Exercice suivant. */
		aideSuivant: string | undefined;
		erreurs: Record<string, string>;
		creerNature: (texte: string) => Promise<number | null>;
		creerAction: (texte: string) => Promise<number | null>;
		ligneDeRecette: boolean;
		/** Versement SumUp : les deux Lignes se nomment, le premier regard suffit. */
		etiquettes?: readonly string[];
		/** Absent : aucune Nature proposée ne suit un bien. */
		biens?: {
			options: readonly OptionRecherche[];
			natures: ReadonlySet<number>;
			creer: (b: NouveauBien) => Promise<number | Record<string, string>>;
		};
		subventions?: {
			options: readonly OptionRecherche[];
			natures: ReadonlySet<number>;
			creer: (libelle: string) => Promise<number | null>;
		};
	};

	let {
		saisie,
		natures,
		actions,
		recentsNatures,
		recentsActions,
		rattachables,
		aideSuivant,
		erreurs,
		creerNature,
		creerAction,
		ligneDeRecette,
		etiquettes = [],
		biens,
		subventions
	}: Props = $props();

	/** La date a pu changer : rattachée à son propre Exercice, la Ligne n'a rien à dire. */
	const rattache = (id: number | null) => rattachables?.find((e) => e.id === id);

	const totalPositif = $derived(centimes(Math.abs(saisie.total ?? 0)));

	function focusMontant(l: LigneEtat) {
		queueMicrotask(() => document.getElementById(`ligne-${l.cle}-montant`)?.focus());
	}

	/** `Entrée` dans la dernière colonne : une Ligne arrive, prête avec le reste. */
	function ligneSuivante() {
		if (saisie.reste <= 0) return;
		focusMontant(saisie.ajouterLigne(saisie.reste));
	}

	function dupliquer(i: number) {
		const l = saisie.lignes[i] as LigneEtat;
		const copie = saisie.ajouterLigne();
		copie.montant = l.montant;
		copie.contraire = l.contraire;
		copie.natureId = l.natureId;
		copie.actionId = l.actionId;
		copie.rattachementId = l.rattachementId;
		copie.rattachementOuvert = l.rattachementOuvert;
		copie.bienId = l.bienId;
		copie.subventionId = l.subventionId;
		copie.note = l.note;
		copie.noteOuverte = l.noteOuverte;
		focusMontant(copie);
	}

	function supprimer(i: number) {
		const [retiree] = saisie.lignes.splice(i, 1);
		if (retiree === undefined) return;
		// Un règlement se passe de Ligne ; toute autre Opération en garde une.
		if (saisie.lignes.length === 0 && saisie.regle === 0) saisie.ajouterLigne();
		afficherToast('Ligne supprimée.', {
			libelle: 'Annuler',
			faire: () => saisie.lignes.splice(i, 0, retiree)
		});
	}

	/** Ce qui règle une somme compte déjà : il ne se répartit pas. */
	const aRepartir = $derived(centimes(Math.max(0, totalPositif - saisie.regle)));
	const resteDe = (i: number) => montantPourSolder(aRepartir, saisie.parts, i);
	const libelleSens = $derived(ligneDeRecette ? 'Ligne de dépense' : 'Ligne de recette');
</script>

{#if saisie.lignes.length > 0}
	<div class="entetes t-label t-muted">
		<span>Montant</span>
		<span><AideTerme ancre="nature">Nature</AideTerme></span>
		<span><AideTerme ancre="action">Action</AideTerme></span>
	</div>
{/if}

<ul class="ventilation">
	{#each saisie.lignes as l, i (l.cle)}
		{@const nom = `Ligne ${i + 1}`}
		<li class="ligne">
			{#if etiquettes[i]}<p class="etiquette-ligne t-label">{etiquettes[i]}</p>{/if}
			<div class="rangee">
				<div class="montant-ligne">
					<ChampMontant
						etiquette="Montant de la {nom.toLocaleLowerCase('fr')}"
						masquerEtiquette
						placeholder="Montant"
						name="ligne-{l.cle}-montant"
						id="ligne-{l.cle}-montant"
						bind:valeur={l.montant}
						reste={resteDe(i)}
						erreur={erreurs[`lignes.${i}.montant`]}
						oninput={() => {
							l.auto = false;
							if (i === 0) saisie.brutSuitFrais = false;
							else saisie.surFrais();
						}}
					/>
				</div>
				<div class="col-nature">
					<SelecteurRecherche
						etiquette="Nature de la {nom.toLocaleLowerCase('fr')}"
						masquerEtiquette
						id="ligne-{l.cle}-nature"
						options={natures}
						bind:valeur={l.natureId}
						recents={recentsNatures}
						creer={creerNature}
						libelleCreer={(t) => `Créer la Nature ${t}`}
						placeholder="Nature"
						suggere={l.suggestion !== null}
						descriptionId={l.suggestion ? `ligne-${l.cle}-suggestion` : undefined}
						onaccepter={() => (l.suggestion = null)}
						onchange={() => (l.suggestion = null)}
						erreur={erreurs[`lignes.${i}.natureId`]}
					/>
				</div>
				<div class="col-action">
					<SelecteurRecherche
						etiquette="Action de la {nom.toLocaleLowerCase('fr')}"
						masquerEtiquette
						id="ligne-{l.cle}-action"
						options={actions}
						bind:valeur={l.actionId}
						recents={recentsActions}
						sansValeur="Sans Action"
						creer={creerAction}
						libelleCreer={(t) => `Créer l’Action ${t}`}
						suggere={l.suggestion !== null && l.actionId !== null}
						onaccepter={() => (l.suggestion = null)}
						onchange={() => (l.suggestion = null)}
						onfin={ligneSuivante}
						erreur={erreurs[`lignes.${i}.actionId`]}
					/>
				</div>
				<div class="menu-ligne">
					<Menu nom="Actions de la {nom.toLocaleLowerCase('fr')}" flottant classe="bouton-ligne">
						{#snippet bouton()}<Ellipsis
								size={20}
								strokeWidth={1.75}
								aria-hidden="true"
							/>{/snippet}
						<button type="button" onclick={() => (l.noteOuverte = true)}>Ajouter une note</button>
						{#if rattachables !== null}
							<button type="button" onclick={() => (l.rattachementOuvert = true)}>
								Rattacher à un autre Exercice
							</button>
						{/if}
						<button
							type="button"
							onclick={() => {
								l.contraire = !l.contraire;
								l.auto = false;
							}}
						>
							{l.contraire ? 'Remettre dans le sens de l’Opération' : `Passer en ${libelleSens}`}
						</button>
						<button type="button" onclick={() => dupliquer(i)}>Dupliquer</button>
						<button type="button" onclick={() => supprimer(i)}>Supprimer</button>
					</Menu>
				</div>
			</div>

			{#if l.suggestion}
				<p class="marques" id="ligne-{l.cle}-suggestion">
					<Pastille etat="suggestion" />
					<span class="t-caption t-muted">{l.suggestion}</span>
				</p>
			{/if}

			{#if l.contraire || l.reduction || rattache(l.rattachementId)}
				<p class="marques">
					{#if (l.contraire && !ligneDeRecette) || l.reduction}
						<span class="t-caption t-muted">réduit la dépense</span>
					{:else if l.contraire}
						<span class="t-caption t-muted">Ligne de dépense</span>
					{/if}
					{#if rattache(l.rattachementId)}
						<Pastille etat="rattachee" texte="Sur {rattache(l.rattachementId)?.libelle}" />
					{/if}
				</p>
			{/if}

			{#if biens && l.natureId !== null && biens.natures.has(l.natureId)}
				<div class="complement">
					<BienLigne
						ligne={l}
						nom={nom.toLocaleLowerCase('fr')}
						biens={biens.options}
						date={saisie.date}
						erreur={erreurs[`lignes.${i}.bien`]}
						creer={biens.creer}
					/>
				</div>
			{/if}

			{#if subventions && l.natureId !== null && subventions.natures.has(l.natureId)}
				<div class="complement">
					<SelecteurRecherche
						etiquette="Subvention de la {nom.toLocaleLowerCase('fr')}"
						id="ligne-{l.cle}-subvention"
						options={subventions.options}
						bind:valeur={l.subventionId}
						placeholder={subventions.options.length === 0
							? 'Écrivez qui la verse, pour la créer'
							: 'Subvention'}
						creer={subventions.creer}
						libelleCreer={(t) => `Créer la subvention ${t}`}
						erreur={erreurs[`lignes.${i}.subvention`]}
						aide="Elle compte au même rythme que le bien qu’elle finance. Affectez-la ensuite dans Immobilisations."
					>
						{#snippet terme()}<AideTerme ancre="subvention-investissement"
								>Subvention d’investissement</AideTerme
							>{/snippet}
					</SelecteurRecherche>
				</div>
			{/if}

			{#if l.rattachementOuvert && rattachables !== null}
				<div class="complement">
					<CornerUpLeft size={16} strokeWidth={1.75} aria-hidden="true" />
					<ChampListe
						etiquette="Exercice de rattachement"
						name="ligne-{l.cle}-rattachement"
						options={[
							{ valeur: '', libelle: 'L’Exercice de l’Opération' },
							...rattachables.map((e) => ({ valeur: String(e.id), libelle: e.libelle }))
						]}
						valeur={rattache(l.rattachementId) ? String(l.rattachementId) : ''}
						onchange={(v) => (l.rattachementId = v === '' ? null : Number(v))}
						erreur={erreurs[`lignes.${i}.rattachement`]}
						aide={aideSuivant}
					/>
				</div>
			{/if}

			{#if l.noteOuverte}
				<div class="complement">
					<Champ
						etiquette="Note de la {nom.toLocaleLowerCase('fr')}"
						name="ligne-{l.cle}-note"
						bind:valeur={l.note}
					/>
				</div>
			{/if}
		</li>
	{/each}
</ul>

<button class="ajout" type="button" onclick={() => focusMontant(saisie.ajouterLigne(saisie.reste))}>
	<Plus size={20} strokeWidth={1.75} aria-hidden="true" />
	Ajouter une Ligne
</button>

<style>
	.ventilation {
		display: grid;
		gap: var(--espace-2);
	}

	.rangee {
		display: grid;
		grid-template-columns: 124px minmax(0, 1fr) minmax(0, 1fr) var(--espace-row);
		grid-template-areas: 'montant nature action menu';
		align-items: start;
		gap: var(--espace-2);
	}

	.entetes {
		display: grid;
		grid-template-columns: 124px minmax(0, 1fr) minmax(0, 1fr) var(--espace-row);
		gap: var(--espace-2);
		margin-bottom: calc(-1 * var(--espace-1));
	}

	.etiquette-ligne {
		margin-bottom: var(--espace-1);
		color: var(--ink-muted);
	}

	.montant-ligne {
		grid-area: montant;
	}

	.menu-ligne {
		grid-area: menu;
	}

	.col-nature {
		grid-area: nature;
		min-width: 0;
	}

	.col-action {
		grid-area: action;
		min-width: 0;
	}

	:global(.bouton-ligne) {
		justify-content: center;
		width: var(--espace-row) !important;
		color: var(--ink-muted);
	}

	:global(.bouton-ligne:hover) {
		background: var(--surface-sunken) !important;
	}

	.marques {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--espace-2);
		margin-top: var(--espace-1);
		padding-left: 132px;
	}

	.complement {
		display: flex;
		align-items: flex-end;
		gap: var(--espace-2);
		margin-top: var(--espace-1);
		padding-left: 132px;
		color: var(--ink-muted);
	}

	.complement > :global(.champ) {
		flex: 1;
	}

	.complement > :global(svg) {
		flex: none;
		margin-bottom: 14px;
	}

	.ajout {
		display: inline-flex;
		align-items: center;
		gap: var(--espace-2);
		min-height: var(--espace-row);
		margin-top: var(--espace-1);
		padding: 0 var(--espace-2);
		border: 0;
		border-radius: var(--rayon-md);
		background: transparent;
		color: var(--primary);
		font: inherit;
		font-weight: var(--typo-label-graisse);
		cursor: pointer;
	}

	.ajout:hover {
		background: var(--primary-soft);
	}

	/* Téléphone : chaque Ligne devient une petite carte. */
	@media (max-width: 639.98px) {
		.entetes {
			display: none;
		}

		.ligne {
			padding: var(--espace-3);
			border: 1px solid var(--border);
			border-radius: var(--rayon-md);
		}

		.rangee {
			grid-template-columns: minmax(0, 1fr) var(--espace-touch);
			grid-template-areas: 'montant menu' 'nature nature' 'action action';
		}

		.marques,
		.complement {
			padding-left: 0;
		}

		:global(.bouton-ligne) {
			width: var(--espace-touch) !important;
			min-height: var(--espace-touch);
		}

		.ajout {
			min-height: var(--espace-touch);
		}
	}
</style>
