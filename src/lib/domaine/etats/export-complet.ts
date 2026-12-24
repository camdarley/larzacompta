/**
 * Export complet (FR-35) : des rangées de texte, lisibles sans l'outil.
 * Une Ligne dit à quel résultat elle compte : la somme d'une colonne se refait dans un tableur.
 */
import { sansLigne } from '../recherche/index.ts';
import { montantOperation } from '../operations/lecture.ts';
import { totalRegle } from '../creances/index.ts';
import {
	estNee,
	totalAbandonne,
	MOTS_REGLEMENT,
	reglementDe,
	sommesLiees
} from '../creances/sommes.ts';
import { fondDeCaisse, termesRecette, totalComptage, totalSeul } from '../caisse/index.ts';
import { LIBELLES_ETAT_EMIS, LIBELLES_ETAT_RECU, LIBELLES_ETAT_REMISE } from '../cheques/index.ts';
import { vueEmis, vueRecus, vueRemises } from '../cheques/vues.ts';
import { LIBELLES_COMPTAGE } from '../caisse/vues.ts';
import type { Exercice } from '../exercices.ts';
import type { CreanceDetteJ, GrandJournal, LigneJ, OperationJ } from '../journal.ts';
import { LIBELLES_MODE_PAIEMENT } from '../journal.ts';
import type { LigneBudget } from '../budget/index.ts';
import { lignesCalculees, montantSubvention } from '../biens/amortissement.ts';
import { coutDuBien } from '../biens/index.ts';
import { bilanSortie } from '../biens/sortie.ts';
import { partRetenue, resteAAffecter } from '../biens/subventions.ts';
import { totalFacture, type Facture } from '../factures/index.ts';
import { centimes, formaterCsv, sommeCentimes } from '../montant.ts';
import { colonneDe, exerciceDuMouvement, groupeDe } from './soldes.ts';
import type { ParametrageEtats } from './resultat.ts';

export type TableCsv = { entetes: string[]; lignes: string[][] };

export type PieceExportee = { id: number; sha256: string; nomOriginal: string };

/** Chemin dans l'archive, sans dossier ni caractère gênant : deux Pièces ne se recouvrent pas. */
export function cheminPiece(p: Pick<PieceExportee, 'id' | 'nomOriginal'>): string {
	const nom = p.nomOriginal
		.normalize('NFD')
		.replace(/\p{M}/gu, '')
		.replace(/[^\w.-]+/g, '-')
		.replace(/^[-.]+/, '');
	return `pieces/${String(p.id).padStart(4, '0')}-${nom || 'piece'}`;
}

const nomDe = (liste: readonly { id: number; libelle: string }[], id: number | null) =>
	liste.find((x) => x.id === id)?.libelle ?? '';

function typeOperation(op: OperationJ, j: Pick<GrandJournal, 'creancesDettes'>): string {
	if (op.genre === 'compensee') return 'Opération compensée';
	if (op.lignes.length === 0) return sansLigne(op, sommesLiees(op.id, j.creancesDettes).naissance);
	const total = sommeCentimes(op.lignes.map((l) => l.montant));
	return total < 0 ? 'Dépense' : 'Recette';
}

export function csvOperations(
	j: Pick<GrandJournal, 'operations' | 'operationsAnnulees' | 'creancesDettes'>,
	p: ParametrageEtats
): TableCsv {
	const etat = (op: OperationJ) => {
		if (op.annuleeLe) return 'Annulée';
		const attente = reglementDe(op.id, j)?.etat ?? 'reglee';
		return attente === 'reglee' ? '' : MOTS_REGLEMENT[attente];
	};
	const rangee = (op: OperationJ) => [
		String(op.id),
		op.date,
		typeOperation(op, j),
		op.libelle,
		formaterCsv(montantOperation(op)),
		op.cotes.map((c) => nomDe(p.comptes, c.compteId)).join(' | '),
		op.modePaiement ? LIBELLES_MODE_PAIEMENT[op.modePaiement] : '',
		op.reference ?? '',
		op.tiers ?? '',
		op.note ?? '',
		etat(op),
		op.pieces.map(cheminPiece).join(' | ')
	];
	return {
		entetes: [
			'N° d’Opération',
			'Date',
			'Type',
			'Libellé',
			'Montant',
			'Comptes',
			'Mode de paiement',
			'Référence',
			'Tiers',
			'Note',
			'État',
			'Fichiers des Pièces'
		],
		lignes: [...j.operations, ...j.operationsAnnulees]
			.sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
			.map(rangee)
	};
}

