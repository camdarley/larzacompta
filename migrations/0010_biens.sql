-- Biens durables, subventions d'investissement et emprunts (B1 à B6, N4). Rien de calculé n'est stocké :
-- ni la part de chaque année, ni le coût d'un bien, qui est la somme de ses Lignes.
-- Une migration commitée ne se modifie jamais.

ALTER TABLE nature ADD COLUMN role TEXT CHECK (
  role IS NULL OR (role IN ('immobilisation', 'subvention_investissement', 'emprunt') AND neutre = 1)
);

CREATE TABLE immobilisation (
  id INTEGER PRIMARY KEY,
  libelle TEXT NOT NULL UNIQUE COLLATE NOCASE,
  -- NULL : pas encore en service, aucune part ne compte.
  mise_en_service TEXT CHECK (mise_en_service GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  duree_annees INTEGER NOT NULL CHECK (duree_annees BETWEEN 1 AND 50),
  action_id INTEGER REFERENCES action(id),
  sortie_le TEXT CHECK (sortie_le GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  sortie_motif TEXT CHECK (sortie_motif IN ('vente', 'rebut')),
  sortie_note TEXT,
  -- La recette de la vente, pour montrer le gain ou la perte.
  vente_operation_id INTEGER REFERENCES operation(id),
  cree_le TEXT NOT NULL,
  cree_par INTEGER NOT NULL REFERENCES acces(id),
  CHECK ((sortie_le IS NULL) = (sortie_motif IS NULL)),
  CHECK (sortie_le IS NULL OR mise_en_service IS NULL OR sortie_le >= mise_en_service),
  CHECK (vente_operation_id IS NULL OR sortie_motif = 'vente')
);

CREATE TABLE subvention (
  id INTEGER PRIMARY KEY,
  libelle TEXT NOT NULL UNIQUE COLLATE NOCASE,
  cree_le TEXT NOT NULL,
  cree_par INTEGER NOT NULL REFERENCES acces(id)
);

-- `depuis` : premier jour de l'Exercice où la part commence à compter. Un complément est une autre rangée.
CREATE TABLE subvention_affectation (
  id INTEGER PRIMARY KEY,
  subvention_id INTEGER NOT NULL REFERENCES subvention(id),
  immobilisation_id INTEGER NOT NULL REFERENCES immobilisation(id),
  depuis TEXT NOT NULL CHECK (depuis GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  montant_centimes INTEGER NOT NULL CHECK (montant_centimes > 0),
  UNIQUE (subvention_id, immobilisation_id, depuis)
);
CREATE INDEX affectation_bien ON subvention_affectation(immobilisation_id);

ALTER TABLE ligne ADD COLUMN immobilisation_id INTEGER REFERENCES immobilisation(id);
ALTER TABLE ligne ADD COLUMN subvention_id INTEGER REFERENCES subvention(id)
  CHECK (subvention_id IS NULL OR immobilisation_id IS NULL);
CREATE INDEX ligne_immobilisation ON ligne(immobilisation_id) WHERE immobilisation_id IS NOT NULL;
CREATE INDEX ligne_subvention ON ligne(subvention_id) WHERE subvention_id IS NOT NULL;

-- B4 : un Exercice clôturé qui amortit le bien fige sa date, sa durée et son Action. Son coût est tenu
-- par les verrous de `ligne`.
CREATE TRIGGER immobilisation_figee
BEFORE UPDATE OF mise_en_service, duree_annees, action_id ON immobilisation
WHEN (OLD.mise_en_service IS NOT NEW.mise_en_service
    OR OLD.duree_annees <> NEW.duree_annees
    OR OLD.action_id IS NOT NEW.action_id)
  AND EXISTS (
    SELECT 1 FROM exercice e
    WHERE e.statut = 'cloture'
      AND (OLD.mise_en_service <= e.fin OR NEW.mise_en_service <= e.fin)
      AND EXISTS (SELECT 1 FROM ligne l JOIN operation o ON o.id = l.operation_id
                  WHERE l.immobilisation_id = OLD.id AND o.annulee_le IS NULL AND o.date <= e.fin)
  )
BEGIN SELECT RAISE(ABORT, 'bien_fige'); END;

CREATE TRIGGER immobilisation_sortie_verrou
BEFORE UPDATE OF sortie_le, sortie_motif ON immobilisation
WHEN (OLD.sortie_le IS NOT NEW.sortie_le OR OLD.sortie_motif IS NOT NEW.sortie_motif)
  AND EXISTS (SELECT 1 FROM exercice e WHERE e.statut = 'cloture'
              AND (OLD.sortie_le <= e.fin OR NEW.sortie_le <= e.fin))
BEGIN SELECT RAISE(ABORT, 'exercice_cloture'); END;

CREATE TRIGGER affectation_verrou_creation BEFORE INSERT ON subvention_affectation
WHEN EXISTS (SELECT 1 FROM exercice e WHERE e.statut = 'cloture' AND NEW.depuis <= e.fin)
BEGIN SELECT RAISE(ABORT, 'exercice_cloture'); END;

CREATE TRIGGER affectation_verrou_maj BEFORE UPDATE ON subvention_affectation
WHEN EXISTS (SELECT 1 FROM exercice e WHERE e.statut = 'cloture'
             AND (OLD.depuis <= e.fin OR NEW.depuis <= e.fin))
BEGIN SELECT RAISE(ABORT, 'exercice_cloture'); END;

CREATE TRIGGER affectation_verrou_suppr BEFORE DELETE ON subvention_affectation
WHEN EXISTS (SELECT 1 FROM exercice e WHERE e.statut = 'cloture' AND OLD.depuis <= e.fin)
BEGIN SELECT RAISE(ABORT, 'exercice_cloture'); END;
