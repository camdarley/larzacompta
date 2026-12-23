/**
 * Modèles des documents : tout y est déjà calculé, le rendu PDF ou XLSX n'additionne rien (AD-18).
 * Débit et crédit ne figurent que dans celui de la Balance (FR-42).
 */
import { formaterDateLongue, type DateCivile } from '../dates.ts';
import type { Exercice } from '../exercices.ts';
import { centimes, formaterMontant, formaterMontantSigne, type Centimes } from '../montant.ts';
import { messageAnomalie } from './anomalies.ts';
import type { Noeud } from './arbre.ts';
import type { Balance, ElementBalance, Soldes } from './balance.ts';
import type { Comparaison } from './comparaison.ts';
import { avecEcart, type CarteCompte } from './controle.ts';
import {
	communDe,
	LIBELLE_COMMUN,
	type Anomalie,
	type CompteDeResultat,
	type NoeudAction,
	type NoeudGroupe,
	type NoeudNature,
	type ResultatParAction,
	type Totaux
} from './resultat.ts';
import type { EtatTresorerie } from './tresorerie.ts';

/** `signe` : `+ 200,00 €`. Sans lui, un montant de colonne. Vide : `null`. */
export type Cellule = string | { montant: Centimes; signe?: boolean } | null;

export type RangeeDocument = {
	cellules: Cellule[];
	/** Décalage du libellé : 0 pour un Groupe ou un total. */
	niveau: number;
	/** Groupe, sous-total : en graisse appuyée. */
	fort?: boolean;
	/** Trait au-dessus, comme une addition posée. */
	total?: boolean;
};

export type TableauDocument = {
	legende: string;
	/** `etroite` : un numéro, qui laisse la place au libellé. */
	colonnes: { libelle: string; montant: boolean; etroite?: boolean }[];
	rangees: RangeeDocument[];
};

export type SectionDocument = {
	titre: string;
	phrases: string[];
	tableau: TableauDocument | null;
};

export type ModeleDocument = {
	titre: string;
	association: string;
	exercice: string;
	/** Filigrane : l'Exercice n'est pas clôturé. */
	provisoire: boolean;
	nomFichier: string;
	sections: SectionDocument[];
	/** Remplace la ligne « association, Exercice » sous le titre. `null` : aucune ligne. */
	sousTitre?: string | null;
	/** Blocs côte à côte sous le titre : émetteur et destinataire d'une Facture. */
	parties?: { titre: string; lignes: string[] }[];
	/** Une colonne de plus par Exercice comparé : A4 à l'italienne. */
	paysage?: boolean;
};

const COLONNES_RESULTAT = [
	{ libelle: 'Libellé', montant: false },
	{ libelle: 'Recettes', montant: true },
	{ libelle: 'Dépenses', montant: true },
	{ libelle: 'Résultat', montant: true }
];

function rangee(libelle: string, t: Totaux, niveau: number, fort = false): RangeeDocument {
	return {
		cellules: [
			libelle,
			{ montant: t.recettes },
			{ montant: t.depenses },
			{ montant: t.resultat, signe: true }
		],
		niveau,
		fort
	};
}

const rangeesNatures = (natures: readonly NoeudNature[], niveau: number) =>
	natures.map((n) => rangee(n.libelle, n, niveau));

/** Une Action se détaille par sous-action, puis « Commun ». Sans sous-action, par Nature. */
function partsAction(a: NoeudAction) {
	if (a.sousActions.length === 0) return [{ titre: null, totaux: a as Totaux, natures: a.natures }];
	const commun = communDe(a);
	return [
		...a.sousActions.map((s) => ({ titre: s.libelle, totaux: s as Totaux, natures: s.natures })),
		...(commun ? [{ titre: LIBELLE_COMMUN, totaux: commun, natures: a.natures }] : [])
	];
}

function rangeesAction(a: NoeudAction, niveau: number, detail: boolean): RangeeDocument[] {
	if (!detail) return [rangee(a.libelle, a, niveau)];
	return [
		rangee(a.libelle, a, niveau),
		...partsAction(a).flatMap((x) => [
			...(x.titre === null ? [] : [rangee(x.titre, x.totaux, niveau + 1)]),
			...rangeesNatures(x.natures, niveau + (x.titre === null ? 1 : 2))
		])
	];
}

