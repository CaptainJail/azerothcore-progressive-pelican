-- Forja del Reino — tienda multi-artículo y administración (MySQL 8).
-- Aplicar como root antes de arrancar la API que use estas tablas.

CREATE TABLE IF NOT EXISTS `acore_characters`.`shop_items` (
  `sku` VARCHAR(64) NOT NULL,
  `kind` VARCHAR(24) NOT NULL DEFAULT 'mount',
  `name` VARCHAR(128) NOT NULL,
  `description` TEXT NULL,
  `category` VARCHAR(64) NOT NULL DEFAULT 'Monturas',
  `icon` VARCHAR(64) NOT NULL DEFAULT 'mount',
  `price_copper` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `ref_id` INT UNSIGNED NOT NULL,
  `quantity` INT UNSIGNED NOT NULL DEFAULT 1,
  `requirements` LONGTEXT NULL,
  `enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `sort_order` INT NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`sku`),
  KEY `idx_shop_items_category` (`category`, `enabled`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `acore_characters`.`shop_orders` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `account_id` INT UNSIGNED NOT NULL,
  `guid` INT UNSIGNED NOT NULL,
  `character_name` VARCHAR(64) NOT NULL,
  `sku` VARCHAR(64) NOT NULL,
  `item_name` VARCHAR(128) NOT NULL,
  `kind` VARCHAR(24) NOT NULL,
  `ref_id` INT UNSIGNED NOT NULL,
  `quantity` INT UNSIGNED NOT NULL DEFAULT 1,
  `price_copper` BIGINT UNSIGNED NOT NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'pending',
  `error` VARCHAR(255) NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `processed_at` TIMESTAMP NULL,
  PRIMARY KEY (`id`),
  KEY `idx_shop_orders_account` (`account_id`, `id`),
  KEY `idx_shop_orders_guid` (`guid`, `id`),
  KEY `idx_shop_orders_status` (`status`, `id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `acore_characters`.`shop_character_state` (
  `guid` INT UNSIGNED NOT NULL,
  `money` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `online` TINYINT(1) NOT NULL DEFAULT 0,
  `updated_at` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (`guid`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `acore_auth`.`launcher_admin_totp` (
  `account_id` INT UNSIGNED NOT NULL,
  `secret_enc` VARBINARY(128) NOT NULL,
  `nonce` VARBINARY(32) NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`account_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
