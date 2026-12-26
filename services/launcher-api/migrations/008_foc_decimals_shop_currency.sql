-- Forge of Azeroth — FOC con dos decimales y moneda de pago por artículo.
-- Aplicar UNA sola vez como root en el servidor MySQL, con el worldserver parado o sin operaciones pendientes.
--
-- A partir de esta migración los importes FOC se guardan en centiFOC (1 FOC = 100):
--   * economy_settings.min_foc_centi / max_foc_per_op_centi
--   * economy_wallets.foc_balance_centi / foc_reserved_centi
--   * economy_operations.amount_foc_centi
--   * economy_ledger.foc_delta_centi
-- Los valores enteros existentes se multiplican por 100 para conservar su significado (5 FOC -> 5.00 FOC).

SET NAMES utf8mb4;

ALTER TABLE `acore_characters`.`economy_settings`
  RENAME COLUMN `min_foc` TO `min_foc_centi`,
  RENAME COLUMN `max_foc_per_op` TO `max_foc_per_op_centi`;

ALTER TABLE `acore_characters`.`economy_wallets`
  RENAME COLUMN `foc_balance` TO `foc_balance_centi`,
  RENAME COLUMN `foc_reserved` TO `foc_reserved_centi`;

ALTER TABLE `acore_characters`.`economy_operations`
  RENAME COLUMN `amount_foc` TO `amount_foc_centi`;

ALTER TABLE `acore_characters`.`economy_ledger`
  RENAME COLUMN `foc_delta` TO `foc_delta_centi`;

UPDATE `acore_characters`.`economy_settings`
SET `min_foc_centi` = `min_foc_centi` * 100,
    `max_foc_per_op_centi` = `max_foc_per_op_centi` * 100
WHERE `id` = 1;

UPDATE `acore_characters`.`economy_wallets`
SET `foc_balance_centi` = `foc_balance_centi` * 100,
    `foc_reserved_centi` = `foc_reserved_centi` * 100;

UPDATE `acore_characters`.`economy_operations`
SET `amount_foc_centi` = `amount_foc_centi` * 100;

UPDATE `acore_characters`.`economy_ledger`
SET `foc_delta_centi` = `foc_delta_centi` * 100;

ALTER TABLE `acore_characters`.`economy_settings`
  MODIFY COLUMN `min_foc_centi` BIGINT UNSIGNED NOT NULL DEFAULT 100,
  MODIFY COLUMN `max_foc_per_op_centi` BIGINT UNSIGNED NOT NULL DEFAULT 10000000;

ALTER TABLE `acore_characters`.`shop_items`
  ADD COLUMN `allow_gold` TINYINT(1) NOT NULL DEFAULT 1 AFTER `price_copper`,
  ADD COLUMN `allow_foc` TINYINT(1) NOT NULL DEFAULT 0 AFTER `allow_gold`;

ALTER TABLE `acore_characters`.`shop_orders`
  ADD COLUMN `currency` VARCHAR(8) NOT NULL DEFAULT 'gold' AFTER `price_copper`,
  ADD COLUMN `price_foc_centi` BIGINT UNSIGNED NOT NULL DEFAULT 0 AFTER `currency`;