/**
 * L'Exercice dont le résultat porte la Ligne, null si aucun. Rattachée à un Exercice antérieur, elle ne
 * compte nulle part. À un suivant, elle compte là, avec le paramétrage de cet Exercice.
 */
function compteDans(
	l: LigneJ,
	op: OperationJ,
	j: Pick<GrandJournal, 'exercices'>,
	parExercice: (e: Exercice) => ParametrageEtats
): Exercice | null {
	const de = exerciceDuMouvement(j, op);
	const vise = j.exercices.find((e) => e.id === l.exerciceRattachementId);
	if (de === undefined || vise === undefined || vise.anneeDebut < de.anneeDebut) return null;
	const neutre = parExercice(vise).natures.some((n) => n.id === l.natureId && n.neutre);
	return neutre ? null : vise;
}

/** L'Action, puis la sous-action s'il y en a une : filtrer sur l'Action donne tout son total. */
function nomsAction(p: Pick<ParametrageEtats, 'actions'>, id: number | null): [string, string] {
	const a = p.actions.find((x) => x.id === id);
	const parent = p.actions.find((x) => x.id === a?.parentId);
	return parent ? [parent.libelle, a?.libelle ?? ''] : [nomDe(p.actions, id), ''];
}

/** Parts d'année et sorties, calculées par l'outil : sans Opération, donc sans numéro. */
const lignesDesBiens = (
	j: Pick<GrandJournal, 'operations' | 'exercices' | 'biens' | 'subventions'>,
	parExercice: (e: Exercice) => ParametrageEtats
): string[][] =>
	j.exercices.flatMap((e) => {
		const calculees = lignesCalculees(j, e);
		if (calculees.length === 0) return [];
		const p = parExercice(e);
		return calculees.map((l) => {
			const nature = p.natures.find((n) => n.codeSysteme === l.genre);
			const [action, sousAction] = nomsAction(p, l.actionId);
			return [
				'',
				l.date,
				l.libelle,
				formaterCsv(l.montant),
				colonneDe(l) === 'recette' ? 'Recette' : 'Dépense',
				nature?.libelle ?? '',
				action,
				nomDe(p.groupes, groupeDe({ natureId: nature?.id ?? 0, actionId: l.actionId }, p) ?? null),
				e.libelle,
				e.libelle,
				e.libelle,
				sousAction,
				nomDe(j.biens, l.bienId),
				nomDe(j.subventions, l.subventionId)
			];
		});
	});

export function csvBiens(
	j: GrandJournal,
	p: Pick<ParametrageEtats, 'actions' | 'natures'>
): TableCsv {
	return {
		entetes: [
			'Bien durable',
			'Coût',
			'Mise en service',
			'Durée en années',
			'Action',
			'Sortie',
			'Motif de la sortie',
			'Valeur restante à la sortie',
			'N° de l’Opération de vente',
			'Note de la sortie',
			'Sous-action'
		],
		lignes: j.biens.map((b) => {
			const bilan = bilanSortie(j, p.natures, b);
			const [action, sousAction] = nomsAction(p, b.actionId);
			return [
				b.libelle,
				formaterCsv(coutDuBien(j, b.id)),
				b.miseEnService ?? '',
				String(b.dureeAnnees),
				action,
				b.sortie?.le ?? '',
				b.sortie === null ? '' : b.sortie.motif === 'vente' ? 'Vendu' : 'Mis au rebut',
				bilan === null ? '' : formaterCsv(bilan.restant),
				bilan?.vente ? String(bilan.vente.operationId) : '',
				b.sortie?.note ?? '',
				sousAction
			];
		})
	};
}

