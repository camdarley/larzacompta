import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { axeSansViolation, sansDefilementHorizontal } from './aides.ts';
import { JETONS_V1, preparerInstanceV1 } from './aides-v1.ts';
import { demarrerServeur } from './aides-instance.ts';
import { choisir, depense, enregistrer, montant, panneau } from './aides-operations.ts';

/** Story 12.2 : une facture reçue se saisit avant d'être payée. */
const PORT = 4207;
const ORIGINE = `http://localhost:${PORT}`;
test.use({ baseURL: ORIGINE });
test.describe.configure({ mode: 'serial' });

let dossier = '';
let serveur: ChildProcess;

test.beforeAll(async () => {
	dossier = mkdtempSync(join(tmpdir(), 'ape-compta-a-regler-'));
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

const LIBELLE = 'Autocar du Cross fictif';
const rangeeOp = (page: Page) => page.getByRole('row', { name: new RegExp(LIBELLE) });
const aPayer = (page: Page) => page.getByRole('region', { name: 'À payer' });

test('« Pas encore réglé » demande le tiers, puis enregistre sans Compte', async ({ page }) => {
	await page.goto('/operations?op=nouvelle', { waitUntil: 'networkidle' });
	await expect(panneau(page).getByLabel('Paiement')).toBeVisible();
	await choisir(page, 'Réglé par', 'Pas encore réglé');
	await expect(panneau(page).getByLabel('Paiement')).toHaveCount(0);
	await depense(page, { libelle: LIBELLE, montant: '180', nature: 'Fournitures' });
	await axeSansViolation(page);

	await enregistrer(page).click();
	await expect(panneau(page).getByText('Ce champ est à remplir.')).toBeVisible();
	await expect(panneau(page).getByLabel('Tiers')).toBeFocused();
	await panneau(page).getByLabel('Tiers').fill('Autocars fictifs');
	await enregistrer(page).click();
	await page.getByRole('dialog').waitFor({ state: 'detached' });
	await expect(rangeeOp(page)).toContainText('À régler');
	await expect(rangeeOp(page)).toContainText('180,00');
	await expect(rangeeOp(page)).toContainText('Aucun Compte');
});

test('le filtre « À régler » la retrouve', async ({ page }) => {
	await page.goto('/operations', { waitUntil: 'networkidle' });
	await page.locator('details.plus summary').click();
	await page.getByLabel('Règlement').first().selectOption('a_regler');
	await expect(page.getByText('1 Opération', { exact: true })).toBeVisible();
	await expect(rangeeOp(page)).toBeVisible();
	await axeSansViolation(page);
	await page.getByRole('link', { name: 'Retirer le filtre À régler' }).click();
	await expect(page.getByRole('link', { name: 'Retirer le filtre À régler' })).toHaveCount(0);
});

test('Créances et Dettes y mène, elle s’y corrige, et la somme suit', async ({ page }) => {
	await page.goto('/creances-dettes', { waitUntil: 'networkidle' });
	const rangee = aPayer(page).getByRole('row', { name: /Autocars fictifs/ });
	await expect(rangee).toContainText('180,00');
	await expect(rangee).toContainText('Sans Pièce');
	await expect(rangee.getByRole('link', { name: 'Solder' })).toHaveCount(0);
	await axeSansViolation(page);

	await rangee.getByRole('link', { name: /^Ouvrir/ }).click();
	const reglement = panneau(page).getByRole('region', { name: 'Règlement' });
	await expect(reglement).toContainText('À régler');
	await expect(reglement).toContainText('180,00');
	await expect(panneau(page).getByRole('combobox', { name: 'Réglé par' })).toHaveAttribute(
		'readonly',
		''
	);
	await axeSansViolation(page);
	await montant(page).fill('200');
	await panneau(page).getByLabel('Montant de la ligne 1').fill('200');
	await enregistrer(page).click();
	await page.getByRole('dialog').waitFor({ state: 'detached' });
	await expect(rangee).toContainText('200,00');
});

test('à 320 px, le formulaire tient et reste accessible', async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 640 });
	await page.goto('/operations?op=nouvelle', { waitUntil: 'networkidle' });
	await choisir(page, 'Réglé par', 'Pas encore réglé');
	await expect(panneau(page).getByLabel('Tiers')).toBeVisible();
	expect(await sansDefilementHorizontal(page)).toBe(true);
	await axeSansViolation(page);
	// Une forme qui déplace de l'argent redemande un Compte.
	await panneau(page).getByRole('button', { name: 'Autre intention' }).click();
	await panneau(page).getByRole('button', { name: 'Somme à rendre' }).click();
	await expect(panneau(page).getByRole('combobox', { name: 'Compte' })).toHaveValue(
		'Banque des Tilleuls'
	);
});

test('« Enregistrer et continuer » garde le choix, puis Entre Comptes part d’un vrai Compte', async ({
	page
}) => {
	await page.goto('/operations?op=nouvelle', { waitUntil: 'networkidle' });
	const reglePar = panneau(page).getByRole('combobox', { name: 'Réglé par' });
	await choisir(page, 'Réglé par', 'Pas encore réglé');
	await depense(page, { libelle: 'Affiches fictives', montant: '30', nature: 'Fournitures' });
	await panneau(page).getByLabel('Tiers').fill('Imprimerie fictive');
	await panneau(page).getByRole('button', { name: 'Enregistrer et continuer' }).click();
	await expect(panneau(page).getByLabel('Libellé')).toHaveValue('');
	await expect(reglePar).toHaveValue('Pas encore réglé');
	await panneau(page).getByRole('button', { name: 'Entre Comptes' }).click();
	await expect(panneau(page).getByRole('combobox', { name: 'De', exact: true })).toHaveValue(
		'Banque des Tilleuls'
	);
});

test('un remboursement attendu le reste quand on retrouve la dépense d’origine', async ({
	page
}) => {
	await page.goto('/operations?op=nouvelle&intention=remboursement', { waitUntil: 'networkidle' });
	await choisir(page, 'Réglé par', 'Pas encore réglé');
	const origine = panneau(page).getByRole('combobox', { name: 'Dépense d’origine' });
	await origine.fill('Cachet artiste');
	await panneau(page)
		.getByRole('option', { name: /Cachet artiste/ })
		.first()
		.click();
	await expect(panneau(page).getByLabel('Libellé')).toHaveValue('Remboursement Cachet artiste');
	await expect(panneau(page).getByRole('combobox', { name: 'Réglé par' })).toHaveValue(
		'Pas encore réglé'
	);
});

test('annulée, elle quitte Créances et Dettes', async ({ page }) => {
	await page.goto('/creances-dettes', { waitUntil: 'networkidle' });
	const rangee = aPayer(page).getByRole('row', { name: /Autocars fictifs/ });
	await rangee.getByRole('link', { name: /^Ouvrir/ }).click();
	await panneau(page).getByRole('button', { name: 'Actions de l’Opération' }).click();
	await page.getByRole('button', { name: 'Annuler l’Opération' }).click();
	await page
		.getByRole('dialog', { name: 'Annuler l’Opération ?' })
		.getByRole('button', { name: 'Annuler l’Opération' })
		.click();
	await expect(panneau(page).getByText('Cette Opération est annulée')).toBeVisible();
	await page.goto('/creances-dettes', { waitUntil: 'networkidle' });
	await expect(rangee).toHaveCount(0);
});
