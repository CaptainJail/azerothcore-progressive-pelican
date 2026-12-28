-- Forge of Azeroth — acceso general al mercado de personajes.
-- Aplicar como root en el MySQL de producción. La allowlist sigue existiendo:
-- revocar una cuenta consiste en poner su enabled=0; enabled=0 en
-- character_market_runtime_settings sigue siendo el interruptor maestro.
-- Las cancelaciones se procesan aunque el mercado esté deshabilitado.

-- Cuentas existentes: habilitar todas, incluidas las que se hubieran revocado
-- durante la fase de pruebas. Esta migración se aplica una sola vez.
INSERT INTO `acore_characters`.`character_market_allowlist` (`account_id`, `enabled`)
SELECT `id`, 1 FROM `acore_auth`.`account`
ON DUPLICATE KEY UPDATE `enabled` = 1;

-- Cuentas nuevas: el registro crea la autorización en la misma transacción
-- del INSERT en acore_auth.account, igual que el acceso general de subastas.
DROP TRIGGER IF EXISTS `acore_auth`.`forja_character_market_allow_new_account`;
DELIMITER $$
CREATE TRIGGER `acore_auth`.`forja_character_market_allow_new_account`
AFTER INSERT ON `acore_auth`.`account`
FOR EACH ROW
BEGIN
  INSERT INTO `acore_characters`.`character_market_allowlist` (`account_id`, `enabled`)
  VALUES (NEW.`id`, 1)
  ON DUPLICATE KEY UPDATE `enabled` = 1;
END$$
DELIMITER ;

-- Abrir el mercado. La comisión permanece en 0: no se ha aprobado una tarifa.
UPDATE `acore_characters`.`character_market_runtime_settings`
SET `enabled` = 1, `commission_bps` = 0
WHERE `id` = 1;
