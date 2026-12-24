/**
 * Une année à cheval sur deux Exercices (story 12.8) : une facture reçue et pas payée, un acompte
 * versé d'avance, la clôture, puis le paiement l'année suivante. Un seul chiffre partout.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChildProcess } from 'node:child_process';
import Database from 'better-sqlite3';
import { strFromU8, unzipSync } from 'fflate';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { expect, test, type Page } from '@playwright/test';
import { axeSansViolation } from './aides.ts';
import { JETON_TRESORIER, preparerInstanceEtats, type JeuEtats } from './aides-etats.ts';
import { demarrerServeur } from './aides-instance.ts';
import { aller, choisir, depense, enregistrer, montant, panneau } from './aides-operations.ts';

const PORT = 4208;
const ORIGINE = `http://localhost:${PORT}`;
test.use({ baseURL: ORIGINE });
test.describe.configure({ mode: 'serial' });

const FACTURE = 'Autocar de fin d’année';
const ACOMPTE = 'Acompte du séjour';
let dossier = '';
let serveur: ChildProcess;
let jeu: JeuEtats;

test.beforeAll(async () => {
	dossier = mkdtempSync(join(tmpdir(), 'ape-compta-annee-suivante-'));
	jeu = preparerInstanceEtats(dossier);
	serveur = await demarrerServeur(dossier, PORT);
});

test.afterAll(() => {
	serveur.kill();
	rmSync(dossier, { recursive: true, force: true });
});

test.beforeEach(async ({ context, page }) => {
	await context.addCookies([{ name: 'ape_session', value: JETON_TRESORIER, url: ORIGINE }]);
	await page.setViewportSize({ width: 1280, height: 900 });
});

const dernierJour = () => `${jeu.ecoule.slice(5)}-08-31`;
/** Le résultat de l'Exercice en centimes, tel que le pied du tableau l'affiche. */
async function resultat(page: Page, exercice: string) {
	await aller(page, `/etats?exercice=${exercice}`);
	const pied = page.locator('.pied').filter({ hasText: 'Résultat de l’Exercice' });
	return enCentimes(await pied.locator('.montant-lg').innerText());
}

function enCentimes(texte: string) {
	const net = texte.replace(/[−–]/g, '-').replace(/[^\d,-]/g, '');
	expect(net).toMatch(/^-?\d+,\d{2}$/);
	return Math.round(Number(net.replace(',', '.')) * 100);
}
async function textePdf(page: Page, exercice: string) {
	const r = await page.request.get(`/etats/document-ag/pdf?exercice=${exercice}`);
	const data = new Uint8Array(await r.body());
	const doc = await getDocument({ data, useSystemFonts: false }).promise;
	const pages: string[] = [];
	for (let i = 1; i <= doc.numPages; i += 1) {
		const contenu = await (await doc.getPage(i)).getTextContent();
		pages.push(contenu.items.map((x) => ('str' in x ? x.str : '')).join(' '));
	}
	return pages.join(' ').replace(/\s+/g, ' ');
}

let depart = { ecoule: 0, courant: 0 };
const attendus = () => ({ ecoule: depart.ecoule - 180_00, courant: depart.courant - 90_00 });
const lus = async (page: Page) => ({
	ecoule: await resultat(page, jeu.ecoule),
	courant: await resultat(page, jeu.courant)
});

