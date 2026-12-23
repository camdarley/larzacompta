-- Une recette de caisse va au compte de sa Nature, choisie à la clôture de la Session. Laissée sur
-- « Recette d'espèces », elle n'a pas de numéro : la Balance la montre dans « À numéroter ».
-- Une migration commitée ne se modifie jamais.

UPDATE nature SET numero_depense = NULL, numero_recette = NULL WHERE code_systeme = 'recette_especes';
