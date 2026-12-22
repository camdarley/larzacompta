/**
 * Story 13.2 : deux associations sur un serveur, chacune dans son dossier, derrière le Caddy de
 * `proxy/`. Déroule les vraies commandes des guides dans chaque dossier, puis prouve que rien ne
 * passe d'une instance à l'autre : Accès, association, sauvegardes, mot de passe restic.
 * Passe aussi par la bascule d'une instance déjà installée, dans l'ordre que suivra le guide, et
 * par les deux refus : nom de projet absent, réseau du proxy absent.
 *
 * Deux entorses, hors des fichiers livrés : le Caddy en place, celui de l'instance puis celui du
 * proxy, écoute en HTTP sur un même port libre de ce poste, et les deux instances portent un nom
 * de projet jetable. Le proxy garde son nom, `proxy-compta` : le test refuse de se lancer sur un
 * poste qui en a déjà un.
 *
 * Usage : pnpm test:cycle:deux (GARDER=1 laisse tout en place après un échec).
 */
import { spawnSync } from 'node:child_process';
import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const RESEAU = 'proxy-compta';
const suffixe = process.pid.toString(36);
const racine = process.cwd();
const temporaire = mkdtempSync(join(tmpdir(), 'ape-deux-'));
const dossierProxy = join(temporaire, 'un', 'proxy');
/** Vrai une fois sûr que le proxy de ce poste est le nôtre : le nettoyage n'y touche pas avant. */
let proxyANous = false;
let port = 0;

type Instance = { projet: string; dossier: string; hote: string; motDePasse: string };
const instance = (n: string): Instance => ({
	projet: `ape-deux-${n}-${suffixe}`,
	dossier: join(temporaire, n),
	hote: `${n}.exemple.test`,
	motDePasse: `mot de passe fictif de l'instance ${n}`
});
const un = instance('un');
const deux = instance('deux');
const origine = (i: Instance) => `http://${i.hote}:${port}`;

/** Les réglages du poste ne doivent pas passer devant le `.env` de chaque dossier. */
const environnement = Object.fromEntries(
	Object.entries(process.env).filter(([cle]) => !/^(COMPOSE_|APE_|RESTIC_|ORIGIN$)/.test(cle))
);

function etape(nom: string) {
	console.log(`\n=== ${nom}`);
}

function exiger(condition: boolean, message: string) {
	if (!condition) throw new Error(message);
}

function lancer(commande: string, args: string[], cwd = racine) {
	const r = essayer(commande, args, cwd);
	if (r.status !== 0) {
		throw new Error(`${commande} ${args.join(' ')}\n${r.stdout}\n${r.stderr.slice(-4000)}`);
	}
	return r.stdout.trim();
}

/** Sorties toujours en texte : `spawnSync` les laisse à `null` quand la commande ne se lance pas. */
function essayer(commande: string, args: string[], cwd = racine) {
	const r = spawnSync(commande, args, {
		cwd,
		env: environnement,
		encoding: 'utf8',
		maxBuffer: 2 ** 28
	});
	return {
		status: r.status,
		stdout: r.stdout ?? '',
		stderr: r.stderr ?? (r.error ? r.error.message : '')
	};
}

const lignes = (sortie: string) => sortie.split('\n').filter((l) => l.trim() !== '');

/** La commande telle que les guides l'écrivent, dans le dossier de l'instance. */
const compose = (dossier: string, ...args: string[]) =>
	lancer('docker', ['compose', ...args], dossier);

async function attendre(quoi: string, essai: () => boolean | Promise<boolean>, essais = 180) {
	for (let i = 0; i < essais; i++) {
		if (await essai()) return;
		await new Promise((f) => setTimeout(f, 1000));
	}
	throw new Error(`Jamais vu : ${quoi}`);
}

function portLibre() {
	return new Promise<number>((resolve, reject) => {
		const s = createServer();
		s.once('error', reject);
		s.listen(0, '127.0.0.1', () => {
			const adresse = s.address();
			s.close(() => resolve(typeof adresse === 'object' && adresse ? adresse.port : 0));
		});
	});
}

