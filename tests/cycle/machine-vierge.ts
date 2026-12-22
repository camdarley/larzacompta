/**
 * Story 6.6 et critère `docker compose pull` de 6.1 : déroule les guides de `docs/`, commande par
 * commande, sur deux machines Linux vierges (`docker:dind`), ports 80 et 443 compris :
 * certificat par ACME (Pebble), dépôt S3 (rclone), dépôt SFTP (OpenSSH), registre d'images.
 * Ce sont les vrais protocoles, pas de vrais fournisseurs : tout reste sur ce poste.
 *
 * Story 13.3 : la machine A passe ensuite derrière le proxy, accueille une seconde association,
 * la change d'adresse, met tout à jour, la restaure, puis revient à une seule association et
 * change d'adresse seule. Ce sont les commandes de « Plusieurs associations sur un serveur » et de
 * « Changer d'adresse », dans leur ordre. `tests/projet/deploiement.test.ts` contrôle seulement
 * que les commandes clés figurent dans les guides et dans ce script. Ce qui n'est pas rejoué ici
 * est listé dans `docs/reprise-du-code.md`.
 *
 * Usage : pnpm test:machine-vierge (GARDER=1 laisse les conteneurs en place après un échec).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const suffixe = process.pid.toString(36);
const reseau = `ape-vierge-${suffixe}`;
const nom = (n: string) => `ape-vierge-${n}-${suffixe}`;
const temporaire = mkdtempSync(join(tmpdir(), 'ape-vierge-'));
const ORIGIN = 'https://compta.exemple.test';
const DOMAINE = 'compta.exemple.test';
const REGISTRE = 'registre.exemple.test:5000';
const MOT_DE_PASSE = 'mot de passe fictif de la machine vierge';
/** La seconde association de la machine A : son dossier, son adresse, puis sa nouvelle adresse. */
const SECONDE = {
	dossier: 'seconde-asso',
	domaine: 'compta.seconde-asso.exemple.test',
	nouveau: 'nouvelle.exemple.test',
	motDePasse: 'mot de passe fictif de la seconde association'
};
const conteneurs = new Set<string>();

/** Le DNS du réseau extérieur n'atteint pas les conteneurs de la machine : leurs adresses, à la main. */
function adresse(c: string) {
	return docker(
		'inspect',
		'--format',
		'{{(index .NetworkSettings.Networks "' + reseau + '").IPAddress}}',
		c
	).trim();
}

function docker(...args: string[]) {
	return execFileSync('docker', args, {
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'pipe'],
		maxBuffer: 2 ** 28
	});
}

function etape(titre: string) {
	console.log(`\n=== ${titre}`);
}

function lancerService(n: string, alias: string, args: string[]) {
	const c = nom(n);
	docker('run', '--detach', '--name', c, '--network', reseau, '--network-alias', alias, ...args);
	conteneurs.add(c);
	return c;
}

/** Exécute un bloc shell sur la machine, sortie affichée, arrêt à la première erreur. */
function sur(machine: string, script: string) {
	const r = spawnSync('docker', ['exec', '-w', '/root', machine, 'sh', '-euc', script], {
		encoding: 'utf8',
		maxBuffer: 2 ** 28
	});
	if (r.status !== 0) {
		throw new Error(`Échec sur ${machine} :\n${script}\n${r.stdout}\n${r.stderr.slice(-4000)}`);
	}
	return r.stdout.trim();
}

async function attendre(machine: string, script: string, quoi: string, essais = 120) {
	let dernier = '';
	for (let i = 0; i < essais; i++) {
		const r = spawnSync('docker', ['exec', '-w', '/root', machine, 'sh', '-c', script], {
			encoding: 'utf8'
		});
		if (r.status === 0) return;
		dernier = `${r.stdout}${r.stderr}`;
		await new Promise((f) => setTimeout(f, 1000));
	}
	throw new Error(`Jamais vu : ${quoi}\n${dernier.slice(-2000)}`);
}

/** Une machine neuve : Linux, Git, Docker et Compose. Rien d'autre. */
async function machineVierge(n: string, autresAdresses: string[] = []) {
	const c = lancerService(n, DOMAINE, [
		...autresAdresses.flatMap((a) => ['--network-alias', a]),
		'--privileged',
		'--env',
		'DOCKER_TLS_CERTDIR=',
		'--volume',
		`${process.cwd()}:/source:ro`,
		'docker:dind',
		`--insecure-registry=${REGISTRE}`
	]);
	await attendre(c, 'docker info', 'Docker démarré sur la machine');
	sur(c, 'apk add --quiet --no-progress git openssl curl openssh-client');
	sur(c, 'git config --global --add safe.directory "*"');
	// Le dépôt publié, vu de la machine : une branche même si ce poste est sur une étiquette, pour
	// que `git pull` marche, et un endroit où publier la version suivante.
	sur(c, 'git clone --quiet /source depot && git -C depot checkout --quiet -B publie');
	return c;
}

