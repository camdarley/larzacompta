<script lang="ts">
	import { formaterDateCourte } from '#lib/domaine/dates.ts';
	import { goto, refreshAll } from '$app/navigation';
	import { ChevronDown, Ellipsis } from '@lucide/svelte';
	import { untrack } from 'svelte';
	import type { SommeASolder } from '#lib/domaine/creances/index.ts';
	import { exerciceDeDate } from '#lib/domaine/etats/soldes.ts';
	import { type Exercice } from '#lib/domaine/exercices.ts';
	import {
		LIBELLES_MODE_PAIEMENT,
		MODES_PAIEMENT,
		type ModePaiement
	} from '#lib/domaine/journal.ts';
	import { centimes, formaterMontant, lireMontant, type Centimes } from '#lib/domaine/montant.ts';
	import { dateProposee } from '#lib/domaine/operations/lecture.ts';
	import { aideRattachement, rattachable } from '#lib/domaine/operations/validation.ts';
	import type { ContexteSaisie, DetailOperation } from '#lib/domaine/operations/vues.ts';
	import type { LigneASaisir } from '#lib/domaine/releve/vues.ts';
	import { message, messageErreur, TEXTES, type CodeMessage } from '#lib/messages.ts';
	import { demander, envoyer } from '#lib/ui/api.ts';
	import AideTerme from '#lib/ui/AideTerme.svelte';
	import Bandeau from '#lib/ui/Bandeau.svelte';
	import Bouton from '#lib/ui/Bouton.svelte';
	import CalculPose from '#lib/ui/CalculPose.svelte';
	import Champ from '#lib/ui/Champ.svelte';
	import ChampListe from '#lib/ui/ChampListe.svelte';
	import ChampMontant from '#lib/ui/ChampMontant.svelte';
	import ChampZone from '#lib/ui/ChampZone.svelte';
	import Dialogue from '#lib/ui/Dialogue.svelte';
	import Menu from '#lib/ui/Menu.svelte';
	import Panneau from '#lib/ui/Panneau.svelte';
	import BlocPieces from '#lib/ui/piece/BlocPieces.svelte';
	import { demanderReconnexion } from '#lib/ui/reconnexion.svelte.ts';
	import SelecteurRecherche, { type OptionRecherche } from '#lib/ui/SelecteurRecherche.svelte';
	import { optionsActions } from '#lib/ui/options-actions.ts';
	import { afficherToast } from '#lib/ui/toasts.svelte.ts';
	import Touche from '#lib/ui/Touche.svelte';
	import { urlAvec } from '#lib/ui/url.ts';
	import BlocSommes from './BlocSommes.svelte';
	import BlocsOperation from './BlocsOperation.svelte';
	import QuestionPhase from './QuestionPhase.svelte';
	import ResteARepartir from './ResteARepartir.svelte';
	import { nouvelleCle, PAS_ENCORE_REGLE, Saisie, type Choix } from './saisie.svelte.ts';
	import type { NouveauBien } from './BienLigne.svelte';
	import Ventilation from './Ventilation.svelte';
	import VueOperation from './VueOperation.svelte';

	type Props = {
		contexte: ContexteSaisie;
		detail: DetailOperation | null;
		/** Modèle d'une duplication, ou Opération reçue d'un « Rendre cette somme ». */
		modele: DetailOperation | null;
		/** Ligne de relevé d'où part l'Opération : enregistrer la pointe aussi (FR-14). */
		ligne: LigneASaisir | null;
		/** Somme à solder : enregistrer crée l'Opération et son règlement. */
		solder: SommeASolder | null;
		sommes: SommeASolder[];
		rendre: boolean;
		/** Ligne de relevé SumUp : le net est connu, reste à répartir brut et frais (FR-24). */
		sumup: boolean;
		introuvable: boolean;
		intention: string | null;
		/** Depuis Caisses ou une Session : Comptes et mode déjà connus (FR-18, FR-19). */
		preselection: {
			compteId: number | null;
			/** Depuis Créances et Dettes, « Ajouter » : rien n'est encore payé. */
			aRegler: boolean;
			mode: ModePaiement | null;
			deId: number | null;
			versId: number | null;
		};
		exerciceRegarde: Exercice | null;
		peutSaisir: boolean;
		fermer: () => void;
	};

	let {
		contexte,
		detail,
		modele,
		ligne,
		solder,
		sommes,
		rendre,
		sumup,
		introuvable,
		intention,
		preselection,
		exerciceRegarde,
		peutSaisir,
		fermer
	}: Props = $props();

	const ACTIFS: readonly Choix[] = ['depense', 'recette', 'interne'];
	const AUTRES: readonly { choix: Choix; libelle: string }[] = [
		{ choix: 'remboursement', libelle: 'Remboursement d’un fournisseur' },
		{ choix: 'somme', libelle: 'Somme à rendre' },
		{ choix: 'compensee', libelle: 'Opération compensée' }
	];

	/** Hors d'un Exercice ouvert, une date proposée serait aussitôt refusée. */
	function exerciceDeSaisie() {
		if (exerciceRegarde?.statut === 'ouvert') return exerciceRegarde;
		const ouverts = contexte.exercices.filter((e) => e.statut === 'ouvert');
		return ouverts.at(-1) ?? null;
	}

	function compteParDefaut() {
		const actifs = contexte.comptes.filter((c) => c.actif);
		const recent = contexte.recents.comptes.find((id) => actifs.some((c) => c.id === id));
		return recent ?? actifs.find((c) => c.type === 'banque')?.id ?? actifs[0]?.id ?? null;
	}

	function etatInitial(): Saisie {
		const date = dateProposee(contexte.aujourdhui, exerciceDeSaisie());
		const s = new Saisie(date, compteParDefaut());
		const source = detail ?? modele;
		if (source) {
			s.charger(
				source.operation,
				exerciceDeDate(contexte.exercices, source.operation.date)?.id ?? null
			);
			if (detail) s.regleFixe = regleParOperation(detail);
			// Dupliquer un règlement ne règle rien de plus : la copie demande sa Nature.
			else if (s.lignes.length === 0 && !source.aRendre) s.ajouterLigne(centimes(0));
			// Dupliquer une somme à rendre d'avant la 1.3.0 en fait une Dette, comme les nouvelles.
			const ancienne = detail === null && source.resteARendre !== null;
			if (source.aRendre || ancienne) s.choix = 'somme';
		}
		if (detail === null && modele !== null) {
			s.date = date;
			s.parti = date;
			s.arrive = date;
		}
		if (rendre && modele) {
			s.choix = 'somme';
			s.rendDe = modele.operation.id;
			s.libelle = `Rendu : ${modele.operation.libelle}`;
			s.montant = montantTexte(modele.resteARendre ?? centimes(0));
			s.date = date;
		} else if (ligne) {
			reprendreLigne(s, ligne);
			if (solder) s.reprendreSommeDeLigne(solder);
		} else if (solder) {
			s.reprendreSomme(solder);
		} else if (detail === null && modele === null) {
			const voulue = intention as Choix | null;
			if (voulue && [...ACTIFS, ...AUTRES.map((a) => a.choix)].includes(voulue)) s.choix = voulue;
			s.compteId = preselection.aRegler ? PAS_ENCORE_REGLE : (preselection.compteId ?? s.compteId);
			s.modePaiement = preselection.mode ?? s.modePaiement;
			s.deId = preselection.deId ?? s.deId;
			s.versId = preselection.versId ?? s.versId;
		}
		return s;
	}

	/** Ce que l'Opération règle sur des sommes nées dans l'outil : cette part n'a pas de Ligne. */
	const regleParOperation = (d: DetailOperation) =>
		centimes(d.soldes.filter((s) => s.nee).reduce((t, s) => t + s.montant, 0));

	/** Date, montant, libellé et intention viennent du relevé : rien à ressaisir. */
	function reprendreLigne(s: Saisie, l: LigneASaisir) {
		const sortie = l.montant < 0;
		s.choix = sortie ? 'depense' : 'recette';
		s.compteId = l.compteId;
		s.deId = sortie ? l.compteId : null;
		s.versId = sortie ? null : l.compteId;
		s.date = l.date;
		s.parti = l.date;
		s.arrive = l.date;
		s.libelle = l.libelle;
		s.montant = montantTexte(centimes(Math.abs(l.montant)));
		s.surMontant();
		const [premiere] = s.lignes;
		if (premiere && l.rattachementId !== null) {
			premiere.rattachementId = l.rattachementId;
			premiere.rattachementOuvert = true;
		}
		if (l.chequeLu !== null) {
			s.modePaiement = 'cheque';
			s.reference = l.chequeLu;
		}
		if (sumup && l.sumup !== null) s.preparerSumup(l.sumup, natureFrais());
	}

	/** Les frais d'un premier versement vont aux frais bancaires, s'ils existent. */
	function natureFrais() {
		const n = contexte.natures.find((x) => x.actif && /^frais bancaires$/i.test(x.libelle));
		return n?.id ?? null;
	}

	function montantTexte(c: Centimes) {
		return formaterMontant(c).replace(/\s*€$/, '');
	}

	let saisie = $state.raw(untrack(etatInitial));
	let modifie = $state(false);
	let occupe = $state(false);
	let erreurs = $state<Record<string, string>>({});
	type Alerte = {
		ton: 'erreur' | 'regarder';
		texte: string;
		reessayer?: boolean;
		recharger?: boolean;
	};
	let alerte = $state<Alerte | null>(null);
	let zoneAlerte = $state<HTMLElement | null>(null);
	let zoneReste = $state<HTMLElement | null>(null);
	let confirmerAnnulation = $state(false);
	let relierOuvert = $state(false);
	let dernierEnvoi: (() => Promise<void>) | null = null;

	const estNouvelle = $derived(detail === null);
	/** Rien ne pourrait s'enregistrer : on ne laisse pas remplir le formulaire pour rien. */
	const sansExerciceOuvert = $derived(
		detail === null && !contexte.exercices.some((e) => e.statut === 'ouvert')
	);
	/** L'Avoir, et la Facture qu'il annule, ne se corrigent plus. */
	const factureLiee = $derived(detail?.document ?? null);
	const figeParDocument = $derived(factureLiee?.fige ?? false);
	const lectureSeule = $derived(
		introuvable ||
			!peutSaisir ||
			(detail !== null &&
				(detail.annulee || detail.figeePar !== null || detail.abandon || figeParDocument))
	);
	const verrouille = $derived(detail?.pointee ?? false);
	const texteSeul = $derived(detail?.specialisee ?? false);
	const interne = $derived(saisie.choix === 'interne');
	const compensee = $derived(saisie.choix === 'compensee');
	const somme = $derived(saisie.choix === 'somme');
	const ventilee = $derived(!interne && !compensee && !somme);
	const recetteSens = $derived(saisie.choix === 'recette' || saisie.choix === 'remboursement');

	const repartitionSumup = $derived(sumup && ligne?.sumup != null);
	/** Depuis le relevé, le montant est déjà juste : le focus va à ce qui reste à compléter. */
	const champInitial = $derived.by(() => {
		// Pointée, seuls le texte et la Pièce se corrigent : pas de focus sur un montant verrouillé.
		if (verrouille) return '#op-libelle';
		if (ligne === null) return undefined;
		if (repartitionSumup) return `#ligne-${saisie.lignes[1]?.cle}-montant`;
		const vide = saisie.lignes.find((l) => !l.natureId);
		return vide ? `#ligne-${vide.cle}-nature` : undefined;
	});
	const titre = $derived(
		introuvable
			? 'Opération introuvable'
			: repartitionSumup
				? 'Répartir brut et frais'
				: (detail?.operation.libelle ?? 'Nouvelle Opération')
	);

	function options(
		liste: readonly { id: number; libelle: string; actif: boolean }[],
		gardes: readonly (number | null)[]
	): OptionRecherche[] {
		return liste
			.filter((x) => x.actif || gardes.includes(x.id))
			.map(({ id, libelle }) => ({ id, libelle }));
	}

	const idsLignes = $derived(saisie.lignes.map((l) => l.natureId));
	const idsActions = $derived(saisie.lignes.map((l) => l.actionId));
	let naturesCreees = $state<OptionRecherche[]>([]);
	let actionsCreees = $state<OptionRecherche[]>([]);

	const natures = $derived([
		...options(
			contexte.natures.filter(
				(n) =>
					idsLignes.includes(n.id) ||
					(n.codeSysteme === null && !(factureLiee !== null && n.neutre))
			),
			[...idsLignes, saisie.natureFactureId, saisie.natureVentesId]
		),
		...naturesCreees
	]);
	/** Rien n'y désigne un bien : une facture de matériel se saisit en Dépense. */
	const naturesCompensee = $derived(
		natures.filter((n) => !naturesDeBien.has(n.id) && !naturesDeSubvention.has(n.id))
	);
	const actions = $derived([
		...optionsActions(contexte.actions, [
			...idsActions,
			saisie.actionFactureId,
			saisie.actionVentesId
		]),
		...actionsCreees
	]);
	const comptes = $derived(
		options(contexte.comptes, [saisie.compteId, saisie.deId, saisie.versId])
	);
	/** La somme naît avec l'Opération : une fois enregistrée, « Réglé par » ne passe plus de l'un à l'autre. */
	const attendReglement = $derived(detail !== null && detail.reglement !== null);
	const peutAttendre = $derived(
		ventilee &&
			ligne === null &&
			solder === null &&
			saisie.sommes.length === 0 &&
			(estNouvelle || attendReglement)
	);
	/** Une Dépense paie une Dette, une Recette encaisse une Créance : le reste n'en règle pas. */
	const peutRegler = $derived(
		estNouvelle &&
			!saisie.aRegler &&
			!repartitionSumup &&
			modele === null &&
			(saisie.choix === 'depense' || saisie.choix === 'recette')
	);
	const reglePar = $derived(
		peutAttendre ? [...comptes, { id: PAS_ENCORE_REGLE, libelle: 'Pas encore réglé' }] : comptes
	);

	const exerciceDeLaDate = $derived(exerciceDeDate(contexte.exercices, saisie.date));
	const rattachables = $derived(
		exerciceDeLaDate
			? contexte.exercices.filter(
					(e) => e.id !== exerciceDeLaDate.id && rattachable(e, exerciceDeLaDate)
				)
			: []
	);
	const aideSuivant = $derived(aideRattachement(contexte.exercices, exerciceDeLaDate));
	let telephone = $state(false);

	$effect(() => {
		const m = window.matchMedia('(max-width: 639.98px)');
		telephone = m.matches;
		const suivre = () => (telephone = m.matches);
		m.addEventListener('change', suivre);
		return () => m.removeEventListener('change', suivre);
	});

	function choisir(c: Choix) {
		if (saisie.choix !== c) saisie.viderSommes();
		saisie.choix = c;
		// Ces formes déplacent de l'argent : elles demandent un Compte.
		if (saisie.aRegler && !ventilee) {
			saisie.compteId = compteParDefaut();
			saisie.deId ||= saisie.compteId;
		}
		modifie = true;
		alerte = null;
		erreurs = {};
		for (const l of saisie.lignes) l.reduction = c === 'remboursement';
	}

	async function creerVolee(
		chemin: string,
		libelle: string,
		liste: OptionRecherche[],
		nom: { phrase: (l: string) => string; retirer: (id: number) => void }
	) {
		const r = await envoyer<{ id: number; libelle: string }>(chemin, { libelle });
		if (r.type === 'ok') {
			const { id } = r.valeur;
			liste.push(r.valeur);
			// Une flèche de trop crée vite un doublon : le geste se reprend aussitôt.
			afficherToast(nom.phrase(r.valeur.libelle), {
				libelle: 'Annuler',
				faire: async () => {
					const retrait = await envoyer(`${chemin}/${id}/retirer`);
					if (retrait.type !== 'ok') return;
					liste.splice(
						liste.findIndex((o) => o.id === id),
						1
					);
					nom.retirer(id);
				}
			});
			return id;
		}
		traiterEchec(r, () => Promise.resolve());
		return null;
	}

	const naturesDeBien = $derived(
		new Set(contexte.natures.flatMap((n) => (n.role === 'immobilisation' ? [n.id] : [])))
	);
	const naturesDeSubvention = $derived(
		new Set(contexte.natures.flatMap((n) => (n.role === 'subvention_investissement' ? [n.id] : [])))
	);
	let subventionsCreees = $state<OptionRecherche[]>([]);
	const optionsSubventions = $derived([
		...contexte.subventions.map((s) => ({ id: s.id, libelle: s.libelle })),
		...subventionsCreees.filter((s) => !contexte.subventions.some((x) => x.id === s.id))
	]);

	async function creerSubvention(texte: string): Promise<number | null> {
		const r = await envoyer<{ id: number; libelle: string }>('/api/subventions', {
			libelle: texte
		});
		if (r.type !== 'ok') {
			traiterEchec(r, () => Promise.resolve());
			return null;
		}
		const { id, libelle } = r.valeur;
		subventionsCreees.push({ id, libelle });
		afficherToast(`La subvention ${libelle} est créée.`, {
			libelle: 'Annuler',
			faire: async () => {
				const retrait = await envoyer(`/api/subventions/${id}/retirer`);
				if (retrait.type !== 'ok') {
					afficherToast(
						retrait.type === 'refus' ? messageErreur(retrait.erreur) : message('erreur_serveur')
					);
					return;
				}
				subventionsCreees = subventionsCreees.filter((x) => x.id !== id);
				for (const l of saisie.lignes) if (l.subventionId === id) l.subventionId = null;
			}
		});
		return id;
	}

	let biensCrees = $state<OptionRecherche[]>([]);
	const optionsBiens = $derived([
		// Un remboursement ou une facture oubliée arrive parfois après la sortie.
		...contexte.biens.map((b) => ({
			id: b.id,
			libelle: b.libelle,
			...(b.sortie === null ? {} : { detail: `sorti le ${formaterDateCourte(b.sortie.le)}` })
		})),
		...biensCrees.filter((b) => !contexte.biens.some((x) => x.id === b.id))
	]);

	async function creerBien(b: NouveauBien): Promise<number | Record<string, string>> {
		const r = await envoyer<{ id: number; libelle: string }>('/api/biens', b);
		if (r.type === 'ok') {
			const { id, libelle } = r.valeur;
			biensCrees.push({ id, libelle });
			afficherToast(`Le bien ${libelle} est créé.`, {
				libelle: 'Annuler',
				faire: async () => {
					const retrait = await envoyer(`/api/biens/${id}/retirer`);
					if (retrait.type !== 'ok') {
						afficherToast(
							retrait.type === 'refus' ? messageErreur(retrait.erreur) : message('erreur_serveur')
						);
						return;
					}
					biensCrees = biensCrees.filter((x) => x.id !== id);
					for (const l of saisie.lignes) if (l.bienId === id) l.bienId = null;
				}
			});
			return id;
		}
		if (r.type === 'refus') {
			const champs = (r.erreur.details?.champs ?? {}) as Record<string, CodeMessage>;
			if (Object.keys(champs).length > 0) {
				return Object.fromEntries(Object.entries(champs).map(([k, c]) => [k, message(c)]));
			}
			const champ = r.erreur.details?.champ;
			return { [champ === 'dureeAnnees' ? champ : 'libelle']: messageErreur(r.erreur) };
		}
		traiterEchec(r, () => Promise.resolve());
		return {};
	}

	const natureVolee = {
		phrase: (l: string) => `La Nature ${l} est créée.`,
		retirer: (id: number) => {
			for (const l of saisie.lignes) if (l.natureId === id) l.natureId = null;
		}
	};
	const actionVolee = {
		phrase: (l: string) => `L’Action ${l} est créée.`,
		retirer: (id: number) => {
			for (const l of saisie.lignes) if (l.actionId === id) l.actionId = null;
		}
	};

	// Suggestion : préremplit la première Ligne, n'enregistre jamais rien.
	let attente: ReturnType<typeof setTimeout> | undefined;

	function surLibelle() {
		clearTimeout(attente);
		if (!estNouvelle || (saisie.choix !== 'depense' && saisie.choix !== 'recette')) return;
		attente = setTimeout(demanderSuggestion, 200);
	}

	async function demanderSuggestion() {
		const [l] = saisie.lignes;
		if (l === undefined || (l.natureId !== null && l.suggestion === null)) return;
		const q = new URLSearchParams({ libelle: saisie.libelle, intention: saisie.choix });
		const r = await demander<{ natureId: number; actionId: number | null; note: string } | null>(
			`/api/suggestions?${q}`
		);
		if (r.type !== 'ok') return;
		if (r.valeur === null) {
			if (l.suggestion !== null) {
				l.natureId = null;
				l.actionId = null;
				l.suggestion = null;
			}
			return;
		}
		l.natureId = r.valeur.natureId;
		l.actionId = r.valeur.actionId;
		l.suggestion = r.valeur.note;
	}

	type Lu = { ok: true; valeur: Centimes } | { ok: false };

	function montantPositif(texte: string, champ: string, requis = true): Lu {
		const net = texte.trim();
		if (net === '') {
			if (requis) erreurs[champ] = message('champ_requis');
			return { ok: false };
		}
		const r = lireMontant(net);
		if (!r.ok || r.valeur <= 0) {
			erreurs[champ] = message('montant_invalide');
			return { ok: false };
		}
		return { ok: true, valeur: r.valeur };
	}

	const enTete = () => ({
		libelle: saisie.libelle.trim(),
		reference: saisie.reference || null,
		modePaiement: (saisie.aRegler ? null : saisie.modePaiement || null) as ModePaiement | null,
		note: saisie.note || null,
		tiers: saisie.tiers || null,
		sansPiece: saisie.sansPiece
	});

	/** Contrôle ce qui se voit sans le serveur, puis prépare l'envoi. Rien ne sort si un champ manque. */
	function preparer(): Record<string, unknown> | null {
		erreurs = {};
		const requis = (valeur: unknown, champ: string) => {
			if (valeur === null || valeur === '') erreurs[champ] = message('champ_requis');
		};

		if (interne) {
			const m = montantPositif(saisie.montant, 'montant');
			requis(saisie.deId, 'deId');
			requis(saisie.versId, 'versId');
			if (saisie.deId !== null && saisie.deId === saisie.versId) {
				erreurs.versId = 'Choisissez deux Comptes différents.';
			}
			requis(saisie.parti, 'parti');
			requis(saisie.arrive, 'arrive');
			if (!m.ok || Object.keys(erreurs).length > 0) return null;
			const nom = (id: number | null) => contexte.comptes.find((c) => c.id === id)?.libelle ?? '';
			return {
				forme: 'interne',
				libelle:
					saisie.libelle.trim() || `Virement de ${nom(saisie.deId)} vers ${nom(saisie.versId)}`,
				note: saisie.note || null,
				reference: saisie.reference || null,
				deId: saisie.deId,
				versId: saisie.versId,
				montant: m.valeur,
				parti: saisie.parti,
				arrive: saisie.arrive
			};
		}

		requis(saisie.libelle.trim(), 'libelle');
		requis(saisie.compteId, 'compteId');
		requis(saisie.date, 'date');

		if (compensee) {
			const facture = montantPositif(saisie.facture, 'facture');
			const ventes = montantPositif(saisie.ventes, 'ventes');
			requis(saisie.natureFactureId, 'ligneFacture.natureId');
			requis(saisie.natureVentesId, 'ligneVentes.natureId');
			if (!facture.ok || !ventes.ok || Object.keys(erreurs).length > 0) return null;
			return {
				forme: 'compensee',
				...enTete(),
				tiers: saisie.libelle.trim(),
				compteId: saisie.compteId,
				date: saisie.date,
				facture: facture.valeur,
				ventes: ventes.valeur,
				ligneFacture: { natureId: saisie.natureFactureId, actionId: saisie.actionFactureId },
				ligneVentes: { natureId: saisie.natureVentesId, actionId: saisie.actionVentesId }
			};
		}

		const m = montantPositif(saisie.montant, 'montant');

		if (saisie.aRegler) requis(saisie.tiers.trim(), 'tiers');
		if (chequeEmis && !somme) {
			if (detail === null || detail.operation.modePaiement !== 'cheque') {
				requis(saisie.reference.trim(), 'reference');
			}
			requis(saisie.tiers.trim(), 'tiers');
		}

		if (somme) {
			if (saisie.rendDe === null) requis(saisie.tiers.trim(), 'tiers');
			if (!m.ok || Object.keys(erreurs).length > 0) return null;
			return {
				forme: 'standard',
				...enTete(),
				intention: saisie.rendDe === null ? 'recette' : 'depense',
				compteId: saisie.compteId,
				date: saisie.date,
				montant: m.valeur,
				...(saisie.rendDe === null ? { aRendre: true } : { rendDe: saisie.rendDe }),
				lignes:
					saisie.rendDe === null
						? []
						: [
								{
									montant: m.valeur,
									contraire: false,
									reduction: false,
									natureId: contexte.natureSommeARendre,
									actionId: null
								}
							]
			};
		}

		for (const [i, p] of saisie.sommes.entries()) {
			montantPositif(p.montant, `parts.${i}`);
		}
		const lignes = saisie.lignes.map((l, i) => {
			const lu = montantPositif(l.montant, `lignes.${i}.montant`);
			requis(l.natureId, `lignes.${i}.natureId`);
			return {
				montant: lu.ok ? lu.valeur : 0,
				contraire: l.contraire,
				reduction: l.reduction,
				natureId: l.natureId,
				actionId: l.actionId,
				exerciceRattachementId: l.rattachementId,
				note: l.note || null,
				immobilisationId: l.natureId !== null && naturesDeBien.has(l.natureId) ? l.bienId : null,
				subventionId:
					l.natureId !== null && naturesDeSubvention.has(l.natureId) ? l.subventionId : null
			};
		});
		if (!m.ok || Object.keys(erreurs).length > 0) return null;

		if (saisie.reste !== 0) {
			const montant = formaterMontant(centimes(Math.abs(saisie.reste)));
			alerte = {
				ton: 'regarder',
				texte: messageErreur({
					code: saisie.reste > 0 ? 'ventilation_incomplete' : 'ventilation_excedent',
					details: { montant }
				})
			};
			zoneReste?.focus();
			return null;
		}

		return {
			forme: 'standard',
			...enTete(),
			intention: recetteSens ? 'recette' : 'depense',
			compteId: saisie.aRegler ? null : saisie.compteId,
			date: saisie.date,
			montant: m.valeur,
			lignes
		};
	}

	function partsEnvoyees() {
		return saisie.sommes.flatMap((p) => {
			const lu = lireMontant(p.montant);
			return lu.ok ? [{ creanceId: p.somme.id, montant: lu.valeur }] : [];
		});
	}

	function focusPremiereErreur() {
		queueMicrotask(() => {
			const champ = document.querySelector<HTMLElement>('.ape-panneau [aria-invalid="true"]');
			champ?.focus();
		});
	}

	function traiterEchec(
		r: Exclude<Awaited<ReturnType<typeof envoyer>>, { type: 'ok' }>,
		reessayer: () => Promise<void>
	) {
		dernierEnvoi = reessayer;
		if (r.type === 'session') {
			demanderReconnexion();
		} else if (r.type === 'reseau') {
			alerte = { ton: 'regarder', texte: message('reseau_coupe'), reessayer: true };
		} else if (r.type === 'serveur') {
			alerte = { ton: 'erreur', texte: message('erreur_serveur'), reessayer: true };
		} else if (r.erreur.code === 'saisie_invalide') {
			const champs = (r.erreur.details?.champs ?? {}) as Record<string, CodeMessage>;
			erreurs = Object.fromEntries(Object.entries(champs).map(([k, c]) => [k, message(c)]));
			focusPremiereErreur();
		} else if (r.erreur.code === 'modification_concurrente') {
			alerte = { ton: 'regarder', texte: messageErreur(r.erreur), recharger: true };
		} else if (typeof r.erreur.details?.champ === 'string') {
			erreurs = { [r.erreur.details.champ]: messageErreur(r.erreur) };
			focusPremiereErreur();
		} else {
			alerte = { ton: 'erreur', texte: messageErreur(r.erreur) };
		}
		queueMicrotask(() => {
			if (alerte) zoneAlerte?.scrollIntoView({ block: 'nearest' });
		});
	}

	async function envoyerSaisie(continuer: boolean) {
		if (occupe) return;
		alerte = null;
		const corps = preparer();
		if (corps === null) {
			focusPremiereErreur();
			return;
		}
		const lancer = async () => {
			if (occupe) return;
			occupe = true;
			alerte = null;
			const pieces = saisie.pieces.map((p) => p.id);
			const r = detail
				? await envoyer<{ id: number }>(`/api/operations/${detail.operation.id}`, {
						version: detail.operation.version,
						cle: saisie.cle,
						phases: phases(),
						saisie: corps
					})
				: ligne
					? await envoyer<{ id: number }>('/api/pointage/depuis-ligne', {
							ligneId: ligne.id,
							cle: saisie.cle,
							saisie: corps,
							pieces,
							...(saisie.sommes.length > 0 ? { parts: partsEnvoyees() } : {})
						})
					: saisie.sommes.length > 0
						? await envoyer<{ id: number }>('/api/creances/solder', {
								cle: saisie.cle,
								saisie: corps,
								pieces,
								phases: phases(),
								parts: partsEnvoyees()
							})
						: await envoyer<{ id: number }>('/api/operations', {
								...corps,
								cle: saisie.cle,
								phases: phases(),
								pieces
							});
			occupe = false;
			if (r.type !== 'ok') {
				traiterEchec(r, lancer);
				return;
			}
			modifie = false;
			if (ligne) {
				// La file voit le Pointage avant que le panneau se ferme, et active la ligne suivante.
				await refreshAll();
				fermer();
				return;
			}
			afficherToast(TEXTES.enregistre);
			if (continuer) {
				const garde = { date: saisie.date, compte: saisie.compteId, choix: saisie.choix };
				saisie = new Saisie(garde.date, garde.compte);
				if (garde.choix !== 'remboursement') saisie.choix = garde.choix;
				erreurs = {};
				await refreshAll();
				document.querySelector<HTMLElement>('.ape-panneau input:not([type=hidden])')?.focus();
			} else {
				fermer();
				await refreshAll();
			}
		};
		await lancer();
	}

	async function annuler() {
		if (detail === null || occupe) return;
		occupe = true;
		const r = await envoyer(`/api/operations/${detail.operation.id}/annuler`);
		occupe = false;
		confirmerAnnulation = false;
		if (r.type === 'ok') {
			afficherToast('Opération annulée.');
			await refreshAll();
		} else {
			traiterEchec(r, annuler);
		}
	}

	async function retrouverOrigine(id: number | null) {
		saisie.origineId = id;
		if (id === null) return;
		const r = await demander<DetailOperation>(`/api/operations/${id}`);
		if (r.type !== 'ok') return;
		const op = r.valeur.operation;
		// Un remboursement encore attendu le reste, quel que soit le Compte qui a payé.
		if (!saisie.aRegler) saisie.compteId = op.cotes[0]?.compteId ?? saisie.compteId;
		saisie.libelle ||= `Remboursement ${op.libelle}`;
		const [plusGrande] = [...op.lignes].sort((a, b) => Math.abs(b.montant) - Math.abs(a.montant));
		const [l] = saisie.lignes;
		if (l && plusGrande) {
			l.natureId = plusGrande.natureId;
			l.actionId = plusGrande.actionId;
			l.bienId = plusGrande.immobilisationId ?? null;
			l.subventionId = plusGrande.subventionId ?? null;
			l.reduction = true;
			l.suggestion = null;
		}
	}

	async function chercherDepenses(texte: string): Promise<OptionRecherche[]> {
		const r = await demander<{ id: number; libelle: string; montant: Centimes }[]>(
			`/api/operations/candidats?q=${encodeURIComponent(texte)}&sens=depense`
		);
		if (r.type !== 'ok') return [];
		return r.valeur.map((o) => ({
			id: o.id,
			libelle: o.libelle,
			detail: formaterMontant(centimes(Math.abs(o.montant)))
		}));
	}

	function surTouche(e: KeyboardEvent) {
		if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !lectureSeule) {
			e.preventDefault();
			envoyerSaisie(false);
		}
	}

	const modes = [
		{ valeur: '', libelle: 'Non précisé' },
		...MODES_PAIEMENT.map((m) => ({ valeur: m, libelle: LIBELLES_MODE_PAIEMENT[m] }))
	];
	const libelleAutre = $derived(AUTRES.find((a) => a.choix === saisie.choix)?.libelle ?? 'Autre');
	const nomAutre = $derived(
		libelleAutre === 'Autre' ? 'Autre intention' : `${libelleAutre}, autre intention`
	);
	const estCheque = $derived(saisie.modePaiement === 'cheque' && !saisie.aRegler);
	/** Une Dépense par chèque entre au registre. Un chèque reçu, lui, a sa page. */
	const chequeEmis = $derived(estCheque && !recetteSens);

	/** Côtés sur une caisse dont le Comptage final tombe ce jour-là : eux seuls demandent (AD-10). */
	const cotesEnQuestion = $derived.by(() => {
		const cotes: { compteId: number | null; date: string; sortant: boolean }[] = interne
			? [
					{ compteId: saisie.deId, date: saisie.parti, sortant: true },
					{ compteId: saisie.versId, date: saisie.arrive, sortant: false }
				]
			: [
					{
						compteId: saisie.compteId,
						date: saisie.date,
						sortant: somme ? saisie.rendDe !== null : !recetteSens
					}
				];
		return cotes.filter((c) =>
			contexte.sessions.some(
				(s) => s.compteId === c.compteId && s.dateFinale === c.date && (!s.cloturee || !interne)
			)
		);
	});
	/** Session déjà clôturée, réponse « pendant » : sa Recette est à revoir, autant le dire ici. */
	const recetteAReprendre = $derived(
		cotesEnQuestion.some(
			(c) =>
				reponse(c) !== c.sortant &&
				contexte.sessions.some((s) => s.compteId === c.compteId && s.cloturee)
		)
	);
	/** Réponses touchées. Sinon : Oui pour un transfert ou un dépôt, Non pour une dépense. */
	let reponses = $state<Record<string, boolean>>({});
	const reponse = (c: { compteId: number | null; sortant: boolean }) =>
		reponses[String(c.compteId)] ?? (interne ? c.sortant : false);
	const nomCompte = (id: number | null) => contexte.comptes.find((c) => c.id === id)?.libelle ?? '';
	const questionPhase = (c: { compteId: number | null; sortant: boolean }) => {
		const base = c.sortant
			? 'Cette somme était-elle encore dans la caisse au Comptage final ?'
			: 'Cette somme était-elle déjà dans la caisse au Comptage final ?';
		return cotesEnQuestion.length > 1 ? `${nomCompte(c.compteId)} : ${base}` : base;
	};
	/** Sortie encore en caisse, ou entrée pas encore là : elle a bougé après le Comptage. */
	function phases() {
		return Object.fromEntries(
			cotesEnQuestion.map((c) => [
				String(c.compteId),
				reponse(c) === c.sortant ? 'apres_comptage' : 'pendant'
			])
		);
	}
	const facture = $derived(lireMontant(saisie.facture));
	const ventes = $derived(lireMontant(saisie.ventes));
	const termesCompensee = $derived([
		{ libelle: 'Facture', montant: facture.ok ? facture.valeur : centimes(0) },
		{
			libelle: 'Ventes encaissées',
			montant: ventes.ok ? ventes.valeur : centimes(0),
			signe: '−' as const
		}
	]);
	const differentielAffiche = $derived(centimes(-saisie.ecart));
	const phraseCompensee = $derived(
		saisie.ecart === 0
			? 'Aucun mouvement sur le Compte : la facture et les ventes s’équilibrent.'
			: saisie.ecart < 0
				? `Seul le différentiel de ${formaterMontant(differentielAffiche)} touche le Compte.`
				: `Seul le différentiel touche le Compte : ${formaterMontant(saisie.ecart)} entrent.`
	);