/** Le dépôt tel qu'il serait cloné, modifications en cours comprises, sans rien d'ignoré. */
function copierDepot(vers: string) {
	const fichiers = lancer('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
		.split('\0')
		.filter((f) => f !== '' && existsSync(join(racine, f)));
	for (const f of fichiers) {
		mkdirSync(dirname(join(vers, f)), { recursive: true });
		cpSync(join(racine, f), join(vers, f));
	}
}

/** `.env` à partir de `.env.example`, comme le demande le guide d'installation. */
function ecrireEnv(i: Instance, reglages: string[]) {
	const env = readFileSync(join(i.dossier, '.env.example'), 'utf8')
		.replace(/^ORIGIN=.*$/m, `ORIGIN=${origine(i)}`)
		.replace(/^RESTIC_PASSWORD=.*$/m, `RESTIC_PASSWORD=${i.motDePasse}`)
		.replace(/^VERIFIER_VERSION=.*$/m, 'VERIFIER_VERSION=0');
	writeFileSync(join(i.dossier, '.env'), `${env}\n${reglages.join('\n')}\n`);
}

const MODE_PARTAGE = 'COMPOSE_FILE=compose.mutualise.yaml';

function conteneursDe(projet: string) {
	const sortie = lancer('docker', [
		'ps',
		'--all',
		'--filter',
		`label=com.docker.compose.project=${projet}`,
		'--format',
		'{{.Label "com.docker.compose.service"}}'
	]);
	return lignes(sortie).sort();
}

function volumeDe(i: Instance) {
	const id = compose(i.dossier, 'ps', '--quiet', 'app');
	return lancer('docker', [
		'inspect',
		'--format',
		'{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}',
		id
	]);
}

type Reponse = {
	statut: number;
	corps: string;
	entetes: Record<string, string | string[] | undefined>;
};

/** Par le Caddy en place, à son adresse : seul l'en-tête `Host` dit quelle association est demandée. */
function requete(
	i: Instance,
	chemin: string,
	envoi?: { champs: Record<string, string>; cookie?: string }
) {
	return new Promise<Reponse>((resolve, reject) => {
		const corps = envoi ? new URLSearchParams(envoi.champs).toString() : '';
		const r = request(
			{
				host: '127.0.0.1',
				port,
				path: chemin,
				method: envoi ? 'POST' : 'GET',
				timeout: 15_000,
				headers: {
					Host: `${i.hote}:${port}`,
					Accept: 'text/html',
					...(envoi
						? {
								Origin: origine(i),
								'Content-Type': 'application/x-www-form-urlencoded',
								'Content-Length': Buffer.byteLength(corps)
							}
						: {}),
					...(envoi?.cookie ? { Cookie: envoi.cookie } : {})
				}
			},
			(reponse) => {
				let recu = '';
				reponse.setEncoding('utf8');
				reponse.on('data', (d) => (recu += d));
				reponse.on('end', () =>
					resolve({ statut: reponse.statusCode ?? 0, corps: recu, entetes: reponse.headers })
				);
			}
		);
		r.on('timeout', () => r.destroy(new Error(`Pas de réponse de ${i.hote}${chemin}.`)));
		r.on('error', reject);
		r.end(corps);
	});
}

/** Ce que répond `/sante` : la preuve qu'une `app` a été atteinte. */
const VIVANT = '{"ok":true}';

async function attendreVivante(i: Instance) {
	await attendre(`${i.hote} répond`, async () => {
		const r = await requete(i, '/sante').catch(() => null);
		return r?.statut === 200 && r.corps === VIVANT;
	});
}

function lienInitial(i: Instance) {
	const emis = lignes(compose(i.dossier, 'logs', '--no-log-prefix', 'app')).filter((l) =>
		l.includes('lien_initial')
	);
	const lien = /"lien":"([^"]+)"/.exec(emis.at(-1) ?? '')?.[1] ?? '';
	exiger(lien.startsWith(`${origine(i)}/invitation/`), `Lien initial de ${i.projet} : « ${lien} »`);
	return new URL(lien).pathname;
}

const ETAT = `
const b = new (require('/app/node_modules/better-sqlite3'))('/data/base.sqlite', { readonly: true });
console.log(JSON.stringify({
	association: b.prepare('SELECT nom FROM association').pluck().get() ?? null,
	// Le lien initial réserve déjà une rangée : un Accès compte une fois son mot de passe posé.
	acces: b.prepare('SELECT count(*) FROM acces WHERE hash_mot_de_passe IS NOT NULL').pluck().get()
}));
`;

function etat(i: Instance) {
	return JSON.parse(compose(i.dossier, 'exec', '-T', 'app', 'node', '-e', ETAT)) as {
		association: string | null;
		acces: number;
	};
}

