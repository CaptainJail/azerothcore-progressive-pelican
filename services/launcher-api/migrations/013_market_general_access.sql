-- Forja Market: acceso general para cuentas existentes y nuevas.
-- La lista blanca sigue permitiendo revocar una cuenta con enabled=0 y
-- write_enabled=0 sigue siendo el interruptor maestro del módulo.
-- Aplicar como root porque crea un trigger sobre acore_auth.account.

INSERT IGNORE INTO `acore_characters`.`market_write_allowlist`
  (`account_id`, `enabled`, `note`)
SELECT `id`, 1, 'Acceso general Forja Market'
FROM `acore_auth`.`account`;

DROP TRIGGER IF EXISTS `acore_auth`.`forja_market_allow_new_account`;
DELIMITER $$
CREATE TRIGGER `acore_auth`.`forja_market_allow_new_account`
AFTER INSERT ON `acore_auth`.`account`
FOR EACH ROW
BEGIN
  INSERT IGNORE INTO `acore_characters`.`market_write_allowlist`
    (`account_id`, `enabled`, `note`)
  VALUES (NEW.`id`, 1, 'Alta automatica Forja Market');
END$$
DELIMITER ;
