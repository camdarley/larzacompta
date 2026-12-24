/** Biens durables, partagés par les écrans et les endpoints JSON (AD-19). */
import { z } from 'zod';
import { DUREE_MAX } from '#lib/domaine/biens/index.ts';
import { MOTIFS_SORTIE } from '#lib/domaine/biens/sortie.ts';
import { dateValide } from '#lib/domaine/dates.ts';
import { montantTexte } from './creances.ts';

const vide = z.literal('').transform(() => null);

export const schemaBien = z.object({
	libelle: z
		.string({ message: 'champ_requis' })
		.trim()
		.min(1, 'champ_requis')
		.max(120, 'champ_requis'),
	/** Vide : pas encore en service. */
	miseEnService: z
		.union([vide, z.string().refine(dateValide, 'date_invalide')])
		.nullable()
		.default(null),
	dureeAnnees: z.coerce
		.number({ message: 'bien_invalide' })
		.int('bien_invalide')
		.min(1, 'bien_invalide')
		.max(DUREE_MAX, 'bien_invalide'),
	actionId: z.union([vide, z.coerce.number().int().positive()]).nullable().default(null)
});

export const schemaSortie = z.object({
	id: z.coerce.number().int().positive(),
	le: z.string({ message: 'champ_requis' }).refine(dateValide, 'date_invalide'),
	motif: z.enum(MOTIFS_SORTIE, { message: 'champ_requis' }),
	note: z
		.string()
		.trim()
		.max(2000, 'champ_requis')
		.optional()
		.transform((v) => v || null),
	venteOperationId: z.union([vide, z.coerce.number().int().positive()]).nullable().default(null)
});

export const schemaSubvention = schemaBien.pick({ libelle: true });
export const schemaSubventionExistante = schemaSubvention.extend({
	id: z.coerce.number().int().positive()
});
export const schemaAffectation = z.object({
	bienId: z.coerce.number().int().positive(),
	subventionId: z.coerce.number({ message: 'champ_requis' }).int().positive('champ_requis'),
	montant: montantTexte
});

export const schemaIdBien = z.object({ id: z.coerce.number().int().positive() });
export const schemaBienExistant = schemaBien.extend(schemaIdBien.shape);
