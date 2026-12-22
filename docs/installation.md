# Installer l'outil

Ce guide s'adresse à une personne capable d'administrer un serveur Linux. Une installation sert une seule association. Comptez une heure.

Pour loger plusieurs associations sur un même serveur, installez d'abord la première avec ce guide, puis suivez « Plusieurs associations sur un serveur », plus bas.

## Ce qu'il vous faut

- Un serveur Linux avec 1 Go de mémoire, 1 vCPU, 10 Go de disque, Git, et Docker avec son extension Compose.
- Un nom de domaine, ou un sous-domaine, qui pointe vers ce serveur.
- Les ports 80 et 443 ouverts et libres. Caddy s'en sert pour obtenir et servir le certificat HTTPS.
- Un dépôt de sauvegarde **hors de ce serveur** : un espace compatible S3 chez un autre hébergeur, ou un serveur SFTP. Le choix vous revient.

## 1. Récupérer le projet

```sh
git clone <adresse-du-depot> ape-compta
cd ape-compta
cp .env.example .env
```

## 2. Remplir `.env`

Trois réglages sont à faire, le reste a déjà la bonne valeur.

- `ORIGIN` : l'adresse publique, par exemple `https://compta.exemple.org`, sans chemin ni barre finale.
- `RESTIC_PASSWORD` : le mot de passe qui chiffre les sauvegardes. Générez-le :

```sh
openssl rand -base64 32
```

- `RESTIC_REPOSITORY` et ses identifiants : l'étape suivante.

## 3. Configurer la copie hors du serveur

Cette étape est obligatoire. Sans elle, une panne du serveur emporte aussi les sauvegardes, et l'outil le rappelle en permanence par un bandeau « copie hors du VPS à configurer ».

Pour un espace compatible S3, créez d'abord le seau chez l'hébergeur : tant qu'il n'existe pas, la sauvegarde insiste de longues minutes avant d'échouer. Ajoutez ensuite à `.env` :

```sh
RESTIC_REPOSITORY=s3:https://s3.exemple.org/nom-du-seau
AWS_ACCESS_KEY_ID=identifiant-fourni-par-l-hebergeur
AWS_SECRET_ACCESS_KEY=secret-fourni-par-l-hebergeur
```

Pour un serveur SFTP, indiquez `RESTIC_REPOSITORY=sftp:ape@sauvegarde.exemple.org:/depot`, ou `sftp://ape@sauvegarde.exemple.org:2222//depot` si son port n'est pas le 22. Préparez ensuite une clé pour l'application, sans mot de passe, et autorisez sa partie publique (`id_ed25519.pub`) sur le serveur SFTP :

```sh
mkdir cle-sftp
ssh-keygen -t ed25519 -N "" -f cle-sftp/id_ed25519
ssh-keyscan sauvegarde.exemple.org > cle-sftp/known_hosts
chown -R 1000:1000 cle-sftp
```

Ajoutez `-p 2222` à `ssh-keyscan` pour un port différent. Le `chown` compte : l'application tourne sous l'utilisateur 1000 et doit pouvoir lire sa clé. Donnez-lui ce dossier dans un fichier `compose.override.yaml` :

```yaml
services:
  app:
    volumes:
      - ./cle-sftp:/home/node/.ssh:ro
```

Tout dépôt reconnu par restic convient. La liste est dans la documentation de restic.

## 4. Mettre `RESTIC_PASSWORD` à l'abri

Cette étape est obligatoire elle aussi. Copiez `RESTIC_PASSWORD` **hors du serveur**, dans un gestionnaire de mots de passe de l'association par exemple. Sans lui, personne ne peut relire aucune sauvegarde, et il fait partie de la transmission (voir `docs/transmission.md`).

## 5. Démarrer

```sh
docker compose up -d --build
docker compose ps
```

`app` et `caddy` passent à l'état `running`, et `app` indique `healthy`. La première construction prend quelques minutes.

## 6. Créer le premier Accès

Le lien de création du premier Accès s'écrit dans les logs :

```sh
docker compose logs app | grep lien_initial
```

S'il est perdu ou expiré, redemandez-en un :

```sh
docker compose exec app ape lien-initial
```

Ouvrez ce lien, choisissez un identifiant et un mot de passe, puis laissez-vous guider par l'assistant de démarrage. Avant ce premier Accès, `ape verifier` signale `[A1]` : c'est normal.

## 7. Vérifier la sauvegarde

Une sauvegarde part au démarrage, puis chaque nuit après 3 h. Dans l'outil, ouvrez Réglages, Sauvegardes : la dernière réussite s'affiche, et la copie hors du VPS indique « Configurée ». Pour en lancer une à la main :

```sh
docker compose exec app ape sauvegarder
```

Si la commande répond « Une sauvegarde tourne déjà », c'est celle du démarrage : attendez qu'elle finisse.

Faites ensuite un essai de restauration sur une autre machine : c'est la seule preuve qu'elle marche. Voir `docs/restauration.md`.

## Pour un essai sur votre poste

Sans Docker ni Caddy, avec Node 26.13 et pnpm :

```sh
pnpm install
pnpm local
```

