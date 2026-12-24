/** Emprunts (FR-51, N4) : une Nature par emprunt, et ce qu'il en reste à rembourser. */
import type { DateCivile } from './dates.ts';
import type { GrandJournal } from './journal.ts';
import { centimes, sommeCentimes, type Centimes } from './montant.ts';
import type { Nature } from './parametrage.ts';

export type RangeeEmprunt = {
	natureId: number;
	libelle: string;
	recu: Centimes;
	rembourse: Centimes;
	/** Négatif : remboursé au-delà de ce qui est entré. Signalé, jamais bloqué. */
	reste: Centimes;
};

/** À une date. Un emprunt soldé n'y figure plus. */
export function suiviEmprunts(
	j: Pick<GrandJournal, 'operations'>,
	natures: readonly Pick<Nature, 'id' | 'libelle' | 'role'>[],
	le: DateCivile
): RangeeEmprunt[] {
	return natures
		.filter((n) => n.role === 'emprunt')
		.map((n) => {
			const montants = j.operations
				.filter((o) => o.annuleeLe === null && o.date <= le)
				.flatMap((o) => o.lignes.filter((l) => l.natureId === n.id).map((l) => l.montant));
			const recu = sommeCentimes(montants.filter((m) => m > 0));
			const rendu = sommeCentimes(montants.filter((m) => m < 0));
			return {
				natureId: n.id,
				libelle: n.libelle,
				recu,
				rembourse: centimes(0 - rendu),
				reste: sommeCentimes([recu, rendu])
			};
		})
		.filter((r) => r.reste !== 0);
}