function rangeesGroupes(groupes: readonly NoeudGroupe[], detail: boolean): RangeeDocument[] {
	return groupes.flatMap((g) => [
		rangee(g.libelle, g, 0, true),
		...g.actions.flatMap((a) => rangeesAction(a, 1, detail)),
		...rangeesNatures(g.sansAction, 1)
	]);
}

const rangeeTotal = (libelle: string, t: Totaux): RangeeDocument => ({
	...rangee(libelle, t, 0, true),
	total: true
});

const phrasesAnomalies = (anomalies: readonly Anomalie[]) => anomalies.map(messageAnomalie);

function sectionsResultat(
	cr: CompteDeResultat,
	detail: boolean,
	phrases: readonly string[] = []
): SectionDocument[] {
	const sections: SectionDocument[] = [
		{
			titre: 'Compte de résultat',
			phrases: [...phrases, ...phrasesAnomalies(cr.anomalies)],
			tableau: {
				legende: 'Compte de résultat',
				colonnes: COLONNES_RESULTAT,
				rangees: [...rangeesGroupes(cr.groupes, detail), rangeeTotal('Résultat de l’Exercice', cr)]
			}
		}
	];
	return [...sections, ...sectionsHors(cr, detail)];
}

/** Les blocs hors résultat : ils n'apparaissent que s'ils ont des Lignes. */
function sectionsHors(
	r: Pick<CompteDeResultat, 'anterieurs' | 'suivants'>,
	detail: boolean
): SectionDocument[] {
	const blocs = [
		[
			'Sur Exercices antérieurs',
			'Ces sommes bougent la trésorerie de l’Exercice, sans compter dans son résultat.',
			r.anterieurs
		],
		[
			'Sur Exercices suivants',
			'Payées ou reçues d’avance, ces sommes comptent dans l’Exercice visé.',
			r.suivants
		]
	] as const;
	return blocs.flatMap(([titre, phrase, bloc]) =>
		bloc.groupes.length > 0 ? [sectionHors(titre, phrase, bloc, detail)] : []
	);
}

function sectionHors(
	titre: string,
	phrase: string,
	b: CompteDeResultat['anterieurs'],
	detail: boolean
): SectionDocument {
	return {
		titre,
		phrases: [phrase],
		tableau: {
			legende: titre,
			colonnes: COLONNES_RESULTAT,
			rangees: [...rangeesGroupes(b.groupes, detail), rangeeTotal('Total hors résultat', b)]
		}
	};
}

function sectionsTresorerie(t: EtatTresorerie): SectionDocument[] {
	const colonne = (libelle: string, montant = true) => ({ libelle, montant });
	const ligne = (libelle: string, montant: Centimes, signe = false): RangeeDocument => ({
		cellules: [libelle, { montant, signe }],
		niveau: 0
	});
	return [
		{
			titre: 'État de trésorerie',
			phrases: [
				'Ce que l’association possédait au début et à la fin de l’Exercice, Compte par Compte.',
				...phrasesAnomalies(t.anomalies)
			],
			tableau: {
				legende: 'État de trésorerie',
				colonnes: [
					colonne('Compte', false),
					colonne('Départ'),
					colonne('Fin'),
					colonne('Variation')
				],
				rangees: [
					...t.comptes.map((c) => ({
						cellules: [
							c.libelle,
							{ montant: c.depart },
							{ montant: c.fin },
							{ montant: c.variation, signe: true }
						],
						niveau: 0
					})),
					{
						cellules: [
							'Total',
							{ montant: t.depart },
							{ montant: t.fin },
							{ montant: t.variation, signe: true }
						],
						niveau: 0,
						fort: true,
						total: true
					}
				]
			}
		},
		{
			titre: 'Créances et Dettes',
			phrases: ['Restes dus à la fin de l’Exercice, hors trésorerie.'],
			tableau: {
				legende: 'Créances et Dettes',
				colonnes: [colonne('Reste dû', false), colonne('Montant')],
				rangees: [
					ligne('Ce que l’association attend', t.creances),
					ligne('Ce que l’association doit', t.dettes),
					ligne('Chèques à remettre, déjà comptés dans la trésorerie', t.chequesARemettre)
				]
			}
		}
	];
}

