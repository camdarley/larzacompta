/**
 * État du `panneau` Opération. Il vit hors du rendu : une erreur, une coupure ou une reconnexion
 * ne touchent jamais ce qui est saisi. Les calculs viennent de `#lib/domaine`.
 */
import { lireMontant, formaterSaisie, centimes, type Centimes } from '#lib/domaine/montant.ts';
import { intentionDe, montantOperation } from '#lib/domaine/operations/lecture.ts';
import { differentiel, type Intention } from '#lib/domaine/operations/formes.ts';
import { resteARepartir, type PartLigne } from '#lib/domaine/operations/ventilation.ts';
import type { SommeASolder } from '#lib/domaine/creances/index.ts';
import type { ModePaiement, OperationJ } from '#lib/domaine/journal.ts';
import type { PieceDeposee } from '#lib/domaine/pieces/index.ts';
import type { ModeleSumup } from '#lib/domaine/releve/cheques.ts';

export type Choix = Intention | 'interne' | 'remboursement' | 'somme' | 'compensee';

export type LigneEtat = {
	cle: number;
	montant: string;
	/** La Ligne suit le total tant que personne n'a touché son montant. */
	auto: boolean;
	contraire: boolean;
	reduction: boolean;
	natureId: number | null;
	actionId: number | null;
	rattachementId: number | null;
	/** Bien durable financé, si la Nature en suit un (B1). */
	bienId: number | null;
	/** Subvention d'investissement qu'elle fait entrer, si la Nature en suit une (B1). */
	subventionId: number | null;
	note: string;
	noteOuverte: boolean;
	rattachementOuvert: boolean;
	suggestion: string | null;
};

/** « Pas encore réglé », à la suite des Comptes dans « Réglé par ». Aucun Compte ne porte ce n°. */
export const PAS_ENCORE_REGLE = 0;
/** `?compte=a-regler` : le panneau s'ouvre sur « Pas encore réglé ». */
export const COMPTE_A_REGLER = 'a-regler';

let prochaineCle = 1;

function ligneVide(partiel: Partial<LigneEtat> = {}): LigneEtat {
	return {
		cle: prochaineCle++,
		montant: '',
		auto: true,
		contraire: false,
		reduction: false,
		natureId: null,
		actionId: null,
		rattachementId: null,
		bienId: null,
		subventionId: null,
		note: '',
		noteOuverte: false,
		rattachementOuvert: false,
		suggestion: null,
		...partiel
	};
}

function lire(texte: string): Centimes | null {
	if (texte.trim() === '') return null;
	const r = lireMontant(texte);
	return r.ok ? r.valeur : null;
}

const positif = (c: Centimes) => centimes(Math.abs(c));
const texteDe = (c: Centimes) => formaterSaisie(positif(c));

/** Part d'une Opération sur une somme à régler. */
export type PartEtat = {
	somme: SommeASolder;
	montant: string;
	/** La Ligne posée pour une somme d'avant l'outil : elle part avec elle. */
	ligneCle?: number;
};

const libelleDe = (s: SommeASolder) => `${s.tiers}, ${s.motif}`;

export function nouvelleCle(): string {
	return crypto.randomUUID();
}

export class Saisie {
	choix = $state<Choix>('depense');
	date = $state('');
	compteId = $state<number | null>(null);
	montant = $state('');
	libelle = $state('');
	modePaiement = $state<ModePaiement | ''>('');
	reference = $state('');
	tiers = $state('');
	note = $state('');
	lignes = $state<LigneEtat[]>([ligneVide()]);

	// Entre Comptes.
	deId = $state<number | null>(null);
	versId = $state<number | null>(null);
	parti = $state('');
	arrive = $state('');

	// Opération compensée.
	facture = $state('');
	ventes = $state('');
	natureFactureId = $state<number | null>(null);
	actionFactureId = $state<number | null>(null);
	natureVentesId = $state<number | null>(null);
	actionVentesId = $state<number | null>(null);

	/** Autre > Remboursement : dépense retrouvée. */
	origineId = $state<number | null>(null);
	/** Rendre cette somme : Opération reçue. */
	rendDe = $state<number | null>(null);
	/** Pièces déposées pendant la saisie : elles partent avec l'Opération. */
	pieces = $state<PieceDeposee[]>([]);
	sansPiece = $state(false);
	/** Versement SumUp : tant que le brut n'est pas touché, il suit les frais. */
	brutSuitFrais = $state(false);