/** La seule entorse aux guides : Caddy parle à Pebble plutôt qu'à Let's Encrypt. */
function brancherAcme(machine: string, racineAcme: string) {
	copierAcme(machine, racineAcme, 'ape-compta');
	sur(
		machine,
		`cd ape-compta && cat > compose.override.yaml <<'F'
services:
  caddy:
    volumes:
      - ./Caddyfile.essai:/etc/caddy/Caddyfile:ro
      - ./Caddyfile:/etc/caddy/site:ro
      - ./pebble.pem:/etc/caddy/pebble.pem:ro
    extra_hosts:
      - pebble:${adresse(nom('pebble'))}
  app:
    extra_hosts:
      - s3.exemple.test:${adresse(nom('s3'))}
F`
	);
}

/** Les réglages de Pebble, posés à côté du `Caddyfile` que les guides font écrire. */
function copierAcme(machine: string, racineAcme: string, dossier: string) {
	writeFileSync(
		join(temporaire, 'Caddyfile.essai'),
		`{\n\tacme_ca https://pebble:14000/dir\n\tacme_ca_root /etc/caddy/pebble.pem\n}\nimport /etc/caddy/site\n`
	);
	writeFileSync(join(temporaire, 'pebble.pem'), racineAcme);
	docker('cp', join(temporaire, 'Caddyfile.essai'), `${machine}:/root/${dossier}/Caddyfile.essai`);
	docker('cp', join(temporaire, 'pebble.pem'), `${machine}:/root/${dossier}/pebble.pem`);
}

/** La même entorse pour le Caddy de `proxy/` : son `Caddyfile` reste celui du guide, lu tel quel. */
function brancherAcmeProxy(machine: string, racineAcme: string) {
	copierAcme(machine, racineAcme, 'ape-compta/proxy');
	sur(
		machine,
		`cd ape-compta/proxy && cat > compose.override.yaml <<'F'
services:
  caddy:
    volumes:
      - ./Caddyfile.essai:/etc/caddy/Caddyfile:ro
      - ./Caddyfile:/etc/caddy/site:ro
      - ./pebble.pem:/etc/caddy/pebble.pem:ro
    extra_hosts:
      - pebble:${adresse(nom('pebble'))}
F`
	);
}

/**
 * Derrière le proxy, l'instance n'a plus de `caddy` : il ne reste que l'adresse du dépôt S3 d'essai.
 * Ce fichier tient la place du `compose.override.yaml` de la clé SFTP, que le guide fait citer
 * dans COMPOSE_FILE.
 */
function brancherS3(machine: string, dossier: string) {
	sur(
		machine,
		`cd ${dossier} && cat > compose.override.yaml <<'F'
services:
  app:
    extra_hosts:
      - s3.exemple.test:${adresse(nom('s3'))}
F`
	);
}

function remplirEnv(
	machine: string,
	reglages: string,
	dossier = 'ape-compta',
	origine = ORIGIN,
	motDePasse = MOT_DE_PASSE
) {
	sur(
		machine,
		`cd ${dossier}
cp .env.example .env
sed -i "s|^ORIGIN=.*|ORIGIN=${origine}|" .env
sed -i "s|^RESTIC_PASSWORD=.*|RESTIC_PASSWORD=${motDePasse}|" .env
sed -i "/^RESTIC_REPOSITORY=/d" .env
cat >> .env <<'F'
${reglages}
F`
	);
}

const depotS3 = (seau: string) => `RESTIC_REPOSITORY=s3:http://s3.exemple.test:9000/${seau}
AWS_ACCESS_KEY_ID=identifiant-fictif
AWS_SECRET_ACCESS_KEY=secret-fictif-de-la-machine-vierge`;
const S3 = depotS3('ape');

function exiger(condition: boolean, message: string) {
	if (!condition) throw new Error(message);
}

const COMPTER = `const b=new (require('/app/node_modules/better-sqlite3'))('/data/base.sqlite',{readonly:true});
console.log(b.prepare('SELECT count(*) FROM schema_migrations').pluck().get(), b.prepare('SELECT count(*) FROM acces').pluck().get())`;

/** « migrations Accès », lus dans la base du dossier. */
const etatBase = (machine: string, dossier: string) =>
	sur(machine, `cd ${dossier} && docker compose exec -T app node -e "${COMPTER}"`);

/** Le certificat réellement servi pour cette adresse. */
const certificat = (machine: string, domaine: string) =>
	sur(
		machine,
		`echo | openssl s_client -connect ${domaine}:443 -servername ${domaine} 2>/dev/null | openssl x509 -noout -fingerprint -sha256 -issuer`
	);

