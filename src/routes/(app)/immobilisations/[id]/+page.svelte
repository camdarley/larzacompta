<script lang="ts">
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { ArrowLeft } from '@lucide/svelte';
	import { formaterDateCourte, formaterDateLongue } from '#lib/domaine/dates.ts';
	import { formaterMontant, formaterSaisie, type Centimes } from '#lib/domaine/montant.ts';
	import Bandeau from '#lib/ui/Bandeau.svelte';
	import Bouton from '#lib/ui/Bouton.svelte';
	import ChampMontant from '#lib/ui/ChampMontant.svelte';
	import Champ from '#lib/ui/Champ.svelte';
	import ChampZone from '#lib/ui/ChampZone.svelte';
	import ChampListe from '#lib/ui/ChampListe.svelte';
	import EnTete from '#lib/ui/EnTete.svelte';
	import { creerEnvoi } from '#lib/ui/envoi.svelte.ts';
	import Panneau from '#lib/ui/Panneau.svelte';
	import Tableau from '#lib/ui/Tableau.svelte';
	import { changerUrl, urlAvec } from '#lib/ui/url.ts';

	let { data, form } = $props();

	const f = $derived(data.fiche);
	const b = $derived(f.bien);
	const retour = $derived.by(() => {
		const choisi = page.url.searchParams.get('exercice');
		return `/immobilisations${choisi ? `?exercice=${encodeURIComponent(choisi)}` : ''}`;
	});
	const modification = $derived(page.url.searchParams.get('modifier') !== null);
	const affectation = $derived(
		page.url.searchParams.get('affecter') !== null && f.disponibles.length > 0 && f.aFinancer > 0
	);
	const sortie = $derived(page.url.searchParams.get('sortir') !== null && f.achats.length > 0);
	const fermer = () => changerUrl({ modifier: null, affecter: null, sortir: null });
	const sortieFigee = $derived(f.sortie?.figeePar ?? null);
	const envoi = creerEnvoi({ apres: fermer });
	let modifie = $state(false);
	const saisie = $derived((form?.saisie ?? {}) as Record<string, string>);
	const erreurs = $derived(form?.erreur?.champs ?? {});
	let subventionId = $derived(saisie.subventionId ?? String(f.disponibles[0]?.id ?? ''));
	const choisie = $derived(f.disponibles.find((s) => String(s.id) === subventionId));
	/** Tout ce que la subvention peut encore donner à ce bien. */
	const montantPropose = $derived(
		formaterSaisie(Math.min(choisie?.reste ?? 0, f.aFinancer) as Centimes)
	);
	let motif = $derived(saisie.motif ?? b.sortie?.motif ?? 'vente');
	const financee = $derived(f.financements.length > 0);
	const net = (a: { part: Centimes; reprise: Centimes }) => (a.part - a.reprise) as Centimes;
	const duree = $derived(`${b.dureeAnnees} ${b.dureeAnnees === 1 ? 'an' : 'ans'}`);
</script>

<a class="retour" href={retour}>
	<ArrowLeft size={18} strokeWidth={1.75} aria-hidden="true" />
	Immobilisations
</a>

