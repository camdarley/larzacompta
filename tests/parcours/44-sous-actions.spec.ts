import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { axeSansViolation, sansDefilementHorizontal } from './aides.ts';
import { JETONS_V1, preparerInstanceV1 } from './aides-v1.ts';
import { demarrerServeur } from './aides-instance.ts';
import { aller, depense, enregistrer, panneau } from './aides-operations.ts';

/** FR-46 : une Action, ses éditions, et le même total. */
const PORT = 4210;
const ORIGINE = `http://localhost:${PORT}`;
test.use({ baseURL: ORIGINE });
test.describe.configure({ mode: 'serial' });

let dossier = '';
let serveur: ChildProcess;

test.beforeAll(async () => {
	dossier = mkdtempSync(join(tmpdir(), 'ape-compta-sous-actions-'));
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

test('une sous-action se crée depuis son Action, le début du nom déjà écrit', async ({ page }) => {
	await aller(page, '/reglages/actions');
	await page.getByRole('link', { name: 'Kermesse', exact: true }).click();
	const p = panneau(page);
	await p.getByRole('link', { name: 'Ajouter une sous-action' }).click();
	const nom = p.getByLabel('Nom de la sous-action');
	await expect(nom).toHaveValue('Kermesse, ');
	await expect(p.getByLabel('Groupe', { exact: true })).toHaveCount(0);
	await axeSansViolation(page);
	await nom.fill('Kermesse, matin');
	await enregistrer(page).click();
	await p.waitFor({ state: 'detached' });
	await expect(page.getByRole('link', { name: 'Kermesse, matin' })).toBeVisible();

	// L'Action choisie dans la liste écrit aussi le début du nom.
	await aller(page, '/reglages/actions?action=nouvelle');
	await p.getByLabel('Sous-action de').selectOption({ label: 'Kermesse' });
	await expect(nom).toHaveValue('Kermesse, ');
	await expect(p.getByLabel('Sous-action de').getByRole('option')).not.toContainText([
		'Kermesse, matin'
	]);
});

test('une Action qui a des sous-actions n’en devient pas une', async ({ page }) => {
	await aller(page, '/reglages/actions');
	await page.getByRole('link', { name: 'Kermesse', exact: true }).click();
	const p = panneau(page);
	await expect(p.getByText('elle ne peut pas en devenir une')).toBeVisible();
	await expect(p.getByLabel('Sous-action de')).toHaveCount(0);
});

test('« kermesse » propose l’Action et sa sous-action', async ({ page }) => {
	await aller(page, '/operations?op=nouvelle');
	const p = panneau(page);
	await depense(page, { libelle: 'Tickets fictifs', montant: '40', nature: 'Buvette' });
	const champ = p.getByRole('combobox', { name: 'Action de la ligne 1' });
	await champ.click();
	await champ.fill('kermesse');
	await expect(p.getByRole('option', { name: /^Kermesse/ })).toHaveText([
		'Kermesse',
		'Kermesse, matin'
	]);
	await p.getByRole('option', { name: 'Kermesse, matin' }).click();
	await enregistrer(page).click();
	await p.waitFor({ state: 'detached' });
});

test('l’Action se déplie jusqu’à sa sous-action, et chacune a sa page', async ({ page }) => {
	await aller(page, '/actions');
	const groupe = page.getByRole('row', { name: /^Évènements/ }).first();
	await expect(groupe).toHaveAttribute('aria-expanded', 'false');
	await groupe.click();
	await expect(groupe).toHaveAttribute('aria-expanded', 'true');
	const kermesse = page.getByRole('link', { name: 'Kermesse', exact: true }).first();
	const parente = page.getByRole('row').filter({ has: kermesse });
	await parente.focus();
	await page.keyboard.press('ArrowRight');
	await expect(page.getByRole('row', { name: /^Kermesse, matin/ })).toHaveAttribute(
		'aria-level',
		'3'
	);
	await expect(page.getByRole('row', { name: /^Commun/ })).toBeVisible();
	await axeSansViolation(page);
	await page.setViewportSize({ width: 320, height: 720 });
	await sansDefilementHorizontal(page);

	await page.setViewportSize({ width: 1280, height: 900 });
	await page.getByRole('link', { name: 'Kermesse, matin' }).click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kermesse, matin');
	await page.getByRole('link', { name: 'Kermesse', exact: true }).first().click();
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Kermesse');
	await expect(page.getByRole('row', { name: /^Kermesse, matin/ })).toBeVisible();
});

test('le Budget se prévoit sur la sous-action, et l’Action montre le total', async ({ page }) => {
	await aller(page, '/budget');
	const kermesse = page.getByRole('row', { name: /^Kermesse(?!,)/ }).first();
	await kermesse.focus();
	await page.keyboard.press('ArrowRight');
	const matin = page.getByRole('row', { name: /^Kermesse, matin/ });
	await expect(matin).toHaveAttribute('aria-level', '2');
	await expect(page.getByRole('row', { name: /^Commun/ })).toBeVisible();
	await matin.focus();
	await page.keyboard.press('ArrowRight');
	const avant = await kermesse.innerText();
	const champ = page.getByLabel(/^Prévu, Buvette, dépense, Kermesse, matin/);
	await champ.fill('55');
	await champ.press('Tab');
	await expect(page.getByRole('status').filter({ hasText: 'Enregistré' })).toBeVisible();
	await expect(matin).toContainText('55,00');
	expect(await kermesse.innerText()).not.toBe(avant);
	await axeSansViolation(page);
	await aller(page, '/actions');
	await page.setViewportSize({ width: 320, height: 720 });
	await aller(page, '/budget?ouvert=tout');
	await sansDefilementHorizontal(page);

	await page.setViewportSize({ width: 1280, height: 900 });
	await page.getByRole('link', { name: 'Kermesse', exact: true }).first().click();
	await expect(page.getByRole('heading', { name: 'Budget', level: 2 })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Commun', level: 3 })).toBeVisible();
	await expect(page.getByText(/^Résultat prévu/)).toBeVisible();
	await axeSansViolation(page);
	for (const etat of ['budget', 'actions', 'compte-de-resultat']) {
		const r = await page.request.get(`/etats/export?etat=${etat}&format=pdf`);
		expect(r.status(), etat).toBe(200);
	}
});
