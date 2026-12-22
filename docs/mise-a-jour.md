# Mettre à jour l'outil

Une mise à jour garde les données. Avant chaque migration, l'application copie la base dans `/data/avant-migration/`, et une migration en échec arrête le démarrage sans rien abîmer.

## Quand mettre à jour

Le·la trésorier·e voit un bandeau au Tableau de contrôle quand une version plus récente est publiée. Une mise à jour peut contenir des correctifs de sécurité : ne la laissez pas attendre.

## Depuis une image publiée

Si `APE_IMAGE` est posée dans `.env` :

```sh
docker compose pull && docker compose up -d
```

## Depuis les sources

Sans `APE_IMAGE`, l'image se construit sur le serveur :

```sh
git pull
docker compose up -d --build
```

## Vérifier

```sh
docker compose ps
docker compose exec app ape verifier
```

`app` indique `healthy`, et `ape verifier` répond `Tout est juste`. Réglages, À propos donne la version installée.

## Si quelque chose se passe mal

Si `app` ne démarre pas, lisez la raison :

```sh
docker compose logs app --tail 30
```

Pour revenir en arrière, remettez la version précédente (`git checkout` du tag, ou `APE_IMAGE`) et restaurez la dernière sauvegarde : voir `docs/restauration.md`. Une migration ajoute à la base sans jamais rien retirer, mais une ancienne version ne connaît pas ce qu'une plus récente a ajouté.

## Mettre à jour Docker et le serveur

Les mises à jour du système se font comme d'habitude. Le service redémarre seul après un redémarrage du serveur. Si `app` redémarre pendant une sauvegarde, celle-ci compte pour un échec et se relance au démarrage.

## Plusieurs associations sur un serveur

Sur un serveur à plusieurs associations, mettez à jour chaque dossier, l'un après l'autre, avec les commandes ci-dessus, et vérifiez chacun avant de passer au suivant. Deux associations peuvent rester un temps à deux versions différentes.

Mettez le proxy à jour en dernier. Sa version de Caddy est écrite dans `proxy/compose.yaml` : elle arrive par un `git pull` dans le dossier qui porte le proxy.

```sh
git pull
cd proxy
docker compose up -d
```

Le proxy ne redémarre que si sa version a changé. Vérifiez ensuite l'adresse de chaque association.

Le modèle peut changer avec une version. Comparez-le à votre fichier, et reportez à la main ce qui est nouveau, puis redémarrez le proxy :

```sh
diff Caddyfile.exemple Caddyfile
```

Si le nouveau Caddy ne démarre pas, lisez la raison avec `docker compose logs caddy --tail 30`. Pour revenir en arrière, remettez le fichier de la version précédente, puis relancez :

```sh
git checkout <etiquette-precedente> -- compose.yaml
docker compose up -d
```
