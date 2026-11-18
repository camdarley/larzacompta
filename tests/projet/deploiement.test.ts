import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const lire = (f: string) => readFileSync(f, 'utf8');

describe('Dockerfile', () => {
	const f = lire('Dockerfile');

	it('part de la bonne image, tourne sans root, et inclut restic vérifié', () => {
		expect(f.match(/^FROM .*$/gm)?.every((l) => l.includes('node:26.13.0-bookworm-slim'))).toBe(
			true
		);
		expect(f).toContain('RESTIC_VERSION=0.19.1');
		expect(f).toContain('sha256sum --check');
		expect(f).toMatch(/^USER node$/m);
		expect(f).toContain('/usr/local/bin/ape');
	});

	it('se réfère à /sante et active la sauvegarde', () => {
		expect(f).toContain('/sante');
		expect(f).toContain('APE_SAUVEGARDE=1');
	});
});

describe('compose.yaml', () => {
	const c = lire('compose.yaml');

	it('n’expose que Caddy, et fait tourner les logs', () => {
		const app = c.slice(c.indexOf('  app:'), c.indexOf('  caddy:'));
		expect(app).not.toMatch(/^\s+ports:/m);
		expect(c.slice(c.indexOf('  caddy:'))).toMatch(/^\s+ports:/m);
		expect(c).toContain('max-size');
		expect(c).toContain('max-file');
		expect(c).toContain('donnees:/data');
	});

	it('n’a ni champ `version` ni réplique', () => {
		expect(c).not.toMatch(/^version:/m);
		expect(c).not.toContain('replicas');
	});
});

describe('Caddyfile', () => {
	it('active HSTS et prend son adresse dans ORIGIN', () => {
		const c = lire('Caddyfile');
		expect(c).toContain('Strict-Transport-Security');
		expect(c).toContain('{$ORIGIN}');
		expect(c).toContain('reverse_proxy app:3000');
	});
});

describe('mode par défaut', () => {
	/** L'installation à une association et le retour arrière en dépendent : pas un octet ne bouge. */
	it('garde `compose.yaml` et `Caddyfile` tels quels', () => {
		const empreinte = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');
		expect(empreinte('compose.yaml')).toBe(
			'f824384d03cc39a5c5958087d1065d35f6ce36e8f7b81c7a28881fdc5969341c'
		);
		expect(empreinte('Caddyfile')).toBe(
			'040c3fd7678ea9a876d9fd570d03eab64085da3201a022ddd12d0f1d3601fb63'
		);
	});
});