/** Une rangée par part affectée. Sans part, une rangée quand même : la subvention existe. */
export function csvSubventions(j: GrandJournal): TableCsv {
	return {
		entetes: [
			'Subvention d’investissement',
			'Accordé',
			'Reste à affecter',
			'Bien durable',
			'Part affectée',
			'Affectée depuis l’Exercice du'
		],
		lignes: j.subventions.flatMap((s) => {
			const debut = [
				s.libelle,
				formaterCsv(montantSubvention(j, s.id)),
				formaterCsv(resteAAffecter(j, s))
			];
			if (s.affectations.length === 0) return [[...debut, '', '', '']];
			return s.affectations.map((a) => [
				...debut,
				nomDe(j.biens, a.immobilisationId),
				formaterCsv(partRetenue(j, a)),
				a.depuis
			]);
		})
	};
}

/** Une Opération annulée sort des calculs : ses Lignes restent seulement dans `operations.csv`. */
export function csvLignes(
	j: Pick<GrandJournal, 'operations' | 'exercices' | 'biens' | 'subventions'>,
	courant: ParametrageEtats,
	parExercice: (e: Exercice) => ParametrageEtats = () => courant
): TableCsv {
	const lignes = j.operations.flatMap((op) => {
		const exercice = exerciceDuMouvement(j, op);
		const p = exercice ? parExercice(exercice) : courant;
		return op.lignes.map((l) => {
			return [
				String(op.id),
				op.date,
				op.libelle,
				formaterCsv(l.montant),
				colonneDe(l) === 'recette' ? 'Recette' : 'Dépense',
				nomDe(p.natures, l.natureId),
				nomsAction(p, l.actionId)[0],
				nomDe(p.groupes, groupeDe(l, p) ?? null),
				exercice?.libelle ?? '',
				nomDe(j.exercices, l.exerciceRattachementId),
				compteDans(l, op, j, parExercice)?.libelle ?? '',
				nomsAction(p, l.actionId)[1],
				nomDe(j.biens, l.immobilisationId ?? null),
				nomDe(j.subventions, l.subventionId ?? null)
			];
		});
	});
	return {
		entetes: [
			'N° d’Opération',
			'Date',
			'Libellé',
			'Montant de la Ligne',
			'Colonne',
			'Nature',
			'Action',
			'Groupe',
			'Exercice du mouvement',
			'Exercice de rattachement',
			'Compte dans le résultat de',
			'Sous-action',
			'Bien durable',
			'Subvention d’investissement'
		],
		lignes: [...lignes, ...lignesDesBiens(j, parExercice)]
	};
}

/** Chaque somme, annulées comprises : d'où elle vient, et ce qu'il en reste. */
export function csvCreancesDettes(
	j: Pick<GrandJournal, 'operations' | 'creancesDettes' | 'exercices'>,
	p: ParametrageEtats,
	parExercice: (e: Exercice) => ParametrageEtats = () => p
): TableCsv {
	/** Vide : elle ne compte dans aucun résultat, ou seulement avec son règlement. */
	const resultats = (c: CreanceDetteJ) => {
		const op = estNee(c) ? j.operations.find((o) => o.id === c.operationId) : undefined;
		const vises = (op?.lignes ?? []).map((l) => compteDans(l, op!, j, parExercice)?.libelle);
		return [...new Set(vises.filter((x) => x !== undefined))].sort().join(' | ');
	};
	return {
		entetes: [
			'N° de somme',
			'Date',
			'Sens',
			'Tiers',
			'Motif',
			'Montant',
			'Réglé',
			'Dont sans paiement',
			'Reste dû',
			'État',
			'Action',
			'N° de l’Opération d’origine',
			'N° de Facture',
			'Compte dans le résultat de',
			'Note',
			'Sous-action'
		],
		lignes: [...j.creancesDettes].sort(parDate).map((c) => {
			const annulee = c.annuleeLe !== null;
			const regle = totalRegle(c, j);
			const reste = annulee ? 0 : c.montant - regle;
			const etat = annulee
				? 'Annulée'
				: reste === 0
					? 'Soldée'
					: MOTS_REGLEMENT[regle > 0 ? 'partielle' : 'a_regler'];
			return [
				String(c.id),
				c.date,
				c.sens === 'creance' ? 'Créance' : 'Dette',
				c.tiers,
				c.motif,
				formaterCsv(c.montant),
				formaterCsv(regle),
				formaterCsv(totalAbandonne(c, j)),
				formaterCsv(centimes(reste)),
				etat,
				nomsAction(p, c.actionId)[0],
				estNee(c) ? String(c.operationId) : '',
				c.factureNumero ?? '',
				resultats(c),
				c.note ?? '',
				nomsAction(p, c.actionId)[1]
			];
		})
	};
}

