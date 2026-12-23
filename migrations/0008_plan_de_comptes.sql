-- Numéros du plan de comptes (N1) et sous-actions (N2). NULL : à numéroter. L'outil propose, rien ne
-- s'écrit ici pour les Natures et les Comptes de l'association : elle confirme dans les Réglages.
-- Une migration commitée ne se modifie jamais.

ALTER TABLE nature ADD COLUMN numero_depense TEXT CHECK (
  length(numero_depense) BETWEEN 2 AND 8 AND numero_depense GLOB '[1-7]*' AND numero_depense NOT GLOB '*[^0-9]*'
);
ALTER TABLE nature ADD COLUMN numero_recette TEXT CHECK (
  length(numero_recette) BETWEEN 2 AND 8 AND numero_recette GLOB '[1-7]*' AND numero_recette NOT GLOB '*[^0-9]*'
);
ALTER TABLE compte ADD COLUMN numero TEXT CHECK (
  length(numero) BETWEEN 2 AND 8 AND numero GLOB '[1-7]*' AND numero NOT GLOB '*[^0-9]*'
);

-- Ce que l'outil tient lui-même ne se règle nulle part : ses numéros viennent avec lui.
UPDATE nature SET numero_depense = '658', numero_recette = '758' WHERE code_systeme IN ('ecart_caisse', 'ajustement');
UPDATE nature SET numero_depense = '707', numero_recette = '707' WHERE code_systeme = 'recette_especes';
UPDATE nature SET numero_depense = '467', numero_recette = '467' WHERE code_systeme = 'somme_a_rendre';
UPDATE compte SET numero = '5112' WHERE type = 'cheques_a_remettre';

-- Sous-action : un seul niveau, dans le Groupe de son Action (N2, tenu par le domaine).
ALTER TABLE action ADD COLUMN parent_id INTEGER REFERENCES action(id) CHECK (parent_id <> id);
CREATE INDEX action_parent ON action(parent_id) WHERE parent_id IS NOT NULL;
