/** Contrôles des biens rejoués par `ape verifier`, sur la base telle qu'elle est. */
import type { GrandJournal } from '../journal.ts';
import type { Nature } from '../parametrage.ts';
import { ajouterJours } from '../dates.ts';
import { amortiAvant, lignesCalculees, perduAvant } from './amortissement.ts';
import { excesDeFinancement } from './subventions.ts';
import { achatsDuBien, coutDuBien } from './index.ts';

type Violation = { invariant: string; message: string };

export function violationsBiens(
	j: Pick<GrandJournal, 'operations' | 'biens' | 'subventions' | 'exercices'>,
	natures: readonly Pick<Nature, 'id' | 'role'>[]
): Violation[] {
	const v: Violation[] = [];
	const tenus = j.exercices
		.filter((e) => e.debut !== null && e.fin !== null)
		.sort((a, b) => a.anneeDebut - b.anneeDebut);
	const calculees = tenus.flatMap((e) => lignesCalculees(j, e));
	const role = new Map(natures.map((n) => [n.id, n.role ?? null]));
	for (const op of j.operations) {
		for (const l of op.lignes) {
			const r = role.get(l.natureId);
			const bien = (r === 'immobilisation') === (l.immobilisationId != null);
			const subvention = (r === 'subvention_investissement') === (l.subventionId != null);
			if (!bien || !subvention) {
				v.push({
					invariant: 'B1',
					message: `Opération ${op.id} : la Nature et le bien ou la subvention ne vont pas ensemble.`
				});
			}
		}
	}
	for (const b of j.biens) {
		const nom = `Bien ${b.id}`;
		const cout = coutDuBien(j, b.id);
		const achats = achatsDuBien(j, b.id);
		const [premier] = achats;
		if (cout < 0) v.push({ invariant: 'B2', message: `${nom} : coût négatif.` });
		if (premier && b.miseEnService !== null && b.miseEnService < premier.date) {
			v.push({ invariant: 'B2', message: `${nom} : mis en service avant son premier achat.` });
		}
		if (premier && b.miseEnService !== null && tenus.length > 0) {
			const compte = calculees
				.filter((l) => l.bienId === b.id && l.genre !== 'reprise_subvention')
				.reduce((t, l) => t - l.montant, 0);
			const [debut, fin] = [tenus[0]!.debut!, ajouterJours(tenus.at(-1)!.fin!, 1)];
			const du = (jour: string) => amortiAvant(j, b, jour) + perduAvant(j, b, jour);
			if (compte !== du(fin) - du(debut) || du(fin) > Math.max(cout, 0)) {
				v.push({
					invariant: 'B6',
					message: `${nom} : la somme de ses parts ne suit pas son coût.`
				});
			}
		}
		const { sortie } = b;
		if (sortie !== null && achats.some((a) => a.montant > 0 && a.date > sortie.le)) {
			v.push({ invariant: 'B5', message: `${nom} : acheté après sa sortie.` });
		}
	}
	v.push(...excesDeFinancement(j).map((message) => ({ invariant: 'B3', message })));
	return v;
}
