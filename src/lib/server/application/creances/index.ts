/**
 * Seul module qui écrit dans `creance_dette` et `reglement` (AD-7, AD-12).
 * Une somme ajoutée ici n'a pas d'Opération d'origine : seule celle qui la solde porte des Lignes.
 * « Pas encore réglé », dans le `panneau` Opération, en fait naître une qui compte tout de suite.
 */
import { suiviEmprunts, type RangeeEmprunt } from '#lib/domaine/emprunts.ts';
import {
	deciderCreance,
	deciderReglements,
	deciderRetablissement,
	geeParSaFacture,
	sommeASolder,
	suivi,
	totalRegle,
	type EntreeCreance,
	type ExerciceClos,
	type PartReglement,
	type SommeASolder,
	type SuiviCreances
} from '#lib/domaine/creances/index.ts';
import {
	brouillonAbandon,
	exercicesAVenir,
	dateAbandon,
	effetsAbandon,
	lignesDOrigine,
	lignesOpposees,
	resteSansNature,
	natureARendre
} from '#lib/domaine/creances/abandon.ts';
import type { PhasesChoisies } from '#lib/domaine/caisse/saisie.ts';
import {
	brouillonCompletion,
	completionDe,
	natureDeCompletion
} from '#lib/domaine/creances/completer.ts';
import { estNee, signer } from '#lib/domaine/creances/sommes.ts';
import { natureCourante } from '#lib/domaine/parametrage.ts';
import { centimes, formaterMontant, type Centimes } from '#lib/domaine/montant.ts';
import { dateProposee } from '#lib/domaine/operations/lecture.ts';
import { echec, succes, type Resultat } from '#lib/domaine/resultat.ts';
import type { Exercice } from '#lib/domaine/exercices.ts';
import type { CasUsage, Ctx, Executer, Lire, Outils, Socle } from '../executer.ts';
import {
	annulerOperation,
	ecrireOperation,
	existantDe,
	versBrouillon,
	type EntreeOperation
} from '../operations/index.ts';
import { joindrePiecesDeSomme, rattacherPieceSomme, rattacherPieces } from '../pieces/index.ts';

export type EntreeSolder = {
	parts: PartReglement[];
	saisie: Extract<EntreeOperation, { forme: 'standard' }>;
	pieces?: number[];
	phases?: PhasesChoisies;
	cle?: string;
};

/** `natureId` : seulement pour une somme sans Ligne d'origine, reçue à rendre et finalement gardée. */
export type EntreeAbandon = { id: number; natureId?: number };

/** Exercices clôturés, avec l'instant de leur clôture. */
function closes(depot: Socle['depots']['exercices']): ExerciceClos[] {
	return depot.lister().flatMap((e) => {
		const clotureLe = e.statut === 'cloture' ? depot.cloture(e.id)?.clotureLe : undefined;
		return clotureLe === undefined ? [] : [{ ...e, clotureLe }];
	});
}

/**
 * Les `reglement` d'une Opération qui vient de s'écrire : l'appelant les a déjà décidés (F1).
 * Les Pièces de chaque somme la suivent : la facture reçue justifie aussi son paiement.
 */
export function reglerSommes(
	o: Outils,
	parts: readonly PartReglement[],
	operationId: number
): Resultat<true> {
	const { creancesDettes } = o.depots.operations.journal();
	for (const part of parts) {
		o.depots.creances.regler(part.creanceId, operationId, part.montant);
		const c = creancesDettes.find((x) => x.id === part.creanceId);
		o.noter({
			evenement: 'creance.reglee',
			entiteType: 'creance_dette',
			entiteId: part.creanceId,
			resume: `a réglé ${formaterMontant(part.montant)} sur « ${c?.tiers}, ${c?.motif} ».`,
			apres: { operationId, montant: part.montant }
		});
		const pieces = joindrePiecesDeSomme(o, part.creanceId, operationId);
		if (!pieces.ok) return pieces;
	}
	return succes(true);
}

const nomSomme = (sens: EntreeCreance['sens']) => (sens === 'creance' ? 'la Créance' : 'la Dette');