describe('mode partagé', () => {
	/** Sans les commentaires : un mot interdit peut y être expliqué. */
	const utile = (f: string) =>
		lire(f)
			.split('\n')
			.filter((l) => !l.trimStart().startsWith('#'))
			.join('\n');

	it('`compose.mutualise.yaml` ne lance que `app`, sans port, sur le réseau du proxy', () => {
		const c = utile('compose.mutualise.yaml');
		expect(c.match(/^ {2}\S+:$/gm)).toEqual(['  app:', '  proxy-compta:', '  donnees:']);
		expect(c).not.toMatch(/^\s+ports:/m);
		expect(c).not.toContain('caddy');
		expect(c).toMatch(/extends:\n\s+file: compose\.yaml\n\s+service: app/);
		expect(c).toMatch(/^networks:\n {2}proxy-compta:\n {4}external: true$/m);
		expect(c).toMatch(/aliases:\n\s+- \$\{COMPOSE_PROJECT_NAME\}\n/);
		expect(c).toContain('image: ${APE_IMAGE:-${COMPOSE_PROJECT_NAME}:local}');
		expect(c).not.toContain('replicas');
	});

	/** Avec un nom par défaut, deux dossiers laissés tels quels formeraient un seul projet. */
	it('refuse de démarrer sans nom de projet : aucun nom, aucun alias par défaut', () => {
		const c = utile('compose.mutualise.yaml');
		expect(c).toMatch(/^name: \$\{COMPOSE_PROJECT_NAME:\?[^}]+\}$/m);
		expect(c).not.toContain(':-ape-compta');
		expect(c).not.toMatch(/COMPOSE_PROJECT_NAME:-/);
	});

	it('`proxy/compose.yaml` est seul à publier 80 et 443', () => {
		const p = utile('proxy/compose.yaml');
		expect(p).toContain('image: caddy:2.11.8-alpine');
		expect(
			p
				.match(/^\s+ports:\n((?: {6}- .*\n)+)/m)?.[1]
				?.trimEnd()
				.split('\n')
		).toEqual(["      - '80:80'", "      - '443:443'", "      - '443:443/udp'"]);
		expect(p).toMatch(/^networks:\n {2}proxy-compta:\n {4}name: proxy-compta$/m);
		expect(p).not.toContain('external');
		expect(p.match(/^\s+ports:/gm)).toHaveLength(1);
		// Sans `Caddyfile`, Docker refuse de démarrer plutôt que de créer un dossier à sa place.
		expect(p).toContain(
			[
				'      - type: bind',
				'        source: ./Caddyfile',
				'        target: /etc/caddy/Caddyfile',
				'        read_only: true',
				'        bind:',
				'          create_host_path: false'
			].join('\n')
		);
		expect(p).not.toContain('./Caddyfile:');
		expect(p).toContain('caddy_certificats:/data');
		expect(p).toContain('max-size');
		expect(p).toContain('max-file');
	});

	it('`proxy/Caddyfile.exemple` porte HSTS et deux blocs, en `exemple.org` seulement', () => {
		const brut = lire('proxy/Caddyfile.exemple');
		const c = utile('proxy/Caddyfile.exemple');
		expect(c).toContain('Strict-Transport-Security "max-age=31536000"');
		expect(c).toContain('-Server');
		expect(c).toContain('encode zstd gzip');
		const blocs = [...c.matchAll(/^(\S+) \{\n\timport commun\n\treverse_proxy (\S+):3000\n\}$/gm)];
		expect(blocs).toHaveLength(2);
		expect(new Set(blocs.map((b) => b[2])).size).toBe(2);
		// Commentaires compris : toute adresse du fichier est un exemple.
		const adresses = brut.match(/[a-z0-9-]+(\.[a-z0-9-]+)+/gi) ?? [];
		expect(adresses.length).toBeGreaterThanOrEqual(3);
		for (const a of adresses) expect(a).toMatch(/(^|\.)exemple\.org$/i);
		// Les trois pièges du modèle sont dits dans le fichier.
		expect(brut).toContain('`ape-compta`');
		expect(brut).toMatch(/^# Jamais `app`/m);
		expect(brut).toContain('Un seul dossier `proxy/`');
		expect(c).not.toMatch(/reverse_proxy app:/);
		expect(brut).toMatch(/^# \tredir https:\/\/\S+\{uri\} temporary$/m);
	});

	/** Le dépôt est public et l'image sert son code : une copie, un réglage local n'y entrent pas. */
	it('de `proxy/`, Git et l’image n’admettent que le modèle et le compose', () => {
		const regles = (f: string) =>
			lire(f)
				.split('\n')
				.filter((l) => l.includes('proxy'))
				.filter((l) => !l.startsWith('#'));
		expect(regles('.gitignore')).toEqual([
			'proxy/*',
			'!proxy/Caddyfile.exemple',
			'!proxy/compose.yaml'
		]);
		expect(regles('.dockerignore')).toEqual(['!proxy/Caddyfile.exemple', '!proxy/compose.yaml']);
		expect(lire('.dockerignore').split('\n')).toContain('!compose.mutualise.yaml');
	});

	it('sert comme le mode par défaut : même Caddy, mêmes en-têtes, même compression', () => {
		const image = (f: string) => /^\s+image: (caddy:\S+)$/m.exec(lire(f))?.[1];
		expect(image('proxy/compose.yaml')).toBeDefined();
		expect(image('proxy/compose.yaml')).toBe(image('compose.yaml'));
		const directives = (f: string) => {
			const c = lire(f);
			return [/^\s*encode .*$/m, /^\s*header \{[^}]*\}/m].map((r) =>
				r.exec(c)?.[0].replace(/\s+/g, ' ').trim()
			);
		};
		const commun = directives('proxy/Caddyfile.exemple');
		expect(commun.every((d) => d !== undefined)).toBe(true);
		expect(commun).toEqual(directives('Caddyfile'));
	});

	it('`.env.example` documente les deux réglages sans les activer', () => {
		const e = lire('.env.example');
		expect(e).toMatch(/^# COMPOSE_FILE=compose\.mutualise\.yaml$/m);
		expect(e).toMatch(/^# COMPOSE_PROJECT_NAME=/m);
		expect(e).toContain('écrit `ape-compta`');
		expect(e).not.toMatch(/^COMPOSE_/m);
	});
});

describe('.env.example', () => {
	it('règle ce que demande la story', () => {
		const e = lire('.env.example');
		for (const cle of [
			'ORIGIN',
			'ADDRESS_HEADER',
			'XFF_DEPTH',
			'BODY_SIZE_LIMIT',
			'TZ',
			'RESTIC_PASSWORD',
			'RESTIC_REPOSITORY',
			'VERIFIER_VERSION'
		]) {
			expect(e).toMatch(new RegExp(`^${cle}=`, 'm'));
		}
	});

	it('n’embarque aucun secret', () => {
		expect(lire('.env.example')).toMatch(/^RESTIC_PASSWORD=$/m);
	});
});

describe('.dockerignore', () => {
	/** L'image sert son propre code : une donnée qui y entre serait téléchargeable. */
	it('est une liste blanche qui écarte les données', () => {
		const lignes = lire('.dockerignore')
			.split('\n')
			.filter((l) => l !== '' && !l.startsWith('#'));
		expect(lignes[0]).toBe('*');
		const admis = lignes.slice(1).join('\n');
		for (const interdit of ['.private', '_bmad', 'data', '.env\n', '*.ofx', '*.xlsx']) {
			expect(admis).not.toContain(`!${interdit}`);
		}
	});
});

describe('CI de version', () => {
	it('ne produit l’image qu’après le cycle complet', () => {
		const v = lire('.github/workflows/version.yml');
		expect(v.slice(v.indexOf('  cycle:'))).toContain('needs: verifier');
		expect(v.slice(v.indexOf('  image:'))).toContain('needs: cycle');
		expect(v).toContain('node tests/cycle/cycle.ts');
		expect(v.slice(v.indexOf('  cycle:'), v.indexOf('  image:'))).toContain(
			'node tests/cycle/deux-instances.ts'
		);
	});
});

describe('télémétrie', () => {
	it('aucune dépendance de mesure d’audience', () => {
		const deps = Object.keys(JSON.parse(lire('package.json')).dependencies).join(' ');
		expect(deps).not.toMatch(/sentry|posthog|analytics|telemetry|datadog/i);
	});
});
