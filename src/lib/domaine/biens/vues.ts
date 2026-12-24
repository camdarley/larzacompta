/** Formes de lecture des biens durables, partagées par l'application et l'interface (AD-1). */
import type { DateCivile } from '../dates.ts';
import type { Exercice } from '../exercices.ts';
import type { BienJ, GrandJournal } from '../journal.ts';
import { sommeCentimes, type Centimes } from '../montant.ts';
import type { AnneeDuPlan } from './amortissement.ts';
import { planDuBien, positionsDe } from './amortissement.ts';
import { achatsDuBien, coutDuBien, exerciceQuiFige, type AchatDuBien } from './index.ts';

export type RangeeBien = {
	id: number;
	libelle: string;
	action: string | null;
	miseEnService: DateCivile | null;
	dureeAnnees: number;
	sortieLe: DateCivile | null;
	cout: Centimes;
	/** Part comptée dans l'Exercice regardé, dont l'année entière compte. */
	part: Centimes;
	amorti: Centimes;
	reste: Centimes;
	sansAchat: boolean;
};

export type TotauxBiens = Pick<RangeeBien, 'cout' | 'part' | 'amorti' | 'reste'>;
export type SuiviBiens = { rangees: RangeeBien[]; totaux: TotauxBiens };

type Noms = readonly { id: number; libelle: string }[];
const nomDe = (liste: Noms, id: number | null) =>
	id === null ? null : (liste.find((x) => x.id === id)?.libelle ?? null);

/** À la fin de l'Exercice regardé. Un bien acheté plus tard n'y est pas encore. */
export function suiviBiens(j: GrandJournal, e: Exercice, actions: Noms): SuiviBiens {
	const fin = e.fin as DateCivile;
	const rangees = j.biens
		.flatMap((b): RangeeBien[] => {
			const achats = achatsDuBien(j, b.id);
			const [premier] = achats;
			const p = positionsDe(j, b, e);
			if (p === null || (premier !== undefined && premier.date > fin)) return [];
			// Sorti avant cet Exercice, il ne reste rien à y lire.
			if (p.avant.sorti) return [];
			const cout = coutDuBien(j, b.id, fin);
			return [
				{
					id: b.id,
					libelle: b.libelle,
					action: nomDe(actions, b.actionId),
					miseEnService: b.miseEnService,
					dureeAnnees: b.dureeAnnees,
					sortieLe: b.sortie !== null && b.sortie.le <= fin ? b.sortie.le : null,
					cout,
					part: sommeCentimes([p.apres.amorti, -p.avant.amorti as Centimes]),
					amorti: p.apres.amorti,
					reste: p.apres.sorti
						? (0 as Centimes)
						: sommeCentimes([cout, -p.apres.amorti as Centimes]),
					sansAchat: premier === undefined
				}
			];
		})
		.sort((a, b) => a.libelle.localeCompare(b.libelle, 'fr'));
	const total = (cle: keyof TotauxBiens) => sommeCentimes(rangees.map((r) => r[cle]));
	return {
		rangees,
		totaux: {
			cout: total('cout'),
			part: total('part'),
			amorti: total('amorti'),
			reste: total('reste')
		}
	};
}

export type FicheBien = {
	bien: BienJ;
	action: string | null;
	cout: Centimes;
	achats: AchatDuBien[];
	plan: AnneeDuPlan[];
	/** L'Exercice clôturé qui fige sa date, sa durée et son Action (B4). */
	figePar: string | null;
	supprimable: boolean;
};

export const ficheBien = (
	j: GrandJournal,
	bien: BienJ,
	actions: Noms,
	supprimable: boolean
): FicheBien => ({
	bien,
	action: nomDe(actions, bien.actionId),
	cout: coutDuBien(j, bien.id),
	achats: achatsDuBien(j, bien.id),
	plan: planDuBien(j, bien),
	figePar: exerciceQuiFige(j, bien)?.libelle ?? null,
	supprimable
});