export function creerCreances(socle: Socle, executer: Executer, lire: Lire) {
	const depots = socle.depots;

	const casAjouter: CasUsage<EntreeCreance & { pieces?: number[] }, { id: number }> = {
		droit: 'saisir',
		faire(o, e) {
			const decision = deciderCreance(e, o.depots.exercices.lister());
			if (!decision.ok) return decision;
			const acces = o.ctx.acces as NonNullable<Ctx['acces']>;
			const { pieces = [], ...somme } = e;
			const id = o.depots.creances.creer({
				...somme,
				creeLe: o.ctx.maintenant,
				creePar: acces.id
			});
			o.noter({
				evenement: 'creance.creee',
				entiteType: 'creance_dette',
				entiteId: id,
				resume: `a enregistré ${nomSomme(e.sens)} « ${e.tiers}, ${e.motif} » de ${formaterMontant(e.montant)}.`,
				apres: somme
			});
			for (const pieceId of pieces) {
				const r = rattacherPieceSomme(o, pieceId, id);
				if (!r.ok) return r;
			}
			return succes({ id });
		}
	};

	const trouver = (id: number) =>
		depots.operations.journal().creancesDettes.find((c) => c.id === id);

	const casAnnuler: CasUsage<number, true> = {
		droit: 'saisir',
		faire(o, id) {
			const c = trouver(id);
			if (c === undefined) return echec('element_introuvable');
			if (c.annuleeLe !== null) return echec('creance_annulee');
			if (geeParSaFacture(c)) return echec('creance_de_facture');
			// Née d'une Opération, elle s'annule avec elle, ou pas du tout (F2).
			if (estNee(c)) {
				const annulee = annulerOperation(o, c.operationId as number);
				return annulee.ok ? succes(true) : annulee;
			}
			o.depots.creances.annuler(
				id,
				o.ctx.maintenant,
				(o.ctx.acces as NonNullable<Ctx['acces']>).id
			);
			o.noter({
				evenement: 'creance.annulee',
				entiteType: 'creance_dette',
				entiteId: id,
				resume: `a annulé ${nomSomme(c.sens)} « ${c.tiers}, ${c.motif} ».`
			});
			return succes(true);
		}
	};

	const casRetablir: CasUsage<number, true> = {
		droit: 'saisir',
		// Rétablir une somme déjà rétablie (deux clics sur « Annuler ») n'écrit rien.
		sansJournal: true,
		faire(o, id) {
			const c = trouver(id);
			if (c === undefined) return echec('element_introuvable');
			if (c.annuleeLe === null) return succes(true);
			if (geeParSaFacture(c)) return echec('creance_de_facture');
			// Son Opération est annulée, et une annulation d'Opération ne se défait pas.
			if (estNee(c)) return echec('operation_annulee');
			const permis = deciderRetablissement(c, closes(o.depots.exercices));
			if (!permis.ok) return permis;
			o.depots.creances.retablir(id);
			o.noter({
				evenement: 'creance.retablie',
				entiteType: 'creance_dette',
				entiteId: id,
				resume: `a rétabli ${nomSomme(c.sens)} « ${c.tiers}, ${c.motif} ».`
			});
			return succes(true);
		}
	};

	/** F10 : tout le reste dû, dans un Exercice ouvert. Les Lignes d'origine disent où le retirer. */
	const casAbandonner: CasUsage<EntreeAbandon, { id: number }> = {
		droit: 'saisir',
		faire(o, { id, natureId }) {
			const j = o.depots.operations.journal();
			const c = j.creancesDettes.find((x) => x.id === id);
			if (c === undefined) return echec('element_introuvable');
			if (c.annuleeLe !== null) return echec('creance_annulee');
			const reste = centimes(c.montant - totalRegle(c, j));
			// Sans Opération d'origine, elle n'a jamais compté : elle s'annule, tout simplement.
			if (!estNee(c) || reste <= 0) return echec('abandon_invalide');
			let origine = lignesDOrigine(c, j);
			const natures = o.depots.parametrage.natures();
			const gardee = resteSansNature(c, origine, natureARendre(natures));
			if (gardee) {
				if (c.sens === 'creance') return echec('abandon_invalide');
				// Une somme à rendre qu'on garde devient une recette : il faut dire laquelle.
				if (natureId === undefined) return echec('champ_requis', { champ: 'natureId' });
				const nature = natures.find((n) => n.id === natureId);
				if (nature === undefined || !natureCourante(nature)) {
					return echec('reference_inactive', { champ: 'natureId' });
				}
				origine = [
					{ montant: signer(c.sens, c.montant), estReduction: true, natureId, actionId: c.actionId }
				];
			}
			const quand = dateAbandon(o.depots.exercices.lister(), o.ctx.aujourdhui, c.date);
			if (quand === null) return echec('date_hors_exercice');
			const aVenir = exercicesAVenir(j.exercices, quand.exercice);
			const parts = [{ creanceId: id, montant: reste }];
			const cree = ecrireOperation(
				o,
				brouillonAbandon(c, origine, reste, quand.date, gardee, aVenir),
				{
					parts,
					nom: gardee ? 'la recette' : undefined,
					// La Nature ou l'Action d'origine a pu être désactivée depuis (O11).
					existant: existantDe({ lignes: origine })
				}
			);
			if (!cree.ok) return cree;
			o.depots.creances.regler(id, cree.valeur.id, reste);
			o.noter({
				evenement: 'creance.abandonnee',
				entiteType: 'creance_dette',
				entiteId: id,
				resume: `a ${gardee ? 'gardé' : 'abandonné'} ${formaterMontant(reste)} sur « ${c.tiers}, ${c.motif} ».`,
				apres: { operationId: cree.valeur.id, montant: reste }
			});
			return cree;
		}
	};

	/** Opération et `reglement` dans la même transaction : l'une ne va pas sans l'autre. */
	const casSolder: CasUsage<EntreeSolder, { id: number }> = {
		droit: 'saisir',
		faire(o, e) {
			const brouillon = versBrouillon(e.saisie);
			const montant = brouillon.cotes[0]?.montant;
			if (montant === undefined) return echec('forme_invalide');
			const decision = deciderReglements(
				e.parts,
				montant,
				brouillon.date,
				o.depots.operations.journal()
			);
			if (!decision.ok) return decision;

			const cree = ecrireOperation(o, brouillon, {
				cle: e.cle,
				phases: e.phases,
				parts: e.parts
			});
			if (!cree.ok) return cree;

			const regle = reglerSommes(o, e.parts, cree.valeur.id);
			if (!regle.ok) return regle;
			const pieces = rattacherPieces(o, e.pieces ?? [], cree.valeur.id);
			return pieces.ok ? cree : pieces;
		}
	};

	/**
	 * La somme compte à sa date, sans qu'aucun Compte bouge. Réglée en partie, elle se coupe : la part
	 * réglée garde ses Lignes, le reste devient une somme à part.
	 */
	const casCompleter: CasUsage<{ id: number; natureId: number }, { id: number }> = {
		droit: 'saisir',
		faire(o, { id, natureId }) {
			const j = o.depots.operations.journal();
			const c = j.creancesDettes.find((x) => x.id === id);
			if (c === undefined) return echec('element_introuvable');
			const completion = completionDe(c, j);
			if (completion === null) return echec('completion_invalide');
			const { reste, regle, exercice } = completion;
			const nature = o.depots.parametrage.natures().find((n) => n.id === natureId);
			if (nature === undefined || !natureDeCompletion(nature, c)) {
				return echec('reference_inactive', { champ: 'natureId' });
			}
			const { sens, tiers, motif, montant, date, actionId, note } = c;
			const avant: EntreeCreance = { sens, tiers, motif, montant, date, actionId, note };
			if (regle > 0) o.depots.creances.corriger(id, { ...avant, montant: regle });
			const brouillon = brouillonCompletion(c, reste, natureId);
			const cree = ecrireOperation(o, brouillon, {
				naissance: { sens, montant: reste, ...(regle > 0 ? {} : { creanceId: id }) },
				// L'Action de la somme a pu être désactivée depuis (O11).
				existant: existantDe(brouillon)
			});
			if (!cree.ok) return cree;
			o.noter({
				evenement: 'creance.completee',
				entiteType: 'creance_dette',
				entiteId: id,
				resume: `a complété « ${tiers}, ${motif} » : ${formaterMontant(reste)} ${nature.neutre ? 'ne comptent pas dans le résultat' : `comptent en ${exercice.libelle}`}.`,
				avant,
				apres: { operationId: cree.valeur.id, natureId, montant: reste }
			});
			const pieces = joindrePiecesDeSomme(o, id, cree.valeur.id);
			if (!pieces.ok) return pieces;
			// Née de son Opération, la somme n'a plus d'autres Pièces que les siennes (F6).
			if (regle === 0) {
				for (const p of c.pieces ?? []) o.depots.pieces.detacherSomme(p.id, id);
			}
			return cree;
		}
	};

	return {
		completer: (ctx: Ctx, id: number, natureId: number) =>
			executer(casCompleter, ctx, { id, natureId }),
		ajouter: (ctx: Ctx, e: EntreeCreance & { pieces?: number[] }) => executer(casAjouter, ctx, e),
		annuler: (ctx: Ctx, id: number) => executer(casAnnuler, ctx, id),
		abandonner: (ctx: Ctx, id: number, natureId?: number) =>
			executer(casAbandonner, ctx, { id, natureId }),
		retablir: (ctx: Ctx, id: number) => executer(casRetablir, ctx, id),

		solder(ctx: Ctx, e: EntreeSolder): Resultat<{ id: number }> {
			// Un renvoi après une coupure ne règle pas deux fois.
			const lu = lire(ctx, 'saisir', () =>
				e.cle === undefined ? null : depots.journal.entiteDeCle(e.cle)
			);
			if (!lu.ok) return lu;
			return lu.valeur === null ? executer(casSolder, ctx, e) : succes({ id: lu.valeur });
		},

		/**
		 * Reste dû à la fin de l'Exercice regardé : tout ce qui est né et tout ce qui est payé dans
		 * cet Exercice y est, et un Exercice passé garde ses chiffres.
		 */
		/** Capital restant dû de chaque emprunt, à la même date que le suivi. */
		emprunts(ctx: Ctx, exercice: Exercice | null): Resultat<RangeeEmprunt[]> {
			return lire(ctx, 'consulter_suivi', () =>
				suiviEmprunts(
					depots.operations.journal(),
					depots.parametrage.natures(),
					exercice?.fin ?? dateProposee(ctx.aujourdhui, exercice)
				)
			);
		},
		suivi(ctx: Ctx, exercice: Exercice | null): Resultat<SuiviCreances> {
			return lire(ctx, 'consulter_suivi', () => {
				const j = depots.operations.journal();
				const neutres = new Set(
					depots.parametrage.natures().flatMap((n) => (n.neutre ? [n.id] : []))
				);
				return suivi(
					j,
					depots.parametrage.actions(),
					exercice?.fin ?? dateProposee(ctx.aujourdhui, exercice),
					exercice ? (depots.exercices.cloture(exercice.id)?.clotureLe ?? null) : null,
					// Réglée depuis la date regardée, il n'y a plus rien à abandonner.
					(c) => {
						const reste = centimes(c.montant - totalRegle(c, j));
						const quand = dateAbandon(j.exercices, ctx.aujourdhui, c.date);
						if (!estNee(c) || reste <= 0 || quand === null) return null;
						const origine = lignesDOrigine(c, j);
						const demandeNature = resteSansNature(
							c,
							origine,
							natureARendre(depots.parametrage.natures())
						);
						// Un ancien chèque rejeté : aucune recette n'avait compté, rien n'est à retirer.
						if (demandeNature && c.sens === 'creance') return null;
						const effets = demandeNature
							? [
									{
										exercice: quand.exercice.libelle,
										effet: centimes(-signer(c.sens, reste))
									}
								]
							: effetsAbandon(
									lignesOpposees(
										origine,
										reste,
										c.sens,
										exercicesAVenir(j.exercices, quand.exercice)
									),
									neutres,
									j.exercices,
									quand.exercice
								);
						return { reste, effets, demandeNature };
					},
					(c) => completionDe(c, j)
				);
			});
		},

		aSolder(ctx: Ctx, id: number): Resultat<SommeASolder> {
			const r = lire(ctx, 'saisir', () => {
				const j = depots.operations.journal();
				const c = j.creancesDettes.find((x) => x.id === id);
				return c ? sommeASolder(c, j, ctx.aujourdhui) : null;
			});
			if (!r.ok) return r;
			return r.valeur === null ? echec('element_introuvable') : succes(r.valeur);
		},

		/** Les sommes qu'une même Opération peut solder aussi. */
		ouvertes(ctx: Ctx): Resultat<SommeASolder[]> {
			return lire(ctx, 'saisir', () => {
				const j = depots.operations.journal();
				return j.creancesDettes.flatMap((c) => {
					const s = sommeASolder(c, j, ctx.aujourdhui);
					return s ? [s] : [];
				});
			});
		},

		/** Sommes reprises à l'assistant : toutes celles d'avant le premier Exercice tenu. */
		reprises(ctx: Ctx, avant: string): Resultat<(SommeASolder & { montant: Centimes })[]> {
			return lire(ctx, 'saisir', () => {
				const j = depots.operations.journal();
				return j.creancesDettes.flatMap((c) => {
					if (c.date > avant) return [];
					const s = sommeASolder(c, j, ctx.aujourdhui);
					return s ? [{ ...s, montant: c.montant }] : [];
				});
			});
		}
	};
}

export type ModuleCreances = ReturnType<typeof creerCreances>;