const sante = (domaine: string) =>
	`curl --silent --fail --max-time 10 --cacert racine.pem https://${domaine}/sante`;

async function attendreSaine(machine: string, dossier: string, quoi: string, essais = 120) {
	// L'état exact : « unhealthy » contient aussi « healthy ».
	await attendre(
		machine,
		`cd ${dossier} && docker compose ps app --format '{{.Health}}' | grep -qx healthy`,
		quoi,
		essais
	);
}

/** `ape verifier` dans le dossier : la réponse attendue par `docs/mise-a-jour.md`. */
function verifier(machine: string, dossier: string) {
	const reponse = sur(machine, `cd ${dossier} && docker compose exec -T app ape verifier`);
	console.log(`${dossier} : ${reponse}`);
	exiger(reponse.includes('Tout est juste'), `ape verifier dans ${dossier} : ${reponse}`);
}

async function principal() {
	docker('network', 'create', reseau);

	etape('Services du monde extérieur : ACME, S3, registre');
	const pebbleConfig = {
		pebble: {
			listenAddress: '0.0.0.0:14000',
			managementListenAddress: '0.0.0.0:15000',
			certificate: 'test/certs/localhost/cert.pem',
			privateKey: 'test/certs/localhost/key.pem',
			httpPort: 80,
			tlsPort: 443,
			ocspResponderURL: '',
			externalAccountBindingRequired: false
		}
	};
	writeFileSync(join(temporaire, 'pebble.json'), JSON.stringify(pebbleConfig));
	const pebble = nom('pebble');
	docker(
		'create',
		'--name',
		pebble,
		'--network',
		reseau,
		'--network-alias',
		'pebble',
		'--env',
		'PEBBLE_VA_NOSLEEP=1',
		'--env',
		'PEBBLE_WFE_NONCEREJECT=0',
		'ghcr.io/letsencrypt/pebble:latest',
		'-config',
		'/pebble.json'
	);
	conteneurs.add(pebble);
	docker('cp', join(temporaire, 'pebble.json'), `${pebble}:/pebble.json`);
	docker('start', pebble);
	lancerService('s3', 's3.exemple.test', [
		'rclone/rclone:latest',
		'serve',
		's3',
		'--addr',
		':9000',
		'--auth-key',
		'identifiant-fictif,secret-fictif-de-la-machine-vierge',
		'/tmp'
	]);
	// Le guide le demande : le seau existe avant le premier démarrage.
	docker('exec', nom('s3'), 'mkdir', '/tmp/ape');
	// Celui de la seconde association aussi, dès maintenant : rclone garde en mémoire la liste des
	// seaux, et un seau créé plus tard resterait introuvable plusieurs minutes.
	docker('exec', nom('s3'), 'mkdir', '/tmp/seconde');
	lancerService('registre', 'registre.exemple.test', ['registry:2']);

	etape('Machine A : installation (docs/installation.md)');
	const a = await machineVierge('a', [SECONDE.domaine, SECONDE.nouveau]);
	sur(a, 'git clone --quiet depot ape-compta');
	remplirEnv(a, S3);
	// Client sur la machine : la chaîne de Pebble tient lieu d'autorité reconnue.
	const racineTls = docker(
		'exec',
		a,
		'sh',
		'-c',
		'curl --silent --insecure https://pebble:15000/roots/0'
	);
	const racineApi = await certificatApiPebble(pebble);
	brancherAcme(a, racineApi);
	sur(a, 'cd ape-compta && docker compose up -d --build 2>&1 | tail -3');
	await attendre(a, 'cd ape-compta && docker compose ps app | grep -q healthy', 'app healthy', 300);
	console.log(
		sur(a, 'cd ape-compta && docker compose ps --format "{{.Service}} {{.State}} {{.Ports}}"')
	);

	etape('HTTPS par ACME et HSTS');
	writeFileSync(join(temporaire, 'racine.pem'), racineTls);
	docker('cp', join(temporaire, 'racine.pem'), `${a}:/root/racine.pem`);
	await attendre(
		a,
		`curl --silent --fail --cacert racine.pem ${ORIGIN}/sante`,
		'certificat ACME',
		120
	);
	console.log(
		sur(a, `curl --silent --head --cacert racine.pem ${ORIGIN}/sante | grep -i strict-transport`)
	);
	console.log(
		sur(
			a,
			`curl --silent --cacert racine.pem -o /dev/null -w '%{http_code}' http://${DOMAINE}/sante`
		)
	);
	console.log(
		sur(
			a,
			`echo | openssl s_client -connect ${DOMAINE}:443 -servername ${DOMAINE} 2>/dev/null | openssl x509 -noout -issuer`
		)
	);

	etape('Premier Accès, par le lien écrit dans les logs');
	const lien = sur(
		a,
		`cd ape-compta && docker compose logs app | grep lien_initial | tail -1 | sed 's/.*"lien":"//; s/".*//'`
	);
	if (!lien.startsWith(`${ORIGIN}/invitation/`)) throw new Error(`Lien inattendu : ${lien}`);
	const accepter = sur(
		a,
		`curl --silent --cacert racine.pem -c session -o /dev/null -w '%{http_code} %{redirect_url}' \
--header 'Origin: ${ORIGIN}' --header 'Accept: text/html' \
--data-urlencode 'identifiant=tresorerie' --data-urlencode 'nomAffiche=Trésorerie fictive' \
--data-urlencode 'motDePasse=${MOT_DE_PASSE}' '${lien}'`
	);
	console.log(accepter);
	if (!accepter.startsWith('303')) throw new Error(`Premier Accès refusé : ${accepter}`);
	console.log(sur(a, 'cd ape-compta && docker compose exec -T app ape verifier'));
	// Toutes les migrations du dépôt sont passées : la suite compte à partir de là.
	const migrations = sur(a, 'ls ape-compta/migrations/*.sql | wc -l');
	exiger(
		etatBase(a, 'ape-compta') === `${migrations} 1`,
		`Migrations du dépôt : ${migrations}. Dans la base : ${etatBase(a, 'ape-compta')}`
	);

	etape('Sauvegarde vers S3');
	await attendre(
		a,
		'cd ape-compta && docker compose exec -T app ape sauvegarder',
		'une sauvegarde réussie après celle du démarrage',
		60
	);
	console.log(
		sur(a, 'cd ape-compta && docker compose exec -T app restic snapshots --compact 2>&1 | tail -3')
	);

	await plusieursAssociations(a, racineApi);

	etape('Mise à jour : docker compose pull && docker compose up -d (docs/mise-a-jour.md)');
	// La version suivante ajoute une migration à celles du dépôt, publiée en image et en sources.
	const attendu = `${Number(migrations) + 1} 1`;
	sur(
		a,
		`cd depot
cat > migrations/0099_essai_montee.sql <<'F'
CREATE TABLE essai_montee (id INTEGER PRIMARY KEY);
F
git add migrations
git -c user.name=essai -c user.email=essai@exemple.test commit --quiet -m 'Version suivante'
docker build --quiet --tag ${REGISTRE}/ape-compta:suivante . >/dev/null
docker push --quiet ${REGISTRE}/ape-compta:suivante >/dev/null
docker image rm ${REGISTRE}/ape-compta:suivante >/dev/null`
	);
	sur(a, `cd ape-compta && echo 'APE_IMAGE=${REGISTRE}/ape-compta:suivante' >> .env`);
	sur(
		a,
		'cd ape-compta && docker compose pull 2>&1 | tail -1 && docker compose up -d 2>&1 | tail -1'
	);
	await attendre(
		a,
		'cd ape-compta && docker compose ps app | grep -q healthy',
		'app healthy après mise à jour',
		120
	);
	const etat = etatBase(a, 'ape-compta');
	console.log(`Migrations, Accès : ${etat}`);
	if (etat !== attendu) throw new Error(`Migration ou données perdues : ${etat}`);
	console.log(sur(a, 'cd ape-compta && docker compose exec -T app ape verifier'));
	const session = sur(
		a,
		`curl --silent --cacert racine.pem -b session -o /dev/null -w '%{http_code}' ${ORIGIN}/bienvenue`
	);
	if (session !== '200') throw new Error(`Session perdue après mise à jour : ${session}`);
	await attendre(
		a,
		'cd ape-compta && docker compose exec -T app ape sauvegarder',
		'une sauvegarde réussie après la mise à jour',
		60
	);

	etape('Mise à jour de l’autre dossier, depuis les sources, puis du proxy (docs/mise-a-jour.md)');
	exiger(
		etatBase(a, SECONDE.dossier) === `${migrations} 1`,
		`La seconde association n’est pas à la version de départ : ${etatBase(a, SECONDE.dossier)}`
	);
	sur(a, `cd ${SECONDE.dossier} && git pull && docker compose up -d --build`);
	await attendreSaine(a, SECONDE.dossier, 'seconde association healthy après mise à jour');
	exiger(
		etatBase(a, SECONDE.dossier) === attendu,
		`La mise à jour depuis les sources n’a pas passé la migration : ${etatBase(a, SECONDE.dossier)}`
	);
	// Le `git pull` est réel, mais la version de Caddy n'a pas changé : le proxy n'est pas recréé,
	// et sa mise à jour reste sans preuve ici.
	sur(a, 'cd ape-compta && git pull && cd proxy && docker compose up -d');
	for (const dossier of ['ape-compta', SECONDE.dossier]) {
		await attendreSaine(a, dossier, `${dossier} healthy après la mise à jour du proxy`);
		verifier(a, dossier);
	}
	for (const domaine of [DOMAINE, SECONDE.nouveau]) {
		await attendre(a, sante(domaine), `${domaine} après la mise à jour`, 60);
	}

	etape(
		'Restaurer derrière le proxy (docs/restauration.md) : la seconde association, volume perdu'
	);
	await attendre(
		a,
		`cd ${SECONDE.dossier} && docker compose exec -T app ape sauvegarder`,
		'une sauvegarde réussie de la seconde association après sa mise à jour',
		60
	);
	sur(a, `cd ${SECONDE.dossier} && docker compose down --volumes`);
	console.log(sur(a, `cd ${SECONDE.dossier} && docker compose run --rm app ape restaurer`));
	sur(a, `cd ${SECONDE.dossier} && docker compose up -d`);
	await attendreSaine(a, SECONDE.dossier, 'seconde association restaurée');
	exiger(
		etatBase(a, SECONDE.dossier) === attendu,
		`L’Accès de la seconde association n’est pas revenu : ${etatBase(a, SECONDE.dossier)}`
	);
	verifier(a, SECONDE.dossier);
	for (const domaine of [DOMAINE, SECONDE.nouveau]) {
		await attendre(a, sante(domaine), `${domaine} après la restauration`, 60);
	}

	await retourAUneAssociation(a, racineApi, attendu);

	etape('Machine B : restauration depuis S3 (docs/restauration.md)');
	docker('rm', '--force', '--volumes', a);
	conteneurs.delete(a);
	const b = await machineVierge('b');
	sur(b, 'git clone --quiet depot ape-compta');
	remplirEnv(b, `${S3}\nAPE_IMAGE=${REGISTRE}/ape-compta:suivante`);
	brancherAcme(b, racineApi);
	console.log(sur(b, 'cd ape-compta && docker compose run --rm app ape restaurer 2>&1 | tail -3'));
	sur(b, 'cd ape-compta && docker compose up -d 2>&1 | tail -3');
	await attendre(
		b,
		'cd ape-compta && docker compose ps app | grep -q healthy',
		'app restaurée',
		120
	);
	docker('cp', join(temporaire, 'racine.pem'), `${b}:/root/racine.pem`);
	await attendre(
		b,
		`curl --silent --fail --cacert racine.pem ${ORIGIN}/sante`,
		'HTTPS restauré',
		120
	);
	const connexion = sur(
		b,
		`curl --silent --cacert racine.pem -o /dev/null -w '%{http_code}' \
--header 'Origin: ${ORIGIN}' --header 'Accept: text/html' \
--data-urlencode 'identifiant=tresorerie' --data-urlencode 'motDePasse=${MOT_DE_PASSE}' ${ORIGIN}/connexion`
	);
	console.log(`Connexion après restauration : ${connexion}`);
	if (connexion !== '303') throw new Error(`Connexion refusée : ${connexion}`);

	etape('Dépôt SFTP (docs/installation.md, étape 3)');
	sur(
		b,
		'cd ape-compta && mkdir cle-sftp && ssh-keygen -q -t ed25519 -N "" -f cle-sftp/id_ed25519'
	);
	const publique = sur(b, 'cat ape-compta/cle-sftp/id_ed25519.pub');
	const sftp = lancerService('sftp', 'sftp.exemple.test', [
		'--env',
		'USER_NAME=ape',
		'--env',
		`PUBLIC_KEY=${publique}`,
		'--env',
		'PUID=1000',
		'--env',
		'PGID=1000',
		'linuxserver/openssh-server:latest'
	]);
	await attendre(
		sftp,
		'test -d /config/.ssh && ss -ltn 2>/dev/null | grep -q 2222 || nc -z 127.0.0.1 2222',
		'sftp prêt',
		60
	);
	docker('exec', sftp, 'sh', '-c', 'mkdir -p /config/depot && chown 1000:1000 /config/depot');
	sur(
		b,
		`cd ape-compta
sed -i "/^RESTIC_REPOSITORY=/d" .env
echo 'RESTIC_REPOSITORY=sftp://ape@sftp.exemple.test:2222//config/depot' >> .env
ssh-keyscan -p 2222 sftp.exemple.test 2>/dev/null > cle-sftp/known_hosts
chown -R 1000:1000 cle-sftp
cat >> compose.override.yaml <<'F'
    volumes:
      - ./cle-sftp:/home/node/.ssh:ro
F
sed -i 's|      - s3.exemple.test:.*|&\\n      - sftp.exemple.test:${adresse(sftp)}|' compose.override.yaml
docker compose up -d 2>&1 | tail -2`
	);
	await attendre(
		b,
		'cd ape-compta && docker compose ps app | grep -q healthy',
		'app après SFTP',
		120
	);
	await attendre(
		b,
		'cd ape-compta && docker compose exec -T app ape sauvegarder',
		'une sauvegarde réussie vers SFTP',
		60
	);
	console.log(
		sur(b, 'cd ape-compta && docker compose exec -T app restic snapshots --compact 2>&1 | tail -4')
	);
	console.log('\nGuides déroulés de bout en bout.');
}

