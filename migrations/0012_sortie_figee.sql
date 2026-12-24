-- B4 : un bien jamais mis en service compte aussi à sa sortie. Un Exercice clôturé qui la contient fige
-- donc sa date, sa durée et son Action.
DROP TRIGGER immobilisation_figee;
CREATE TRIGGER immobilisation_figee
BEFORE UPDATE OF mise_en_service, duree_annees, action_id ON immobilisation
WHEN (OLD.mise_en_service IS NOT NEW.mise_en_service
    OR OLD.duree_annees <> NEW.duree_annees
    OR OLD.action_id IS NOT NEW.action_id)
  AND EXISTS (
    SELECT 1 FROM exercice e
    WHERE e.statut = 'cloture'
      AND (OLD.mise_en_service <= e.fin OR NEW.mise_en_service <= e.fin OR OLD.sortie_le <= e.fin)
      AND EXISTS (SELECT 1 FROM ligne l JOIN operation o ON o.id = l.operation_id
                  WHERE l.immobilisation_id = OLD.id AND o.annulee_le IS NULL AND o.date <= e.fin)
  )
BEGIN SELECT RAISE(ABORT, 'bien_fige'); END;
