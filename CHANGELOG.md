# Journal des versions

Ce fichier résume ce que chaque version apporte. Les choix faits en route sont dans [`DECISIONS.md`](DECISIONS.md).

## 1.5.0

Un bien qui sert plusieurs années compte sur plusieurs années, avec la subvention qui le finance. Une association sans bien ni emprunt garde les mêmes écrans et les mêmes chiffres.

- **Biens durables.** Une Nature peut suivre des biens durables. La Dépense désigne alors son bien, créé sur place avec sa mise en service et sa durée. Elle ne pèse plus sur une seule année : chaque Exercice compte sa part, au prorata la première année. Plusieurs factures peuvent former un seul bien.
- **Immobilisations.** Ce nouvel écran donne, pour chaque bien, le coût, la part de l'année, ce qui est amorti et ce qui reste. La fiche montre le plan, année par année. Il n'apparaît que si l'association suit des biens ou des subventions d'investissement.
- **Subventions d'investissement.** Une subvention reçue pour un équipement s'affecte au bien qu'elle finance, ou à plusieurs. Elle compte au même rythme que lui. Ce qui n'est pas affecté reste hors du résultat et se signale.
- **Vente et mise au rebut.** La part s'arrête à la date de sortie, et la valeur restante compte en dépense. Pour une vente, la fiche montre le gain ou la perte.
- **Emprunts.** Une Nature par emprunt garde la somme reçue et le capital remboursé hors du résultat : seuls les intérêts comptent. Créances et Dettes montre le capital restant dû.
- **États.** Compte de résultat, Actions, Balance et Document d'AG comprennent les parts calculées. Au Compte de résultat et dans les Actions, elles mènent à la fiche du bien.
- **Clôture.** Le récapitulatif signale les biens sans mise en service et les subventions à affecter. Une fois l'Exercice clôturé, les biens qu'il compte gardent leur date, leur durée et leur Action.
- **Export complet.** `biens.csv` et `subventions.csv` s'ajoutent. `lignes.csv` comprend les parts calculées, sans numéro d'Opération, et gagne deux dernières colonnes.

**Pour une association déjà installée :**

- La mise à jour ne change aucun chiffre. Les Exercices clôturés gardent leur état et leur empreinte.
- Un achat déjà saisi en dépense ordinaire se corrige tant que son Exercice est ouvert : ouvrez l'Opération, changez sa Nature et désignez le bien. Une Nature déjà utilisée ne devient pas une Nature de biens : créez-en une nouvelle.
- La durée d'usage se décide avec la personne qui suit vos comptes.
- Pour un emprunt reçu avant le premier Exercice de l'outil, le résultat est juste, mais le capital restant dû affiché ne l'est pas : il se lit sur le tableau de la banque.
- La base gagne trois tables et trois colonnes. Une copie de la base est faite avant la mise à jour.

## 1.4.0

Une personne comptable retrouve ses numéros et sa balance, et une Action se découpe en éditions. Seule la clôture d'une caisse change à la saisie.

- **Plan de comptes.** Une Nature peut porter un numéro pour ses dépenses et un pour ses recettes, un Compte en porte un. L'outil les propose d'après le nom ou le type, à confirmer un par un ou tous ensemble dans les Réglages. Aucun écran de saisie ne les montre.
- **Balance.** Un nouvel onglet des États donne, numéro par numéro, débit, crédit et solde, ouvertures comprises. Chaque compte se déplie jusqu'aux Opérations. Ce qui n'a pas de numéro est réuni dans « À numéroter ». Elle comprend les recettes de caisse, au numéro de leur Nature. Elle s'exporte en PDF et en XLSX.
- **Recettes de caisse.** Clôturer une Session qui a une recette demande une vraie Nature, comme Buvette ou Billetterie : « Recette d'espèces » n'est plus proposée. « Changer la Nature », sur la page d'une Session clôturée, corrige une recette sans la rouvrir.
- **Sous-actions.** Une Action se découpe sur un niveau : « Jeux et gourmandises » et ses éditions de février et de novembre. Chacune a son résultat, l'Action les additionne avec sa part commune. Le Budget se prévoit à l'un ou l'autre niveau, et la comparaison entre Exercices garde l'Action entière. Le Document d'AG s'arrête à l'Action, les autres exports descendent d'un niveau.
- **Export complet.** `lignes.csv`, `budget.csv`, `creances-dettes.csv` et `sessions.csv` gagnent une dernière colonne, « Sous-action ».
- **Corrections.** Les fichiers XLSX portent aussi les phrases écrites au-dessus d'un tableau, dont les anomalies : leurs tableaux commencent donc quelques rangées plus bas. Supprimer une Action liée à une Session, une Facture ou un Budget donne un message clair. Dans le Pointage, ouvrir une Opération juste après en avoir enregistré une n'efface plus ce qu'on y tape.

