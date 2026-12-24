/** Seul module qui écrit dans `immobilisation`, `subvention` et `subvention_affectation` (AD-7). */
import {
	controlerCouts,
	dureeValide,
	exerciceQuiFige,
	miseEnServicePlausible
} from '#lib/domaine/biens/index.ts';
import { clotureQuiCompte, deciderAffectation } from '#lib/domaine/biens/subventions.ts';
import { formaterDateLongue } from '#lib/domaine/dates.ts';
import { clotureDeLaSortie, deciderSortie, type Sortie } from '#lib/domaine/biens/sortie.ts';
import { formaterMontant, type Centimes } from '#lib/domaine/montant.ts';
import { ficheBien, suiviBiens, type FicheBien, type SuiviBiens } from '#lib/domaine/biens/vues.ts';
import type { Exercice } from '#lib/domaine/exercices.ts';
import type { BienJ } from '#lib/domaine/journal.ts';
import { designe, libelleDisponible } from '#lib/domaine/parametrage.ts';
import { echec, succes, type Resultat } from '#lib/domaine/resultat.ts';
import { assurerNaturesDesBiens } from '../parametrage/index.ts';
import type { CasUsage, Ctx, Executer, Lire, Outils, Socle } from '../executer.ts';
import type { EntreeBien } from '../ports.ts';

export type EntreeAffectation = { bienId: number; subventionId: number; montant: Centimes };

function controlerFiche(o: Outils, e: EntreeBien, avant?: BienJ): Resultat<true> {
	if (!dureeValide(e.dureeAnnees)) return echec('bien_invalide', { champ: 'dureeAnnees' });
	if (e.miseEnService !== null && !miseEnServicePlausible(e.miseEnService, o.ctx.aujourdhui)) {
		return echec('mise_en_service_lointaine', { champ: 'miseEnService' });
	}
	const action = o.depots.parametrage.actions().find((a) => a.id === e.actionId);
	if (e.actionId !== null && e.actionId !== avant?.actionId && !action?.actif) {
		return echec('element_introuvable', { champ: 'actionId' });
	}
	return succes(true);
}

/** B4 : ni une part déjà comptée, ni une part de plus dans un Exercice clôturé. */
function controlerGel(o: Outils, avant: BienJ, e: EntreeBien): Resultat<true> {
	if (
		avant.miseEnService === e.miseEnService &&
		avant.dureeAnnees === e.dureeAnnees &&
		avant.actionId === e.actionId
	) {
		return succes(true);
	}
	if (avant.sortie !== null && e.miseEnService !== null && e.miseEnService > avant.sortie.le) {
		return echec('mise_en_service_apres_sortie', {
			champ: 'miseEnService',
			date: formaterDateLongue(avant.sortie.le)
		});
	}
	const j = o.depots.operations.journal();
	const fige = exerciceQuiFige(j, avant);
	if (fige !== null) return echec('bien_deja_compte', { exercice: fige.libelle });
	const vise = exerciceQuiFige(j, { ...avant, miseEnService: e.miseEnService });
	return vise === null
		? succes(true)
		: echec('mise_en_service_close', { champ: 'miseEnService', exercice: vise.libelle });
}

