-- Comptage sans coupures : le total saisi est la donnée d'origine (AD-10). NULL : le total se calcule
-- depuis les coupures. Jamais les deux, le domaine le refuse et `ape verifier` le contrôle.
-- Une migration commitée ne se modifie jamais.

ALTER TABLE comptage ADD COLUMN total_saisi_centimes INTEGER CHECK (total_saisi_centimes >= 0);