const parDate = (a: { date: string; id: number }, b: { date: string; id: number }) =>
	a.date.localeCompare(b.date) || a.id - b.id;

const typeReglement = (op: OperationJ) => {
	if (op.origine === 'cheque_rejete') return 'Rejet d’un chèque';
	return op.cotes.length > 0 ? 'Paiement' : 'Sans mouvement d’argent';
};

export function csvReglements(j: Pick<GrandJournal, 'operations' | 'creancesDettes'>): TableCsv {
	const lignes = [...j.creancesDettes].sort(parDate).flatMap((c) =>
		c.reglements.flatMap((r) => {
			const op = j.operations.find((o) => o.id === r.operationId);
			if (op === undefined) return [];
			return [
				[
					String(c.id),
					c.tiers,
					c.motif,
					op.date,
					formaterCsv(r.montant),
					typeReglement(op),
					String(op.id)
				]
			];
		})
	);
	return {
		entetes: ['N° de somme', 'Tiers', 'Motif', 'Date', 'Montant', 'Type', 'N° d’Opération'],
		lignes
	};
}

export function csvPointages(
	j: Pick<GrandJournal, 'operations' | 'pointages' | 'lignesReleve'>,
	p: Pick<ParametrageEtats, 'comptes'>
): TableCsv {
	const lignes = j.pointages.flatMap((pointage) => {
		const compte = nomDe(p.comptes, pointage.compteId);
		const cotes = j.operations.flatMap((op) =>
			op.cotes
				.filter((c) => pointage.coteIds.includes(c.id))
				.map((c) => [
					String(pointage.id),
					compte,
					'Opération',
					c.date,
					op.libelle,
					formaterCsv(c.montant),
					String(op.id)
				])
		);
		const releve = j.lignesReleve
			.filter((l) => pointage.ligneReleveIds.includes(l.id))
			.map((l) => [
				String(pointage.id),
				compte,
				'Ligne de relevé',
				l.date,
				l.libelle,
				formaterCsv(l.montant),
				''
			]);
		return [...cotes, ...releve];
	});
	return {
		entetes: [
			'N° de Pointage',
			'Compte',
			'Élément',
			'Date',
			'Libellé',
			'Montant',
			'N° d’Opération'
		],
		lignes
	};
}

export function csvComptages(
	j: Pick<GrandJournal, 'comptages'>,
	p: Pick<ParametrageEtats, 'comptes'>
): TableCsv {
	return {
		entetes: ['Date', 'Caisse', 'Comptage', 'Total', 'Coupures', 'N° de Session'],
		lignes: j.comptages.map((c) => [
			c.date,
			nomDe(p.comptes, c.compteId),
			LIBELLES_COMPTAGE[c.type],
			formaterCsv(totalComptage(c)),
			totalSeul(c)
				? 'Total seul'
				: c.coupures.map((x) => `${x.quantite} × ${formaterCsv(x.coupure)}`).join(' ; '),
			c.sessionCaisseId === null ? '' : String(c.sessionCaisseId)
		])
	};
}

export function csvChequesRecus(j: GrandJournal, p: ParametrageEtats): TableCsv {
	return {
		entetes: [
			'Reçu le',
			'Émetteur',
			'Banque',
			'N° de chèque',
			'Montant',
			'Actions',
			'État',
			'N° de Remise',
			'N° d’Opération'
		],
		lignes: [...vueRecus(j, p).rangees]
			.reverse()
			.map((r) => [
				r.date,
				r.emetteur,
				r.banque ?? '',
				r.numero ?? '',
				formaterCsv(r.montant),
				r.actions.join(' | '),
				LIBELLES_ETAT_RECU[r.etat],
				r.remise === null ? '' : String(r.remise.numero),
				String(r.operationId)
			])
	};
}