test('la facture et l’acompte se saisissent avant la clôture', async ({ page }) => {
	depart = await lus(page);
	await aller(page, `/operations?op=nouvelle&exercice=${jeu.ecoule}`);
	await choisir(page, 'Réglé par', 'Pas encore réglé');
	await depense(page, {
		libelle: FACTURE,
		montant: '180',
		nature: 'Transport',
		date: dernierJour()
	});
	await panneau(page).getByLabel('Tiers').fill('Autocars fictifs');
	await enregistrer(page).click();
	await page.getByRole('dialog').waitFor({ state: 'detached' });

	await aller(page, `/operations?op=nouvelle&exercice=${jeu.ecoule}`);
	await depense(page, {
		libelle: ACOMPTE,
		montant: '90',
		nature: 'Transport',
		date: dernierJour()
	});
	await panneau(page).getByRole('button', { name: 'Actions de la ligne 1' }).click();
	await panneau(page).getByRole('button', { name: 'Rattacher à un autre Exercice' }).click();
	await panneau(page).getByLabel('Exercice de rattachement').selectOption({ label: jeu.courant });
	await enregistrer(page).click();
	await page.getByRole('dialog').waitFor({ state: 'detached' });
	expect(await lus(page)).toEqual(attendus());
});

test('le Document d’AG range l’acompte sur l’Exercice suivant', async ({ page }) => {
	expect(await textePdf(page, jeu.ecoule)).toMatch(/Sur Exercices suivants/);
	expect(await textePdf(page, jeu.courant)).not.toMatch(/Sur Exercices suivants/);
	await aller(page, `/etats?exercice=${jeu.ecoule}`);
	await expect(page.getByRole('heading', { name: 'Sur Exercices suivants' })).toBeVisible();
	await axeSansViolation(page);
});

test('clôturé, l’Exercice ne bouge plus quand la facture se paie', async ({ page }) => {
	const b = new Database(join(dossier, 'base.sqlite'), { readonly: true });
	const id = b.prepare('SELECT id FROM exercice WHERE libelle = ?').pluck().get(jeu.ecoule);
	b.close();
	const nom = `Clôturer ${jeu.ecoule}`;
	await aller(page, `/reglages/exercices/${id}/cloture`);
	await page.getByRole('button', { name: nom }).click();
	await page
		.getByRole('alertdialog')
		.or(page.getByRole('dialog'))
		.getByRole('button', { name: nom })
		.click();
	await expect(page.getByRole('heading', { name: `${jeu.ecoule} est clôturé.` })).toBeVisible();
	expect(await lus(page)).toEqual(attendus());

	await aller(page, `/creances-dettes?exercice=${jeu.courant}`);
	await page
		.getByRole('row', { name: new RegExp(FACTURE) })
		.getByRole('link', { name: /^Régler/ })
		.click();
	await expect(montant(page)).toHaveValue(/180,00/);
	await choisir(page, 'Réglé par', 'CCP imaginaire');
	await enregistrer(page).click();
	await page.getByRole('dialog').waitFor({ state: 'detached' });
	await expect(page.getByRole('row', { name: new RegExp(FACTURE) })).toHaveCount(0);
	expect(await lus(page)).toEqual(attendus());
});

test('l’export complet dit où compte chaque Ligne, et suit chaque somme', async ({ page }) => {
	await aller(page, '/reglages/sauvegardes');
	const [d] = await Promise.all([
		page.waitForEvent('download'),
		page.getByRole('link', { name: 'Export complet' }).click()
	]);
	const archive = unzipSync(new Uint8Array(readFileSync(await d.path())));
	const rangee = (fichier: string, mot: string) =>
		strFromU8(archive[fichier]!)
			.split('\r\n')
			.find((l) => l.includes(mot)) ?? '';
	expect(rangee('lignes.csv', ACOMPTE)).toMatch(new RegExp(`;${jeu.courant};;;$`));
	expect(rangee('lignes.csv', FACTURE)).toMatch(new RegExp(`;${jeu.ecoule};;;$`));
	const somme = (exercice: string) =>
		strFromU8(archive['lignes.csv']!)
			.split('\r\n')
			.filter((l) => l.endsWith(`;${exercice};;;`))
			.reduce((n, l) => n + enCentimes(l.split(';')[3]!), 0);
	expect({ ecoule: somme(jeu.ecoule), courant: somme(jeu.courant) }).toEqual(attendus());
	expect(rangee('creances-dettes.csv', FACTURE)).toContain('Soldée');
	expect(rangee('reglements.csv', FACTURE)).toContain('180,00');
});
