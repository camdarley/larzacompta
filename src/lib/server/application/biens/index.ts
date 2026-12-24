/** Seul module qui écrit dans `immobilisation`, `subvention` et `subvention_affectation` (AD-7). */
import { dureeValide } from '#lib/domaine/biens/index.ts';
import { libelleDisponible } from '#lib/domaine/parametrage.ts';
import { echec, succes, type Resultat } from '#lib/domaine/resultat.ts';
import { assurerNaturesDesBiens } from '../parametrage/index.ts';
import type { CasUsage, Ctx, Executer, Lire, Outils, Socle } from '../executer.ts';
import type { EntreeBien } from '../ports.ts';

function controlerFiche(o: Outils, e: EntreeBien): Resultat<true> {
	if (!dureeValide(e.dureeAnnees)) return echec('bien_invalide', { champ: 'dureeAnnees' });
	const action = o.depots.parametrage.actions().find((a) => a.id === e.actionId);
	if (e.actionId !== null && !action?.actif) {
		return echec('element_introuvable', { champ: 'actionId' });
	}
	return succes(true);
}

export function creerBiens(_socle: Socle, executer: Executer, _lire: Lire) {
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
		creer: (ctx: Ctx, e: EntreeBien) => executer(casCreer, ctx, e),
		retirer: (ctx: Ctx, id: number) => executer(casRetirer, ctx, id)
	};
}

export type ModuleBiens = ReturnType<typeof creerBiens>;
