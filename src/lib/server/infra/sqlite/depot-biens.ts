import type { AffectationJ, BienJ, SubventionJ } from '#lib/domaine/journal.ts';
import { centimes } from '#lib/domaine/montant.ts';
import type { DepotBiens } from '../../application/ports.ts';
import type { Base } from './connexion.ts';

type BienBrut = {
	id: number;
	libelle: string;
	mise_en_service: string | null;
	duree_annees: number;
	action_id: number | null;
	sortie_le: string | null;
	sortie_motif: 'vente' | 'rebut' | null;
	sortie_note: string | null;
	vente_operation_id: number | null;
};

type AffectationBrute = {
	id: number;
	subvention_id: number;
	immobilisation_id: number;
	depuis: string;
	montant_centimes: number;
};

const versBien = (b: BienBrut): BienJ => ({
	id: b.id,
	libelle: b.libelle,
	miseEnService: b.mise_en_service,
	dureeAnnees: b.duree_annees,
	actionId: b.action_id,
	sortie:
		b.sortie_le === null || b.sortie_motif === null
			? null
			: {
					le: b.sortie_le,
					motif: b.sortie_motif,
					note: b.sortie_note,
					venteOperationId: b.vente_operation_id
				}
});

const versAffectation = (a: AffectationBrute): AffectationJ => ({
	id: a.id,
	immobilisationId: a.immobilisation_id,
	depuis: a.depuis,
	montant: centimes(a.montant_centimes)
});

/** Seul chemin vers `immobilisation`, `subvention` et `subvention_affectation` (AD-7). */
export function creerDepotBiens(base: Base): DepotBiens {
	const r = {
		biens: base.prepare('SELECT * FROM immobilisation ORDER BY id'),
		subventions: base.prepare('SELECT id, libelle FROM subvention ORDER BY id'),
		affectations: base.prepare('SELECT * FROM subvention_affectation ORDER BY depuis, id'),
		creerBien: base.prepare(`
			INSERT INTO immobilisation (libelle, mise_en_service, duree_annees, action_id, cree_le, cree_par)
			VALUES (@libelle, @miseEnService, @dureeAnnees, @actionId, @creeLe, @creePar)
		`),
		modifierBien: base.prepare(`
			UPDATE immobilisation SET libelle = @libelle, mise_en_service = @miseEnService,
				duree_annees = @dureeAnnees, action_id = @actionId
			WHERE id = @id
		`),
		sortirBien: base.prepare(`
			UPDATE immobilisation SET sortie_le = @le, sortie_motif = @motif, sortie_note = @note,
				vente_operation_id = @venteOperationId
			WHERE id = @id
		`),
		creerSubvention: base.prepare(
			'INSERT INTO subvention (libelle, cree_le, cree_par) VALUES (@libelle, @creeLe, @creePar)'
		),
		renommerSubvention: base.prepare('UPDATE subvention SET libelle = ? WHERE id = ?'),
		supprimerSubvention: base.prepare('DELETE FROM subvention WHERE id = ?'),
		subventionUtilisee: base
			.prepare(
				`SELECT EXISTS (SELECT 1 FROM ligne WHERE subvention_id = @id)
				     OR EXISTS (SELECT 1 FROM subvention_affectation WHERE subvention_id = @id)`
			)
			.pluck(),
		affecter: base.prepare(`
			INSERT INTO subvention_affectation (subvention_id, immobilisation_id, depuis, montant_centimes)
			VALUES (@subventionId, @immobilisationId, @depuis, @montant)
			ON CONFLICT (subvention_id, immobilisation_id, depuis)
			DO UPDATE SET montant_centimes = montant_centimes + excluded.montant_centimes
		`),
		retirerAffectation: base.prepare('DELETE FROM subvention_affectation WHERE id = ?'),
		supprimerBien: base.prepare('DELETE FROM immobilisation WHERE id = ?'),
		utilise: base
			.prepare(
				`SELECT EXISTS (SELECT 1 FROM ligne WHERE immobilisation_id = @id)
				     OR EXISTS (SELECT 1 FROM subvention_affectation WHERE immobilisation_id = @id)`
			)
			.pluck()
	};
	return {
		biens: () => (r.biens.all() as BienBrut[]).map(versBien),
		subventions() {
			const affectations = r.affectations.all() as AffectationBrute[];
			return (r.subventions.all() as { id: number; libelle: string }[]).map((s): SubventionJ => ({
				...s,
				affectations: affectations.filter((a) => a.subvention_id === s.id).map(versAffectation)
			}));
		},
		creerBien: ({ libelle, miseEnService, dureeAnnees, actionId, creeLe, creePar }) =>
			Number(
				r.creerBien.run({ libelle, miseEnService, dureeAnnees, actionId, creeLe, creePar })
					.lastInsertRowid
			),
		modifierBien(id, { libelle, miseEnService, dureeAnnees, actionId }) {
			r.modifierBien.run({ id, libelle, miseEnService, dureeAnnees, actionId });
		},
		supprimerBien(id) {
			r.supprimerBien.run(id);
		},
		bienUtilise: (id) => r.utilise.get({ id }) === 1,
		sortirBien(id, s) {
			const vide = { le: null, motif: null, note: null, venteOperationId: null };
			r.sortirBien.run({ id, ...(s ?? vide) });
		},
		creerSubvention: ({ libelle, creeLe, creePar }) =>
			Number(r.creerSubvention.run({ libelle, creeLe, creePar }).lastInsertRowid),
		renommerSubvention(id, libelle) {
			r.renommerSubvention.run(libelle, id);
		},
		supprimerSubvention(id) {
			r.supprimerSubvention.run(id);
		},
		subventionUtilisee: (id) => r.subventionUtilisee.get({ id }) === 1,
		affecter({ subventionId, immobilisationId, depuis, montant }) {
			r.affecter.run({ subventionId, immobilisationId, depuis, montant });
		},
		retirerAffectation(id) {
			r.retirerAffectation.run(id);
		}
	};
}