	/** Créances et Dettes que l'Opération règle, avec la part de chacune. */
	sommes = $state<PartEtat[]>([]);
	/** Opération déjà enregistrée : ce qu'elle règle ne change plus, mais compte dans le reste. */
	regleFixe = $state<Centimes>(centimes(0));

	/** Part des sommes nées dans l'outil : elles comptent déjà, elle ne se répartit pas. */
	regle = $derived(
		centimes(
			this.sommes.reduce<number>(
				(t, p) => t + (p.somme.nee ? positif(lire(p.montant) ?? centimes(0)) : 0),
				this.regleFixe
			)
		)
	);

	/** Une même saisie garde sa clé, même renvoyée : aucun double enregistrement. */
	cle = $state(nouvelleCle());

	/** La somme attend son règlement : l'Opération ne touche aucun Compte. */
	aRegler = $derived(this.compteId === PAS_ENCORE_REGLE);

	total = $derived(lire(this.montant));

	parts = $derived(
		this.lignes.map((l): PartLigne => ({
			montant: positif(lire(l.montant) ?? centimes(0)),
			contraire: l.contraire
		}))
	);

	reste = $derived(
		resteARepartir(centimes(positif(this.total ?? centimes(0)) - this.regle), this.parts)
	);

	ecart = $derived(
		differentiel(
			positif(lire(this.ventes) ?? centimes(0)),
			positif(lire(this.facture) ?? centimes(0))
		)
	);

	constructor(date = '', compteId: number | null = null) {
		this.date = date;
		this.compteId = compteId;
		this.parti = date;
		this.arrive = date;
		this.deId = compteId;
	}

	/** Une seule Ligne, jamais retouchée : la somme d'avant l'outil vaut toute l'Opération. */
	get partSuitLeTotal() {
		return this.lignes.length === 1 && this.lignes[0]?.auto === true;
	}

	/** Le cas simple ne montre pas la complexité : une Ligne, au montant total. */
	surMontant() {
		const [seule] = this.lignes;
		if (this.lignes.length === 1 && seule?.auto) {
			seule.montant = this.total === null ? '' : texteDe(this.total);
		}
		// Une seule somme : elle suit le montant, un paiement partiel se saisit d'un seul geste.
		const [part] = this.sommes;
		if (this.sommes.length !== 1 || !part) return;
		if (!part.somme.nee) {
			// Dès qu'une Ligne est à part, la part de la somme ne se devine plus : elle s'affiche.
			if (this.partSuitLeTotal) part.montant = this.total === null ? '' : texteDe(this.total);
		} else if (this.lignes.length === 0) {
			// Au-delà du reste dû, le surplus se répartit : c'est une autre dépense.
			const total = positif(this.total ?? centimes(0));
			part.montant = texteDe(centimes(Math.min(total, part.somme.reste)));
		}
	}

	/** Régler une somme : montant, Action et rattachement viennent d'elle, rien à ressaisir. */
	reprendreSomme(s: SommeASolder) {
		this.choix = s.sens === 'creance' ? 'recette' : 'depense';
		this.tiers = s.tiers;
		this.libelle = libelleDe(s);
		this.reference = s.numero ?? '';
		this.montant = texteDe(s.reste);
		this.sommes = [{ somme: s, montant: texteDe(s.reste) }];
		if (s.nee) {
			this.lignes = [];
			return;
		}
		this.surMontant();
		const [premiere] = this.lignes;
		if (premiere) this.lierLigne(s, premiere);
	}

	/**
	 * Régler depuis une Ligne de relevé : le montant est celui de la banque et ne bouge pas. Le tiers
	 * et l'Action viennent de la somme, le n° de Facture part en référence pour se retrouver.
	 */
	reprendreSommeDeLigne(s: SommeASolder) {
		const montant = positif(this.total ?? centimes(0));
		this.tiers = s.tiers;
		this.libelle = libelleDe(s);
		this.reference = s.numero ?? this.reference;
		this.sommes = [{ somme: s, montant: texteDe(centimes(Math.min(s.reste, montant))) }];
		if (s.nee) {
			this.lignes = [];
			return;
		}
		const [premiere] = this.lignes;
		if (premiere) this.lierLigne(s, premiere);
	}

