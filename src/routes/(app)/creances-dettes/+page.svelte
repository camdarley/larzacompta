<script lang="ts">
	import { enhance } from '$app/forms';
	import { refreshAll } from '$app/navigation';
	import { page } from '$app/state';
	import { Ellipsis, Handshake, Paperclip, Plus } from '@lucide/svelte';
	import type { BlocSuivi, RangeeSuivi, Sens } from '#lib/domaine/creances/index.ts';
	import type { PieceDeposee } from '#lib/domaine/pieces/index.ts';
	import { formaterDateLongue } from '#lib/domaine/dates.ts';
	import { centimes, formaterMontant, formaterMontantSigne } from '#lib/domaine/montant.ts';
	import { message, messageErreur } from '#lib/messages.ts';
	import { envoyer } from '#lib/ui/api.ts';
	import Bandeau from '#lib/ui/Bandeau.svelte';
	import Bouton from '#lib/ui/Bouton.svelte';
	import Champ from '#lib/ui/Champ.svelte';
	import ChampListe from '#lib/ui/ChampListe.svelte';
	import ChampMontant from '#lib/ui/ChampMontant.svelte';
	import ChampZone from '#lib/ui/ChampZone.svelte';
	import Dialogue from '#lib/ui/Dialogue.svelte';
	import EnTete from '#lib/ui/EnTete.svelte';
	import { creerEnvoi } from '#lib/ui/envoi.svelte.ts';
	import EtatVide from '#lib/ui/EtatVide.svelte';
	import Menu from '#lib/ui/Menu.svelte';
	import { rendreFocus } from '#lib/ui/retour-focus.ts';
	import { COMPTE_A_REGLER } from '#lib/ui/operation/saisie.svelte.ts';
	import Panneau from '#lib/ui/Panneau.svelte';
	import Pastille from '#lib/ui/Pastille.svelte';
	import BlocPiecesSomme from '#lib/ui/piece/BlocPiecesSomme.svelte';
	import { demanderReconnexion } from '#lib/ui/reconnexion.svelte.ts';
	import Tableau from '#lib/ui/Tableau.svelte';
	import { afficherToast } from '#lib/ui/toasts.svelte.ts';
	import { changerUrl, urlAvec } from '#lib/ui/url.ts';

	let { data, form } = $props();

	const parametre = $derived(page.url.searchParams.get('ajout'));
	/** Sommes d'avant l'outil : elles datent de la veille du premier Exercice, tant qu'il est ouvert. */
	const ouvert = $derived(data.peutSaisir && data.reprise !== null && parametre === 'reprise');
	const lienAjouter = $derived(
		urlAvec({ op: 'nouvelle', intention: 'depense', compte: COMPTE_A_REGLER })
	);
	const fermer = () => changerUrl({ ajout: null });
	let piecesEnSaisie = $state<PieceDeposee[]>([]);
	const envoi = creerEnvoi({
		apres: () => {
			piecesEnSaisie = [];
			fermer();
		}
	});

	// La somme dont on regarde les Pièces : `?somme=12`.
	const toutes = $derived([...data.suivi.aRecevoir.rangees, ...data.suivi.aPayer.rangees]);
	const regardee = $derived(
		toutes.find((r) => String(r.id) === page.url.searchParams.get('somme')) ?? null
	);
	const fermerPieces = () => changerUrl({ somme: null });
	/** Née d'une Opération, une somme garde ses Pièces et ses corrections dans cette Opération. */
	const lienPieces = (r: RangeeSuivi) =>
		urlAvec(r.operationId === null ? { somme: String(r.id) } : { op: String(r.operationId) });

	const saisie = $derived((form?.saisie ?? {}) as Record<string, string>);
	const erreurs = $derived(form?.erreur?.champs ?? {});
	const sensInitial = $derived((saisie.sens ?? 'dette') as Sens);

	const fige = $derived(data.exercice?.statut === 'cloture');
	const actif = $derived(data.peutSaisir && !fige);
	const vide = $derived(
		data.suivi.aRecevoir.rangees.length === 0 && data.suivi.aPayer.rangees.length === 0
	);
	const passe = $derived((data.exercice?.fin ?? data.aujourdhui) < data.aujourdhui);
	const optionsAction = $derived([
		{ valeur: '', libelle: 'Sans Action' },
		...data.actions.map((a) => ({ valeur: String(a.id), libelle: a.libelle }))
	]);

	let erreur = $state<string | null>(null);

	function suivre(r: Awaited<ReturnType<typeof envoyer>>): boolean {
		if (r.type === 'ok') {
			erreur = null;
			return true;
		}
		if (r.type === 'session') demanderReconnexion();
		else if (r.type === 'refus') erreur = messageErreur(r.erreur);
		else erreur = message(r.type === 'reseau' ? 'reseau_coupe' : 'erreur_serveur');
		return false;
	}

	let aAbandonner = $state<RangeeSuivi | null>(null);
	let occupe = $state(false);
	/** Une somme à rendre qu'on garde devient une recette : sa Nature se choisit. */
	let natureGardee = $state('');
	let erreurNature = $state<string | undefined>();

	function demanderAbandon(r: RangeeSuivi) {
		natureGardee = '';
		erreurNature = undefined;
		aAbandonner = r;
	}

	async function abandonner() {
		const r = aAbandonner;
		if (r === null || occupe) return;
		if (r.abandon?.demandeNature && natureGardee === '') {
			erreurNature = message('champ_requis');
			document.getElementById('nature-gardee')?.focus();
			return;
		}
		occupe = true;
		const fait = await envoyer<{ id: number }>(
			`/api/creances/${r.id}/abandonner`,
			natureGardee === '' ? {} : { natureId: Number(natureGardee) }
		);
		occupe = false;
		aAbandonner = null;
		if (!suivre(fait)) return;
		const id = fait.type === 'ok' ? fait.valeur.id : 0;
		afficherToast(r.abandon?.demandeNature ? 'Somme gardée.' : 'Somme abandonnée.', {
			libelle: 'Annuler',
			faire: async () => {
				suivre(await envoyer(`/api/operations/${id}/annuler`));
				await refreshAll();
			}
		});
		await refreshAll();
		if (document.activeElement === document.body) rendreFocus(null);
	}

	/** Une somme d'avant la 1.3.0 : sa Nature la fait compter à sa date. */
	let aCompleter = $state<RangeeSuivi | null>(null);
	let natureDonnee = $state('');
	const neutre = $derived(
		data.naturesCompletion.find((n) => n.valeur === natureDonnee)?.neutre ?? false
	);

	function demanderCompletion(r: RangeeSuivi) {
		natureDonnee = '';
		erreurNature = undefined;
		aCompleter = r;
	}

	async function completer() {
		const r = aCompleter;
		if (r === null || occupe) return;
		if (natureDonnee === '') {
			erreurNature = message('champ_requis');
			document.getElementById('nature-donnee')?.focus();
			return;
		}
		occupe = true;
		const fait = await envoyer(`/api/creances/${r.id}/completer`, {
			natureId: Number(natureDonnee)
		});
		occupe = false;
		aCompleter = null;
		if (!suivre(fait)) return;
		afficherToast('Somme complétée.');
		await refreshAll();
		if (document.activeElement === document.body) rendreFocus(null);
	}

	async function annuler(r: RangeeSuivi) {
		if (!suivre(await envoyer(`/api/creances/${r.id}/annuler`))) return;
		afficherToast('Somme annulée.', {
			libelle: 'Annuler',
			faire: async () => {
				suivre(await envoyer(`/api/creances/${r.id}/retablir`));
				await refreshAll();
			}
		});
		await refreshAll();
		// La rangée et son menu sont partis : le focus va à une cible stable.
		if (document.activeElement === document.body) rendreFocus(null);
	}