function entete(titre: string, nomFichier: string, e: Exercice, association: string) {
	return {
		titre,
		association,
		exercice: e.libelle,
		provisoire: e.statut !== 'cloture',
		nomFichier: `${nomFichier}-${e.libelle}`
	};
}

/** Un montant absent reste vide, jamais `0,00 €` (FR-34). */
function rangeeComparee(n: Noeud, niveau: number, fort: boolean): RangeeDocument {
	const present = (montant: Centimes, signe = false) => (n.absent ? null : { montant, signe });
	return {
		cellules: [
			n.libelle,
			present(n.recettes),
			present(n.depenses),
			present(n.resultat, true),
			...(n.comparaisons ?? []).map((montant) =>
				montant === null ? null : { montant, signe: true }
			)
		],
		niveau,
		fort
	};
}

function rangeesComparees(n: Noeud, niveau: number): RangeeDocument[] {
	const fort = n.type === 'groupe';
	// Comme le document simple : du Groupe à la Nature, le détail des Lignes reste à l'écran.
	const enfants = n.enfants.filter((x) => x.type !== 'ligne');
	return [
		rangeeComparee(n, niveau, fort),
		...enfants.flatMap((x) => rangeesComparees(x, niveau + 1))
	];
}

function sectionComparee(cr: CompteDeResultat, c: Comparaison): SectionDocument {
	return {
		titre: 'Compte de résultat',
		phrases: [
			`Comparé à ${c.colonnes.map((x) => x.libelle).join(', ')}. Une Action absente d’un Exercice reste vide.`,
			...phrasesAnomalies(cr.anomalies)
		],
		tableau: {
			legende: 'Compte de résultat',
			colonnes: [
				...COLONNES_RESULTAT,
				...c.colonnes.map((x) => ({ libelle: x.libelle, montant: true }))
			],
			rangees: [
				...c.noeuds.flatMap((n) => rangeesComparees(n, 0)),
				{ ...rangeeComparee(c.total, 0, true), total: true }
			]
		}
	};
}

export function modeleCompteDeResultat(
	cr: CompteDeResultat,
	e: Exercice,
	association: string,
	comparaison: Comparaison | null = null
): ModeleDocument {
	const base = entete('Compte de résultat', 'compte-de-resultat', e, association);
	if (comparaison === null) {
		const phrases = ['Ce que l’Exercice a rapporté et coûté, par Groupe.'];
		return { ...base, sections: sectionsResultat(cr, true, phrases) };
	}
	return {
		...base,
		nomFichier: `${base.nomFichier}-comparaison`,
		paysage: true,
		sections: [
			sectionComparee(cr, comparaison),
			...sectionsResultat(cr, true).filter((s) => s.titre !== 'Compte de résultat')
		]
	};
}

export function modeleTresorerie(
	t: EtatTresorerie,
	e: Exercice,
	association: string
): ModeleDocument {
	return {
		...entete('État de trésorerie', 'etat-de-tresorerie', e, association),
		sections: sectionsTresorerie(t)
	};
}

/** Chaque compte, puis le détail des éléments quand ils partagent un numéro. */
export function modeleBalance(b: Balance, e: Exercice, association: string): ModeleDocument {
	const ligne = (
		numero: string,
		libelle: string,
		s: Soldes,
		plus: Partial<RangeeDocument> = {}
	) => ({
		cellules: [
			numero,
			libelle,
			{ montant: s.debit },
			{ montant: s.credit },
			{ montant: s.solde, signe: true }
		],
		niveau: 0,
		...plus
	});
	const element = (numero: string, x: ElementBalance) => ligne(numero, x.element.libelle, x);
	const compte = (c: Balance['comptes'][number]) => {
		const plusieurs = c.elements.length > 1;
		return [
			ligne(c.numero, c.libelle, c, { fort: plusieurs }),
			...(plusieurs ? c.elements.map((x) => element('', x)) : [])
		];
	};
	return {
		...entete('Balance des comptes', 'balance', e, association),
		sections: [
			{
				titre: 'Balance des comptes',
				phrases: [
					'Débit et crédit comprennent les soldes d’ouverture. Un solde négatif est créditeur.',
					`Produits ${formaterMontant(b.produits)}, moins charges ${formaterMontant(b.charges)} : résultat de l’Exercice, ${formaterMontantSigne(b.resultat)}.`,
					...phrasesAnomalies(b.anomalies)
				],
				tableau: {
					legende: 'Balance des comptes',
					colonnes: [
						{ libelle: 'Numéro', montant: false, etroite: true },
						{ libelle: 'Libellé', montant: false },
						{ libelle: 'Débit', montant: true },
						{ libelle: 'Crédit', montant: true },
						{ libelle: 'Solde', montant: true }
					],
					rangees: [
						...b.comptes.flatMap(compte),
						...b.aNumeroter.map((x) => element('À numéroter', x)),
						ligne('Total', '', b, { fort: true, total: true })
					]
				}
			}
		]
	};
}

