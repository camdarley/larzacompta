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
	// La Facture validée du jeu fictif attend aussi son règlement.
	await expect(page.getByText('2 Opérations', { exact: true })).toBeVisible();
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
	await axeSansViolation(page);

	await rangee.getByRole('link', { name: LIBELLE, exact: true }).click();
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
	await rangee.getByRole('link', { name: LIBELLE, exact: true }).click();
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

const carte = (page: Page, libelle: string) =>
	page.getByRole('row', { name: new RegExp(libelle) }).first();

test('« Ajouter » ouvre une Opération pas encore réglée', async ({ page }) => {
	await page.goto('/creances-dettes', { waitUntil: 'networkidle' });
	await page.getByRole('link', { name: 'Ajouter' }).click();
	await expect(panneau(page).getByRole('combobox', { name: 'Réglé par' })).toHaveValue(
		'Pas encore réglé'
	);
	await depense(page, { libelle: 'Location du four', montant: '100', nature: 'Fournitures' });
	await panneau(page).getByLabel('Tiers').fill('Loueur fictif');
	await enregistrer(page).click();
	await page.getByRole('dialog').waitFor({ state: 'detached' });
	await expect(carte(page, 'Loueur fictif')).toContainText('100,00');
});

test('régler ne demande ni Nature ni Action, et le reste dû baisse', async ({ page }) => {
	await page.goto('/creances-dettes', { waitUntil: 'networkidle' });
	await carte(page, 'Loueur fictif')
		.getByRole('link', { name: /^Régler/ })
		.click();
	await expect(panneau(page).getByText('Cette Opération règle')).toBeVisible();
	await expect(panneau(page).getByLabel('Nature de la ligne 1')).toHaveCount(0);
	await expect(panneau(page).getByTestId('reste')).toContainText('Tout est réparti');
	await axeSansViolation(page);
	await montant(page).fill('40');
	await expect(panneau(page).getByTestId('reste')).toContainText('Tout est réparti');
	await enregistrer(page).click();
	await page.getByRole('dialog').waitFor({ state: 'detached' });
	await expect(carte(page, 'Loueur fictif')).toContainText('sur 100,00');
});

test('une nouvelle Dépense règle une somme et en porte une autre', async ({ page }) => {
	await page.goto('/operations?op=nouvelle', { waitUntil: 'networkidle' });
	await montant(page).fill('75');
	await panneau(page).getByRole('button', { name: 'Régler une somme' }).click();
	await panneau(page).getByRole('combobox', { name: 'Somme à régler' }).click();
	await panneau(page)
		.getByRole('option', { name: /Loueur fictif/ })
		.click();
	await expect(panneau(page).getByLabel('Libellé')).toHaveValue(/Loueur fictif/);
	await expect(panneau(page).getByTestId('reste')).toContainText('15,00');
	await panneau(page)
		.getByRole('button', { name: /Ajouter une Ligne de/ })
		.click();
	await choisir(page, 'Nature de la ligne 1', 'Fournitures');
	await axeSansViolation(page);
	await page.setViewportSize({ width: 320, height: 640 });
	expect(await sansDefilementHorizontal(page)).toBe(true);
	await axeSansViolation(page);
	await page.setViewportSize({ width: 1280, height: 900 });
	await enregistrer(page).click();
	await page.getByRole('dialog').waitFor({ state: 'detached' });
	await page.goto('/creances-dettes', { waitUntil: 'networkidle' });
	await expect(page.getByRole('row', { name: /Loueur fictif/ })).toHaveCount(0);
});

test('une somme perdue s’abandonne : le dialogue dit l’effet, et le toast l’annule', async ({
	page
}) => {
	await page.goto('/operations?op=nouvelle&intention=recette&compte=a-regler', {
		waitUntil: 'networkidle'
	});
	await depense(page, { libelle: 'Stand du marché', montant: '60', nature: 'Fournitures' });
	await panneau(page).getByLabel('Tiers').fill('Artisan fictif');
	await enregistrer(page).click();
	await page.getByRole('dialog').waitFor({ state: 'detached' });

	await page.goto('/creances-dettes', { waitUntil: 'networkidle' });
	await page.getByRole('button', { name: 'Actions de Artisan fictif' }).click();
	await page.getByRole('button', { name: 'Abandonner le reste dû' }).click();
	const dialogue = page.getByRole('dialog', { name: /Abandonner 60,00/ });
	await expect(dialogue).toContainText(/Le résultat de \d{4}-\d{4}\s+baisse de 60,00/);
	await axeSansViolation(page);
	await dialogue.getByRole('button', { name: 'Abandonner' }).click();
	const rangee = page.getByRole('row', { name: /Artisan fictif/ });
	await expect(rangee).toHaveCount(0);
	await page.getByRole('status').getByRole('button', { name: 'Annuler' }).click();
	await expect(rangee).toContainText('60,00');
});