Ouvrez le lien affiché, sur `http://localhost:4173`. Les données vont dans `data/`, et l'outil n'est joignable que depuis ce poste. Ne lancez pas `node build/index.js` seul : sans proxy devant lui, il refuse chaque formulaire.

Avec Docker : Avec `ORIGIN=https://localhost`, Caddy crée un certificat local : le navigateur l'annonce comme non reconnu, ce qui est normal pour un essai.

## Ce qui tourne

| Service | Rôle                                                                            |
| ------- | ------------------------------------------------------------------------------- |
| `app`   | Application et sauvegarde. Non exposé. Ses données sont dans le volume `/data`. |
| `caddy` | Seul service exposé. Gère HTTPS et HSTS.                                        |

Le volume `/data` contient `base.sqlite`, `fichiers/` pour les Pièces et les relevés, `sauvegardes/`, et `avant-migration/`. Les logs sont en JSON sur la sortie standard, avec une rotation à 3 fichiers de 10 Mo. Aucune télémétrie n'est émise.

## Réglages avancés

| Variable             | Rôle                                                                                                 |
| -------------------- | ---------------------------------------------------------------------------------------------------- |
| `VERIFIER_VERSION=0` | Désactive la lecture quotidienne de la dernière version publiée. Elle ne transmet aucun identifiant. |
| `BODY_SIZE_LIMIT`    | Taille maximale d'une requête. Une Pièce pèse 20 Mo au plus.                                         |
| `XFF_DEPTH`          | Nombre de proxys devant l'application. Reste à 1 avec Caddy.                                         |
| `APE_IMAGE`          | Image à utiliser plutôt que de la construire ici.                                                    |

## Plusieurs associations sur un serveur

Un serveur peut accueillir plusieurs associations. Chacune garde son dossier, son `.env`, ses données, ses Accès, son `RESTIC_PASSWORD` et son dépôt de sauvegarde : rien ne passe de l'une à l'autre. Un seul Caddy, celui du dossier `proxy/`, sert toutes les adresses. Comptez 1 Go de mémoire par association.

Installez d'abord la première association avec les étapes 1 à 7. Passez-la ensuite derrière le proxy, puis ajoutez les autres.

### Passer derrière le proxy

L'adresse et les données ne changent pas. L'outil ne répond pas pendant la bascule : comptez quelques minutes, après une sauvegarde réussie (étape 7).

1. Mettez d'abord l'installation à jour, avec `docs/mise-a-jour.md`. Même avec `APE_IMAGE`, faites un `git pull` : les fichiers de la bascule viennent du dépôt. Depuis le dossier de l'installation, vérifiez qu'ils sont là :

```sh
git pull
ls compose.mutualise.yaml proxy/Caddyfile.exemple
```

Si `ls` signale un fichier manquant, arrêtez-vous ici : la suite couperait l'outil sans pouvoir le relancer.

2. Arrêtez le Caddy de l'installation. Il libère les ports 80 et 443 :

```sh
docker compose stop caddy
```

3. Préparez les adresses du proxy :

```sh
cd proxy
cp Caddyfile.exemple Caddyfile
```

Ouvrez `Caddyfile`. Gardez un bloc par association installée et supprimez les autres. Chaque bloc porte l'adresse de l'association et le nom de son instance. Une instance installée seule s'appelle `ape-compta` :

```
compta.exemple.org {
	import commun
	reverse_proxy ape-compta:3000
}
```

Ce fichier reste sur le serveur : Git l'ignore. Lancez le proxy, puis revenez au dossier de l'installation :

```sh
docker compose up -d
cd ..
```

4. Ajoutez ces deux lignes à `.env` :

```sh
COMPOSE_FILE=compose.mutualise.yaml
COMPOSE_PROJECT_NAME=ape-compta
```

Écrivez bien `ape-compta` : c'est le nom que l'instance portait déjà. Elle garde ainsi son volume et ses données. Si vous avez un `compose.override.yaml`, pour la clé SFTP de l'étape 3, écrivez `COMPOSE_FILE=compose.mutualise.yaml:compose.override.yaml` : sinon Docker ne le lit plus.

Relancez l'instance :

```sh
docker compose up -d --build --remove-orphans
docker compose ps
```

Si `APE_IMAGE` est posée dans `.env`, retirez `--build` : sinon une image construite ici prendrait le nom de l'image publiée.

```sh
docker compose up -d --remove-orphans
```

`--remove-orphans` retire l'ancien conteneur `caddy`. Il ne reste que `app`, à l'état `healthy` : le Caddy tourne désormais dans `proxy/`. Ouvrez l'adresse. Le proxy obtient un nouveau certificat à la première visite, et chacun reste connecté.

Vérifiez ensuite les données et la sauvegarde :

```sh
docker compose exec app ape verifier
docker compose exec app ape sauvegarder
```

`ape verifier` répond `Tout est juste`, et la sauvegarde part vers le dépôt. Si elle échoue, relisez `COMPOSE_FILE` : un `compose.override.yaml` oublié ne donne plus la clé SFTP.

5. Une fois l'adresse vérifiée, supprimez les anciens volumes de Caddy. Ils ne contiennent que l'ancien certificat :

