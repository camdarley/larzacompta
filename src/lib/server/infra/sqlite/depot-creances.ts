import type { DepotCreances } from '../../application/ports.ts';
import type { Base } from './connexion.ts';

/** Seul chemin vers `creance_dette` et `reglement` (AD-7). Le reste dû n'est stocké nulle part. */
export function creerDepotCreances(base: Base): DepotCreances {
	const r = {
		creer: base.prepare(`
			INSERT INTO creance_dette
				(sens, tiers, motif, montant_centimes, date, action_id, note, cree_le, cree_par, facture_id,
				operation_id)
			VALUES (@sens, @tiers, @motif, @montant, @date, @actionId, @note, @creeLe, @creePar, @factureId,
				@operationId)
		`),
		annuler: base.prepare(
			'UPDATE creance_dette SET annulee_le = ?, annulee_par = ? WHERE id = ? AND annulee_le IS NULL'
		),
		retablir: base.prepare(
			'UPDATE creance_dette SET annulee_le = NULL, annulee_par = NULL WHERE id = ?'
		),
		corriger: base.prepare(`
			UPDATE creance_dette SET sens = @sens, tiers = @tiers, motif = @motif,
				montant_centimes = @montant, date = @date, action_id = @actionId, note = @note
			WHERE id = @id
		`),
		lier: base.prepare(
			'UPDATE creance_dette SET operation_id = ? WHERE id = ? AND operation_id IS NULL'
		),
		regler: base.prepare(
			'INSERT INTO reglement (creance_dette_id, operation_id, montant_centimes) VALUES (?, ?, ?)'
		)
	};

	return {
		creer: (c) => Number(r.creer.run({ factureId: null, operationId: null, ...c }).lastInsertRowid),
		annuler: (id, le, par) => void r.annuler.run(le, par, id),
		retablir: (id) => void r.retablir.run(id),
		corriger: (id, c) => void r.corriger.run({ ...c, id }),
		lier: (id, operationId) => void r.lier.run(operationId, id),
		regler: (creanceId, operationId, montant) => void r.regler.run(creanceId, operationId, montant)
	};
}
