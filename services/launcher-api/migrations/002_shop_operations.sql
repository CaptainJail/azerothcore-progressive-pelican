-- Forja del Reino — operación de tienda: estado en vivo, heartbeat, ajustes y auditoría.
-- Aplicar como root después de 001_shop_tables.sql.

SET NAMES utf8mb4;

ALTER TABLE `acore_characters`.`shop_character_state`
  ADD COLUMN `level` TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER `money`,
  ADD COLUMN `race` TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER `level`,
  ADD COLUMN `class` TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER `race`,
  ADD COLUMN `riding` SMALLINT UNSIGNED NOT NULL DEFAULT 0 AFTER `class`;

ALTER TABLE `acore_characters`.`shop_orders`
  ADD COLUMN `attempts` INT UNSIGNED NOT NULL DEFAULT 0 AFTER `status`;

CREATE TABLE IF NOT EXISTS `acore_characters`.`shop_settings` (
  `id` TINYINT UNSIGNED NOT NULL DEFAULT 1,
  `enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `mail_subject` VARCHAR(128) NOT NULL DEFAULT 'Compra en Forja del Reino',
  `mail_body` VARCHAR(500) NOT NULL DEFAULT 'Has comprado {item} x{quantity}. El artículo llega por correo del reino. ¡Disfrútalo!',
  `updated_by` INT UNSIGNED NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO `acore_characters`.`shop_settings` (`id`, `enabled`, `mail_subject`, `mail_body`) VALUES (1, 1, 'Compra en Forja del Reino', 'Has comprado {item} x{quantity}. El artículo llega por correo del reino. ¡Disfrútalo!');

CREATE TABLE IF NOT EXISTS `acore_characters`.`shop_bridge_heartbeat` (
  `id` TINYINT UNSIGNED NOT NULL DEFAULT 1,
  `last_seen` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `online_players` INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO `acore_characters`.`shop_bridge_heartbeat` (`id`, `last_seen`, `online_players`) VALUES (1, 0, 0);

CREATE TABLE IF NOT EXISTS `acore_characters`.`shop_admin_audit` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `account_id` INT UNSIGNED NOT NULL,
  `action` VARCHAR(64) NOT NULL,
  `target` VARCHAR(128) NULL,
  `detail` VARCHAR(500) NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_shop_admin_audit_created` (`created_at`),
  KEY `idx_shop_admin_audit_account` (`account_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