/**
 * `docs/installation.md`, « Plusieurs associations sur un serveur » puis « Changer d'adresse »,
 * sur la machine installée seule : ports 80 et 443, certificats émis pour le proxy.
 */
async function plusieursAssociations(a: string, racineApi: string) {
	etape('Passer derrière le proxy 1/5 : dossier à jour, fichiers de la bascule présents');
	sur(a, 'cd ape-compta && git pull && ls compose.mutualise.yaml proxy/Caddyfile.exemple');

	etape('Passer derrière le proxy 2/5 : arrêter le Caddy de l’instance');
	const certificatAvant = certificat(a, DOMAINE);
	const volumeAvant = volumeDonnees(a, 'ape-compta');
	sur(a, 'cd ape-compta && docker compose stop caddy');

	etape('Passer derrière le proxy 3/5 : un bloc dans proxy/Caddyfile, lancer le proxy');
	sur(
		a,
		`cd ape-compta/proxy
cp Caddyfile.exemple Caddyfile
# Ce que le guide fait faire à la main : un bloc par association installée, son adresse, son nom.
sed -i 's|^compta\\.exemple\\.org {|${DOMAINE} {|; s|reverse_proxy premiere-asso:3000|reverse_proxy ape-compta:3000|; /^compta\\.seconde-asso\\.exemple\\.org {/,/^}/d' Caddyfile
grep -q '^${DOMAINE} {' Caddyfile
grep -q 'reverse_proxy ape-compta:3000' Caddyfile
test "$(grep -c reverse_proxy Caddyfile)" = 1`
	);
	brancherAcmeProxy(a, racineApi);
	sur(a, 'cd ape-compta/proxy && docker compose up -d');

	etape('Passer derrière le proxy 4/5 : deux réglages dans .env, relancer l’instance');
	brancherS3(a, 'ape-compta');
	sur(
		a,
		`cd ape-compta
cat >> .env <<'F'
COMPOSE_FILE=compose.mutualise.yaml:compose.override.yaml
COMPOSE_PROJECT_NAME=ape-compta
F
docker compose up -d --build --remove-orphans
docker compose ps`
	);
	await attendreSaine(a, 'ape-compta', 'app healthy derrière le proxy', 300);
	const services = sur(a, 'cd ape-compta && docker compose ps --all --format "{{.Service}}"');
	exiger(services === 'app', `Derrière le proxy, le dossier ne lance que app : ${services}`);
	await attendre(a, sante(DOMAINE), 'la même adresse, servie par le proxy', 120);
	const certificatApres = certificat(a, DOMAINE);
	console.log(`Avant : ${certificatAvant}\nAprès : ${certificatApres}`);
	exiger(
		certificatApres !== certificatAvant && /pebble/i.test(certificatApres),
		'Le proxy ne sert pas un certificat qu’il a lui-même obtenu.'
	);
	console.log(
		sur(a, `curl --silent --head --cacert racine.pem ${ORIGIN}/sante | grep -i strict-transport`)
	);
	exiger(
		volumeDonnees(a, 'ape-compta') === volumeAvant,
		`Le volume a changé : ${volumeDonnees(a, 'ape-compta')}`
	);
	exiger(etatBase(a, 'ape-compta').endsWith(' 1'), 'L’Accès n’a pas suivi la bascule.');
	const session = sur(
		a,
		`curl --silent --cacert racine.pem -b session -o /dev/null -w '%{http_code}' ${ORIGIN}/bienvenue`
	);
	exiger(session === '200', `Session perdue à la bascule : ${session}`);
	const publies = sur(a, 'docker ps --format "{{.Names}} {{.Ports}}"');
	console.log(publies);
	exiger(
		publies.split('\n').every((l) => l.includes('->') === l.startsWith('proxy-compta-caddy')),
		'Un autre conteneur que le Caddy du proxy publie un port.'
	);
	verifier(a, 'ape-compta');
	await attendre(
		a,
		'cd ape-compta && docker compose exec -T app ape sauvegarder',
		'une sauvegarde réussie derrière le proxy',
		60
	);

	etape('Passer derrière le proxy 5/5 : supprimer les anciens volumes de Caddy');
	sur(a, 'docker volume rm ape-compta_caddy_certificats ape-compta_caddy_reglages');
	await attendre(a, sante(DOMAINE), 'l’adresse après la suppression des anciens volumes', 30);

	etape('Ajouter une association : son dossier, son .env, son dépôt');
	sur(a, `git clone --quiet depot ${SECONDE.dossier}`);
	remplirEnv(
		a,
		`${depotS3('seconde')}
COMPOSE_FILE=compose.mutualise.yaml:compose.override.yaml
COMPOSE_PROJECT_NAME=seconde-asso`,
		SECONDE.dossier,
		`https://${SECONDE.domaine}`,
		SECONDE.motDePasse
	);
	brancherS3(a, SECONDE.dossier);
	sur(a, `cd ${SECONDE.dossier} && docker compose up -d --build`);
	await attendreSaine(a, SECONDE.dossier, 'seconde association healthy', 300);

	etape('Ajouter une association : son bloc dans proxy/Caddyfile, puis redémarrer le proxy');
	sur(
		a,
		`cd ape-compta/proxy
cat >> Caddyfile <<'F'

${SECONDE.domaine} {
	import commun
	reverse_proxy seconde-asso:3000
}
F`
	);
	// Oubli du redémarrage : le bloc écrit ne sert rien tant que le proxy n'a pas redémarré.
	sur(a, `if ${sante(SECONDE.domaine)}; then echo 'servie sans redémarrage'; exit 1; fi`);
	sur(a, 'cd ape-compta/proxy && docker compose restart caddy');
	await attendre(a, sante(SECONDE.domaine), 'la seconde adresse en HTTPS', 120);
	await attendre(a, sante(DOMAINE), 'la première adresse après le redémarrage du proxy', 60);
	console.log(certificat(a, SECONDE.domaine));

	etape('Ajouter une association : son premier Accès, sa sauvegarde');
	const origine = `https://${SECONDE.domaine}`;
	const lien = sur(
		a,
		`cd ${SECONDE.dossier} && docker compose logs app | grep lien_initial | tail -1 | sed 's/.*"lien":"//; s/".*//'`
	);
	exiger(lien.startsWith(`${origine}/invitation/`), `Lien inattendu : ${lien}`);
	const accepter = sur(
		a,
		`curl --silent --cacert racine.pem -o /dev/null -w '%{http_code}' \
--header 'Origin: ${origine}' --header 'Accept: text/html' \
--data-urlencode 'identifiant=tresorerie' --data-urlencode 'nomAffiche=Trésorerie fictive' \
--data-urlencode 'motDePasse=${SECONDE.motDePasse}' '${lien}'`
	);
	exiger(accepter === '303', `Premier Accès de la seconde association refusé : ${accepter}`);
	exiger(
		etatBase(a, 'ape-compta').endsWith(' 1') && etatBase(a, SECONDE.dossier).endsWith(' 1'),
		'Chaque association doit avoir son seul Accès.'
	);
	verifier(a, SECONDE.dossier);
	await attendre(
		a,
		`cd ${SECONDE.dossier} && docker compose exec -T app ape sauvegarder`,
		'une sauvegarde réussie de la seconde association',
		60
	);
	const depots = ['ape-compta', SECONDE.dossier].map((dossier) => {
		const config = sur(a, `cd ${dossier} && docker compose exec -T app restic cat config`);
		return (JSON.parse(config) as { id: string }).id;
	});
	console.log(`Dépôts : ${depots.join(', ')}`);
	exiger(depots[0] !== depots[1], 'Les deux associations sauvegardent dans le même dépôt.');
	exiger(
		docker('exec', nom('s3'), 'ls', '/tmp/seconde').includes('config'),
		'Le seau de la seconde association est vide.'
	);

	etape('Changer d’adresse : ORIGIN, bloc du proxy, redirection de l’ancienne');
	const nouvelle = `https://${SECONDE.nouveau}`;
	sur(
		a,
		`cd ${SECONDE.dossier}
sed -i "s|^ORIGIN=.*|ORIGIN=${nouvelle}|" .env
docker compose up -d`
	);
	await attendreSaine(a, SECONDE.dossier, 'seconde association healthy à sa nouvelle adresse');
	sur(
		a,
		`cd ape-compta/proxy
sed -i 's|^${SECONDE.domaine} {|${SECONDE.nouveau} {|' Caddyfile
cat >> Caddyfile <<'F'

${SECONDE.domaine} {
	import commun
	redir https://${SECONDE.nouveau}{uri} temporary
}
F
docker compose restart caddy`
	);
	await attendre(a, sante(SECONDE.nouveau), 'la nouvelle adresse en HTTPS', 120);
	const redirection = `curl --silent --max-time 10 --cacert racine.pem -o /dev/null -w '%{http_code} %{redirect_url}' '${origine}/connexion?depuis=ancienne'`;
	await attendre(a, `${redirection} | grep -q '^302 '`, 'l’ancienne adresse redirige', 120);
	const redirigee = sur(a, redirection);
	console.log(`Ancienne adresse : ${redirigee}`);
	exiger(
		redirigee === `302 ${nouvelle}/connexion?depuis=ancienne`,
		`Redirection inattendue : ${redirigee}`
	);
	const connexion = sur(
		a,
		`curl --silent --cacert racine.pem -o /dev/null -w '%{http_code}' \
--header 'Origin: ${nouvelle}' --header 'Accept: text/html' \
--data-urlencode 'identifiant=tresorerie' --data-urlencode 'motDePasse=${SECONDE.motDePasse}' ${nouvelle}/connexion`
	);
	console.log(`Connexion à la nouvelle adresse : ${connexion}`);
	exiger(connexion === '303', `Formulaire refusé à la nouvelle adresse : ${connexion}`);
	await attendre(a, sante(DOMAINE), 'la première association, inchangée', 60);
}