**Pour une association déjà installée :**

- La mise à jour ne change aucun chiffre. Les Exercices clôturés gardent leur état et leur empreinte.
- Une Action que vous rangez dans une autre y est comparée pour toutes les années. Les états d'un Exercice clôturé, eux, la gardent à part.
- Les numéros des Natures et des Comptes sont vides au départ, sauf ceux que l'outil tient lui-même. Rien n'est obligatoire. Avant de confirmer les propositions, mieux vaut les faire relire par la personne qui suit vos comptes.
- Les recettes de caisse laissées en « Recette d'espèces » paraissent dans « À numéroter ». Tant que l'Exercice est ouvert, « Changer la Nature » sur la page de la Session les range. Dans un Exercice déjà clôturé, elles y restent. Les totaux les comptent dans tous les cas.
- Un Exercice clôturé se lit en Balance avec les numéros d'aujourd'hui.
- La base gagne quatre colonnes. Une copie de la base est faite avant la mise à jour.

## 1.3.0

Une facture compte à sa date, payée ou non, et chaque année porte ses propres dépenses.

- **Pas encore réglé.** Une dépense ou une recette se saisit avant d'être payée ou encaissée : « Réglé par » propose « Pas encore réglé ». Elle compte dans le résultat à sa date, sans toucher aucun Compte, et porte « À régler ». La régler plus tard, même après la clôture, ne change plus le résultat.
- **Créances et Dettes.** Une somme se règle depuis sa rangée, une Opération, un relevé ou un Chèque reçu. Si elle ne sera jamais payée, elle s'abandonne depuis sa rangée. Une somme reçue à rendre, comme une caution, se suit comme une Dette.
- **Factures.** Une Facture compte à sa validation, dans la Nature choisie. Un Avoir la retire à sa propre date.
- **Exercice suivant.** Une somme payée ou reçue d'avance se rattache à l'Exercice suivant, s'il est ouvert. Elle compte dans le résultat de cet Exercice, et l'Exercice de sa date la montre dans « Sur Exercices suivants ».
- **Export complet.** `creances-dettes.csv` et `reglements.csv` donnent chaque somme, son origine et ses règlements. `lignes.csv` dit dans quel Exercice compte chaque Ligne.
- **Correction.** Pour une Opération saisie sur une caisse après le Comptage final, la réponse à « encore dans la caisse ? » était perdue à la création. Elle est désormais enregistrée.

**Pour une association déjà installée :**

- La mise à jour ne change aucun chiffre. Les Exercices clôturés gardent leur état et leur empreinte.
- Les Créances et Dettes déjà saisies, Factures comprises, gardent l'ancienne règle : seul leur règlement peut compter. Le Tableau de contrôle signale celles d'un Exercice ouvert dans « Sommes à compléter » : leur choisir une Nature fait compter leur reste dû à leur date, sauf si cette Nature est neutre. Rien n'est obligatoire. Une Facture encaissée en partie ne se complète pas.
- La base gagne deux colonnes, vides pour l'existant. Une copie de la base est faite avant la mise à jour.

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