export function modeleActions(
	r: ResultatParAction,
	e: Exercice,
	association: string
): ModeleDocument {
	const sections: SectionDocument[] = [
		{
			titre: 'Résultat par Action',
			phrases: phrasesAnomalies(r.anomalies),
			tableau: {
				legende: 'Résultat par Action',
				colonnes: COLONNES_RESULTAT,
				rangees: [
					...rangeesGroupes(r.groupes, true),
					...(r.sansAction.length > 0
						? [
								rangee('Sans Action', r.sansActionTotaux, 0, true),
								...rangeesNatures(r.sansAction, 1)
							]
						: []),
					rangeeTotal('Résultat de l’Exercice', r)
				]
			}
		}
	];
	return {
		...entete('Résultat par Action', 'actions', e, association),
		sections: [...sections, ...sectionsHors(r, true)]
	};
}

export function modeleAction(a: NoeudAction, e: Exercice, association: string): ModeleDocument {
	return {
		...entete(a.libelle, `action-${a.actionId}`, e, association),
		sections: [
			{
				titre: a.libelle,
				phrases: [],
				tableau: {
					legende: a.libelle,
					colonnes: COLONNES_RESULTAT,
					rangees: [
						...partsAction(a).flatMap((x) => {
							const niveau = x.titre === null ? 0 : 1;
							return [
								...(x.titre === null ? [] : [rangee(x.titre, x.totaux, 0, true)]),
								...x.natures.flatMap((n) => [
									rangee(n.libelle, n, niveau, x.titre === null),
									...n.lignes.map((l) => ({
										cellules: [
											`${formaterDateLongue(l.date)}, ${l.libelle}`,
											null,
											null,
											{ montant: l.montant, signe: true }
										],
										niveau: niveau + 1
									}))
								])
							];
						}),
						rangeeTotal('Résultat de l’Action', a)
					]
				}
			}
		]
	};
}

function sectionEcarts(cartes: readonly CarteCompte[]): SectionDocument {
	const restants = cartes.filter(avecEcart);
	return {
		titre: 'Écarts restants',
		phrases:
			restants.length === 0
				? ['Aucun Écart : chaque solde calculé égale le solde constaté.']
				: ['Différences entre le solde calculé et le solde constaté, à la dernière comparaison.'],
		tableau:
			restants.length === 0
				? null
				: {
						legende: 'Écarts restants',
						colonnes: [
							{ libelle: 'Compte', montant: false },
							{ libelle: 'Comparé le', montant: false },
							{ libelle: 'Écart', montant: true }
						],
						rangees: restants.map((c) => ({
							cellules: [
								c.compte.libelle,
								formaterDateLongue(c.date),
								{ montant: centimes(c.ecart || (c.nonExplique ?? 0)), signe: true }
							],
							niveau: 0
						}))
					}
	};
}

export type EntreeDocumentAg = {
	exercice: Exercice;
	association: string;
	resultat: CompteDeResultat;
	tresorerie: EtatTresorerie;
	cartes: readonly CarteCompte[];
};

/** Deux Exercices au même paramétrage gardent les mêmes Groupes, dans le même ordre (FR-33). */
export function modeleDocumentAg(d: EntreeDocumentAg): ModeleDocument {
	const e = d.exercice;
	const periode =
		e.debut && e.fin
			? `Du ${formaterDateLongue(e.debut as DateCivile)} au ${formaterDateLongue(e.fin as DateCivile)}.`
			: '';
	const phrases = periode ? [periode] : [];
	return {
		...entete('Document d’assemblée générale', 'document-ag', e, d.association),
		sections: [
			...sectionsResultat(d.resultat, false, phrases),
			...sectionsTresorerie(d.tresorerie),
			sectionEcarts(d.cartes)
		]
	};
}
