-- Forge of Azeroth — economía FOC (Forge Coin): wallet, ajustes, operaciones y libro mayor.
-- Aplicar como root en acore_characters. El módulo Lua forja_economia.lua procesa las operaciones.

CREATE TABLE IF NOT EXISTS acore_characters.economy_settings (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  enabled TINYINT(1) NOT NULL DEFAULT 1,
  name VARCHAR(48) NOT NULL DEFAULT 'FOC',
  buy_rate_copper BIGINT UNSIGNED NOT NULL DEFAULT 10000,
  sell_rate_copper BIGINT UNSIGNED NOT NULL DEFAULT 9000,
  min_foc BIGINT UNSIGNED NOT NULL DEFAULT 1,
  max_foc_per_op BIGINT UNSIGNED NOT NULL DEFAULT 100000,
  icon_version INT UNSIGNED NOT NULL DEFAULT 0,
  updated_by INT UNSIGNED NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT IGNORE INTO acore_characters.economy_settings (id, enabled, name, buy_rate_copper, sell_rate_copper, min_foc, max_foc_per_op)
VALUES (1, 1, 'FOC', 10000, 9000, 1, 100000);

CREATE TABLE IF NOT EXISTS acore_characters.economy_wallets (
  account_id INT UNSIGNED NOT NULL PRIMARY KEY,
  foc_balance BIGINT UNSIGNED NOT NULL DEFAULT 0,
  foc_reserved BIGINT UNSIGNED NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS acore_characters.economy_operations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  account_id INT UNSIGNED NOT NULL,
  character_guid INT UNSIGNED NOT NULL,
  kind VARCHAR(32) NOT NULL,
  amount_foc BIGINT UNSIGNED NOT NULL,
  amount_copper BIGINT UNSIGNED NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'pending',
  error VARCHAR(255) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  processed_at TIMESTAMP NULL,
  KEY idx_economy_operations_status (status, id),
  KEY idx_economy_operations_account (account_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS acore_characters.economy_ledger (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  account_id INT UNSIGNED NOT NULL,
  character_guid INT UNSIGNED NOT NULL,
  kind VARCHAR(32) NOT NULL,
  foc_delta BIGINT NOT NULL,
  gold_delta BIGINT NOT NULL,
  ref_id BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_economy_ledger_account (account_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Permisos para el usuario de la API (ajustar el usuario si no es forja_api):
-- GRANT SELECT, INSERT, UPDATE, DELETE ON acore_characters.economy_settings TO 'forja_api'@'%';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON acore_characters.economy_wallets TO 'forja_api'@'%';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON acore_characters.economy_operations TO 'forja_api'@'%';
-- GRANT SELECT, INSERT ON acore_characters.economy_ledger TO 'forja_api'@'%';
-- FLUSH PRIVILEGES;