	private lierLigne(s: SommeASolder, l: LigneEtat) {
		l.actionId = s.actionId;
		l.rattachementId = s.rattachementId;
		l.rattachementOuvert = s.rattachementId !== null;
		const part = this.sommes.find((p) => p.somme.id === s.id);
		if (part) part.ligneCle = l.cle;
	}

	/** Une autre somme du même Exercice sur le même virement : une seule Ligne les porte. */
	private partagerLigne(s: SommeASolder, l: LigneEtat) {
		const montant = positif(this.total ?? centimes(0));
		const pris = this.sommes.reduce((t, p) => t + (lire(p.montant) ?? 0), 0);
		const part = Math.min(s.reste, Math.max(0, montant - pris));
		this.sommes.push({ somme: s, montant: texteDe(centimes(part)), ligneCle: l.cle });
	}

	/**
	 * Une somme de plus sur la même Opération. Elle prend ce qui n'est pas encore réparti ; s'il ne
	 * reste rien, le montant monte d'autant, sauf depuis le relevé où il vient de la banque. Reprise
	 * d'avant l'outil, elle arrive avec sa Ligne, qui demande une Nature.
	 */
	ajouterSomme(s: SommeASolder, montantFixe = false) {
		const total = positif(this.total ?? centimes(0));
		const [seule] = this.lignes;
		const [premiere] = this.sommes;
		if (premiere && !premiere.somme.nee && seule && this.partSuitLeTotal) {
			const memeExercice = !s.nee && seule.rattachementId === s.rattachementId;
			if (montantFixe && memeExercice) return this.partagerLigne(s, seule);
			// Sa Ligne portait tout le montant : elle revient à sa part et laisse le reste.
			seule.montant = premiere.montant;
		}
		if (this.sommes.length === 0) {
			this.tiers ||= s.tiers;
			this.libelle ||= libelleDe(s);
			// La Ligne posée d'office attendait le total : elle garde la place si on l'a remplie.
			if (this.lignes.length === 1 && seule?.auto) {
				const surplus = centimes(Math.max(0, total - s.reste));
				const remplie = seule.natureId !== null && seule.suggestion === null;
				if (remplie && surplus > 0) seule.montant = texteDe(surplus);
				else this.lignes = [];
			}
		}
		for (const l of this.lignes) l.auto = false;
		let libre: number = this.reste;
		if (libre <= 0 && !montantFixe) {
			this.montant = texteDe(centimes(total + s.reste - libre));
			libre = s.reste;
		}
		const part = centimes(Math.max(0, Math.min(libre, s.reste)));
		this.sommes.push({ somme: s, montant: part === 0 ? '' : texteDe(part) });
		if (s.nee) return;
		const l = this.ajouterLigne(part);
		// Seule, elle vaut l'Opération : un paiement partiel se saisit d'un seul geste.
		l.auto = this.sommes.length === 1 && this.lignes.length === 1 && part === this.total;
		this.lierLigne(s, l);
	}

	/** Ce qu'une somme avait apporté part avec elle : sa Ligne, son tiers, son libellé. */
	retirerSomme(id: number) {
		const retiree = this.sommes.find((p) => p.somme.id === id);
		if (retiree === undefined) return;
		this.sommes = this.sommes.filter((p) => p !== retiree);
		const { ligneCle, somme } = retiree;
		if (ligneCle !== undefined && !this.sommes.some((p) => p.ligneCle === ligneCle)) {
			this.lignes = this.lignes.filter((l) => l.cle !== ligneCle);
		}
		if (this.sommes.length > 0) return;
		if (this.tiers === somme.tiers) this.tiers = '';
		if (this.libelle === libelleDe(somme)) this.libelle = '';
		if (this.reference === somme.numero) this.reference = '';
		if (this.lignes.length === 0) this.ligneDOffice();
	}

	/** Une Recette ne règle pas une Dette : changer de sens rend la saisie à ses Lignes. */
	viderSommes() {
		for (const p of [...this.sommes]) this.retirerSomme(p.somme.id);
	}

	private ligneDOffice() {
		this.lignes = [ligneVide()];
		this.surMontant();
	}

