/** Comptage, partagé par l'écran et les endpoints JSON. Un total calculé ne voyage jamais. */
import { z } from 'zod';
import { COUPURES } from '#lib/domaine/caisse/index.ts';
import { dateValide } from '#lib/domaine/dates.ts';
import { centimes, MONTANT_MAX } from '#lib/domaine/montant.ts';
import { schemaId } from './parametrage.ts';

const date = z.string().refine(dateValide, 'date_invalide');
const coupure = z
	.number()
	.refine((v) => (COUPURES as readonly number[]).includes(v), 'montant_invalide')
	.transform(centimes);

const coupures = z
	.array(z.object({ coupure, quantite: z.number().int().min(1).max(1_000_000) }))
	.max(COUPURES.length)
	.refine((l) => new Set(l.map((c) => c.coupure)).size === l.length, 'montant_invalide')
	.refine(
		(l) => l.reduce((total, c) => total + c.coupure * c.quantite, 0) <= MONTANT_MAX,
		'montant_invalide'
	);

const commun = {
	coupures,
	/** Total seul, sans coupures (FR-17). Les deux ensemble : le domaine refuse. */
	totalSaisi: z
		.number()
		.int()
		.min(0, 'montant_invalide')
		.max(MONTANT_MAX, 'montant_invalide')
		.nullable()
		.optional()
		.transform((v) => (v == null ? null : centimes(v))),
	date,
	/** Total du Comptage précédent : le même total confirme la différence (C9). */
	confirmation: z
		.number()
		.int()
		.nullable()
		.optional()
		.transform((v) => (v == null ? null : centimes(v)))
};

export const schemaComptageCaisse = z.object({
	...commun,
	/** Absent : réserve. `null` : « Sans Action ». */
	actionId: z.number().int().positive().nullable().optional(),
	/** Caisse ordinaire comptée sans Session. */
	inventaire: z.boolean().optional()
});

export const schemaComptageSession = z.object({
	...commun,
	corriger: z.boolean().optional()
});

/** `null` : rien de choisi dans la liste, ou rien de demandé quand la recette est nulle. */
const natureChoisie = z.preprocess(
	(v) => (v === '' || v === undefined ? null : v),
	schemaId.shape.id.nullable()
);

export const schemaCloture = schemaId.extend({ natureId: natureChoisie });
export const schemaNatureRecette = schemaCloture.extend({ actuelle: natureChoisie });
