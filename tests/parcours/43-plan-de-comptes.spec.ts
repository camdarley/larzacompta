import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { axeSansViolation, sansDefilementHorizontal } from './aides.ts';
import { JETONS_V1, preparerInstanceV1 } from './aides-v1.ts';
import { demarrerServeur } from './aides-instance.ts';
import { aller, enregistrer, panneau } from './aides-operations.ts';

/** Epic 15 : un plan de comptes, sans rien changer à la saisie. */
const PORT = 4209;
const ORIGINE = `http://localhost:${PORT}`;
test.use({ baseURL: ORIGINE });
test.describe.configure({ mode: 'serial' });

let dossier = '';
let serveur: ChildProcess;

test.beforeAll(async () => {
	dossier = mkdtempSync(join(tmpdir(), 'ape-compta-plan-'));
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

const rangee = (page: Page, nom: string) => page.getByRole('row', { name: new RegExp(`^${nom} `) });

test('« Assurance » saisi propose 616, que rien n’impose', async ({ page }) => {
	await aller(page, '/reglages/natures?nature=nouvelle');
	const p = panneau(page);
	await p.getByLabel('Nom de la Nature').fill('Assurance fictive');
	await expect(p.getByText('dépenses 616')).toBeVisible();
	await expect(p.getByLabel('Numéro en dépense')).toHaveValue('');
	await p.getByRole('button', { name: 'Reprendre' }).click();
	await expect(p.getByLabel('Numéro en dépense')).toHaveValue('616');

	await p.getByLabel('Numéro en dépense').fill('816');
	await enregistrer(page).click();
	await expect(p.getByText('Un numéro a 2 à 8 chiffres')).toBeVisible();
	await p.getByLabel('Numéro en dépense').fill('61-61');
	await enregistrer(page).click();
	await p.waitFor({ state: 'detached' });
	await expect(rangee(page, 'Assurance fictive')).toContainText('dépenses 6161');
});

test('une fiche abandonnée ne revient pas, et « Reprendre » compte comme une saisie', async ({
	page
}) => {
	await aller(page, '/reglages/natures');
	await page.getByRole('link', { name: 'Créer une Nature' }).click();
	const p = panneau(page);
	await p.getByLabel('Nom de la Nature').fill('Transport fictif');
	await p.getByRole('button', { name: 'Reprendre' }).click();
	await page.keyboard.press('Escape');
	await page.getByRole('button', { name: 'Quitter sans enregistrer' }).click();
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await page.getByRole('link', { name: 'Créer une Nature' }).click();
	await expect(p.getByLabel('Nom de la Nature')).toHaveValue('');
	await expect(p.getByLabel('Numéro en dépense')).toHaveValue('');

	await aller(page, '/reglages/comptes');
	await page.getByRole('link', { name: 'Livret' }).first().click();
	await panneau(page).getByRole('button', { name: 'Reprendre' }).click();
	await page.keyboard.press('Escape');
	await expect(page.getByRole('button', { name: 'Quitter sans enregistrer' })).toBeVisible();
});

test('une Nature devenue neutre reçoit une autre proposition', async ({ page }) => {
	await aller(page, '/reglages/natures?nature=nouvelle');
	const p = panneau(page);
	await p.getByLabel('Nom de la Nature').fill('Caution fictive');
	await p.getByLabel('Numéro en dépense').fill('624');
	await expect(p.getByRole('button', { name: 'Reprendre' })).toHaveCount(0);
	await p.getByLabel('Somme neutre').check();
	await p.getByRole('button', { name: 'Reprendre' }).click();
	await expect(p.getByLabel('Numéro en dépense')).toHaveValue('467');
});

test('la Balance réunit ce qui n’a pas de numéro, et mène à sa fiche', async ({ page }) => {
	await aller(page, '/etats/balance');
	await page.getByRole('link', { name: 'Voir « À numéroter »' }).click();
	await expect(page.locator('tr[data-cle="bx"]')).toBeFocused();
	const ventes = page.getByRole('row', { name: /^Buvette, recettes/ });
	await expect(ventes).toBeVisible();
	await axeSansViolation(page);
	// Au clavier : Entrée ouvre la fiche, sans passer par la souris.
	await ventes.focus();
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/reglages\/natures\?nature=\d+/);
	await expect(panneau(page).getByLabel('Numéro en recette')).toBeVisible();
});

test('les propositions se confirment une à une, puis toutes ensemble', async ({ page }) => {
	await aller(page, '/reglages/natures');
	await expect(rangee(page, 'Buvette')).toContainText('À numéroter');
	await page.getByRole('link', { name: 'Voir les propositions' }).click();
	const p = page.getByRole('dialog', { name: 'Numéros proposés' });
	await expect(p.getByText('dépenses 607, recettes 707')).toBeVisible();
	await axeSansViolation(page);
	await p.getByRole('button', { name: 'Confirmer Buvette' }).click();
	await expect(p.getByRole('button', { name: 'Confirmer Buvette' })).toHaveCount(0);
	await expect(
		p.getByRole('button', { name: /^Confirmer / }).and(page.locator(':focus'))
	).toHaveCount(1);

	await p.getByRole('button', { name: 'Tout confirmer' }).click();
	await p.waitFor({ state: 'detached' });
	await expect(rangee(page, 'Buvette')).toContainText('dépenses 607, recettes 707');
	await expect(page.getByRole('link', { name: 'Voir les propositions' })).toHaveCount(0);
});

test('un numéro se déplie jusqu’à l’Opération, et les totaux sont égaux', async ({ page }) => {
	await aller(page, '/etats');
	await page
		.getByRole('navigation', { name: 'États' })
		.getByRole('link', { name: 'Balance' })
		.click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Balance des comptes');
	const total = (nom: string) =>
		page.locator('.pied > div').filter({ hasText: nom }).locator('dd').innerText();
	expect(await total('Total des débits')).toBe(await total('Total des crédits'));

	const ventes = page.getByRole('row', { name: /^707 / });
	await ventes.focus();
	await page.keyboard.press('ArrowRight');
	await expect(ventes).toHaveAttribute('aria-expanded', 'true');
	// Deux Natures partagent le 707 : chacune se déplie à son tour.
	await page
		.getByRole('row', { name: /^Buvette/ })
		.first()
		.click();
	await page.locator('tr.ligne a.ouvrir').first().click();
	await expect(panneau(page)).toBeVisible();
	for (const format of ['pdf', 'xlsx']) {
		const r = await page.request.get(`/etats/export?etat=balance&format=${format}`);
		expect(r.status(), format).toBe(200);
		expect(r.headers()['content-disposition']).toContain(`balance-`);
	}
});

test('un Compte accepte 512-1 et garde 5121', async ({ page }) => {
	await aller(page, '/reglages/comptes');
	await page.getByRole('link', { name: 'Livret' }).first().click();
	await panneau(page).getByLabel('Numéro au plan comptable').fill('512-1');
	await enregistrer(page).click();
	await panneau(page).waitFor({ state: 'detached' });
	await expect(rangee(page, 'Livret')).toContainText('5121');
});

test('aucun numéro n’arrive jusqu’à un écran de saisie', async ({ page }) => {
	for (const url of [
		'/operations?op=nouvelle',
		'/operations?op=4',
		'/budget',
		'/factures/nouvelle'
	]) {
		await aller(page, url);
		const contenu = await page.content();
		expect(contenu, url).not.toMatch(/numeroDepense|numeroRecette|plan comptable/i);
	}
});

test('les deux écrans tiennent à 320 px et restent accessibles', async ({ page }) => {
	for (const largeur of [1280, 320]) {
		await page.setViewportSize({ width: largeur, height: 800 });
		for (const url of [
			'/reglages/natures',
			'/reglages/natures?nature=nouvelle',
			'/reglages/comptes',
			'/reglages/comptes?compte=1',
			'/reglages/natures?numeros=proposes',
			'/etats/balance?ouvert=b512,b707'
		]) {
			await aller(page, url);
			expect(await sansDefilementHorizontal(page), `${url} à ${largeur}`).toBe(true);
			await axeSansViolation(page);
		}
	}
});
