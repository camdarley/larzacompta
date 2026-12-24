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

test('Immobilisations montre la part de l’année, le plan et ses factures', async ({ page }) => {
	await aller(page, '/');
	await page.getByRole('link', { name: 'Immobilisations' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Immobilisations');
	const four = page.getByRole('row', { name: /^Four/ });
	await expect(four).toContainText('3 080,00');
	await axeSansViolation(page);
	await page.setViewportSize({ width: 320, height: 720 });
	await sansDefilementHorizontal(page);
	await page.setViewportSize({ width: 1280, height: 900 });

	await four.getByRole('link', { name: 'Four' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Four');
	await expect(page.getByRole('row', { name: /à venir/ }).last()).toContainText('0,00');
	await expect(page.getByRole('link', { name: 'Livraison du four' })).toBeVisible();
	await axeSansViolation(page);
	await page.setViewportSize({ width: 320, height: 720 });
	await sansDefilementHorizontal(page);
});

test('la fiche se corrige, et la part mène du Compte de résultat au bien', async ({ page }) => {
	await aller(page, '/immobilisations');
	await page.getByRole('link', { name: 'Four' }).click();
	await page.getByRole('link', { name: 'Modifier' }).click();
	const p = panneau(page);
	await p.getByLabel('Durée d’usage, en années').fill('0');
	await enregistrer(page).click();
	await expect(p.getByText('Écrivez une durée de 1 à 50 ans')).toBeVisible();
	await axeSansViolation(page);
	await p.getByLabel('Durée d’usage, en années').fill('4');
	await p.getByLabel('Action').selectOption({ label: 'Kermesse' });
	await enregistrer(page).click();
	await p.waitFor({ state: 'detached' });
	await expect(page.getByText('4 ans')).toBeVisible();

	await aller(page, '/etats');
	const part = page.getByRole('gridcell').getByRole('link', { name: 'Four', exact: true });
	const repliees = page.locator('tr[aria-expanded="false"]');
	await expect(async () => {
		if ((await part.count()) === 0) await repliees.first().click({ timeout: 1000 });
		await expect(part).toBeVisible({ timeout: 500 });
	}).toPass({ timeout: 15_000 });
	await part.click();
	await expect(page).toHaveURL(/\/immobilisations\/\d+/);
});

test('une subvention suit le bien qu’elle finance', async ({ page }) => {
	await aller(page, '/reglages/natures?nature=nouvelle');
	const n = panneau(page);
	await n.getByLabel('Nom de la Nature').fill('Aide à l’équipement');
	await n
		.getByLabel('Ce que suit cette Nature')
		.selectOption({ label: 'Des subventions d’investissement' });
	await enregistrer(page).click();
	await n.waitFor({ state: 'detached' });

	await aller(page, '/operations?op=nouvelle');
	const p = panneau(page);
	await p.getByText('Recette', { exact: true }).click();
	await depense(page, {
		libelle: 'Aide de la mairie',
		montant: '1540',
		nature: 'Aide à l’équipement'
	});
	await enregistrer(page).click();
	await expect(p.getByText('Choisissez la subvention reçue, ou créez-la.')).toBeVisible();
	const subvention = p.getByRole('combobox', { name: 'Subvention de la ligne 1' });
	await subvention.fill('Mairie fictive');
	await p.getByRole('option', { name: 'Créer la subvention Mairie fictive' }).click();
	await expect(subvention).toHaveValue('Mairie fictive');
	await axeSansViolation(page);
	await enregistrer(page).click();
	await p.waitFor({ state: 'detached' });

	await aller(page, '/immobilisations');
	const rangee = page.getByRole('row', { name: /^Mairie fictive/ });
	await expect(rangee).toContainText('À affecter');
	await axeSansViolation(page);
	await rangee.getByRole('link', { name: 'Renommer Mairie fictive' }).click();
	await page.getByLabel('Nom de la subvention').fill('Mairie du Lac');
	await enregistrer(page).click();
	await expect(page.getByRole('row', { name: /^Mairie du Lac/ })).toBeVisible();

	await page.getByRole('link', { name: 'Four' }).click();
	await page.getByRole('link', { name: 'Affecter une subvention' }).click();
	const a = panneau(page);
	await expect(a.getByLabel('Montant')).toHaveValue(/^1.540,00$/);
	await a.getByLabel('Montant').fill('2000');
	const affecter = a.getByRole('button', { name: 'Affecter', exact: true });
	await affecter.click();
	await expect(a.getByText(/Il reste 1.540,00.* à affecter/)).toBeVisible();
	await axeSansViolation(page);
	await a.getByLabel('Montant').fill('1540');
	await affecter.click();
	await a.waitFor({ state: 'detached' });
	await expect(page.getByRole('columnheader', { name: 'Coût net' })).toBeVisible();
	// 3 080 € sur 4 ans, à moitié financés.
	const pleine = page.getByRole('row').filter({ hasText: '770,00' }).first();
	await expect(pleine).toContainText('385,00');
	await page.setViewportSize({ width: 320, height: 720 });
	await sansDefilementHorizontal(page);
	await page.setViewportSize({ width: 1280, height: 900 });

	await page.getByRole('button', { name: 'Retirer la part de Mairie du Lac' }).click();
	await expect(page.getByRole('columnheader', { name: 'Coût net' })).toHaveCount(0);
});

test('un bien se vend, son prix se choisit, et la sortie s’annule', async ({ page }) => {
	await aller(page, '/operations?op=nouvelle');
	const p = panneau(page);
	await p.getByText('Recette', { exact: true }).click();
	await depense(page, { libelle: 'Vente du four', montant: '1000', nature: 'Buvette' });
	await enregistrer(page).click();
	await p.waitFor({ state: 'detached' });

	await aller(page, '/immobilisations');
	await page.getByRole('link', { name: 'Four' }).click();
	await page.getByRole('link', { name: 'Vendre ou mettre au rebut' }).click();
	const jour = new Date().toLocaleDateString('sv', { timeZone: 'Europe/Paris' });
	await p.getByLabel('Date').fill('2030-01-01');
	await enregistrer(page).click();
	await expect(p.getByText(/Un bien sort le jour venu|Aucun Exercice/)).toBeVisible();
	await p.getByLabel('Date').fill(jour);
	const recette = p.getByLabel('Recette de la vente');
	const option = (await recette.locator('option').allTextContents()).find((o) =>
		o.includes('Vente du four')
	)!;
	await recette.selectOption({ label: option.trim() });
	await axeSansViolation(page);
	await enregistrer(page).click();
	await p.waitFor({ state: 'detached' });
	await expect(page.getByRole('heading', { name: /^Vendu le/ })).toBeVisible();
	await expect(page.getByText('Perte', { exact: true })).toBeVisible();
	await axeSansViolation(page);
	await page.setViewportSize({ width: 320, height: 720 });
	await sansDefilementHorizontal(page);
	await page.setViewportSize({ width: 1280, height: 900 });

	await aller(page, '/immobilisations');
	await expect(page.getByRole('row', { name: /^Four Vendu le/ })).toBeVisible();
	await axeSansViolation(page);
	await page.getByRole('link', { name: 'Four' }).click();
	await page.getByRole('button', { name: 'Annuler la sortie' }).click();
	await expect(page.getByRole('heading', { name: /^Vendu le/ })).toHaveCount(0);
});

test('un emprunt montre son capital restant dû', async ({ page }) => {
	await aller(page, '/reglages/natures?nature=nouvelle');
	const p = panneau(page);
	await p.getByLabel('Nom de la Nature').fill('Emprunt du four');
	await p.getByLabel('Ce que suit cette Nature').selectOption({ label: 'Un emprunt' });
	await expect(p.getByText('164')).toBeVisible();
	await enregistrer(page).click();
	await p.waitFor({ state: 'detached' });

	for (const [sens, montant] of [
		['Recette', '2000'],
		['Dépense', '200']
	] as const) {
		await aller(page, '/operations?op=nouvelle');
		await p.getByText(sens, { exact: true }).click();
		await depense(page, { libelle: `Emprunt ${sens}`, montant, nature: 'Emprunt du four' });
		await enregistrer(page).click();
		await p.waitFor({ state: 'detached' });
	}
	await aller(page, '/creances-dettes');
	const emprunts = page.getByRole('region', { name: 'Emprunts' });
	await expect(emprunts.getByRole('row', { name: /^Emprunt du four/ })).toContainText('1 800,00');
	await expect(page.getByText('L’association ne doit rien à personne.')).toHaveCount(0);
	await axeSansViolation(page);
	await page.setViewportSize({ width: 320, height: 720 });
	await sansDefilementHorizontal(page);
	await emprunts.getByRole('link', { name: 'Emprunt du four' }).click();
	await expect(page.getByText('Emprunt Recette').first()).toBeVisible();
	await expect(page.getByText('Emprunt Dépense').first()).toBeVisible();
});

test('un·e lecteur·rice consulte sans pouvoir modifier', async ({ page, context }) => {
	await context.addCookies([{ name: 'ape_session', value: JETONS_V1.lecteur, url: ORIGINE }]);
	await aller(page, '/immobilisations');
	await page.getByRole('link', { name: 'Four' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Four');
	await expect(page.getByRole('link', { name: 'Modifier' })).toHaveCount(0);
});
