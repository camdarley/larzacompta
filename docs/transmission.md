# Transmettre l'instance

Une association change de bureau chaque année ou presque. Cette page dit ce qui passe d'une personne à l'autre, pour que rien ne se perde en route. Elle se fait de préférence ensemble, avant l'assemblée générale.

## Qui fait quoi

- **Le·la trésorier·e** tient les comptes dans l'outil.
- **La personne qui gère l'installation** tient le serveur. Ce peut être la même personne.

## Transmettre la trésorerie

1. Dans Réglages, Accès, créez un Accès trésorier·e pour la personne qui arrive, et donnez-lui le lien à usage unique.
2. Montrez-lui le Tableau de contrôle, Créances et Dettes, et l'Aide, en particulier « Votre première année ».
3. Une fois qu'elle s'est connectée, révoquez l'Accès de la personne qui part. Le Journal garde tout ce qu'elle a fait.

Rien de plus : aucun fichier à envoyer, aucune donnée à recopier.

## Faire vérifier les comptes

Avant l'assemblée générale, créez un Accès avec le rôle Lecture pour la personne qui vérifie. Elle consulte Tableau de contrôle, Opérations, Banque, Pièces, Actions, États, Journal, Caisses, Chèques, Créances et Dettes, et peut tout télécharger. Elle ne peut rien modifier, et le Pointage, le Budget, les Factures et les Réglages ne lui sont pas ouverts. Révoquez cet Accès une fois le contrôle terminé.

## Transmettre l'installation

La personne qui reprend doit recevoir, par un canal sûr :

- l'accès au serveur et l'adresse de l'hébergeur ;
- l'accès au nom de domaine ;
- le fichier `.env` ;
- **`RESTIC_PASSWORD`**, conservé hors du serveur : sans lui, aucune sauvegarde ne se relit ;
- les accès au dépôt de sauvegarde ;
- ces documents, et la date de la dernière restauration essayée.

Puis, ensemble :

1. Vérifiez que `docker compose ps` indique `healthy`.
2. Lancez une sauvegarde : `docker compose exec app ape sauvegarder`.
3. Essayez une restauration sur une autre machine, en suivant `docs/restauration.md`.
4. Changez les mots de passe de l'hébergeur et retirez les anciennes clés SSH.

## Changer de serveur

1. Installez le nouveau serveur avec `docs/installation.md` jusqu'à l'étape 4, avec les mêmes `RESTIC_REPOSITORY` et `RESTIC_PASSWORD`.
2. Sur l'ancien, lancez une dernière sauvegarde, puis arrêtez l'application :

```sh
docker compose exec app ape sauvegarder
docker compose stop app
```

3. Sur le nouveau, restaurez, puis démarrez :

```sh
docker compose run --rm app ape restaurer
docker compose up -d
```

4. Faites pointer le nom de domaine vers le nouveau serveur. Caddy obtient son certificat à la première visite.

## Sur un serveur à plusieurs associations

Chaque association se transmet seule. La personne qui reprend une seule association reçoit :

- le fichier `.env` du dossier de cette association ;
- son **`RESTIC_PASSWORD`** et les accès à son dépôt de sauvegarde ;
- l'accès à son nom de domaine.

Elle ne reçoit ni l'accès au serveur ni `proxy/Caddyfile` : ils servent aussi les autres associations. Ils restent à la personne qui tient le serveur. C'est elle qui fait, pour chaque association, ce qui demande le serveur : les mises à jour, les restaurations, et les liens de réinitialisation d'un Accès perdu.

La personne qui tient le serveur garde aussi, hors du serveur, une copie de `proxy/Caddyfile` et de chaque `compose.override.yaml`. Ni Git ni les sauvegardes ne les contiennent. Elle les transmet avec l'accès au serveur.

### Remonter le proxy sur un serveur neuf

1. Récupérez le projet dans le dossier de la première association et reposez son `.env`, avec ses lignes `COMPOSE_FILE` et `COMPOSE_PROJECT_NAME`.
2. Reposez la copie de `proxy/Caddyfile`. Sans copie, refaites-le à partir de `proxy/Caddyfile.exemple`, un bloc par association.
3. Lancez le proxy, depuis `proxy/` :

```sh
docker compose up -d
```

4. Restaurez ensuite chaque association dans son dossier, avec `docs/restauration.md`.

### Quand une association quitte le serveur

Suivez « Changer de serveur » depuis son dossier. Sa sauvegarde ne contient que ses données.

- Sur un serveur où elle sera seule, retirez de son `.env` les lignes `COMPOSE_FILE` et `COMPOSE_PROJECT_NAME` **avant** de restaurer. Retirées après, les données restaurées resteraient dans un autre volume que celui que l'outil lit.
- Sur un serveur qui accueille déjà d'autres associations, installez-la avec « Ajouter une association » de `docs/installation.md`, à une exception près : reprenez son `RESTIC_PASSWORD` et son dépôt existants, sans en créer de neufs. Restaurez avant de démarrer l'instance.

Une fois le nouveau serveur vérifié, retirez sur l'ancien son bloc de `proxy/Caddyfile`, puis redémarrez le proxy depuis `proxy/` :

```sh
docker compose restart caddy
```

Supprimez enfin son instance et ses données de l'ancien serveur, depuis son dossier. Cette commande efface son volume : ne la lancez qu'après avoir vérifié le nouveau serveur.

```sh
docker compose down --volumes
```

Supprimez ensuite le dossier, `.env` compris. Si ce dossier est celui qui porte le proxy, gardez-le, et videz seulement son `.env` : le proxy sert encore les autres.

## Si un Accès est perdu

Il n'y a pas de récupération par e-mail. La personne qui gère l'installation émet un lien de réinitialisation, valable 7 jours :

```sh
docker compose exec app ape reinitialiser-acces <identifiant>
```

## Quand l'association arrête l'outil

Réglages, Sauvegardes, Export complet donne une archive lisible sans l'outil : Opérations, Lignes, Pointages et Pièces. Gardez-la 10 ans avec les états de chaque Exercice.
