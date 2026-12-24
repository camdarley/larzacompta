/** Seul module qui écrit dans `immobilisation`, `subvention` et `subvention_affectation` (AD-7). */
import {
	controlerCouts,
	dureeValide,
	exerciceQuiFige,
	miseEnServicePlausible
} from '#lib/domaine/biens/index.ts';
import { ficheBien, suiviBiens, type FicheBien, type SuiviBiens } from '#lib/domaine/biens/vues.ts';
import type { Exercice } from '#lib/domaine/exercices.ts';
import type { BienJ } from '#lib/domaine/journal.ts';
import { libelleDisponible } from '#lib/domaine/parametrage.ts';
import { echec, succes, type Resultat } from '#lib/domaine/resultat.ts';
import { assurerNaturesDesBiens } from '../parametrage/index.ts';
import type { CasUsage, Ctx, Executer, Lire, Outils, Socle } from '../executer.ts';
import type { EntreeBien } from '../ports.ts';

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
	const j = o.depots.operations.journal();
	const fige = exerciceQuiFige(j, avant);
	if (fige !== null) return echec('bien_deja_compte', { exercice: fige.libelle });
	const vise = exerciceQuiFige(j, { id: avant.id, miseEnService: e.miseEnService });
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

	return {
		/** L'entrée de navigation n'existe que si l'association suit des biens. */
		suivis(ctx: Ctx): Resultat<boolean> {
			return lire(
				ctx,
				'consulter_suivi',
				() =>
					depots.biens.biens().length > 0 ||
					depots.parametrage.natures().some((n) => n.role === 'immobilisation')
			);
		},
		liste(ctx: Ctx, e: Exercice): Resultat<SuiviBiens> {
			return lire(ctx, 'consulter_suivi', () =>
				suiviBiens(depots.operations.journal(), e, depots.parametrage.actions())
			);
		},
		fiche(ctx: Ctx, id: number): Resultat<FicheBien> {
			const r = lire(ctx, 'consulter_suivi', () => {
				const j = depots.operations.journal();
				const bien = j.biens.find((b) => b.id === id);
				return bien === undefined
					? null
					: ficheBien(j, bien, depots.parametrage.actions(), !depots.biens.bienUtilise(id));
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