export function csvRemises(j: GrandJournal, p: ParametrageEtats): TableCsv {
	return {
		entetes: ['N° de Remise', 'Date', 'Compte', 'Nombre de chèques', 'Total', 'État'],
		lignes: [...vueRemises(j, p).rangees]
			.reverse()
			.map((r) => [
				String(r.numero),
				r.date,
				r.compte,
				String(r.nombre),
				formaterCsv(r.total),
				LIBELLES_ETAT_REMISE[r.etat]
			])
	};
}

export function csvChequesEmis(j: GrandJournal, p: ParametrageEtats): TableCsv {
	return {
		entetes: [
			'N° de chèque',
			'Bénéficiaire',
			'Date',
			'Montant',
			'Actions',
			'État',
			'N° d’Opération'
		],
		lignes: [...vueEmis(j, p).rangees]
			.reverse()
			.map((r) => [
				r.numero,
				r.beneficiaire,
				r.date ?? '',
				r.montant === null ? '' : formaterCsv(r.montant),
				r.actions.join(' | '),
				LIBELLES_ETAT_EMIS[r.etat],
				r.operationId === null ? '' : String(r.operationId)
			])
	};
}

export function csvSessions(
	j: Pick<GrandJournal, 'sessions' | 'comptages' | 'operations'>,
	p: Pick<ParametrageEtats, 'comptes' | 'actions'>
): TableCsv {
	return {
		entetes: [
			'N° de Session',
			'Caisse',
			'Action',
			'Ouverte le',
			'Clôturée le',
			'Fond de caisse',
			'Comptage final',
			'Recette d’espèces',
			'Sous-action'
		],
		lignes: j.sessions.map((s) => {
			const termes = termesRecette(j, s.id);
			return [
				String(s.id),
				nomDe(p.comptes, s.compteId),
				nomsAction(p, s.actionId)[0],
				s.ouverteLe,
				s.clotureeLe ?? '',
				formaterCsv(fondDeCaisse(j, s.id)),
				termes === null ? '' : formaterCsv(termes.comptageFinal),
				termes === null || s.clotureeLe === null ? '' : formaterCsv(termes.recette),
				nomsAction(p, s.actionId)[1]
			];
		})
	};
}

export const cheminFacture = (f: Pick<Facture, 'type' | 'numero'>) =>
	`factures/${f.type === 'avoir' ? 'avoir' : 'facture'}-${f.numero}.pdf`;

export function csvFactures(factures: readonly Facture[]): TableCsv {
	return {
		entetes: ['N°', 'Document', 'Date', 'Tiers', 'Adresse', 'Montant', 'État', 'Annule le n°'],
		lignes: factures.map((f) => [
			f.numero ?? '',
			f.type === 'avoir' ? 'Avoir' : 'Facture',
			f.dateEmission ?? '',
			f.tiersNom,
			f.tiersAdresse,
			formaterCsv(totalFacture(f.lignes)),
			f.numero === null ? 'Brouillon' : 'Validée',
			factures.find((x) => x.id === f.avoirDeId)?.numero ?? ''
		])
	};
}

export function csvBudget(
	lignes: readonly (LigneBudget & { exerciceId: number })[],
	exercices: readonly Exercice[],
	courant: Pick<ParametrageEtats, 'actions' | 'natures'>,
	/** Un Exercice clos se lit avec son paramétrage figé, comme lignes.csv. */
	parExercice: (e: Exercice) => Pick<ParametrageEtats, 'actions' | 'natures'> = () => courant
): TableCsv {
	return {
		entetes: ['Exercice', 'Action', 'Nature', 'Sens', 'Prévu', 'Sous-action'],
		lignes: lignes.map((l) => {
			const e = exercices.find((x) => x.id === l.exerciceId);
			const p = e ? parExercice(e) : courant;
			const [action, sousAction] = nomsAction(p, l.actionId);
			return [
				e?.libelle ?? '',
				action || 'Sans Action',
				nomDe(p.natures, l.natureId),
				l.sens === 'recette' ? 'Recette' : 'Dépense',
				formaterCsv(l.montant),
				sousAction
			];
		})
	};
}

