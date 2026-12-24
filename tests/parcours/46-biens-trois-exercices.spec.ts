import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { strFromU8, unzipSync } from 'fflate';
import { expect, test, type Page } from '@playwright/test';
import { axeSansViolation } from './aides.ts';
import { demarrerServeur } from './aides-instance.ts';
import { aller, enregistrer, panneau } from './aides-operations.ts';
import { JETON_BIENS, preparerInstanceBiens, type InstanceBiens } from './aides-biens.ts';

/** Story 16.6 : une friteuse aidée, comptée sur trois Exercices, vendue, clôturée et exportée. */
const PORT = 4213;
const ORIGINE = `http://localhost:${PORT}`;
test.use({ baseURL: ORIGINE, extraHTTPHeaders: { 'x-forwarded-proto': 'http' } });
test.describe.configure({ mode: 'serial' });

let dossier = '';
let serveur: ChildProcess;
let v: InstanceBiens;

test.beforeAll(async () => {
	dossier = mkdtempSync(join(tmpdir(), 'ape-compta-trois-exercices-'));
	v = preparerInstanceBiens(dossier);
	serveur = await demarrerServeur(dossier, PORT);
});

test.afterAll(() => {
	serveur.kill();
	rmSync(dossier, { recursive: true, force: true });
});

test.beforeEach(async ({ context, page }) => {
	await context.addCookies([{ name: 'ape_session', value: JETON_BIENS, url: ORIGINE }]);
	await page.setViewportSize({ width: 1280, height: 900 });
});

const fiche = (libelle: string) => `/immobilisations/${v.bien}?exercice=${libelle}`;
const annee = (page: Page, libelle: string) =>
	page.getByRole('row', { name: new RegExp(`^${libelle}`) });

async function cloturer(page: Page, e: { id: number; libelle: string }) {
	await aller(page, `/reglages/exercices/${e.id}/cloture`);
	const nom = `Clôturer ${e.libelle}`;
	await page.getByRole('button', { name: nom }).click();
	const dialogue = page.getByRole('alertdialog').or(page.getByRole('dialog'));
	await dialogue.getByRole('button', { name: nom }).click();
	await expect(page.getByRole('heading', { name: `${e.libelle} est clôturé.` })).toBeVisible();
}

test('la clôture signale le bien sans date et la subvention à affecter', async ({ page }) => {
	await aller(page, `/reglages/exercices/${v.premier.id}/cloture`);
	await expect(
		page.getByRole('link', { name: /Biens durables sans mise en service/ })
	).toBeVisible();
	const aide = page.getByRole('link', { name: /Subventions d’investissement à affecter/ });
	await expect(aide).toBeVisible();
	await expect(page.getByRole('button', { name: `Clôturer ${v.premier.libelle}` })).toBeVisible();
	await axeSansViolation(page);
	await aide.click();
	await expect(page.getByRole('row', { name: /^Mairie fictive/ })).toContainText('1 800,00');
});

test('première année : la date, l’aide, la part, puis la clôture', async ({ page }) => {
	await aller(page, fiche(v.premier.libelle));
	const p = panneau(page);
	await page.getByRole('link', { name: 'Modifier' }).click();
	await p.getByLabel('Mise en service').fill(v.premier.debut);
	await enregistrer(page).click();
	await p.waitFor({ state: 'detached' });
	await page.getByRole('link', { name: 'Affecter une subvention' }).click();
	await p.getByRole('button', { name: 'Affecter', exact: true }).click();
	await p.waitFor({ state: 'detached' });
	for (const texte of ['600,00', '360,00', '240,00']) {
		await expect(annee(page, v.premier.libelle)).toContainText(texte);
	}

	await cloturer(page, v.premier);
	await aller(page, fiche(v.premier.libelle));
	await expect(page.getByText(`déjà comptée dans ${v.premier.libelle}`)).toBeVisible();
	await page.getByRole('link', { name: 'Modifier' }).click();
	await expect(p.getByLabel('Nom du bien')).toBeVisible();
	await expect(p.getByLabel('Durée d’usage, en années')).toHaveCount(0);
});

test('le troisième Exercice s’ouvre une fois le premier clôturé', async ({ page }) => {
	await aller(page, '/reglages/exercices');
	await page.getByRole('button', { name: 'Ouvrir l’Exercice suivant' }).click();
	await expect(page.getByText(v.troisieme.libelle).first()).toBeVisible();
});

test('deuxième année : le net au Compte de résultat, la Balance équilibrée', async ({ page }) => {
	await aller(page, `/etats?exercice=${v.deuxieme.libelle}`);
	await expect(page.getByRole('main')).toContainText('240,00');
	await aller(page, `/etats/balance?exercice=${v.deuxieme.libelle}`);
	for (const numero of ['2154', '281', '131', '139', '6811', '747']) {
		await expect(page.getByRole('row', { name: new RegExp(`${numero} `) }).first()).toBeVisible();
	}
	await cloturer(page, v.deuxieme);
});

test('troisième année : vendue, le reste compte et les années closes tiennent', async ({
	page
}) => {
	await aller(page, fiche(v.troisieme.libelle));
	await page.getByRole('link', { name: 'Vendre ou mettre au rebut' }).click();
	const p = panneau(page);
	await p.getByLabel('Date').fill(v.troisieme.debut);
	await enregistrer(page).click();
	await p.waitFor({ state: 'detached' });
	// Deux années comptées sur cinq : 1 800 € restent, et 1 080 € d’aide.
	const sortie = page.getByRole('region', { name: /^Vendu le/ });
	await expect(sortie).toContainText('1 800,00');
	await expect(sortie).toContainText('1 080,00');
	await expect(annee(page, v.premier.libelle)).toContainText('240,00');

	await aller(page, `/immobilisations?exercice=${v.deuxieme.libelle}`);
	await expect(page.getByRole('row', { name: /^Friteuse/ })).toContainText('1 200,00');
	await aller(page, `/etats/balance?exercice=${v.troisieme.libelle}`);
	await expect(page.getByRole('row', { name: /652 / }).first()).toBeVisible();
});

test('l’export complet emporte les biens et leurs parts', async ({ page }) => {
	await aller(page, '/reglages/sauvegardes');
	const reponse = await page.request.get('/reglages/sauvegardes/export');
	expect(reponse.status()).toBe(200);
	const archive = unzipSync(new Uint8Array(await reponse.body()));
	expect(strFromU8(archive['biens.csv']!)).toContain('Friteuse;3000,00');
	expect(strFromU8(archive['subventions.csv']!)).toContain('Mairie fictive;1800,00;0,00;Friteuse');
	const lignes = strFromU8(archive['lignes.csv']!)
		.trim()
		.split('\r\n')
		.map((l) => l.split(';'));
	const parts = lignes.filter((l) => l[0] === '');
	// Deux parts et deux reprises, puis ce que la sortie solde.
	expect(parts).toHaveLength(6);
	const annee = lignes[0]!.indexOf('Compte dans le résultat de');
	const montant = lignes[0]!.indexOf('Montant de la Ligne');
	const total = (libelle: string) =>
		parts
			.filter((l) => l[annee] === libelle)
			.reduce((n, l) => n + Number(l[montant]!.replace(/^'/, '').replace(',', '.')), 0);
	expect([v.premier, v.deuxieme, v.troisieme].map((e) => total(e.libelle))).toEqual([
		-240, -240, -720
	]);
});