test('une somme à rendre est une Dette : elle se rend en partie, puis se garde', async ({
	page
}) => {
	await page.goto('/operations?op=nouvelle', { waitUntil: 'networkidle' });
	await panneau(page).getByRole('button', { name: 'Autre intention' }).click();
	await panneau(page).getByRole('button', { name: 'Somme à rendre' }).click();
	await expect(
		panneau(page).getByText('Vous la retrouverez dans Créances et Dettes')
	).toBeVisible();
	await panneau(page).getByLabel('Montant').fill('100');
	await panneau(page).getByLabel('Libellé').fill('Caution fictive');
	await enregistrer(page).click();
	await expect(panneau(page).getByLabel('Tiers')).toHaveAttribute('aria-invalid', 'true');
	await panneau(page).getByLabel('Tiers').fill('Famille des Iris');
	await axeSansViolation(page);
	await enregistrer(page).click();
	await page.getByRole('dialog').waitFor({ state: 'detached' });

	const op = page.getByRole('row', { name: /Caution fictive/ });
	await expect(op).toContainText('Somme à rendre');
	await op.getByRole('link').first().click();
	await expect(panneau(page).getByText('Reste à rendre')).toBeVisible();
	await panneau(page).getByRole('link', { name: 'Rendre cette somme' }).click();
	await expect(page).toHaveURL(/solder=\d+/);
	await montant(page).fill('40');
	await enregistrer(page).click();
	await page.getByRole('dialog').waitFor({ state: 'detached' });

	await page.goto('/creances-dettes', { waitUntil: 'networkidle' });
	const rangee = page.getByRole('row', { name: /Famille des Iris/ });
	await expect(rangee).toContainText('60,00');
	await page.getByRole('button', { name: 'Actions de Famille des Iris' }).click();
	await page.getByRole('button', { name: 'Garder cette somme' }).click();
	const dialogue = page.getByRole('dialog', { name: /Garder 60,00/ });
	await expect(dialogue).toContainText(/monte de 60,00/);
	await expect(dialogue.getByLabel('Nature de la recette')).toBeFocused();
	await dialogue.getByRole('button', { name: 'Garder cette somme' }).click();
	await expect(dialogue.getByLabel('Nature de la recette')).toHaveAttribute('aria-invalid', 'true');
	await axeSansViolation(page);
	await dialogue.getByLabel('Nature de la recette').selectOption({ label: 'Fournitures' });
	await dialogue.getByRole('button', { name: 'Garder cette somme' }).click();
	await expect(rangee).toHaveCount(0);
});

test('un Chèque reçu règle une Créance', async ({ page }) => {
	await page.goto('/cheques?cheque=nouveau', { waitUntil: 'networkidle' });
	await panneau(page).getByRole('button', { name: 'Régler une somme' }).click();
	await panneau(page).getByRole('combobox', { name: 'Somme à régler' }).click();
	await panneau(page)
		.getByRole('option', { name: /Artisan fictif/ })
		.click();
	await expect(montant(page)).toHaveValue(/60,00/);
	await panneau(page).getByLabel('Émetteur').fill('Artisan fictif');
	await axeSansViolation(page);
	await enregistrer(page).click();
	await page.getByRole('dialog').waitFor({ state: 'detached' });
	await page.goto('/creances-dettes', { waitUntil: 'networkidle' });
	await expect(page.getByRole('row', { name: /Artisan fictif/ })).toHaveCount(0);
});

test('une somme payée d’avance compte dans l’Exercice suivant, au clavier et à 320 px', async ({
	page
}) => {
	await page.goto('/reglages/exercices', { waitUntil: 'networkidle' });
	await page.getByRole('button', { name: 'Ouvrir l’Exercice suivant' }).click();
	await expect(page.getByText('2027-2028').first()).toBeVisible();

	await page.setViewportSize({ width: 320, height: 800 });
	await page.goto('/operations?op=nouvelle&exercice=2026-2027', { waitUntil: 'networkidle' });
	await depense(page, {
		libelle: 'Acompte du séjour',
		montant: '90',
		nature: 'Fournitures',
		date: '2027-06-15'
	});
	const menu = panneau(page).getByRole('button', { name: 'Actions de la ligne 1' });
	await menu.focus();
	await page.keyboard.press('Enter');
	const geste = panneau(page).getByRole('button', { name: 'Rattacher à un autre Exercice' });
	await geste.focus();
	await page.keyboard.press('Enter');
	await panneau(page).getByLabel('Exercice de rattachement').selectOption({ label: '2027-2028' });
	await expect(panneau(page).getByText('Sur 2027-2028')).toBeVisible();
	expect(await sansDefilementHorizontal(page)).toBe(true);
	await axeSansViolation(page);
	await enregistrer(page).click();
	await page.getByRole('dialog').waitFor({ state: 'detached' });

	await page.goto('/etats?exercice=2026-2027', { waitUntil: 'networkidle' });
	await expect(page.getByRole('heading', { name: 'Sur Exercices suivants' })).toBeVisible();
	expect(await sansDefilementHorizontal(page)).toBe(true);
	await axeSansViolation(page);

	await page.setViewportSize({ width: 1280, height: 900 });
	await page.goto('/etats?exercice=2027-2028', { waitUntil: 'networkidle' });
	await expect(page.getByRole('heading', { name: 'Sur Exercices suivants' })).toHaveCount(0);
	const grille = page.getByRole('treegrid').first();
	await grille.getByRole('row').filter({ hasText: '90,00' }).first().click();
	await grille.getByRole('row', { name: /Fournitures/ }).click();
	await expect(grille.getByRole('row', { name: /Acompte du séjour/ })).toContainText(
		'Payé en 2026-2027'
	);
	await axeSansViolation(page);
});