/** `docs/installation.md`, « Revenir à une seule association » : l'installation d'origine reprend. */
async function retourAUneAssociation(a: string, racineApi: string, attendu: string) {
	etape(
		'Revenir à une seule association : arrêter l’autre instance, le proxy, retirer les réglages'
	);
	sur(a, `cd ${SECONDE.dossier} && docker compose down`);
	sur(a, 'cd ape-compta/proxy && docker compose stop caddy');
	sur(a, `cd ape-compta && sed -i '/^COMPOSE_FILE=/d; /^COMPOSE_PROJECT_NAME=/d' .env`);
	brancherAcme(a, racineApi);
	sur(a, 'cd ape-compta && docker compose up -d');
	await attendreSaine(a, 'ape-compta', 'app healthy, de retour seule');
	const services = sur(
		a,
		'cd ape-compta && docker compose ps --format "{{.Service}}" | sort | tr "\\n" " "'
	);
	exiger(services.trim() === 'app caddy', `Le retour relance app et caddy : ${services}`);
	await attendre(a, sante(DOMAINE), 'l’adresse servie par le Caddy de l’instance', 120);
	exiger(etatBase(a, 'ape-compta') === attendu, 'Le retour arrière a touché aux données.');
	verifier(a, 'ape-compta');

	etape('Changer d’adresse, seule sur le serveur : ORIGIN, puis docker compose up -d');
	const nouvelle = `https://${SECONDE.nouveau}`;
	sur(
		a,
		`cd ape-compta
sed -i "s|^ORIGIN=.*|ORIGIN=${nouvelle}|" .env
docker compose up -d`
	);
	await attendreSaine(a, 'ape-compta', 'app healthy à sa nouvelle adresse');
	await attendre(
		a,
		sante(SECONDE.nouveau),
		'la nouvelle adresse, certificat du Caddy de l’instance'
	);
	const connexion = sur(
		a,
		`curl --silent --cacert racine.pem -o /dev/null -w '%{http_code}' \\
--header 'Origin: ${nouvelle}' --header 'Accept: text/html' \\
--data-urlencode 'identifiant=tresorerie' --data-urlencode 'motDePasse=${MOT_DE_PASSE}' ${nouvelle}/connexion`
	);
	exiger(connexion === '303', `Formulaire refusé à la nouvelle adresse : ${connexion}`);
	// Sans proxy, pas de redirection : l'ancienne adresse ne répond plus.
	sur(a, `if ${sante(DOMAINE)}; then echo 'ancienne adresse encore servie'; exit 1; fi`);
	await attendre(
		a,
		'cd ape-compta && docker compose exec -T app ape sauvegarder',
		'une sauvegarde réussie après le retour à une association',
		60
	);
}

function volumeDonnees(machine: string, dossier: string) {
	return sur(
		machine,
		`cd ${dossier} && docker inspect --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' "$(docker compose ps --quiet app)"`
	);
}

/** La racine qui signe l'adresse ACME de Pebble, lue dans l'image : Caddy doit s'y fier. */
async function certificatApiPebble(pebble: string) {
	const copie = join(temporaire, 'minica.pem');
	docker('cp', `${pebble}:/test/certs/pebble.minica.pem`, copie);
	return (await import('node:fs')).readFileSync(copie, 'utf8');
}

function nettoyer() {
	for (const c of conteneurs) spawnSync('docker', ['rm', '--force', '--volumes', c]);
	spawnSync('docker', ['network', 'rm', reseau]);
	rmSync(temporaire, { recursive: true, force: true });
}

let reussi = false;
try {
	await principal();
	reussi = true;
} catch (e) {
	console.error(`\nÉchec : ${e instanceof Error ? e.message : String(e)}`);
	process.exitCode = 1;
} finally {
	if (reussi || !process.env.GARDER) nettoyer();
}
