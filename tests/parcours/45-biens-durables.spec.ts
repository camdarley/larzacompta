import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { axeSansViolation, sansDefilementHorizontal } from './aides.ts';
import { JETONS_V1, preparerInstanceV1 } from './aides-v1.ts';
import { demarrerServeur } from './aides-instance.ts';
import { aller, depense, enregistrer, panneau } from './aides-operations.ts';

/** FR-47 : un achat qui sert plusieurs années désigne son bien. */
const PORT = 4212;
const ORIGINE = `http://localhost:${PORT}`;
test.use({ baseURL: ORIGINE });
test.describe.configure({ mode: 'serial' });

let dossier = '';
let serveur: ChildProcess;

test.beforeAll(async () => {
	dossier = mkdtempSync(join(tmpdir(), 'ape-compta-biens-'));
	await preparerInstanceV1(dossier);
	serveur = await demarrerServeur(dossier, PORT);
});

test.afterAll(() => {
	serveur.kill();
	rmSync(dossier, { recursive: true, force: true });
});

test.beforeEach(async ({ context, page }) => {
	await context.addCookies([{ name: 'ape_session', value: JETONS_V1.tresorier, url: ORIGINE }]);
	await page.setViewportSize({ width: 1280, height: 900 });
});

test('une Nature suit des biens durables, et son numéro se propose', async ({ page }) => {
	await aller(page, '/reglages/natures?nature=nouvelle');
	const p = panneau(page);
	await p.getByLabel('Nom de la Nature').fill('Matériel de cuisine');
	await p.getByLabel('Ce que suit cette Nature').selectOption({ label: 'Des biens durables' });
	await expect(p.getByLabel('Somme neutre')).toHaveCount(0);
	await expect(p.getByText('2154')).toBeVisible();
	await axeSansViolation(page);
	await enregistrer(page).click();
	await p.waitFor({ state: 'detached' });
	await expect(page.getByRole('row', { name: /^Matériel de cuisine/ })).toContainText(
		'Biens durables'
	);
});

test('la Dépense réclame le bien, qui se crée depuis la Ligne', async ({ page }) => {
	await aller(page, '/operations?op=nouvelle');
	const p = panneau(page);
	await depense(page, { libelle: 'Four fictif', montant: '3000', nature: 'Matériel de cuisine' });
	const bien = p.getByRole('combobox', { name: 'Bien durable de la ligne 1' });
	await expect(bien).toBeVisible();
	await enregistrer(page).click();
	await expect(p.getByText('Choisissez le bien que cette dépense finance')).toBeVisible();

	await bien.click();
	await bien.fill('Four');
	await p.getByRole('option', { name: 'Créer le bien Four' }).click();
	const fiche = p.getByRole('group', { name: 'Nouveau bien durable' });
	await expect(fiche.getByLabel('Nom du bien')).toHaveValue('Four');
	await expect(fiche.getByLabel('Durée d’usage, en années')).toBeFocused();
	await enregistrer(page).click();
	await expect(fiche.getByRole('alert')).toContainText('Créez ce bien');
	await fiche.getByLabel('Durée d’usage, en années').fill('80');
	await fiche.getByRole('button', { name: 'Créer le bien' }).click();
	await expect(fiche.getByText('Écrivez une durée de 1 à 50 ans')).toBeVisible();
	await axeSansViolation(page);
	await page.setViewportSize({ width: 320, height: 720 });
	await sansDefilementHorizontal(page);
	await page.setViewportSize({ width: 1280, height: 900 });
	await fiche.getByLabel('Durée d’usage, en années').fill('5');
	await fiche.getByRole('button', { name: 'Créer le bien' }).click();
	await expect(bien).toHaveValue('Four');
	await enregistrer(page).click();
	await p.waitFor({ state: 'detached' });
});

test('une autre facture choisit le même bien', async ({ page }) => {
	await aller(page, '/operations?op=nouvelle');
	const p = panneau(page);
	await depense(page, {
		libelle: 'Livraison du four',
		montant: '80',
		nature: 'Matériel de cuisine'
	});
	const bien = p.getByRole('combobox', { name: 'Bien durable de la ligne 1' });
	await bien.click();
	await p.getByRole('option', { name: 'Four' }).click();
	await enregistrer(page).click();
	await p.waitFor({ state: 'detached' });
	await page
		.getByRole('link', { name: /Livraison du four/ })
		.first()
		.click();
	await expect(p.getByRole('combobox', { name: 'Bien durable de la ligne 1' })).toHaveValue('Four');
});