async function premierAcces(i: Instance, chemin: string) {
	const r = await requete(i, chemin, {
		champs: {
			identifiant: 'tresorerie',
			nomAffiche: 'Trésorerie fictive',
			motDePasse: i.motDePasse
		}
	});
	exiger(r.statut === 303, `Premier Accès de ${i.projet} refusé : ${r.statut}`);
	const cookies = r.entetes['set-cookie'];
	return (Array.isArray(cookies) ? cookies : []).map((c) => c.split(';')[0]).join('; ');
}

const DEPOT = '/data/sauvegardes/depot';

function depot(i: Instance) {
	const restic = (...args: string[]) =>
		compose(i.dossier, 'exec', '-T', 'app', 'restic', '--repo', DEPOT, ...args);
	const { id } = JSON.parse(restic('cat', 'config')) as { id: string };
	const instantanes = (JSON.parse(restic('snapshots', '--json')) as unknown[]).length;
	return { id, instantanes };
}

/** Même forme de commande pour le bon et le mauvais mot de passe : seul le mot de passe change. */
function ouvrirDepot(i: Instance, motDePasse: string) {
	return essayer(
		'docker',
		[
			'compose',
			'exec',
			'-T',
			'--env',
			`RESTIC_PASSWORD=${motDePasse}`,
			'app',
			'restic',
			'--repo',
			DEPOT,
			'cat',
			'config'
		],
		i.dossier
	);
}

const tousLesConteneurs = () => lignes(lancer('docker', ['ps', '--all', '--quiet'])).length;

