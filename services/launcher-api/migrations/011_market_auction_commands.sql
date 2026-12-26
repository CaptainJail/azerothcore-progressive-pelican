-- Forja Market (fase C++): cola de intenciones y auditoría de la Casa de Subasta.
-- Se aplica manualmente como root; el módulo mod-forja-market es el único ejecutor.
USE `acore_characters`;

CREATE TABLE IF NOT EXISTS `market_runtime_settings` (
  `id` TINYINT UNSIGNED NOT NULL,
  `write_enabled` TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB;
INSERT IGNORE INTO `market_runtime_settings` (`id`, `write_enabled`) VALUES (1, 0);

CREATE TABLE IF NOT EXISTS `market_auction_commands` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `idempotency_key` VARCHAR(128) NOT NULL,
  `request_hash` CHAR(64) NOT NULL,
  `account_id` INT UNSIGNED NOT NULL,
  `character_guid` INT UNSIGNED NOT NULL,
  `action` VARCHAR(16) NOT NULL,
  `auction_id` INT UNSIGNED NOT NULL,
  `house_id` TINYINT UNSIGNED NOT NULL,
  `amount_copper` BIGINT UNSIGNED NOT NULL,
  `expected_current_bid` BIGINT UNSIGNED NOT NULL,
  `expected_buyout` BIGINT UNSIGNED NOT NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'pending',
  `error_code` VARCHAR(64) DEFAULT NULL,
  `error_message` VARCHAR(255) DEFAULT NULL,
  `result_bidder_guid` INT UNSIGNED DEFAULT NULL,
  `result_bid_copper` BIGINT UNSIGNED DEFAULT NULL,
  `attempts` SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  `available_at` TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `claimed_at` TIMESTAMP(3) NULL DEFAULT NULL,
  `finished_at` TIMESTAMP(3) NULL DEFAULT NULL,
  `created_at` TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_market_command_idem` (`account_id`,`idempotency_key`),
  KEY `idx_market_command_queue` (`status`,`available_at`,`id`),
  KEY `idx_market_command_auction` (`auction_id`),
  CONSTRAINT `chk_market_command_action` CHECK (`action` IN ('bid','buyout')),
  CONSTRAINT `chk_market_command_status` CHECK (`status` IN ('pending','processing','completed','failed','cancelled'))
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `market_auction_events` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `command_id` BIGINT UNSIGNED NOT NULL,
  `auction_id` INT UNSIGNED NOT NULL,
  `event_type` VARCHAR(24) NOT NULL,
  `actor_guid` INT UNSIGNED NOT NULL,
  `previous_bidder_guid` INT UNSIGNED NOT NULL DEFAULT 0,
  `amount_copper` BIGINT UNSIGNED NOT NULL,
  `previous_bid_copper` BIGINT UNSIGNED NOT NULL,
  `seller_guid` INT UNSIGNED NOT NULL,
  `created_at` TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_market_event_command` (`command_id`),
  KEY `idx_market_event_auction` (`auction_id`,`created_at`),
  CONSTRAINT `fk_market_event_command` FOREIGN KEY (`command_id`) REFERENCES `market_auction_commands` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB;

-- Débito atómico del personaje desconectado. Si la condición de saldo no se
-- cumple, SIGNAL aborta la transacción completa (incluidos correos y puja).
DROP PROCEDURE IF EXISTS `forja_market_debit`;
DELIMITER $$
CREATE PROCEDURE `forja_market_debit`(
  IN p_guid INT UNSIGNED,
  IN p_account INT UNSIGNED,
  IN p_cost BIGINT UNSIGNED
)
SQL SECURITY DEFINER
BEGIN
  UPDATE `characters`
     SET `money` = `money` - p_cost
   WHERE `guid` = p_guid AND `account` = p_account AND `money` >= p_cost;
  IF ROW_COUNT() <> 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'FORJA_MARKET_DEBIT_FAILED';
  END IF;
END$$
DELIMITER ;