export function creerBiens({ depots }: Socle, executer: Executer, lire: Lire) {
	const casCreer: CasUsage<EntreeBien, { id: number; libelle: string }> = {
		droit: 'saisir',
		faire(o, e) {
			const libre = libelleDisponible(e.libelle, o.depots.biens.biens());
			if (!libre.ok) return libre;
			const fiche = controlerFiche(o, e);
			if (!fiche.ok) return fiche;
			assurerNaturesDesBiens(o);
			const acces = o.ctx.acces as NonNullable<Ctx['acces']>;
			const id = o.depots.biens.creerBien({
				...e,
				creeLe: o.ctx.maintenant,
				creePar: acces.id
			});
			o.noter({
				evenement: 'bien.cree',
				entiteType: 'immobilisation',
				entiteId: id,
				resume: `a créé le bien durable « ${e.libelle} ».`,
				apres: e
			});
			return succes({ id, libelle: e.libelle });
		}
	};

	const casModifier: CasUsage<EntreeBien & { id: number }, true> = {
		droit: 'saisir',
		faire(o, { id, ...e }) {
			const biens = o.depots.biens.biens();
			const avant = biens.find((b) => b.id === id);
			if (avant === undefined) return echec('element_introuvable');
			const libre = libelleDisponible(e.libelle, biens, id);
			if (!libre.ok) return libre;
			const fiche = controlerFiche(o, e, avant);
			if (!fiche.ok) return fiche;
			const gel = controlerGel(o, avant, e);
			if (!gel.ok) return gel;
			const j = o.depots.operations.journal();
			o.depots.biens.modifierBien(id, e);
			const couts = controlerCouts(j, o.depots.operations.journal(), [id]);
			if (!couts.ok) {
				const { code, details } = couts.erreur;
				return echec(code, { ...details, champ: 'miseEnService' });
			}
			o.noter({
				evenement: 'bien.modifie',
				entiteType: 'immobilisation',
				entiteId: id,
				resume: `a modifié le bien durable « ${e.libelle} ».`,
				avant,
				apres: e
			});
			return succes(true);
		}
	};

	/** Aucune facture ne le désigne : il n'a jamais compté nulle part. */
	const casRetirer: CasUsage<number, true> = {
		droit: 'saisir',
		faire(o, id) {
			const bien = o.depots.biens.biens().find((b) => b.id === id);
			if (bien === undefined) return echec('element_introuvable');
			if (o.depots.biens.bienUtilise(id)) return echec('element_utilise');
			o.depots.biens.supprimerBien(id);
			o.noter({
				evenement: 'bien.supprime',
				entiteType: 'immobilisation',
				entiteId: id,
				resume: `a supprimé le bien durable « ${bien.libelle} ».`,
				avant: bien
			});
			return succes(true);
		}
	};

	const casSortir: CasUsage<Sortie & { id: number }, true> = {
		droit: 'saisir',
		faire(o, { id, ...sortie }) {
			const j = o.depots.operations.journal();
			const bien = j.biens.find((b) => b.id === id);
			if (bien === undefined) return echec('element_introuvable');
			const natures = o.depots.parametrage.natures();
			const decision = deciderSortie(j, natures, bien, sortie, o.ctx.aujourdhui);
			if (!decision.ok) return decision;
			o.depots.biens.sortirBien(id, sortie);
			const quoi = sortie.motif === 'vente' ? 'vendu' : 'mis au rebut';
			o.noter({
				evenement: 'bien.sorti',
				entiteType: 'immobilisation',
				entiteId: id,
				resume: `a noté le bien durable « ${bien.libelle} » ${quoi} le ${formaterDateLongue(sortie.le)}.`,
				avant: bien.sortie,
				apres: sortie
			});
			return succes(true);
		}
	};

	const casAnnulerSortie: CasUsage<number, true> = {
		droit: 'saisir',
		faire(o, id) {
			const bien = o.depots.biens.biens().find((b) => b.id === id);
			if (bien === undefined || bien.sortie === null) return echec('element_introuvable');
			const fige = clotureDeLaSortie(o.depots.exercices.lister(), bien);
			if (fige !== null) return echec('sortie_close', { exercice: fige.libelle });
			o.depots.biens.sortirBien(id, null);
			o.noter({
				evenement: 'bien.sortie_annulee',
				entiteType: 'immobilisation',
				entiteId: id,
				resume: `a annulé la sortie du bien durable « ${bien.libelle} ».`,
				avant: bien.sortie
			});
			return succes(true);
		}
	};

	const casCreerSubvention: CasUsage<string, { id: number; libelle: string }> = {
		droit: 'saisir',
		faire(o, libelle) {
			const libre = libelleDisponible(libelle, o.depots.biens.subventions());
			if (!libre.ok) return libre;
			const acces = o.ctx.acces as NonNullable<Ctx['acces']>;
			const id = o.depots.biens.creerSubvention({
				libelle,
				creeLe: o.ctx.maintenant,
				creePar: acces.id
			});
			o.noter({
				evenement: 'subvention.creee',
				entiteType: 'subvention',
				entiteId: id,
				resume: `a créé la subvention d’investissement « ${libelle} ».`,
				apres: { libelle }
			});
			return succes({ id, libelle });
		}
	};

	const casRenommerSubvention: CasUsage<{ id: number; libelle: string }, true> = {
		droit: 'saisir',
		faire(o, { id, libelle }) {
			const toutes = o.depots.biens.subventions();
			const avant = toutes.find((s) => s.id === id);
			if (avant === undefined) return echec('element_introuvable');
			const libre = libelleDisponible(libelle, toutes, id);
			if (!libre.ok) return libre;
			o.depots.biens.renommerSubvention(id, libelle);
			o.noter({
				evenement: 'subvention.renommee',
				entiteType: 'subvention',
				entiteId: id,
				resume: `a renommé la subvention « ${avant.libelle} » en « ${libelle} ».`,
				avant: { libelle: avant.libelle },
				apres: { libelle }
			});
			return succes(true);
		}
	};

	const casRetirerSubvention: CasUsage<number, true> = {
		droit: 'saisir',
		faire(o, id) {
			const s = o.depots.biens.subventions().find((x) => x.id === id);
			if (s === undefined) return echec('element_introuvable');
			if (o.depots.biens.subventionUtilisee(id)) return echec('element_utilise');
			o.depots.biens.supprimerSubvention(id);
			o.noter({
				evenement: 'subvention.supprimee',
				entiteType: 'subvention',
				entiteId: id,
				resume: `a supprimé la subvention d’investissement « ${s.libelle} ».`,
				avant: s
			});
			return succes(true);
		}
	};

	const casAffecter: CasUsage<EntreeAffectation, true> = {
		droit: 'saisir',
		faire(o, { bienId, subventionId, montant }) {
			const j = o.depots.operations.journal();
			const bien = j.biens.find((b) => b.id === bienId);
			const s = j.subventions.find((x) => x.id === subventionId);
			if (bien === undefined || s === undefined) return echec('element_introuvable');
			const depuis = deciderAffectation(j, s, bien, montant);
			if (!depuis.ok) return depuis;
			o.depots.biens.affecter({
				subventionId,
				immobilisationId: bienId,
				depuis: depuis.valeur,
				montant
			});
			o.noter({
				evenement: 'subvention.affectee',
				entiteType: 'immobilisation',
				entiteId: bienId,
				resume: `a affecté ${formaterMontant(montant)} de « ${s.libelle} » au bien « ${bien.libelle} ».`,
				apres: { subventionId, montant, depuis: depuis.valeur }
			});
			return succes(true);
		}
	};

	const casDesaffecter: CasUsage<number, true> = {
		droit: 'saisir',
		faire(o, id) {
			const j = o.depots.operations.journal();
			const s = j.subventions.find((x) => x.affectations.some((a) => a.id === id));
			const a = s?.affectations.find((x) => x.id === id);
			if (s === undefined || a === undefined) return echec('element_introuvable');
			const compte = clotureQuiCompte(j, s, a);
			if (compte !== null) return echec('affectation_comptee', { exercice: compte.libelle });
			const bien = o.depots.biens.biens().find((b) => b.id === a.immobilisationId);
			o.depots.biens.retirerAffectation(id);
			o.noter({
				evenement: 'subvention.desaffectee',
				entiteType: 'immobilisation',
				entiteId: a.immobilisationId,
				resume: `a retiré ${formaterMontant(a.montant)} de « ${s.libelle} » du bien « ${bien?.libelle ?? ''} ».`,
				avant: a
			});
			return succes(true);
		}
	};

	return {
		sortir: (ctx: Ctx, e: Sortie & { id: number }) => executer(casSortir, ctx, e),
		annulerSortie: (ctx: Ctx, id: number) => executer(casAnnulerSortie, ctx, id),
		creerSubvention: (ctx: Ctx, libelle: string) => executer(casCreerSubvention, ctx, libelle),
		renommerSubvention: (ctx: Ctx, e: { id: number; libelle: string }) =>
			executer(casRenommerSubvention, ctx, e),
		retirerSubvention: (ctx: Ctx, id: number) => executer(casRetirerSubvention, ctx, id),
		affecter: (ctx: Ctx, e: EntreeAffectation) => executer(casAffecter, ctx, e),
		desaffecter: (ctx: Ctx, id: number) => executer(casDesaffecter, ctx, id),
		/** L'entrée de navigation n'existe que si l'association suit des biens. */
		suivis(ctx: Ctx): Resultat<boolean> {
			return lire(
				ctx,
				'consulter_suivi',
				() =>
					depots.biens.biens().length > 0 ||
					depots.biens.subventions().length > 0 ||
					depots.parametrage.natures().some(designe)
			);
		},
		liste(ctx: Ctx, e: Exercice): Resultat<SuiviBiens> {
			return lire(ctx, 'consulter_suivi', () =>
				suiviBiens(depots.operations.journal(), e, depots.parametrage.actions(), (id) =>
					depots.biens.subventionUtilisee(id)
				)
			);
		},
		fiche(ctx: Ctx, id: number): Resultat<FicheBien> {
			const r = lire(ctx, 'consulter_suivi', () => {
				const j = depots.operations.journal();
				const bien = j.biens.find((b) => b.id === id);
				return bien === undefined
					? null
					: ficheBien(
							j,
							bien,
							depots.parametrage.actions(),
							depots.parametrage.natures(),
							!depots.biens.bienUtilise(id)
						);
			});
			if (!r.ok) return r;
			return r.valeur === null ? echec('element_introuvable') : succes(r.valeur);
		},
		creer: (ctx: Ctx, e: EntreeBien) => executer(casCreer, ctx, e),
		modifier: (ctx: Ctx, e: EntreeBien & { id: number }) => executer(casModifier, ctx, e),
		retirer: (ctx: Ctx, id: number) => executer(casRetirer, ctx, id)
	};
}

export type ModuleBiens = ReturnType<typeof creerBiens>;