async function principal() {
	exiger(
		essayer('docker', ['network', 'inspect', RESEAU]).status !== 0 &&
			conteneursDe(RESEAU).length === 0 &&
			lancer('docker', ['volume', 'ls', '--quiet', '--filter', `name=^${RESEAU}_`]) === '',
		`Un proxy « ${RESEAU} » existe déjà sur ce poste : ce test ne s’y lance pas.`
	);
	proxyANous = true;
	port = await portLibre();

	etape('Deux dossiers d’installation');
	for (const i of [un, deux]) copierDepot(i.dossier);
	// Le nom de l'image suit déjà celui du projet : `ape-compta:local` de ce poste reste intact.
	ecrireEnv(un, [`COMPOSE_PROJECT_NAME=${un.projet}`, `APE_IMAGE=${un.projet}:local`]);
	ecrireEnv(deux, [MODE_PARTAGE]);

	etape('Mode par défaut : `compose.yaml` seul lance `app` et `caddy`');
	const services = compose(un.dossier, '-f', 'compose.yaml', 'config', '--services');
	console.log(services);
	exiger(lignes(services).sort().join() === 'app,caddy', `Services inattendus : ${services}`);

	etape('Première association installée seule, comme avant');
	// Seule entorse : son Caddy prend un port libre du poste, celui que le proxy devra reprendre.
	writeFileSync(
		join(un.dossier, 'compose.override.yaml'),
		`services:\n  caddy:\n    ports: !override\n      - '127.0.0.1:${port}:${port}'\n`
	);
	compose(un.dossier, 'up', '-d', '--build');
	exiger(conteneursDe(un.projet).join() === 'app,caddy', 'Le mode par défaut lance app et caddy.');
	await attendreVivante(un);
	const volumeAvant = volumeDe(un);
	compose(un.dossier, 'exec', '-T', 'app', 'sh', '-c', `echo ${suffixe} > /data/temoin`);
	console.log(`${origine(un)} servie par son propre Caddy. Volume : ${volumeAvant}`);

	etape('Nom absent : une instance sans COMPOSE_PROJECT_NAME ne démarre pas');
	const avantRefus = tousLesConteneurs();
	const sansNom = essayer('docker', ['compose', 'up', '-d', '--build'], deux.dossier);
	exiger(sansNom.status !== 0, 'L’instance a démarré sans nom de projet.');
	console.log(lignes(sansNom.stderr).at(-1) ?? '');
	exiger(
		sansNom.stderr.includes('COMPOSE_PROJECT_NAME'),
		`Le refus ne nomme pas le réglage manquant : ${sansNom.stderr}`
	);
	exiger(tousLesConteneurs() === avantRefus, 'Un conteneur a été créé malgré le refus.');
	exiger(conteneursDe(un.projet).join() === 'app,caddy', 'Le refus a touché la première instance.');
	ecrireEnv(deux, [`COMPOSE_PROJECT_NAME=${deux.projet}`, MODE_PARTAGE]);

	etape('Réseau absent : une instance lancée avant le proxy ne démarre pas');
	const refus = essayer('docker', ['compose', 'up', '-d', '--build'], deux.dossier);
	exiger(refus.status !== 0, 'L’instance a démarré sans le réseau du proxy.');
	const messageRefus = lignes(refus.stderr).at(-1) ?? '';
	console.log(messageRefus);
	exiger(messageRefus.includes(RESEAU), `Le refus ne nomme pas le réseau : ${refus.stderr}`);
	exiger(conteneursDe(deux.projet).length === 0, 'Un conteneur a été créé malgré le refus.');
	exiger(
		lancer('docker', ['volume', 'ls', '--quiet', '--filter', `name=^${deux.projet}_`]) === '',
		'Un volume a été créé malgré le refus.'
	);

	etape('Bascule 1/3 : arrêter le Caddy de l’instance (docker compose stop caddy)');
	compose(un.dossier, 'stop', 'caddy');
	const coupee = await requete(un, '/sante').catch(() => null);
	exiger(coupee === null, 'Le port répond encore après l’arrêt du Caddy de l’instance.');

	etape(
		'Bascule 2/3 : copier le modèle en proxy/Caddyfile, lancer le proxy (docker compose up -d)'
	);
	const modele = readFileSync(join(dossierProxy, 'Caddyfile.exemple'), 'utf8');
	const caddyfile = modele
		.replace(/^compta\.exemple\.org \{$/m, `http://${un.hote} {`)
		.replace(/^compta\.seconde-asso\.exemple\.org \{$/m, `http://${deux.hote} {`)
		.replace('reverse_proxy premiere-asso:3000', `reverse_proxy ${un.projet}:3000`)
		.replace('reverse_proxy seconde-asso:3000', `reverse_proxy ${deux.projet}:3000`);
	for (const attendu of [un.hote, deux.hote, un.projet, deux.projet]) {
		exiger(caddyfile.includes(attendu), `Le modèle du proxy a changé : ${attendu} n’y entre plus.`);
	}
	writeFileSync(join(dossierProxy, 'Caddyfile'), caddyfile);
	// Même port que le Caddy arrêté : sur un serveur, ce sont les ports 80 et 443.
	writeFileSync(
		join(dossierProxy, 'compose.override.yaml'),
		`services:\n  caddy:\n    ports: !override\n      - '127.0.0.1:${port}:80'\n`
	);
	compose(dossierProxy, 'up', '-d');
	lancer('docker', ['network', 'inspect', RESEAU]);

	etape(
		'Bascule 3/3 : poser COMPOSE_FILE et COMPOSE_PROJECT_NAME dans .env, puis docker compose up -d --build --remove-orphans'
	);
	ecrireEnv(un, [`COMPOSE_PROJECT_NAME=${un.projet}`, MODE_PARTAGE]);
	compose(un.dossier, 'up', '-d', '--build', '--remove-orphans');
	exiger(conteneursDe(un.projet).join() === 'app', 'L’ancien conteneur caddy est resté.');
	exiger(volumeDe(un) === volumeAvant, `Le volume a changé : ${volumeDe(un)}`);
	const temoin = compose(un.dossier, 'exec', '-T', 'app', 'cat', '/data/temoin');
	exiger(temoin === suffixe, 'Les données d’avant la bascule ne sont plus là.');
	await attendreVivante(un);
	const portProxy = lancer('docker', ['port', compose(dossierProxy, 'ps', '--quiet', 'caddy')]);
	exiger(
		portProxy === `80/tcp -> 127.0.0.1:${port}`,
		`Le proxy ne sert pas sur le port repris : ${portProxy}`
	);
	console.log(`${origine(un)} servie par le proxy (${portProxy}). Volume : ${volumeDe(un)}.`);

	etape('Le code servi : de proxy/, le modèle et le compose, rien du serveur');
	const archive = lignes(
		compose(un.dossier, 'exec', '-T', 'app', 'tar', '-tzf', '/app/code-source.tar.gz')
	);
	const duProxy = archive.filter((f) => /(^|\/)proxy\/[^/]+$/.test(f)).sort();
	console.log(duProxy.join('\n'));
	exiger(
		existsSync(join(dossierProxy, 'Caddyfile')) &&
			existsSync(join(dossierProxy, 'compose.override.yaml')),
		'Le dossier du proxy ne porte plus ses fichiers locaux : le contrôle ne prouverait rien.'
	);
	exiger(
		duProxy.join() === './proxy/Caddyfile.exemple,./proxy/compose.yaml',
		`Contenu inattendu de proxy/ dans le code servi : ${duProxy.join(', ')}`
	);
	exiger(
		archive.includes('./compose.mutualise.yaml') && !archive.some((f) => /(^|\/)\.env$/.test(f)),
		'Le code servi doit porter compose.mutualise.yaml, et aucun .env.'
	);

	etape('Seconde association');
	compose(deux.dossier, 'up', '-d', '--build');
	exiger(volumeDe(deux) !== volumeAvant, 'Les deux instances montent le même volume.');

	etape('Chaque adresse ouvre sa propre instance');
	for (const i of [un, deux]) {
		await attendreVivante(i);
		const r = await requete(i, '/sante');
		exiger(
			r.entetes['strict-transport-security'] === 'max-age=31536000',
			`HSTS absent sur ${i.hote}.`
		);
		exiger(r.entetes.server === undefined, `En-tête Server présent sur ${i.hote}.`);
		console.log(`${origine(i)}/sante : ${r.statut}, HSTS, sans en-tête Server`);
	}
	const inconnue = await requete({ ...un, hote: 'inconnue.exemple.test' }, '/sante');
	// Caddy répond lui-même, à vide, pour une adresse qu'il ne connaît pas.
	exiger(inconnue.corps !== VIVANT, 'Une adresse sans bloc atteint une instance.');

	etape('Chacune son lien initial, chacune son premier Accès');
	const lienUn = lienInitial(un);
	const lienDeux = lienInitial(deux);
	exiger(lienUn !== lienDeux, 'Les deux instances émettent le même lien.');
	const ailleurs = await requete(deux, lienUn, {
		champs: { identifiant: 'intrus', nomAffiche: 'Intrus fictif', motDePasse: un.motDePasse }
	});
	exiger(ailleurs.statut !== 303, 'Le lien de la première instance ouvre la seconde.');
	console.log(`Lien de la première instance présenté à la seconde : ${ailleurs.statut}`);
	const session = await premierAcces(un, lienUn);

	etape('Étanchéité : une association décrite dans la première');
	const decrite = await requete(un, '/bienvenue?/association', {
		cookie: session,
		champs: {
			nom: 'Association fictive des Tilleuls',
			adresse: '1 rue imaginaire, 00000 Fictiveville',
			moisDebutExercice: '9',
			mentionsFacture: ''
		}
	});
	exiger(decrite.statut === 303, `Association refusée : ${decrite.statut}`);
	console.log(`${un.projet} : ${JSON.stringify(etat(un))}`);
	console.log(`${deux.projet} : ${JSON.stringify(etat(deux))}`);
	exiger(etat(un).association === 'Association fictive des Tilleuls', 'Association non écrite.');
	exiger(etat(un).acces === 1, 'La première instance n’a pas son Accès.');
	exiger(etat(deux).association === null, 'La seconde instance voit une association.');
	exiger(etat(deux).acces === 0, 'La seconde instance a reçu un Accès.');
	await premierAcces(deux, lienDeux);
	exiger(etat(un).acces === 1, 'L’Accès de la seconde est arrivé dans la première.');

	etape('Étanchéité : la session de la première ne vaut rien dans la seconde');
	// La seconde a maintenant son propre Accès : seule la session, étrangère, peut être refusée.
	const sessionAilleurs = await requete(deux, '/bienvenue?/association', {
		cookie: session,
		champs: { nom: 'Association intruse', adresse: '', moisDebutExercice: '9', mentionsFacture: '' }
	});
	console.log(`Session de la première présentée à la seconde : ${sessionAilleurs.statut}`);
	exiger(
		sessionAilleurs.statut === 401,
		`La seconde instance n’a pas refusé la session de la première : ${sessionAilleurs.statut}`
	);
	exiger(
		etat(deux).acces === 1 && etat(deux).association === null,
		`La seconde instance a changé : ${JSON.stringify(etat(deux))}`
	);

	etape('ape verifier et ape sauvegarder, dans chaque dossier');
	for (const i of [un, deux]) {
		console.log(compose(i.dossier, 'exec', '-T', 'app', 'ape', 'verifier'));
		// La sauvegarde du démarrage peut encore tenir le dépôt.
		await attendre(
			`une sauvegarde réussie dans ${i.projet}`,
			() =>
				essayer('docker', ['compose', 'exec', '-T', 'app', 'ape', 'sauvegarder'], i.dossier)
					.status === 0,
			60
		);
	}
	const depots = [depot(un), depot(deux)];
	console.log(JSON.stringify(depots));
	exiger(depots[0]!.id !== depots[1]!.id, 'Les deux instances écrivent dans le même dépôt.');
	exiger(
		depots.every((d) => d.instantanes > 0),
		'Une instance n’a aucune sauvegarde.'
	);
	const bonneCle = ouvrirDepot(deux, deux.motDePasse);
	exiger(bonneCle.status === 0, `La seconde n’ouvre pas son propre dépôt : ${bonneCle.stderr}`);
	const autreCle = ouvrirDepot(deux, un.motDePasse);
	console.log(lignes(autreCle.stderr).at(-1) ?? '');
	exiger(
		autreCle.status !== 0 && /wrong password/i.test(autreCle.stderr),
		`Le mot de passe de la première n’est pas refusé comme tel : ${autreCle.status} ${autreCle.stderr}`
	);

	etape('Seul Caddy publie des ports');
	const publies = lignes(
		lancer('docker', [
			'ps',
			'--filter',
			`network=${RESEAU}`,
			'--format',
			'{{.Label "com.docker.compose.project"}}/{{.Label "com.docker.compose.service"}} {{.ID}}'
		])
	).map((l) => {
		const [nom, id] = l.split(' ') as [string, string];
		const ports = lancer('docker', ['port', id]);
		console.log(`${nom} : ${ports === '' ? 'aucun port publié' : ports}`);
		return { nom, ports };
	});
	exiger(publies.length === 3, `Conteneurs attendus sur ${RESEAU} : 3, vus : ${publies.length}`);
	exiger(
		publies.every((c) => (c.ports !== '') === (c.nom === `${RESEAU}/caddy`)),
		'Un autre conteneur que Caddy publie un port.'
	);
	console.log('\nDeux instances, étanches.');
}

/**
 * Par étiquette et par nom, sans `docker compose` : il lirait le `compose.yaml` du dossier courant,
 * qui exige ORIGIN et RESTIC_PASSWORD, et ne ferait rien là où ils manquent.
 */
function nettoyer() {
	const projets = [un.projet, deux.projet, ...(proxyANous ? [RESEAU] : [])];
	for (const p of projets) {
		const filtre = ['--filter', `label=com.docker.compose.project=${p}`];
		for (const c of lignes(essayer('docker', ['ps', '--all', '--quiet', ...filtre]).stdout)) {
			essayer('docker', ['rm', '--force', '--volumes', c]);
		}
		for (const v of lignes(essayer('docker', ['volume', 'ls', '--quiet', ...filtre]).stdout)) {
			essayer('docker', ['volume', 'rm', '--force', v]);
		}
		// Le mode par défaut crée aussi le réseau `<projet>_default`.
		for (const n of lignes(essayer('docker', ['network', 'ls', '--quiet', ...filtre]).stdout)) {
			essayer('docker', ['network', 'rm', n]);
		}
	}
	if (proxyANous) essayer('docker', ['network', 'rm', RESEAU]);
	for (const i of [un, deux]) essayer('docker', ['image', 'rm', `${i.projet}:local`]);
	rmSync(temporaire, { recursive: true, force: true });
}

/** Ce qui reste après le nettoyage, pour le dire plutôt que de le laisser sans bruit. */
function restes() {
	const projets = [un.projet, deux.projet, ...(proxyANous ? [RESEAU] : [])];
	return projets.flatMap((p) => {
		const filtre = ['--filter', `label=com.docker.compose.project=${p}`];
		return [
			...lignes(essayer('docker', ['ps', '--all', '--quiet', ...filtre]).stdout),
			...lignes(essayer('docker', ['volume', 'ls', '--quiet', ...filtre]).stdout)
		];
	});
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
	process.on(signal, () => {
		console.error(`\nInterrompu (${signal}).`);
		if (!process.env.GARDER) nettoyer();
		process.exit(1);
	});
}

let reussi = false;
try {
	await principal();
	reussi = true;
} catch (e) {
	console.error(`\nDeux instances en échec : ${e instanceof Error ? e.message : String(e)}`);
	process.exitCode = 1;
} finally {
	if (reussi || !process.env.GARDER) {
		nettoyer();
		const reste = restes();
		if (reste.length > 0) {
			console.error(`Nettoyage incomplet : ${reste.join(', ')}`);
			process.exitCode = 1;
		}
	}
}
