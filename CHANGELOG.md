# Journal des versions

Ce fichier résume ce que chaque version apporte. Les choix faits en route sont dans [`DECISIONS.md`](DECISIONS.md).

## 1.2.0

Des mots plus justes, une caisse plus rapide à compter, et un compte en banque lisible mois par mois.

- **Banque.** L'entrée « Pointage » devient « Banque ». Son onglet Opérations montre un Compte banque ou épargne mois par mois : chaque Opération, le solde après elle, le solde de fin de mois, et si le relevé tombe juste. L'onglet Pointage garde son adresse et ses raccourcis. Un Accès en lecture ouvre l'onglet Opérations.
- **Caisses.** Un Comptage peut se saisir par son seul total, sans détailler les coupures. À la clôture d'une Session, la recette d'espèces se range dans la Nature choisie.
- **Assistant.** Les Groupes se cochent comme les Natures et les Actions, et la liste de départ ne suppose plus une école.
- **Réglages et états.** Les onglets s'appellent « Trésorerie », « Plan de comptes » et « Groupes des états ». Les Natures propres à l'outil quittent le Plan de comptes. L'explication entre résultat et variation de trésorerie ne se montre plus : le contrôle reste, et un bandeau prévient en cas d'anomalie.
- **Correction.** Enregistrer l'identité de l'association ne recrée plus un Groupe supprimé ou renommé.
- Une instance installée garde son paramétrage, ses Sessions et ses Exercices clôturés tels quels. La mise à jour ajoute une colonne à la base, vide pour les Comptages existants.

## 1.1.0

Un serveur peut accueillir une autre association, et les textes conviennent à toute association.

- Les écrans et les documents parlent d'« association » et non plus d'« APE » : l'outil convient à toute petite association de même profil. Les entrées déjà écrites au Journal gardent leur texte.
- Un serveur peut accueillir plusieurs associations : chacune garde son dossier, ses données, ses Accès et ses sauvegardes, derrière un seul Caddy (`compose.mutualise.yaml` et `proxy/`). L'installation à une seule association ne change pas.
- Les guides disent comment passer à plusieurs associations, en ajouter une, changer d'adresse, et ce qui se transmet pour une seule. Le test « machine vierge » déroule leurs commandes, certificats compris.

## 1.0.0

Première version complète. Elle réunit les trois jalons du projet.

### Jalon 1 : tenir et présenter l'année

- Assistant de démarrage, Comptes, Natures, Actions et Groupes, Exercices, reprise en cours d'année.
- Opérations ventilées sur plusieurs Lignes, formes spécialisées, suggestions, recherche et export CSV.
- Import des relevés OFX et CSV, Pointage au clavier, Tableau de contrôle.
- Pièces justificatives, photo depuis le téléphone, Créances et Dettes.
- Résultat par Action, Compte de résultat, État de trésorerie, Document d'AG, exports PDF et XLSX, export complet, clôture.
- Installation sur VPS, sauvegarde chiffrée, restauration, signalement des versions, Journal des modifications.

### Jalon 2 : caisses, chèques et SumUp

- Rôle Compteur·se, Mes caisses, Sessions, Comptage au pouce sur téléphone, Écart de caisse, Recette d'espèces.
- Chèques reçus en rafale, Remises et bordereau, rejets, registre des chèques émis.
- Versements SumUp répartis entre brut et frais, entrée de tout cela dans le Pointage et les états.

### Jalon 3 : factures, budget et lecture

- Factures émises numérotées sans trou, PDF conservé à la validation, encaissement, Avoir.
- Budget préparé depuis le réalisé, comparé au réalisé, par Action, avec exports.
- Comparaison entre Exercices, colonne par colonne, dans le Compte de résultat et ses exports.
- Accès en lecture : un·e vérificateur·rice consulte tout ce qui sert à contrôler, sans pouvoir rien modifier.
- Recette de la v1 : voir [`docs/recette-v1.md`](docs/recette-v1.md).
