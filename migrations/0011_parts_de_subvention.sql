-- Une part de subvention se retire tant qu'aucun Exercice clôturé ne l'a comptée : il faut que le bien
-- y ait servi, et que la subvention y ait été accordée. `depuis` seul en figeait trop.
DROP TRIGGER affectation_verrou_suppr;
CREATE TRIGGER affectation_verrou_suppr BEFORE DELETE ON subvention_affectation
WHEN EXISTS (
  SELECT 1 FROM exercice e
  WHERE e.statut = 'cloture' AND OLD.depuis <= e.fin
    AND EXISTS (SELECT 1 FROM immobilisation b WHERE b.id = OLD.immobilisation_id
                AND (b.mise_en_service <= e.fin OR b.sortie_le <= e.fin))
    AND EXISTS (SELECT 1 FROM ligne l JOIN operation o ON o.id = l.operation_id
                WHERE l.immobilisation_id = OLD.immobilisation_id AND o.annulee_le IS NULL AND o.date <= e.fin)
    AND EXISTS (SELECT 1 FROM ligne l JOIN operation o ON o.id = l.operation_id
                WHERE l.subvention_id = OLD.subvention_id AND o.annulee_le IS NULL AND o.date <= e.fin)
)
BEGIN SELECT RAISE(ABORT, 'exercice_cloture'); END;