<EnTete titre={b.libelle} contexte="Bien durable" sousTitre={f.action ?? 'Sans Action'}>
	{#snippet actions()}
		{#if data.peutSaisir}
			<Bouton variante="secondaire" href={urlAvec({ modifier: '1' })} conserverFocus>
				Modifier
			</Bouton>
			{#if f.achats.length > 0 && b.sortie === null}
				<Bouton variante="secondaire" href={urlAvec({ sortir: '1' })} conserverFocus>
					Vendre ou mettre au rebut
				</Bouton>
			{/if}
		{/if}
	{/snippet}
</EnTete>

{#if form?.erreur && Object.keys(form.erreur.champs).length === 0}
	<Bandeau ton="erreur" alerte>{form.erreur.message}</Bandeau>
{/if}

<div class="corps">
	{#if f.achats.length === 0}
		<Bandeau ton="regarder">
			{#if f.supprimable}
				Aucune facture ne finance ce bien : il ne compte nulle part.
			{:else}
				La facture de ce bien est annulée : il ne compte plus nulle part. Il reste disponible pour
				une autre Dépense.
			{/if}
			{#snippet action()}
				{#if data.peutSaisir && f.supprimable}
					<form method="post" action="?/supprimer" use:enhance>
						<input type="hidden" name="id" value={b.id} />
						<Bouton variante="secondaire" type="submit">Supprimer ce bien</Bouton>
					</form>
				{/if}
			{/snippet}
		</Bandeau>
	{:else if b.miseEnService === null}
		<Bandeau ton="regarder">
			Ce bien n’a pas de mise en service : aucune part de son coût ne compte encore.
		</Bandeau>
	{/if}

	<dl class="fiche">
		<div>
			<dt class="t-label t-muted">Coût</dt>
			<dd class="montant-lg">{formaterMontant(f.cout)}</dd>
		</div>
		<div>
			<dt class="t-label t-muted">Mise en service</dt>
			<dd>{b.miseEnService ? formaterDateLongue(b.miseEnService) : 'À indiquer'}</dd>
		</div>
		<div>
			<dt class="t-label t-muted">Durée d’usage</dt>
			<dd>{duree}</dd>
		</div>
	</dl>

	{#if b.sortie && f.sortie}
		<section aria-labelledby="titre-sortie">
			<h2 id="titre-sortie" class="t-heading">
				{b.sortie.motif === 'vente' ? 'Vendu' : 'Mis au rebut'} le {formaterDateLongue(b.sortie.le)}
			</h2>
			<dl class="fiche">
				<div>
					<dt class="t-label t-muted">Valeur restante, comptée en dépense</dt>
					<dd class="montant-lg">{formaterMontant(f.sortie.restant)}</dd>
				</div>
				{#if f.sortie.subvention !== 0}
					<div>
						<dt class="t-label t-muted">Reste de subvention, compté en recette</dt>
						<dd class="montant-lg">{formaterMontant(f.sortie.subvention)}</dd>
					</div>
				{/if}
				{#if f.sortie.vente}
					<div>
						<dt class="t-label t-muted">Prix de vente</dt>
						<dd class="montant-lg">
							<a
								href={urlAvec({ op: String(f.sortie.vente.operationId) })}
								data-sveltekit-reset="false">{formaterMontant(f.sortie.vente.prix)}</a
							>
						</dd>
					</div>
					<div>
						<dt class="t-label t-muted">{f.sortie.vente.ecart < 0 ? 'Perte' : 'Gain'}</dt>
						<dd class="montant-lg">
							{formaterMontant(Math.abs(f.sortie.vente.ecart) as Centimes)}
						</dd>
					</div>
				{/if}
			</dl>
			{#if b.sortie.motif === 'vente' && !f.sortie.vente}
				<p class="t-caption t-muted">
					Saisissez le prix comme une recette ordinaire, puis choisissez-la ici pour lire le gain ou
					la perte.
				</p>
			{/if}
			{#if b.sortie.note}<p>{b.sortie.note}</p>{/if}
			{#if data.peutSaisir}
				<div class="boutons">
					<Bouton variante="secondaire" href={urlAvec({ sortir: '1' })} conserverFocus>
						Modifier la sortie
					</Bouton>
					{#if sortieFigee === null}
						<form method="post" action="?/annulerSortie" use:enhance>
							<input type="hidden" name="id" value={b.id} />
							<Bouton variante="discret" type="submit">Annuler la sortie</Bouton>
						</form>
					{/if}
				</div>
			{/if}
		</section>
	{/if}

	{#if f.plan.length > 0}
		<section aria-labelledby="titre-plan">
			<h2 id="titre-plan" class="t-heading">Part de chaque année</h2>
			<Tableau legende="Part de chaque année">
				<thead>
					<tr>
						<th scope="col">Exercice</th>
						<th scope="col" class="droite">Part de l’année</th>
						{#if financee}
							<th scope="col" class="droite">Subvention</th>
							<th scope="col" class="droite">Coût net</th>
						{/if}
						<th scope="col" class="droite">Déjà amorti</th>
						<th scope="col" class="droite">Reste</th>
					</tr>
				</thead>
				<tbody>
					{#each f.plan as a (a.libelle)}
						<tr class:avenir={a.exerciceId === null}>
							<td class="principale">
								{a.libelle}{#if a.exerciceId === null}<span class="t-caption t-muted"
										>, à venir</span
									>{/if}
							</td>
							<td class="montant">{formaterMontant(a.part)}</td>
							{#if financee}
								<td class="montant">{formaterMontant(a.reprise)}</td>
								<td class="montant">{formaterMontant(net(a))}</td>
							{/if}
							<td class="montant">{formaterMontant(a.amorti)}</td>
							<td class="montant">{formaterMontant(a.reste)}</td>
						</tr>
					{/each}
				</tbody>
			</Tableau>
			<p class="t-caption t-muted">
				La première année compte au prorata, à partir de la mise en service. L’année en cours montre
				déjà sa part entière.
			</p>
		</section>
	{/if}

	{#if financee || (data.peutSaisir && f.disponibles.length > 0 && f.aFinancer > 0)}
		<section aria-labelledby="titre-financements">
			<h2 id="titre-financements" class="t-heading">Subventions qui le financent</h2>
			{#if financee}
				<ul class="achats">
					{#each f.financements as p (p.id)}
						<li class="part">
							<span>
								{p.libelle}
								{#if p.figeePar}
									<span class="t-caption t-muted">déjà comptée dans {p.figeePar}</span>
								{/if}
							</span>
							<span class="montant">{formaterMontant(p.montant)}</span>
							{#if data.peutSaisir && p.figeePar === null}
								<form method="post" action="?/desaffecter" use:enhance>
									<input type="hidden" name="id" value={p.id} />
									<Bouton variante="discret" type="submit">
										Retirer<span class="visuellement-cache"> la part de {p.libelle}</span>
									</Bouton>
								</form>
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
			{#if data.peutSaisir && f.disponibles.length > 0 && f.aFinancer > 0}
				<div>
					<Bouton variante="secondaire" href={urlAvec({ affecter: '1' })} conserverFocus>
						Affecter une subvention
					</Bouton>
				</div>
			{/if}
		</section>
	{/if}

	{#if f.achats.length > 0}
		<section aria-labelledby="titre-achats">
			<h2 id="titre-achats" class="t-heading">Factures qui forment son coût</h2>
			<ul class="achats">
				{#each f.achats as a, i (`${a.operationId}-${i}`)}
					<li>
						<span class="t-caption">{formaterDateCourte(a.date)}</span>
						<a href={urlAvec({ op: String(a.operationId) })} data-sveltekit-reset="false"
							>{a.libelle}</a
						>
						<span class="montant">{formaterMontant(a.montant)}</span>
					</li>
				{/each}
			</ul>
		</section>
	{/if}
</div>

{#if data.peutSaisir}
	<Panneau
		ouvert={sortie}
		titre={b.sortie ? 'Modifier la sortie' : 'Vendre ou mettre au rebut'}
		{fermer}
		bind:modifie
	>
		<form
			id="form-sortie"
			class="pile"
			method="post"
			action="?/sortir"
			use:enhance={envoi.soumettre}
		>
			<input type="hidden" name="id" value={b.id} />
			{#if sortieFigee}
				<p class="t-caption t-muted">
					{sortieFigee} est clôturé et compte cette sortie : sa date et son motif ne changent plus.
				</p>
				<input type="hidden" name="le" value={b.sortie?.le} />
				<input type="hidden" name="motif" value={b.sortie?.motif} />
			{:else}
				<ChampListe
					etiquette="Motif"
					name="motif"
					options={[
						{ valeur: 'vente', libelle: 'Vendu' },
						{ valeur: 'rebut', libelle: 'Cassé, donné ou jeté' }
					]}
					bind:valeur={motif}
					erreur={erreurs.motif}
				/>
				<Champ
					etiquette="Date"
					name="le"
					type="date"
					required
					valeur={saisie.le ?? b.sortie?.le ?? ''}
					erreur={erreurs.le}
					aide="Ce qui reste de son coût compte ce jour-là, en dépense."
				/>
			{/if}
			{#if motif === 'vente'}
				<ChampListe
					etiquette="Recette de la vente"
					name="venteOperationId"
					options={[
						{ valeur: '', libelle: 'Pas encore saisie' },
						...f.recettes.map((r) => ({
							valeur: String(r.id),
							libelle: `${formaterDateCourte(r.date)}, ${r.libelle}, ${formaterMontant(r.prix)}`
						}))
					]}
					valeur={saisie.venteOperationId ?? String(b.sortie?.venteOperationId ?? '')}
					erreur={erreurs.venteOperationId}
					aide="Le prix se saisit comme une recette ordinaire, une par bien vendu. Vous pourrez la choisir plus tard."
				/>
			{/if}
			<ChampZone
				etiquette="Note"
				name="note"
				lignes={2}
				valeur={saisie.note ?? b.sortie?.note ?? ''}
			/>
		</form>
		{#snippet pied()}
			<Bouton type="submit" form="form-sortie" occupe={envoi.occupe}>Enregistrer</Bouton>
		{/snippet}
	</Panneau>
	<Panneau ouvert={affectation} titre="Affecter une subvention" {fermer} bind:modifie>
		<form
			id="form-affectation"
			class="pile"
			method="post"
			action="?/affecter"
			use:enhance={envoi.soumettre}
		>
			<input type="hidden" name="bienId" value={b.id} />
			<ChampListe
				etiquette="Subvention"
				name="subventionId"
				options={f.disponibles.map((s) => ({
					valeur: String(s.id),
					libelle: `${s.libelle}, ${formaterMontant(s.reste)} à affecter`
				}))}
				bind:valeur={subventionId}
				erreur={erreurs.subventionId}
			/>
			{#key montantPropose}
				<ChampMontant
					etiquette="Montant"
					name="montant"
					required
					valeur={saisie.montant ?? montantPropose}
					erreur={erreurs.montant}
					aide="Il reste {formaterMontant(f.aFinancer)} à financer sur ce bien."
				/>
			{/key}
		</form>
		{#snippet pied()}
			<Bouton type="submit" form="form-affectation" occupe={envoi.occupe}>Affecter</Bouton>
		{/snippet}
	</Panneau>
	<Panneau ouvert={modification} titre="Modifier {b.libelle}" {fermer} bind:modifie>
		<form
			id="form-bien"
			class="pile"
			method="post"
			action="?/modifier"
			use:enhance={envoi.soumettre}
		>
			<input type="hidden" name="id" value={b.id} />
			<Champ
				etiquette="Nom du bien"
				name="libelle"
				required
				valeur={saisie.libelle ?? b.libelle}
				erreur={erreurs.libelle}
				autocomplete="off"
			/>
			{#if f.figePar}
				<p class="t-caption t-muted">
					{f.figePar} est clôturé et compte déjà une part de ce bien : sa mise en service, sa durée et
					son Action ne changent plus.
				</p>
				<input type="hidden" name="miseEnService" value={b.miseEnService ?? ''} />
				<input type="hidden" name="dureeAnnees" value={b.dureeAnnees} />
				<input type="hidden" name="actionId" value={b.actionId ?? ''} />
			{:else}
				<Champ
					etiquette="Mise en service"
					name="miseEnService"
					type="date"
					valeur={saisie.miseEnService ?? b.miseEnService ?? ''}
					erreur={erreurs.miseEnService}
					aide="Le jour où il commence à servir. Vide s’il ne sert pas encore."
				/>
				<Champ
					etiquette="Durée d’usage, en années"
					name="dureeAnnees"
					inputmode="numeric"
					autocomplete="off"
					required
					valeur={saisie.dureeAnnees ?? String(b.dureeAnnees)}
					erreur={erreurs.dureeAnnees}
					aide="À décider avec une personne comptable."
				/>
				<ChampListe
					etiquette="Action"
					name="actionId"
					options={[
						{ valeur: '', libelle: 'Sans Action' },
						...data.actionsPossibles.map((a) => ({ valeur: String(a.id), libelle: a.libelle }))
					]}
					valeur={saisie.actionId ?? String(b.actionId ?? '')}
					erreur={erreurs.actionId}
					aide="Elle porte la part de chaque année."
				/>
			{/if}
		</form>
		{#snippet pied()}
			<Bouton type="submit" form="form-bien" occupe={envoi.occupe}>Enregistrer</Bouton>
		{/snippet}
	</Panneau>
{/if}

<style>
	.retour {
		display: inline-flex;
		align-items: center;
		gap: var(--espace-1);
		min-height: var(--espace-row);
		margin-bottom: var(--espace-1);
	}

	.corps,
	section {
		display: grid;
		gap: var(--espace-3);
	}

	.corps {
		gap: var(--espace-5);
		margin-top: var(--espace-4);
	}

	.pile {
		display: grid;
		gap: var(--espace-4);
	}

	.boutons {
		display: flex;
		flex-wrap: wrap;
		gap: var(--espace-2);
	}

	.fiche {
		display: flex;
		flex-wrap: wrap;
		gap: var(--espace-3) var(--espace-6);
	}

	.fiche .montant-lg {
		text-align: left;
	}

	.avenir td {
		color: var(--ink-muted);
	}

	.achats {
		border: 1px solid var(--border);
		border-radius: var(--rayon-lg);
		background: var(--surface-raised);
	}

	.achats li {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr) auto;
		align-items: center;
		gap: var(--espace-3);
		min-height: var(--espace-row);
		padding: var(--espace-2) var(--espace-3);
		overflow-wrap: anywhere;
	}

	.achats .part {
		grid-template-columns: minmax(0, 1fr) auto auto;
	}

	.achats li + li {
		border-top: 1px solid var(--border);
	}
</style>