	/** Versement SumUp : le montant reçu est le net, une Ligne de brut et une Ligne de frais. */
	preparerSumup(m: ModeleSumup, natureFrais: number | null) {
		this.choix = 'recette';
		this.modePaiement = 'sumup';
		this.sansPiece = true;
		this.libelle = 'Versement SumUp';
		this.brutSuitFrais = true;
		this.lignes = [
			ligneVide({
				montant: this.total === null ? '' : texteDe(this.total),
				auto: false,
				natureId: m.natureBrutId,
				actionId: m.actionBrutId
			}),
			ligneVide({
				auto: false,
				contraire: true,
				natureId: m.natureFraisId ?? natureFrais,
				actionId: m.actionFraisId
			})
		];
	}

	/** Sans détail SumUp, seuls les frais se saisissent : le brut égale net + frais (OQ-5). */
	surFrais() {
		const [brut, frais] = this.lignes;
		if (!this.brutSuitFrais || brut === undefined || frais === undefined) return;
		brut.montant = texteDe(
			centimes(positif(this.total ?? centimes(0)) + positif(lire(frais.montant) ?? centimes(0)))
		);
	}

	ajouterLigne(montant: Centimes = centimes(0)): LigneEtat {
		const l = ligneVide({ montant: montant > 0 ? formaterSaisie(montant) : '', auto: false });
		this.lignes.push(l);
		return this.lignes.at(-1) as LigneEtat;
	}

	/** Ventiler, c'est le plus souvent la même Nature sur plusieurs Actions : elle se propose. */
	ajouterLigneSuite(montant: Centimes): LigneEtat {
		const natureId = this.lignes.at(-1)?.natureId ?? null;
		const l = this.ajouterLigne(montant);
		if (natureId === null) return l;
		l.natureId = natureId;
		l.suggestion = 'Comme la Ligne précédente';
		return l;
	}

	/** D'une Opération existante, ou dupliquée, vers le formulaire. */
	charger(op: OperationJ, exerciceCourantId: number | null) {
		this.date = op.date;
		this.libelle = op.libelle;
		this.modePaiement = op.modePaiement ?? '';
		this.reference = op.reference ?? '';
		this.tiers = op.tiers ?? '';
		this.note = op.note ?? '';
		const [cote, autre] = op.cotes;
		if (op.genre === 'interne') {
			const sortant = op.cotes.find((c) => c.montant < 0) ?? cote;
			const entrant = op.cotes.find((c) => c.montant > 0) ?? autre;
			this.choix = 'interne';
			this.deId = sortant?.compteId ?? null;
			this.versId = entrant?.compteId ?? null;
			this.montant = texteDe(entrant?.montant ?? centimes(0));
			this.parti = sortant?.date ?? op.date;
			this.arrive = entrant?.date ?? op.date;
			return;
		}
		this.compteId = cote?.compteId ?? null;
		if (op.genre === 'compensee') {
			const vente = op.lignes.find((l) => l.montant > 0);
			const facture = op.lignes.find((l) => l.montant < 0);
			this.choix = 'compensee';
			this.ventes = vente ? texteDe(vente.montant) : '';
			this.facture = facture ? texteDe(facture.montant) : '';
			this.natureVentesId = vente?.natureId ?? null;
			this.actionVentesId = vente?.actionId ?? null;
			this.natureFactureId = facture?.natureId ?? null;
			this.actionFactureId = facture?.actionId ?? null;
			return;
		}
		if (cote === undefined) this.compteId = PAS_ENCORE_REGLE;
		const depense = intentionDe(op) === 'depense';
		this.choix = depense ? 'depense' : 'recette';
		this.montant = texteDe(montantOperation(op));
		this.lignes = op.lignes.map((l) =>
			ligneVide({
				montant: texteDe(l.montant),
				auto: false,
				contraire: depense ? l.montant > 0 : l.montant < 0,
				reduction: !depense && l.estReduction,
				natureId: l.natureId,
				actionId: l.actionId,
				rattachementId:
					l.exerciceRattachementId === exerciceCourantId ? null : l.exerciceRattachementId,
				bienId: l.immobilisationId ?? null,
				subventionId: l.subventionId ?? null,
				note: l.note ?? '',
				noteOuverte: l.note !== null,
				rattachementOuvert: l.exerciceRattachementId !== exerciceCourantId
			})
		);
	}
}