/** Texte de `LISEZMOI.txt`, sans vocabulaire de logiciel comptable. */
/** Rien à dire si tout y est : le fichier n'existe alors pas. */
export function listePiecesManquantes(chemins: readonly string[]): string | null {
	if (chemins.length === 0) return null;
	return [
		`${chemins.length === 1 ? 'Cette Pièce manque' : 'Ces Pièces manquent'} à l’export : son fichier est absent du serveur.`,
		'operations.csv garde leur chemin. La commande « ape verifier » dit la même chose.',
		'',
		...chemins,
		''
	].join('\n');
}

export function lisezMoi(
	association: string,
	date: string,
	exercices: readonly Exercice[]
): string {
	const tenus = exercices.filter((e) => e.statut !== 'repere').map((e) => e.libelle);
	return [
		`Export complet de ${association}, du ${date}.`,
		`Exercices tenus : ${tenus.join(', ') || 'aucun'}.`,
		'',
		'Tout se lit sans l’outil : ces fichiers s’ouvrent dans un tableur français.',
		'Les CSV sont en UTF-8 avec BOM, le séparateur est le point-virgule, les montants s’écrivent 1234,56.',
		'',
		'Partout, « Action » donne l’Action entière, et « Sous-action » l’édition ou la partie concernée, s’il y en a une.',
		'',
		'operations.csv : une rangée par Opération, annulées comprises.',
		'  La colonne « Fichiers des Pièces » donne le chemin de chaque Pièce dans ce dossier.',
		'lignes.csv : la répartition de chaque Opération non annulée, une rangée par Ligne.',
		'  Filtrez « Compte dans le résultat de » sur un Exercice : la somme des montants égale son résultat.',
		'  Une somme payée d’avance compte dans l’Exercice qui suit. Vide : elle ne compte dans aucun résultat.',
		'  Sans « N° d’Opération » : la part d’un bien durable ou de sa subvention, calculée par l’outil.',
		'biens.csv : chaque bien durable, son coût, sa mise en service, sa durée et sa sortie.',
		'  Le détail de son coût et ses parts de chaque année se lisent dans lignes.csv.',
		'subventions.csv : chaque subvention d’investissement, une rangée par part affectée à un bien.',
		'  « Accordé » et « Reste à affecter » se répètent sur chaque rangée : ne les additionnez pas.',
		'creances-dettes.csv : chaque Créance et chaque Dette, avec l’Opération qui l’a fait naître.',
		'  Sans « N° de l’Opération d’origine » : reprise d’avant l’outil ou saisie avant la 1.3.0, elle ne',
		'  peut compter qu’avec son règlement, à lire dans lignes.csv.',
		'  « Dont sans paiement » : la part abandonnée, gardée ou retirée par un Avoir.',
		'reglements.csv : chaque règlement d’une Créance ou d’une Dette, avec son Opération.',
		'  « Sans mouvement d’argent » : un abandon, un Avoir ou une somme gardée.',
		'pointages.csv : les Opérations et les Lignes de relevé reliées, une rangée par élément.',
		'comptages.csv : chaque Comptage de caisse, avec son total et ses coupures.',
		'  « Total seul » dans la colonne « Coupures » : la caisse a été comptée sans leur détail.',
		'sessions.csv : chaque Session de caisse, avec son Fond de caisse et sa Recette d’espèces.',
		'cheques-recus.csv : chaque Chèque reçu, avec son état et sa Remise.',
		'remises.csv : chaque Remise, avec son Compte et son total.',
		'cheques-emis.csv : le registre des Chèques émis, formules annulées comprises.',
		'factures.csv : chaque Facture et chaque Avoir, brouillons compris.',
		'factures/ : les Factures et les Avoirs validés, tels qu’ils ont été émis.',
		'budget.csv : le Budget de chaque Exercice, une rangée par Action ou sous-action, Nature et sens.',
		'pieces/ : les Pièces, telles qu’elles ont été déposées.',
		'PIECES-MANQUANTES.txt : présent seulement si le fichier d’une Pièce manquait à l’export.',
		''
	].join('\r\n');
}