</script>

{#snippet champMontant()}
	<ChampMontant
		etiquette={saisie.choix === 'remboursement'
			? 'Montant reçu'
			: saisie.rendDe !== null
				? 'Montant rendu'
				: 'Montant'}
		id="op-montant"
		name="montant"
		bind:valeur={saisie.montant}
		erreur={erreurs.montant}
		lectureSeule={verrouille || texteSeul || factureLiee !== null}
		oninput={() => saisie.surMontant()}
		onsortie={() => saisie.surMontant()}
	/>
{/snippet}

{#snippet champDate()}
	<Champ
		etiquette="Date"
		id="op-date"
		name="date"
		type="date"
		bind:valeur={saisie.date}
		erreur={erreurs.date}
		lectureSeule={texteSeul || factureLiee !== null}
	/>
{/snippet}

{#snippet champCompte()}
	<SelecteurRecherche
		etiquette={ventilee ? 'Réglé par' : 'Compte'}
		id="op-compte"
		options={reglePar}
		bind:valeur={saisie.compteId}
		recents={contexte.recents.comptes}
		erreur={erreurs.compteId}
		lectureSeule={verrouille || texteSeul || attendReglement}
	>
		{#snippet terme()}
			<AideTerme ancre={saisie.aRegler ? 'a-regler' : 'compte'}>
				{ventilee ? 'Réglé par' : 'Compte'}
			</AideTerme>
		{/snippet}
	</SelecteurRecherche>
{/snippet}

<Panneau ouvert {titre} {fermer} bind:modifie {surTouche} {champInitial}>
	{#snippet actionsTete()}
		{#if detail && peutSaisir && !detail.annulee}
			<Menu nom="Actions de l’Opération" flottant classe="bouton-tete">
				{#snippet bouton()}<Ellipsis size={20} strokeWidth={1.75} aria-hidden="true" />{/snippet}
				{#if detail.resteARendre}
					<button
						type="button"
						onclick={() =>
							goto(urlAvec({ op: 'nouvelle', rendre: String(detail?.operation.id) }), {
								reset: false
							})}
					>
						Rendre cette somme
					</button>
				{/if}
				{#if !detail.specialisee && !detail.abandon && !factureLiee}
					<button
						type="button"
						onclick={() =>
							goto(urlAvec({ op: 'nouvelle', depuis: String(detail?.operation.id) }), {
								reset: false
							})}
					>
						Dupliquer
					</button>
				{/if}
				<button type="button" onclick={() => (relierOuvert = true)}>
					Relier à une autre Opération
				</button>
				{#if (!lectureSeule || (detail.abandon && !detail.figeePar)) && !detail.specialisee && !factureLiee}
					<button type="button" onclick={() => (confirmerAnnulation = true)}>
						Annuler l’Opération
					</button>
				{/if}
			</Menu>
		{/if}
	{/snippet}

	{#if introuvable}
		<Bandeau ton="regarder">{message('element_introuvable')}</Bandeau>
	{:else if sansExerciceOuvert}
		<div class="sans-exercice">
			<Bandeau ton="regarder">{TEXTES.aucun_exercice_ouvert}</Bandeau>
			<Bouton href="/reglages/exercices">Ouvrir l’Exercice suivant</Bouton>
		</div>
	{:else}
		<div
			class="etats"
			class:garni={alerte ||
				detail?.annulee ||
				detail?.figeePar ||
				detail?.specialisee ||
				detail?.abandon ||
				factureLiee ||
				detail?.pointee}
			bind:this={zoneAlerte}
		>
			{#if alerte}
				<Bandeau ton={alerte.ton} alerte>
					{alerte.texte}
					{#snippet action()}
						{#if alerte?.reessayer}
							<Bouton variante="secondaire" {occupe} onclick={() => dernierEnvoi?.()}
								>Réessayer</Bouton
							>
						{:else if alerte?.recharger}
							<Bouton
								variante="secondaire"
								onclick={async () => {
									await refreshAll();
									saisie = etatInitial();
									saisie.cle = nouvelleCle();
									alerte = null;
									modifie = false;
								}}
							>
								Recharger
							</Bouton>
						{/if}
					{/snippet}
				</Bandeau>
			{/if}
			{#if detail?.annulee}
				<Bandeau ton="fige">
					Cette Opération est annulée. Elle reste visible ici, et sort de tous les calculs.
				</Bandeau>
			{:else if detail?.figeePar}
				<Bandeau ton="fige">
					{messageErreur({ code: 'exercice_cloture', details: { exercice: detail.figeePar } })}
				</Bandeau>
			{:else if detail?.specialisee && !lectureSeule}
				<Bandeau ton="info">
					{message('operation_geree_ailleurs')}
					{#if detail.sessionRecette !== null}
						<a href="/sessions/{detail.sessionRecette}">Changer sa Nature dans la Session</a>
					{/if}
				</Bandeau>
			{:else if factureLiee}
				<Bandeau ton="info">
					{message(
						figeParDocument
							? 'operation_d_avoir'
							: factureLiee.type === 'avoir'
								? 'operation_d_avoir_complete'
								: 'operation_de_facture'
					)}
					{#if peutSaisir}
						<a href="/factures/{factureLiee.id}">
							{factureLiee.type === 'avoir' ? 'Voir l’Avoir' : 'Voir la Facture'} n° {factureLiee.numero}
						</a>
					{/if}
				</Bandeau>
			{:else if detail?.abandon}
				<Bandeau ton="info">{detail.gardee ? TEXTES.garde_lecture : TEXTES.abandon_lecture}</Bandeau
				>
			{:else if detail?.pointee && !lectureSeule}
				<Bandeau ton="info">{message('cote_pointe')}</Bandeau>
			{/if}
		</div>

		{#if lectureSeule && detail}
			<VueOperation
				operation={detail.operation}
				comptes={contexte.comptes}
				natures={contexte.natures}
				biens={contexte.biens}
				subventions={contexte.subventions}
				actions={contexte.actions}
				exercices={contexte.exercices}
				exerciceCourantId={exerciceDeDate(contexte.exercices, detail.operation.date)?.id ?? null}
			/>
		{:else if !lectureSeule}
			{#if solder}
				<BlocSommes {saisie} {sommes} {erreurs} montantFixe={ligne !== null} depart />
			{:else if !texteSeul && !verrouille && !factureLiee && (estNouvelle || saisie.choix === 'depense' || saisie.choix === 'recette')}
				<div class="intentions" role="group" aria-label="Intention">
					<button
						type="button"
						aria-pressed={saisie.choix === 'depense'}
						onclick={() => choisir('depense')}
					>
						Dépense
					</button>
					<button
						type="button"
						aria-pressed={saisie.choix === 'recette'}
						onclick={() => choisir('recette')}
					>
						Recette
					</button>
					{#if estNouvelle && saisie.rendDe === null}
						<button type="button" aria-pressed={interne} onclick={() => choisir('interne')}>
							Entre Comptes
						</button>
						<Menu
							nom={nomAutre}
							flottant
							classe={libelleAutre === 'Autre' ? 'bouton-autre' : 'bouton-autre choisi'}
						>
							{#snippet bouton()}
								<span>{libelleAutre}</span>
								<ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" />
							{/snippet}
							{#each AUTRES as a (a.choix)}
								<button type="button" onclick={() => choisir(a.choix)}>{a.libelle}</button>
							{/each}
						</Menu>
					{/if}
				</div>
			{/if}

			<div class="formulaire">
				{#each cotesEnQuestion as c (c.compteId)}
					<QuestionPhase
						nom="phase-{c.compteId}"
						question={questionPhase(c)}
						valeur={reponse(c)}
						changer={(v) => {
							reponses[String(c.compteId)] = v;
							modifie = true;
						}}
					/>
				{/each}
				{#if recetteAReprendre}
					<p class="note-forme t-caption">
						Cette Session est clôturée. Il faudra la rouvrir pour revoir sa Recette d’espèces.
					</p>
				{/if}
				{#if interne}
					<p class="note-forme t-caption">
						Ne compte ni en recette, ni en dépense.
						<AideTerme ancre="mouvement-interne">Mouvement interne</AideTerme>
					</p>
					<div class="deux">
						<SelecteurRecherche
							etiquette="De"
							id="op-de"
							options={comptes}
							bind:valeur={saisie.deId}
							recents={contexte.recents.comptes}
							erreur={erreurs.deId}
							lectureSeule={verrouille}
						/>
						<SelecteurRecherche
							etiquette="Vers"
							id="op-vers"
							options={comptes}
							bind:valeur={saisie.versId}
							recents={contexte.recents.comptes}
							erreur={erreurs.versId}
							lectureSeule={verrouille}
						/>
					</div>
					{@render champMontant()}
					<div class="deux">
						<Champ
							etiquette="Parti le"
							id="op-parti"
							name="parti"
							type="date"
							bind:valeur={saisie.parti}
							erreur={erreurs.parti ?? erreurs.date}
						/>
						<Champ
							etiquette="Arrivé le"
							id="op-arrive"
							name="arrive"
							type="date"
							bind:valeur={saisie.arrive}
							erreur={erreurs.arrive}
						/>
					</div>
					<Champ
						etiquette="Libellé"
						id="op-libelle"
						name="libelle"
						bind:valeur={saisie.libelle}
						aide="Facultatif : « Virement de CCP vers Livret » par défaut."
						autocomplete="off"
					/>
				{:else if compensee}
					<p class="note-forme t-caption">
						<AideTerme ancre="operation-compensee">Opération compensée</AideTerme> : la facture et les
						ventes comptent pour l’Action, seul le différentiel touche le Compte.
					</p>
					<Champ
						etiquette="Fournisseur"
						id="op-libelle"
						name="libelle"
						bind:valeur={saisie.libelle}
						erreur={erreurs.libelle}
						autocomplete="off"
					/>
					<div class="deux">
						{@render champDate()}
						{@render champCompte()}
					</div>
					<div class="deux">
						<ChampMontant
							etiquette="Facture totale"
							id="op-facture"
							name="facture"
							bind:valeur={saisie.facture}
							erreur={erreurs.facture}
							lectureSeule={verrouille}
						/>
						<ChampMontant
							etiquette="Ventes encaissées par le fournisseur"
							id="op-ventes"
							name="ventes"
							bind:valeur={saisie.ventes}
							erreur={erreurs.ventes}
							lectureSeule={verrouille}
						/>
					</div>
					<div class="pose">
						<CalculPose
							termes={termesCompensee}
							totalLibelle="Différentiel"
							total={differentielAffiche}
						/>
						<p class="t-caption">{phraseCompensee}</p>
					</div>
					<div class="deux">
						<SelecteurRecherche
							etiquette="Nature de la facture"
							id="op-nature-facture"
							options={naturesCompensee}
							bind:valeur={saisie.natureFactureId}
							recents={contexte.recents.natures}
							erreur={erreurs['ligneFacture.natureId']}
						/>
						<SelecteurRecherche
							etiquette="Action de la facture"
							id="op-action-facture"
							options={actions}
							bind:valeur={saisie.actionFactureId}
							recents={contexte.recents.actions}
							sansValeur="Sans Action"
						/>
						<SelecteurRecherche
							etiquette="Nature des ventes"
							id="op-nature-ventes"
							options={naturesCompensee}
							bind:valeur={saisie.natureVentesId}
							recents={contexte.recents.natures}
							erreur={erreurs['ligneVentes.natureId']}
						/>
						<SelecteurRecherche
							etiquette="Action des ventes"
							id="op-action-ventes"
							options={actions}
							bind:valeur={saisie.actionVentesId}
							recents={contexte.recents.actions}
							sansValeur="Sans Action"
						/>
					</div>
				{:else}
					{#if saisie.choix === 'remboursement'}
						<SelecteurRecherche
							etiquette="Dépense d’origine"
							id="op-origine"
							options={[]}
							valeur={saisie.origineId}
							chercher={chercherDepenses}
							onchange={retrouverOrigine}
							placeholder="Libellé, référence ou montant"
						/>
					{/if}
					{#if somme && saisie.rendDe === null}
						<p class="note-forme t-caption">
							Reçue puis rendue, elle ne compte ni en recette, ni en dépense.
							{#if estNouvelle}Vous la retrouverez dans Créances et Dettes.{/if}
						</p>
					{/if}
					{#if repartitionSumup}
						<p class="note-forme t-caption">
							Le Compte reçoit le net. Le brut est une recette, les frais une dépense. Sans détail
							SumUp, indiquez les frais : le brut se calcule.
						</p>
					{/if}
					<div class="trois">
						{#if telephone}
							{@render champDate()}
							{@render champCompte()}
							{@render champMontant()}
						{:else}
							{@render champMontant()}
							{@render champDate()}
							{@render champCompte()}
						{/if}
					</div>
					<Champ
						etiquette="Libellé"
						id="op-libelle"
						name="libelle"
						bind:valeur={saisie.libelle}
						erreur={erreurs.libelle}
						lectureSeule={factureLiee !== null}
						autocomplete="off"
						oninput={surLibelle}
					/>
					{#if saisie.aRegler}
						<p class="note-forme t-caption">
							Compte {recetteSens ? 'en recette' : 'en dépense'} à cette date. Aucun Compte ne bouge avant
							le règlement.
							{#if estNouvelle}Vous la retrouverez dans Créances et Dettes.{/if}
						</p>
					{/if}
					{#if somme && saisie.rendDe === null}
						<Champ
							etiquette="Tiers"
							id="op-tiers"
							name="tiers"
							required
							bind:valeur={saisie.tiers}
							erreur={erreurs.tiers}
							aide="À qui la rendre."
							autocomplete="off"
						/>
					{/if}
					{#if !somme}
						<div class="deux">
							{#if saisie.aRegler}
								<Champ
									etiquette="Tiers"
									id="op-tiers"
									name="tiers"
									required
									bind:valeur={saisie.tiers}
									erreur={erreurs.tiers}
									lectureSeule={texteSeul || factureLiee !== null}
									aide={recetteSens ? 'Qui doit cette somme.' : 'À qui la payer.'}
									autocomplete="off"
								/>
							{:else}
								<ChampListe
									etiquette="Paiement"
									id="op-modePaiement"
									name="modePaiement"
									options={modes}
									bind:valeur={saisie.modePaiement}
								/>
							{/if}
							<Champ
								etiquette={estCheque ? 'N° de chèque' : 'Référence'}
								id="op-reference"
								name="reference"
								bind:valeur={saisie.reference}
								erreur={erreurs.reference}
								lectureSeule={factureLiee !== null}
								autocomplete="off"
							/>
						</div>
						{#if estCheque && recetteSens && estNouvelle}
							<p class="note-forme t-caption">
								Un chèque reçu attend sa Remise : <a href="/cheques">enregistrez-le dans Chèques</a
								>{saisie.sommes.length > 0 ? ', il y règle aussi la somme' : ''}.
							</p>
						{/if}
						{#if saisie.sommes.length > 0 && !chequeEmis}
							<Champ
								etiquette="Tiers"
								id="op-tiers"
								name="tiers"
								bind:valeur={saisie.tiers}
								autocomplete="off"
							/>
						{:else if chequeEmis}
							<Champ
								etiquette="Bénéficiaire"
								id="op-tiers"
								name="tiers"
								bind:valeur={saisie.tiers}
								erreur={erreurs.tiers}
								autocomplete="off"
							/>
						{/if}
					{/if}
				{/if}

				{#if ventilee && !texteSeul}
					<section class="repartir" aria-label="Répartir">
						<h3 class="t-heading">Répartir</h3>
						{#if peutRegler && !solder}
							<BlocSommes {saisie} {sommes} {erreurs} montantFixe={ligne !== null} />
						{/if}
						<Ventilation
							{saisie}
							{natures}
							{actions}
							recentsNatures={contexte.recents.natures}
							recentsActions={contexte.recents.actions}
							rattachables={factureLiee ? null : rattachables}
							{aideSuivant}
							{erreurs}
							ligneDeRecette={recetteSens}
							etiquettes={repartitionSumup ? ['Brut', 'Frais'] : []}
							biens={{ options: optionsBiens, natures: naturesDeBien, creer: creerBien }}
							subventions={{
								options: optionsSubventions,
								natures: naturesDeSubvention,
								creer: creerSubvention
							}}
							creerNature={(t) => creerVolee('/api/natures', t, naturesCreees, natureVolee)}
							creerAction={(t) => creerVolee('/api/actions', t, actionsCreees, actionVolee)}
						/>
					</section>
				{/if}

				<ChampZone etiquette="Note" name="note" id="op-note" lignes={2} bind:valeur={saisie.note} />
			</div>
		{/if}

		{#if detail}
			<div class="bloc-piece">
				<BlocPieces {detail} {peutSaisir} estDepense={detail.estDepense} />
			</div>
			<BlocsOperation {detail} {peutSaisir} bind:relierOuvert />
		{:else if !lectureSeule && !interne && !(somme && saisie.rendDe !== null)}
			<div class="bloc-piece">
				<BlocPieces
					detail={null}
					{peutSaisir}
					bind:enSaisie={saisie.pieces}
					bind:sansPiece={saisie.sansPiece}
					heritees={saisie.sommes.flatMap((p) => p.somme.pieces)}
					estDepense={saisie.choix === 'depense' || compensee}
					surChangement={() => (modifie = true)}
				/>
			</div>
		{/if}
	{/if}

	{#snippet avantPied()}
		{#if !lectureSeule && ventilee && !texteSeul && saisie.total !== null}
			<ResteARepartir
				reste={saisie.reste}
				bind:zone={zoneReste}
				ajouter={() => {
					const l = saisie.ajouterLigneSuite(saisie.reste);
					queueMicrotask(() => document.getElementById(`ligne-${l.cle}-montant`)?.focus());
				}}
			/>
		{/if}
	{/snippet}

	{#snippet pied()}
		{#if !lectureSeule && !sansExerciceOuvert}
			<Bouton {occupe} onclick={() => envoyerSaisie(false)}>
				{ligne ? 'Enregistrer et pointer' : 'Enregistrer'}
				<span class="touches"><Touche>Ctrl</Touche><Touche>Entrée</Touche></span>
			</Bouton>
			{#if estNouvelle && !ligne && !solder}
				<Bouton variante="discret" onclick={() => envoyerSaisie(true)}>
					Enregistrer et continuer
				</Bouton>
			{/if}
		{:else}
			<Bouton variante="secondaire" onclick={fermer}>Fermer</Bouton>
		{/if}
	{/snippet}
</Panneau>

{#if detail}
	<Dialogue
		ouvert={confirmerAnnulation}
		titre="Annuler l’Opération ?"
		libelleAction="Annuler l’Opération"
		libelleRevenir="Garder l’Opération"
		danger
		{occupe}
		confirmer={annuler}
		revenir={() => (confirmerAnnulation = false)}
	>
		« {detail.operation.libelle} » sort des soldes et des états. Elle reste visible, avec son état, et
		le Journal en garde la trace.
		{#if detail.sommeNee !== null}
			La somme liée est annulée aussi : elle n’est plus due.
		{/if}
	</Dialogue>
{/if}

<style>
	.etats {
		display: grid;
		gap: var(--espace-2);
	}

	.etats.garni {
		margin-bottom: var(--espace-4);
	}

	.intentions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--espace-1);
		margin-bottom: var(--espace-4);
		padding: var(--espace-1);
		border-radius: var(--rayon-md);
		background: var(--surface-sunken);
	}

	.intentions > button,
	.intentions :global(.bouton-autre) {
		flex: 1 1 auto;
		min-height: 40px;
		width: auto !important;
		justify-content: center;
		padding: 0 var(--espace-3);
		border: 1px solid transparent;
		border-radius: var(--rayon-sm);
		background: transparent;
		color: var(--ink-muted);
		font: inherit;
		font-weight: var(--typo-label-graisse);
		cursor: pointer;
	}

	.intentions > button:hover,
	.intentions :global(.bouton-autre:hover) {
		color: var(--primary);
	}

	.intentions :global(.bouton-autre.choisi),
	.intentions > button[aria-pressed='true'] {
		border-color: var(--border-strong);
		background: var(--surface-raised);
		color: var(--primary);
	}

	.sans-exercice {
		display: grid;
		justify-items: start;
		gap: var(--espace-3);
	}

	.formulaire {
		display: grid;
		gap: var(--espace-4);
	}

	.bloc-piece {
		margin-top: var(--espace-5);
		padding-top: var(--espace-4);
		border-top: 1px solid var(--border);
	}

	.trois {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.2fr);
		gap: var(--espace-3);
		align-items: start;
	}

	.deux {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: var(--espace-3);
		align-items: start;
	}

	.note-forme {
		color: var(--ink-muted);
	}

	.pose {
		display: grid;
		gap: var(--espace-2);
		padding: var(--espace-3);
		border-radius: var(--rayon-md);
		background: var(--surface-sunken);
	}

	.repartir {
		display: grid;
		gap: var(--espace-2);
	}

	.touches {
		display: inline-flex;
		gap: 2px;
		color: var(--ink);
	}

	:global(.bouton-tete) {
		justify-content: center;
		width: var(--espace-touch) !important;
		height: var(--espace-touch);
		color: var(--ink-muted);
	}

	:global(.bouton-tete:hover) {
		background: var(--surface-sunken) !important;
	}

	@media (max-width: 639.98px) {
		.trois,
		.deux {
			grid-template-columns: minmax(0, 1fr);
		}

		.intentions > button,
		.intentions :global(.menu) {
			flex: 1 1 calc(50% - var(--espace-1));
		}

		.intentions > button,
		.intentions :global(.bouton-autre) {
			min-height: var(--espace-touch);
		}
	}
</style>
