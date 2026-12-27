-- Forja Market: activación gradual por cuenta, además del interruptor global.
-- Sin una fila habilitada aquí, la API rechaza nuevas órdenes y el módulo
-- tampoco ejecuta una orden pendiente aunque write_enabled sea 1.
USE `acore_characters`;

CREATE TABLE IF NOT EXISTS `market_write_allowlist` (
  `account_id` INT UNSIGNED NOT NULL,
  `enabled` TINYINT UNSIGNED NOT NULL DEFAULT 1,
  `note` VARCHAR(120) NOT NULL DEFAULT '',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`account_id`),
  CONSTRAINT `chk_market_allowlist_enabled` CHECK (`enabled` IN (0,1))
) ENGINE=InnoDB;