```sh
docker volume rm ape-compta_caddy_certificats ape-compta_caddy_reglages
```

Un seul dossier `proxy/` par serveur lance le Caddy : celui de cette première installation. Les autres dossiers ne touchent pas au leur.

Après chaque modification de `proxy/Caddyfile`, redémarrez le proxy, depuis `proxy/`. Sans ce redémarrage, la modification reste sans effet :

```sh
docker compose restart caddy
```

### Ajouter une association

1. Faites pointer son adresse vers le serveur. Sortez ensuite du dossier de la première installation : le nouveau dossier se crée à côté de lui, pas dedans. Depuis le dossier de la première installation (depuis son `proxy/`, remontez d'abord d'un cran de plus) :

```sh
cd ..
git clone <adresse-du-depot> seconde-asso
cd seconde-asso
cp .env.example .env
```

2. Remplissez `.env` comme aux étapes 2 à 4 : l'adresse de cette association dans `ORIGIN`, un `RESTIC_PASSWORD` neuf, et un dépôt de sauvegarde à elle, autre seau ou autre dossier SFTP. Deux associations ne partagent ni mot de passe ni dépôt. Ajoutez ces deux lignes :

```sh
COMPOSE_FILE=compose.mutualise.yaml
COMPOSE_PROJECT_NAME=seconde-asso
```

Le nom est libre, en minuscules, chiffres et tirets. Il diffère pour chaque association : sans lui, l'instance refuse de démarrer. Avec un `compose.override.yaml`, écrivez ici aussi `COMPOSE_FILE=compose.mutualise.yaml:compose.override.yaml`.

3. Démarrez l'instance. Le proxy doit déjà tourner :

```sh
docker compose up -d --build
```

4. Dans le `proxy/Caddyfile` de la première installation, ajoutez son bloc, avec son adresse et son nom :

```
compta.seconde-asso.exemple.org {
	import commun
	reverse_proxy seconde-asso:3000
}
```

5. Redémarrez le proxy, depuis le dossier `proxy/` de la première installation :

```sh
docker compose restart caddy
```

6. Revenez au dossier de la nouvelle association. Créez son premier Accès et vérifiez sa sauvegarde, comme aux étapes 6 et 7.

Dans chaque dossier, les commandes de ces guides ne valent que pour l'association du dossier.

### Revenir à une seule association

`compose.yaml` et `Caddyfile` n'ont pas changé : le retour arrière reprend l'installation d'origine. Il ne vaut que si l'installation est seule sur le serveur, ou une fois les autres associations parties (voir `docs/transmission.md`) : sans le proxy, elles ne répondent plus.

1. Dans le dossier de chaque autre association, arrêtez son instance. Sinon elle tourne sans être joignable. Ses données restent dans son volume :

```sh
docker compose down
```

2. Dans le dossier de l'installation, arrêtez le proxy, puis revenez au dossier :

```sh
cd proxy
docker compose stop caddy
cd ..
```

3. Retirez de `.env` les lignes `COMPOSE_FILE` et `COMPOSE_PROJECT_NAME`.
4. Relancez :

```sh
docker compose up -d
```

`app` et `caddy` tournent de nouveau dans ce dossier. Caddy obtient un nouveau certificat à la première visite.

Ne relancez plus le proxy ensuite : il disputerait les ports 80 et 443 au Caddy de l'installation.

## Changer d'adresse

Les données ne bougent pas. Seule l'adresse change.

Derrière le proxy, enchaînez les étapes 2 à 4 sans attendre, en ayant préparé le texte de l'étape 3. Entre le changement d'`ORIGIN` et le redémarrage du proxy, l'outil refuse les formulaires : il attend déjà la nouvelle adresse, et le proxy sert encore l'ancienne.

1. Faites pointer la nouvelle adresse vers le serveur. Laissez l'ancienne pointer vers lui tant que dure la redirection.
2. Dans le `.env` de l'association, mettez la nouvelle adresse dans `ORIGIN`, puis relancez depuis son dossier :

```sh
docker compose up -d
```

Avec une seule association sur le serveur, c'est fini : Caddy obtient le certificat de la nouvelle adresse, et l'ancienne ne répond plus. Pour qu'elle redirige, passez d'abord derrière le proxy.

3. Derrière le proxy, ouvrez `proxy/Caddyfile`. Remplacez l'adresse du bloc de l'association par la nouvelle, et ajoutez un bloc qui redirige l'ancienne :

```
nouvelle.exemple.org {
	import commun
	reverse_proxy seconde-asso:3000
}

ancienne.exemple.org {
	import commun
	redir https://nouvelle.exemple.org{uri} temporary
}
```

4. Redémarrez le proxy, depuis `proxy/` :

```sh
docker compose restart caddy
```

5. Prévenez chacun. Une session ouverte sur l'ancienne adresse ne suit pas : chacun se reconnecte une fois, avec le même identifiant et le même mot de passe. Un favori ou un lien vers l'ancienne adresse suit la redirection.
6. Quelques semaines plus tard, retirez le bloc de redirection et redémarrez le proxy.