</script>

{#snippet bloc(titre: string, b: BlocSuivi, videTexte: string)}
	<section class="bloc" aria-label={titre}>
		<header class="tete">
			<h2 class="t-heading">{titre}</h2>
			<p class="total">
				<span class="t-caption t-muted">Total</span>
				<span class="montant-lg">{formaterMontant(b.total)}</span>
			</p>
		</header>
		{#if b.rangees.length === 0}
			<p class="rien t-muted">{videTexte}</p>
		{:else}
			<Tableau legende={titre}>
				<thead>
					<tr>
						<th scope="col" class="c-tiers">Tiers</th>
						<th scope="col" class="c-motif">Motif</th>
						<th scope="col" class="c-action">Action</th>
						<th scope="col" class="c-piece">Pièce</th>
						<th scope="col" class="droite c-reste">Reste dû</th>
						{#if actif}
							<th scope="col" class="seulement-ordinateur c-gestes">
								<span class="visuellement-cache">Actions</span>
							</th>
						{/if}
					</tr>
				</thead>
				<tbody>
					{#each b.rangees as r (r.id)}
						<tr id="somme-{r.id}">
							<td class="principale">{r.tiers}</td>
							<td>
								{#if r.factureId !== null && data.peutSaisir}
									<a href="/factures/{r.factureId}">{r.motif}</a>
								{:else if r.operationId !== null}
									<a href={urlAvec({ op: String(r.operationId) })} data-sveltekit-reset="false"
										>{r.motif}</a
									>
								{:else}
									{r.motif}
								{/if}
								{#if r.completion}
									<div class="a-completer">
										{#if actif}
											<button
												type="button"
												class="bouton-pastille seulement-ordinateur"
												aria-label="À compléter : choisir la Nature de {r.tiers}, {r.motif}"
												onclick={() => demanderCompletion(r)}
											>
												<Pastille etat="a_completer" />
											</button>
											<span class="seulement-telephone"><Pastille etat="a_completer" /></span>
										{:else}
											<Pastille etat="a_completer" />
										{/if}
									</div>
								{/if}
							</td>
							<td class="t-muted">{r.action ?? ''}</td>
							<td>
								{#if r.pieces.length > 0}
									<Bouton variante="discret" href={lienPieces(r)} conserverFocus>
										<Paperclip size={20} strokeWidth={1.75} aria-hidden="true" />
										{r.pieces.length}
										<span class="visuellement-cache">Pièces de {r.tiers}, {r.motif}</span>
									</Bouton>
								{:else if r.sansPiece}
									{#if data.peutSaisir}
										<a
											class="lien-pastille"
											href={lienPieces(r)}
											aria-label="Sans Pièce : joindre la Pièce de {r.tiers}, {r.motif}"
										>
											<Pastille etat="a_regarder" texte="Sans Pièce" />
										</a>
									{:else}
										<Pastille etat="a_regarder" texte="Sans Pièce" />
									{/if}
								{:else if data.peutSaisir && r.factureId === null}
									<Bouton variante="discret" href={lienPieces(r)} conserverFocus>
										<Paperclip size={20} strokeWidth={1.75} aria-hidden="true" />
										<span class="visuellement-cache">Joindre une Pièce à {r.tiers}, {r.motif}</span>
									</Bouton>
								{/if}
							</td>
							<td class="montant">
								{formaterMontant(r.reste)}
								{#if r.reste !== r.montant}
									<span class="sur t-caption t-muted">sur {formaterMontant(r.montant)}</span>
								{/if}
							</td>
							{#if actif}
								<td class="gestes seulement-ordinateur">
									<Bouton
										variante="discret"
										href={urlAvec({ op: 'nouvelle', solder: String(r.id) })}
										conserverFocus
									>
										Régler
										<span class="visuellement-cache">{r.tiers}, {r.motif}</span>
									</Bouton>
									{#if r.abandon !== null || r.completion || (!r.geree && r.operationId === null)}
										<Menu nom="Actions de {r.tiers}" flottant classe="bouton-ligne">
											{#snippet bouton()}
												<Ellipsis size={20} strokeWidth={1.75} aria-hidden="true" />
											{/snippet}
											{#if r.completion}
												<button type="button" onclick={() => demanderCompletion(r)}>
													Compléter cette somme
												</button>
											{/if}
											{#if r.abandon !== null}
												<button type="button" onclick={() => demanderAbandon(r)}>
													{r.abandon.demandeNature
														? 'Garder cette somme'
														: 'Abandonner le reste dû'}
												</button>
											{:else if !r.geree}
												<button type="button" onclick={() => annuler(r)}>
													Annuler cette somme
												</button>
											{/if}
										</Menu>
									{/if}
								</td>
							{/if}
						</tr>
					{/each}
				</tbody>
			</Tableau>
		{/if}
	</section>
{/snippet}

<EnTete
	titre="Créances et Dettes"
	aide={{ ancre: 'creance-dette', texte: 'Qu’est-ce qu’une Créance, une Dette ?' }}
	sousTitre={passe ? `Reste dû au ${formaterDateLongue(data.suivi.date)}.` : undefined}
>
	{#snippet actions()}
		{#if actif && !vide}
			<span class="seulement-ordinateur">
				<Bouton href={lienAjouter} conserverFocus>
					<Plus size={20} strokeWidth={1.75} aria-hidden="true" />
					Ajouter
				</Bouton>
			</span>
		{/if}
		{#if actif && data.reprise !== null}
			<span class="seulement-ordinateur">
				<Menu nom="Autres ajouts" flottant classe="bouton-ligne">
					{#snippet bouton()}
						<Ellipsis size={20} strokeWidth={1.75} aria-hidden="true" />
					{/snippet}
					<button type="button" onclick={() => changerUrl({ ajout: 'reprise' })}>
						Ajouter une somme d’avant l’outil
					</button>
				</Menu>
			</span>
		{/if}
	{/snippet}
</EnTete>

{#if erreur}
	<div class="alerte"><Bandeau ton="erreur" alerte>{erreur}</Bandeau></div>
{/if}

{#if vide && data.emprunts.length === 0}
	<EtatVide
		icone={Handshake}
		titre="Rien en attente"
		phrase="Personne ne doit rien à l’association, et l’association ne doit rien à personne."
	>
		{#snippet action()}
			{#if actif}
				<span class="seulement-ordinateur">
					<Bouton href={lienAjouter} conserverFocus>Ajouter</Bouton>
				</span>
			{/if}
		{/snippet}
	</EtatVide>
{:else}
	<div class="blocs">
		{@render bloc('À recevoir', data.suivi.aRecevoir, 'Personne ne doit rien à l’association.')}
		{@render bloc(
			'À payer',
			data.suivi.aPayer,
			data.emprunts.length > 0
				? 'Rien d’autre à payer que les emprunts ci-dessous.'
				: 'L’association ne doit rien à personne.'
		)}
		{#if data.emprunts.length > 0}
			<section class="bloc" aria-label="Emprunts">
				<header class="tete">
					<h2 class="t-heading">Emprunts</h2>
				</header>
				<Tableau legende="Emprunts">
					<thead>
						<tr>
							<th scope="col">Emprunt</th>
							<th scope="col" class="droite">Emprunté</th>
							<th scope="col" class="droite">Capital remboursé</th>
							<th scope="col" class="droite">Capital restant dû</th>
						</tr>
					</thead>
					<tbody>
						{#each data.emprunts as r (r.natureId)}
							<tr>
								<td class="principale">
									<a
										href="/operations?nature={r.natureId}{data.exercice
											? `&exercice=${encodeURIComponent(data.exercice.libelle)}&au=${data.exercice.fin}`
											: ''}">{r.libelle}</a
									>
									{#if r.reste < 0}<Pastille etat="a_regarder" texte="À vérifier" />{/if}
								</td>
								<td class="montant">{formaterMontant(r.recu)}</td>
								<td class="montant">{formaterMontant(r.rembourse)}</td>
								<td class="montant">{formaterMontantSigne(r.reste)}</td>
							</tr>
						{/each}
					</tbody>
				</Tableau>
				<p class="rien t-muted">Les sommes pas encore réglées sont comprises.</p>
				{#if data.emprunts.some((r) => r.reste < 0)}
					<p class="rien t-muted">
						Les remboursements dépassent la somme empruntée. C’est normal si l’argent est arrivé
						avant le premier Exercice de l’outil : lisez alors le capital restant dû sur le tableau
						de la banque. Sinon, vérifiez que cette somme est saisie, et que les intérêts ont leur
						propre Ligne.
					</p>
				{/if}
			</section>
		{/if}
	</div>
{/if}

<Panneau {ouvert} titre="Ajouter une somme d’avant l’outil" {fermer}>
	{#key parametre}
		<form
			id="form-creance"
			method="post"
			action="?/ajouter"
			class="pile"
			novalidate
			use:enhance={envoi.soumettre}
		>
			<p class="t-caption t-muted">
				Due avant votre premier Exercice, elle ne compte pas dans ses résultats. Elle date du
				{formaterDateLongue(data.reprise ?? '')}.
			</p>
			<ChampListe
				etiquette="Sens"
				name="sens"
				valeur={sensInitial}
				options={[
					{ valeur: 'creance', libelle: 'À recevoir : on doit cette somme à l’association' },
					{ valeur: 'dette', libelle: 'À payer : l’association doit cette somme' }
				]}
				aide="Un remboursement de bénévole en attente est une somme à payer."
			/>
			<Champ
				etiquette="Tiers"
				name="tiers"
				required
				valeur={saisie.tiers ?? ''}
				erreur={erreurs.tiers}
				autocomplete="off"
			/>
			<Champ
				etiquette="Motif"
				name="motif"
				required
				valeur={saisie.motif ?? ''}
				erreur={erreurs.motif}
				autocomplete="off"
			/>
			<ChampMontant
				etiquette="Montant"
				name="montant"
				required
				valeur={saisie.montant ?? ''}
				erreur={erreurs.montant}
			/>
			<ChampListe
				etiquette="Action"
				name="actionId"
				valeur={saisie.actionId ?? ''}
				options={optionsAction}
			/>
			<ChampZone etiquette="Note" name="note" lignes={2} valeur={saisie.note ?? ''} />
			<input type="hidden" name="pieces" value={piecesEnSaisie.map((p) => p.id).join(',')} />
			<BlocPiecesSomme creanceId={null} bind:enSaisie={piecesEnSaisie} actif />
			{#if form?.erreur && Object.keys(form.erreur.champs).length === 0}
				<Bandeau ton="erreur" alerte>{form.erreur.message}</Bandeau>
			{/if}
		</form>
	{/key}
	{#snippet pied()}
		<Bouton type="submit" form="form-creance" occupe={envoi.occupe}>Enregistrer</Bouton>
	{/snippet}
</Panneau>

{#snippet champNature()}
	<ChampListe
		etiquette="Nature de la recette"
		id="nature-gardee"
		name="natureGardee"
		bind:valeur={natureGardee}
		options={[{ valeur: '', libelle: 'À choisir' }, ...data.natures]}
		erreur={erreurNature}
	/>
{/snippet}

{#snippet champCompletion()}
	<ChampListe
		etiquette="Nature"
		id="nature-donnee"
		name="natureDonnee"
		bind:valeur={natureDonnee}
		options={[
			{ valeur: '', libelle: 'À choisir' },
			...data.naturesCompletion.filter(
				(n) =>
					(!n.dette || aCompleter?.sens === 'dette') &&
					!(n.neutre && aCompleter?.completion?.deFacture)
			)
		]}
		erreur={erreurNature}
	/>
	{#if aCompleter?.completion}
		{@const c = aCompleter.completion}
		<p aria-live="polite">
			Le résultat de {c.exercice.libelle}
			{#if neutre}ne change pas : cette Nature n’y compte pas.{:else}{aCompleter.sens === 'dette'
					? 'baisse'
					: 'monte'} de {formaterMontant(c.reste)}.{/if}
		</p>
	{/if}
{/snippet}

{#if aCompleter?.completion}
	{@const r = aCompleter}
	{@const c = aCompleter.completion}
	<Dialogue
		ouvert
		saisie
		titre="Compléter « {r.tiers}, {r.motif} »"
		libelleAction="Compléter"
		champs={champCompletion}
		{occupe}
		confirmer={completer}
		revenir={() => (aCompleter = null)}
	>
		Cette somme date du {formaterDateLongue(r.date)}. Choisissez la Nature à laquelle elle
		correspond. Son règlement ne comptera pas une seconde fois.
		{#if c.regle > 0}
			Les {formaterMontant(c.regle)} déjà réglés comptent déjà, et ne changent pas.
		{/if}
		Aucun Compte ne bouge.
	</Dialogue>
{/if}

{#if aAbandonner?.abandon}
	{@const r = aAbandonner}
	{@const a = aAbandonner.abandon}
	<Dialogue
		ouvert
		titre="{a.demandeNature ? 'Garder' : 'Abandonner'} {formaterMontant(a.reste)} ?"
		libelleAction={a.demandeNature ? 'Garder cette somme' : 'Abandonner'}
		saisie={a.demandeNature}
		champs={a.demandeNature ? champNature : undefined}
		danger={!a.demandeNature}
		{occupe}
		confirmer={abandonner}
		revenir={() => (aAbandonner = null)}
	>
		{r.tiers}, {r.motif} : {r.sens === 'creance'
			? 'l’association ne recevra pas ce reste'
			: a.demandeNature
				? 'l’association ne rendra pas ce reste, il devient une recette'
				: 'l’association ne paiera pas ce reste'}.
		{#each a.effets as x (x.exercice)}
			Le résultat de {x.exercice}
			{x.effet < 0 ? 'baisse' : 'monte'} de {formaterMontant(centimes(Math.abs(x.effet)))}.
		{:else}
			Aucun résultat ne change : cette somme n’y compte pas.
		{/each}
		Aucun Compte ne bouge.
	</Dialogue>
{/if}

<Panneau
	ouvert={regardee !== null}
	titre={regardee ? `${regardee.tiers}, ${regardee.motif}` : ''}
	fermer={fermerPieces}
>
	{#if regardee}
		<BlocPiecesSomme creanceId={regardee.id} pieces={regardee.pieces} actif={data.peutSaisir} />
	{/if}
</Panneau>

<style>
	.alerte {
		margin-top: var(--espace-4);
	}

	.blocs {
		display: grid;
		gap: var(--espace-6);
		margin-top: var(--espace-5);
	}

	.bloc {
		display: grid;
		gap: var(--espace-2);
	}

	.tete {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--espace-3);
	}

	.total {
		display: inline-flex;
		align-items: baseline;
		gap: var(--espace-2);
	}

	.rien {
		padding: var(--espace-3) 0;
	}

	/* Mêmes colonnes dans les deux blocs : ils se lisent l'un sous l'autre. */
	.c-tiers {
		width: 22%;
	}

	.c-motif {
		width: 26%;
	}

	.c-piece {
		width: 10%;
	}

	.a-completer {
		margin-top: var(--espace-1);
	}

	.bouton-pastille {
		min-height: 24px;
		padding: 0;
		border: 0;
		border-radius: var(--rayon-full);
		background: none;
		cursor: pointer;
	}

	.lien-pastille {
		text-decoration: none;
	}

	.c-action {
		width: 16%;
	}

	.c-reste {
		width: 14%;
	}

	.c-gestes {
		width: 14%;
	}

	.sur {
		display: block;
		font-weight: var(--typo-body-graisse, 400);
	}

	.gestes {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: var(--espace-1);
		height: var(--espace-row);
	}

	:global(.bouton-ligne) {
		justify-content: center;
		width: var(--espace-row) !important;
		color: var(--ink-muted);
	}

	.pile {
		display: grid;
		gap: var(--espace-4);
	}
</style>
