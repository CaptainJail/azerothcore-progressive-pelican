-- Forge of Azeroth — Fase 3: baúl del launcher, traspasos de objetos y envío de oro.
-- Aplicar como root en el servidor MySQL (las tablas están en acore_characters).

ALTER TABLE `acore_characters`.`economy_settings`
  ADD COLUMN `vault_capacity` INT UNSIGNED NOT NULL DEFAULT 40,
  ADD COLUMN `item_transfer_fee_copper` BIGINT UNSIGNED NOT NULL DEFAULT 5000,
  ADD COLUMN `gold_send_fee_copper` BIGINT UNSIGNED NOT NULL DEFAULT 50;

ALTER TABLE `acore_characters`.`economy_operations`
  ADD COLUMN `target_guid` INT UNSIGNED NULL AFTER `character_guid`,
  ADD COLUMN `item_guid` BIGINT UNSIGNED NULL AFTER `target_guid`,
  ADD COLUMN `fee_copper` BIGINT UNSIGNED NOT NULL DEFAULT 0 AFTER `amount_copper`;

CREATE TABLE IF NOT EXISTS `acore_characters`.`economy_vault_items` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `account_id` INT UNSIGNED NOT NULL,
  `item_guid` BIGINT UNSIGNED NOT NULL,
  `item_entry` INT UNSIGNED NOT NULL,
  `count` INT UNSIGNED NOT NULL DEFAULT 1,
  `stored_by_guid` INT UNSIGNED NOT NULL,
  `stored_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY `uq_vault_item` (`item_guid`),
  KEY `idx_vault_account` (`account_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Permisos para el usuario de la API (ejecutar como root; ajustar si el usuario no es forja_api):
-- GRANT SELECT, INSERT, UPDATE, DELETE ON acore_characters.economy_vault_items TO 'forja_api'@'%';
-- FLUSH PRIVILEGES;
