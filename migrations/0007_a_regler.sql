-- Une somme née dans l'outil a une Opération d'origine, qui porte ses Lignes (AD-12). NULL : reprise
-- d'avant l'outil, ou saisie avant la 1.3.0. Son règlement garde alors ses Lignes.
-- Une migration commitée ne se modifie jamais.

ALTER TABLE creance_dette ADD COLUMN operation_id INTEGER REFERENCES operation(id);
-- F8 : une Opération ne fait naître qu'une somme.
CREATE UNIQUE INDEX creance_dette_origine ON creance_dette(operation_id) WHERE operation_id IS NOT NULL;

-- Nature de la recette d'une Facture, encore vide partout : la validation la demandera (story 12.4),
-- et `facture_validee_fige` la figera avec le reste.
ALTER TABLE facture ADD COLUMN nature_id INTEGER REFERENCES nature(id);

-- L'origine entre dans l'empreinte de clôture : ni la somme ni son Opération ne datent d'un Exercice
-- clôturé, ni d'avant.
CREATE TRIGGER creance_verrou_origine BEFORE UPDATE OF operation_id ON creance_dette
WHEN OLD.operation_id IS NOT NEW.operation_id
  AND EXISTS (SELECT 1 FROM exercice e WHERE e.statut = 'cloture' AND (
    OLD.date <= e.fin
    OR EXISTS (SELECT 1 FROM operation o WHERE o.id IN (OLD.operation_id, NEW.operation_id) AND o.date <= e.fin)
  ))
BEGIN SELECT RAISE(ABORT, 'exercice_cloture'); END;
