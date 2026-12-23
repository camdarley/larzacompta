import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { genererXlsx } from '#lib/server/infra/documents/xlsx.ts';
import { centimes } from '#lib/domaine/montant.ts';

describe('XLSX d’un état', () => {
	it('écrit les phrases d’une section comme le PDF, et serre la colonne des numéros', async () => {
		const octets = await genererXlsx({
			titre: 'Balance des comptes',
			association: 'APE fictive',
			exercice: '2026-2027',
			provisoire: true,
			nomFichier: 'balance',
			sections: [
				{
					titre: 'Balance des comptes',
					phrases: ['1 Opération ne s’équilibre pas.'],
					tableau: {
						legende: 'Balance',
						colonnes: [
							{ libelle: 'Numéro', montant: false, etroite: true },
							{ libelle: 'Libellé', montant: false },
							{ libelle: 'Solde', montant: true }
						],
						rangees: [{ cellules: ['512', 'CCP', { montant: centimes(12_50) }], niveau: 0 }]
					}
				}
			]
		});
		const archive = unzipSync(octets);
		const xml = Object.entries(archive)
			.filter(([nom]) => nom.endsWith('.xml'))
			.map(([, contenu]) => strFromU8(contenu))
			.join('\n');
		expect(xml).toContain('1 Opération ne s’équilibre pas.');
		expect(xml).toContain('<v>12.5</v>');
		expect(xml).toMatch(/width="14"[\s\S]*width="44"[\s\S]*width="16"/);
	});
});
