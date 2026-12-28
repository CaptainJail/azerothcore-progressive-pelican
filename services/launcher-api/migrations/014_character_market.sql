-- Forge of Azeroth — mercado de personajes (precio fijo, solo FOC).
-- Aplicar UNA vez como root en acore_characters, con copia previa.
-- El módulo mod-forja-character-market es el único ejecutor de create/cancel/buy.
-- La API solo encola intenciones y consulta el estado; nunca mueve FOC ni personajes.

-- Los mensajes del PROCEDURE contienen tildes. Sin declarar la conexión, algunos
-- clientes guardan el texto como mojibake aunque la tabla sea utf8mb4.
SET NAMES utf8mb4;

USE `acore_characters`;

CREATE TABLE IF NOT EXISTS `character_market_runtime_settings` (
  `id` TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  `enabled` TINYINT(1) NOT NULL DEFAULT 0,
  `commission_bps` SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  `min_price_foc_centi` BIGINT UNSIGNED NOT NULL DEFAULT 100,
  `max_price_foc_centi` BIGINT UNSIGNED NOT NULL DEFAULT 1000000000,
  `min_level` TINYINT UNSIGNED NOT NULL DEFAULT 10,
  `max_characters_per_account` TINYINT UNSIGNED NOT NULL DEFAULT 10,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

INSERT IGNORE INTO `character_market_runtime_settings`
  (`id`,`enabled`,`commission_bps`,`min_price_foc_centi`,`max_price_foc_centi`,`min_level`,`max_characters_per_account`)
VALUES (1,0,0,100,1000000000,10,10);

CREATE TABLE IF NOT EXISTS `character_market_allowlist` (
  `account_id` INT UNSIGNED NOT NULL PRIMARY KEY,
  `enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `added_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `character_market_listings` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `character_guid` INT UNSIGNED NOT NULL,
  `character_name` VARCHAR(64) NOT NULL,
  `character_level` TINYINT UNSIGNED NOT NULL,
  `seller_account_id` INT UNSIGNED NOT NULL,
  `price_foc_centi` BIGINT UNSIGNED NOT NULL,
  `commission_bps` SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  `status` VARCHAR(16) NOT NULL DEFAULT 'active',
  `buyer_account_id` INT UNSIGNED NULL,
  `sale_id` BIGINT UNSIGNED NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `closed_at` TIMESTAMP NULL,
  `active_character_guid` INT UNSIGNED GENERATED ALWAYS AS
    (CASE WHEN `status`='active' THEN `character_guid` ELSE NULL END) STORED,
  UNIQUE KEY `uq_character_market_active_character` (`active_character_guid`),
  KEY `idx_character_market_listing_status` (`status`,`id`),
  KEY `idx_character_market_listing_seller` (`seller_account_id`,`status`,`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `character_market_commands` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `account_id` INT UNSIGNED NOT NULL,
  `idempotency_key` VARCHAR(128) NOT NULL,
  `request_hash` CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `action` VARCHAR(16) NOT NULL,
  `character_guid` INT UNSIGNED NOT NULL,
  `listing_id` BIGINT UNSIGNED NULL,
  `price_foc_centi` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `status` VARCHAR(16) NOT NULL DEFAULT 'pending',
  `result_code` VARCHAR(32) NULL,
  `result_message` VARCHAR(255) NULL,
  `attempts` TINYINT UNSIGNED NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `claimed_at` TIMESTAMP(3) NULL,
  `finished_at` TIMESTAMP(3) NULL,
  UNIQUE KEY `uq_character_market_idempotency` (`account_id`,`idempotency_key`),
  KEY `idx_character_market_command_queue` (`status`,`id`),
  KEY `idx_character_market_command_account` (`account_id`,`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `character_market_sales` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `listing_id` BIGINT UNSIGNED NOT NULL,
  `command_id` BIGINT UNSIGNED NOT NULL,
  `character_guid` INT UNSIGNED NOT NULL,
  `seller_account_id` INT UNSIGNED NOT NULL,
  `buyer_account_id` INT UNSIGNED NOT NULL,
  `price_foc_centi` BIGINT UNSIGNED NOT NULL,
  `commission_bps` SMALLINT UNSIGNED NOT NULL,
  `fee_foc_centi` BIGINT UNSIGNED NOT NULL,
  `seller_net_foc_centi` BIGINT UNSIGNED NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY `uq_character_market_sale_listing` (`listing_id`),
  UNIQUE KEY `uq_character_market_sale_command` (`command_id`),
  KEY `idx_character_market_sale_buyer` (`buyer_account_id`,`id`),
  KEY `idx_character_market_sale_seller` (`seller_account_id`,`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS `character_market_events` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `listing_id` BIGINT UNSIGNED NULL,
  `command_id` BIGINT UNSIGNED NOT NULL,
  `event_type` VARCHAR(32) NOT NULL,
  `actor_account_id` INT UNSIGNED NOT NULL,
  `character_guid` INT UNSIGNED NOT NULL,
  `price_foc_centi` BIGINT UNSIGNED NOT NULL DEFAULT 0,
  `detail` VARCHAR(255) NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY `idx_character_market_events_listing` (`listing_id`,`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

DELIMITER $$

DROP PROCEDURE IF EXISTS `forja_character_market_execute`$$
CREATE PROCEDURE `forja_character_market_execute`(IN p_command BIGINT UNSIGNED)
SQL SECURITY DEFINER
BEGIN
  DECLARE v_action VARCHAR(16) DEFAULT '';
  DECLARE v_actor INT UNSIGNED DEFAULT 0;
  DECLARE v_guid INT UNSIGNED DEFAULT 0;
  DECLARE v_listing BIGINT UNSIGNED DEFAULT 0;
  DECLARE v_price BIGINT UNSIGNED DEFAULT 0;
  DECLARE v_runtime_enabled TINYINT UNSIGNED DEFAULT 0;
  DECLARE v_economy_enabled TINYINT UNSIGNED DEFAULT 0;
  DECLARE v_commission_bps SMALLINT UNSIGNED DEFAULT 0;
  DECLARE v_min_price BIGINT UNSIGNED DEFAULT 0;
  DECLARE v_max_price BIGINT UNSIGNED DEFAULT 0;
  DECLARE v_min_level TINYINT UNSIGNED DEFAULT 0;
  DECLARE v_max_characters TINYINT UNSIGNED DEFAULT 0;
  DECLARE v_allowed INT UNSIGNED DEFAULT 0;
  DECLARE v_char_account INT UNSIGNED DEFAULT 0;
  DECLARE v_char_online TINYINT UNSIGNED DEFAULT 0;
  DECLARE v_char_level TINYINT UNSIGNED DEFAULT 0;
  DECLARE v_char_name VARCHAR(64) DEFAULT '';
  DECLARE v_listing_character INT UNSIGNED DEFAULT 0;
  DECLARE v_listing_seller INT UNSIGNED DEFAULT 0;
  DECLARE v_listing_price BIGINT UNSIGNED DEFAULT 0;
  DECLARE v_listing_commission SMALLINT UNSIGNED DEFAULT 0;
  DECLARE v_listing_status VARCHAR(16) DEFAULT '';
  DECLARE v_buyer_balance BIGINT UNSIGNED DEFAULT 0;
  DECLARE v_buyer_reserved BIGINT UNSIGNED DEFAULT 0;
  DECLARE v_buyer_characters INT UNSIGNED DEFAULT 0;
  DECLARE v_fee BIGINT UNSIGNED DEFAULT 0;
  DECLARE v_net BIGINT UNSIGNED DEFAULT 0;
  DECLARE v_sale BIGINT UNSIGNED DEFAULT 0;
  DECLARE v_error VARCHAR(255) DEFAULT '';

  -- Errores de negocio explícitos (SQLSTATE 45001): se revierte todo y el
  -- recibo queda fallido con un mensaje apto para mostrar al usuario.
  DECLARE EXIT HANDLER FOR SQLSTATE '45001'
  BEGIN
    GET DIAGNOSTICS CONDITION 1 v_error = MESSAGE_TEXT;
    ROLLBACK;
    UPDATE `character_market_commands`
       SET `status`='failed', `result_code`='REJECTED', `result_message`=LEFT(v_error,255), `finished_at`=NOW(3)
     WHERE `id`=p_command AND `status`='processing';
  END;
  DECLARE EXIT HANDLER FOR NOT FOUND
  BEGIN
    ROLLBACK;
    UPDATE `character_market_commands`
       SET `status`='failed', `result_code`='REJECTED', `result_message`='El personaje o la publicación ya no existe.', `finished_at`=NOW(3)
     WHERE `id`=p_command AND `status`='processing';
  END;
  -- Errores inesperados: nunca exponer SQL ni nombres de tablas en la interfaz.
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    UPDATE `character_market_commands`
       SET `status`='failed', `result_code`='DATABASE_ERROR', `result_message`='No se pudo completar la operación; no se modificó ningún personaje ni FOC.', `finished_at`=NOW(3)
     WHERE `id`=p_command AND `status`='processing';
  END;

  START TRANSACTION;

  SELECT `action`,`account_id`,`character_guid`,`listing_id`,`price_foc_centi`
    INTO v_action,v_actor,v_guid,v_listing,v_price
    FROM `character_market_commands`
   WHERE `id`=p_command AND `status`='processing'
   FOR UPDATE;

  IF v_action = 'create' THEN
    SELECT `enabled`,`commission_bps`,`min_price_foc_centi`,`max_price_foc_centi`,`min_level`,`max_characters_per_account`
      INTO v_runtime_enabled,v_commission_bps,v_min_price,v_max_price,v_min_level,v_max_characters
      FROM `character_market_runtime_settings` WHERE `id`=1 FOR UPDATE;
    IF v_runtime_enabled <> 1 THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='El mercado de personajes no está habilitado.';
    END IF;
    SELECT CAST(`enabled` AS UNSIGNED) INTO v_economy_enabled FROM `economy_settings` WHERE `id`=1 FOR UPDATE;
    IF v_economy_enabled <> 1 THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='La economía FOC está desactivada.';
    END IF;
    SELECT COUNT(*) INTO v_allowed FROM `character_market_allowlist` WHERE `account_id`=v_actor AND `enabled`=1;
    IF v_allowed <> 1 THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='Tu cuenta todavía no está incluida en el mercado de personajes.';
    END IF;
    IF v_commission_bps > 10000 THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='La comisión configurada no es válida.';
    END IF;
    IF v_price < v_min_price OR v_price > v_max_price OR v_price > 9000000000000000000 THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='El precio no está dentro de los límites permitidos.';
    END IF;
    SELECT `account`,`online`,`level`,`name`
      INTO v_char_account,v_char_online,v_char_level,v_char_name
      FROM `characters` WHERE `guid`=v_guid FOR UPDATE;
    IF v_char_account <> v_actor THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='El personaje ya no pertenece a tu cuenta.';
    END IF;
    IF v_char_online <> 0 THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='El personaje debe estar desconectado para publicarlo.';
    END IF;
    IF v_char_level < v_min_level THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='El personaje no alcanza el nivel mínimo para publicarse.';
    END IF;
    IF EXISTS (SELECT 1 FROM `mail` WHERE `receiver`=v_guid) THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='El buzón del personaje debe estar vacío antes de publicarlo.';
    END IF;
    IF EXISTS (SELECT 1 FROM `auctionhouse` WHERE `itemowner`=v_guid OR `buyguid`=v_guid) THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='El personaje tiene subastas o pujas pendientes.';
    END IF;
    IF EXISTS (SELECT 1 FROM `guild_member` WHERE `guid`=v_guid) THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='Sal del gremio antes de publicar el personaje.';
    END IF;
    IF EXISTS (SELECT 1 FROM `arena_team_member` WHERE `guid`=v_guid) THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='Sal de tu equipo de arena antes de publicar el personaje.';
    END IF;
    IF EXISTS (SELECT 1 FROM `shop_orders` WHERE `guid`=v_guid AND `status` IN ('pending','processing')) THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='El personaje tiene una compra de tienda pendiente.';
    END IF;
    IF EXISTS (SELECT 1 FROM `economy_operations`
                WHERE (`character_guid`=v_guid OR `target_guid`=v_guid)
                  AND `status` IN ('pending','processing')) THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='El personaje tiene una operación económica pendiente.';
    END IF;

    -- Custodia: el personaje deja de pertenecer al vendedor en la misma
    -- transacción que crea la publicación. La cuenta 0 no puede autenticarse.
    UPDATE `characters` SET `account`=0 WHERE `guid`=v_guid AND `account`=v_actor;
    IF ROW_COUNT() <> 1 THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='El personaje cambió de cuenta durante la publicación.';
    END IF;
    INSERT INTO `character_market_listings`
      (`character_guid`,`character_name`,`character_level`,`seller_account_id`,`price_foc_centi`,`commission_bps`,`status`)
      VALUES (v_guid,v_char_name,v_char_level,v_actor,v_price,v_commission_bps,'active');
    SET v_listing=LAST_INSERT_ID();
    INSERT INTO `character_market_events`
      (`listing_id`,`command_id`,`event_type`,`actor_account_id`,`character_guid`,`price_foc_centi`)
      VALUES (v_listing,p_command,'listed',v_actor,v_guid,v_price);
    UPDATE `character_market_commands`
       SET `status`='completed', `listing_id`=v_listing, `result_code`='LISTED',
           `result_message`='Personaje publicado y retirado de tu cuenta hasta que se venda o canceles.', `finished_at`=NOW(3)
     WHERE `id`=p_command AND `status`='processing';
    IF ROW_COUNT() <> 1 THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='El recibo cambió de estado.';
    END IF;
    COMMIT;

  ELSEIF v_action = 'cancel' THEN
    SELECT `character_guid`,`seller_account_id`,`price_foc_centi`,`status`
      INTO v_listing_character,v_listing_seller,v_listing_price,v_listing_status
      FROM `character_market_listings` WHERE `id`=v_listing FOR UPDATE;
    IF v_listing_seller <> v_actor OR v_listing_character <> v_guid THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='La publicación no pertenece a tu cuenta.';
    END IF;
    IF v_listing_status <> 'active' THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='La publicación ya no está activa.';
    END IF;
    UPDATE `characters` SET `account`=v_listing_seller WHERE `guid`=v_listing_character AND `account`=0;
    IF ROW_COUNT() <> 1 THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='El personaje no está en custodia; no se modificó la publicación.';
    END IF;
    UPDATE `character_market_listings`
       SET `status`='cancelled', `closed_at`=NOW() WHERE `id`=v_listing AND `status`='active';
    IF ROW_COUNT() <> 1 THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='La publicación cambió durante la cancelación.';
    END IF;
    INSERT INTO `character_market_events`
      (`listing_id`,`command_id`,`event_type`,`actor_account_id`,`character_guid`,`price_foc_centi`)
      VALUES (v_listing,p_command,'cancelled',v_actor,v_guid,v_listing_price);
    UPDATE `character_market_commands`
       SET `status`='completed', `result_code`='CANCELLED',
           `result_message`='Publicación cancelada; el personaje volvió a tu cuenta.', `finished_at`=NOW(3)
     WHERE `id`=p_command AND `status`='processing';
    COMMIT;

  ELSEIF v_action = 'buy' THEN
    SELECT `enabled`,`commission_bps`,`min_price_foc_centi`,`max_price_foc_centi`,`min_level`,`max_characters_per_account`
      INTO v_runtime_enabled,v_commission_bps,v_min_price,v_max_price,v_min_level,v_max_characters
      FROM `character_market_runtime_settings` WHERE `id`=1 FOR UPDATE;
    IF v_runtime_enabled <> 1 THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='El mercado de personajes no está habilitado.';
    END IF;
    SELECT CAST(`enabled` AS UNSIGNED) INTO v_economy_enabled FROM `economy_settings` WHERE `id`=1 FOR UPDATE;
    IF v_economy_enabled <> 1 THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='La economía FOC está desactivada.';
    END IF;
    SELECT COUNT(*) INTO v_allowed FROM `character_market_allowlist` WHERE `account_id`=v_actor AND `enabled`=1;
    IF v_allowed <> 1 THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='Tu cuenta todavía no está incluida en el mercado de personajes.';
    END IF;
    SELECT `character_guid`,`seller_account_id`,`price_foc_centi`,`commission_bps`,`status`
      INTO v_listing_character,v_listing_seller,v_listing_price,v_listing_commission,v_listing_status
      FROM `character_market_listings` WHERE `id`=v_listing FOR UPDATE;
    IF v_listing_status <> 'active' THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='El personaje ya no está disponible para compra.';
    END IF;
    IF v_listing_seller = v_actor THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='No puedes comprar un personaje de tu propia cuenta.';
    END IF;
    IF v_price <> v_listing_price OR v_listing_price < v_min_price OR v_listing_price > v_max_price OR v_listing_price > 9000000000000000000 THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='El precio cambió. Actualiza el mercado antes de continuar.';
    END IF;
    IF v_listing_commission > 10000 THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='La comisión configurada no es válida.';
    END IF;
    SELECT COUNT(*) INTO v_buyer_characters FROM `characters` WHERE `account`=v_actor;
    IF v_buyer_characters >= v_max_characters THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='Tu cuenta ya alcanzó el máximo de personajes.';
    END IF;

    INSERT IGNORE INTO `economy_wallets` (`account_id`,`foc_balance_centi`,`foc_reserved_centi`) VALUES (v_actor,0,0);
    SELECT `foc_balance_centi`,`foc_reserved_centi`
      INTO v_buyer_balance,v_buyer_reserved
      FROM `economy_wallets` WHERE `account_id`=v_actor FOR UPDATE;
    IF v_buyer_balance < v_buyer_reserved OR v_buyer_balance - v_buyer_reserved < v_listing_price THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='No tienes saldo FOC disponible suficiente para comprar este personaje.';
    END IF;
    SELECT `account`,`online` INTO v_char_account,v_char_online
      FROM `characters` WHERE `guid`=v_listing_character FOR UPDATE;
    IF v_char_account <> 0 OR v_char_online <> 0 THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='El personaje no está en custodia disponible; no se realizó ningún cobro.';
    END IF;

    SET v_fee = FLOOR((v_listing_price * v_listing_commission) / 10000);
    SET v_net = v_listing_price - v_fee;
    UPDATE `economy_wallets`
       SET `foc_balance_centi`=`foc_balance_centi`-v_listing_price
     WHERE `account_id`=v_actor AND `foc_balance_centi`>=`foc_reserved_centi`
       AND `foc_balance_centi`-`foc_reserved_centi`>=v_listing_price;
    IF ROW_COUNT() <> 1 THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='El saldo FOC cambió durante la compra. Inténtalo de nuevo.';
    END IF;
    INSERT INTO `economy_wallets` (`account_id`,`foc_balance_centi`,`foc_reserved_centi`)
      VALUES (v_listing_seller,v_net,0)
      ON DUPLICATE KEY UPDATE `foc_balance_centi`=`foc_balance_centi`+VALUES(`foc_balance_centi`);
    INSERT INTO `character_market_sales`
      (`listing_id`,`command_id`,`character_guid`,`seller_account_id`,`buyer_account_id`,`price_foc_centi`,`commission_bps`,`fee_foc_centi`,`seller_net_foc_centi`)
      VALUES (v_listing,p_command,v_listing_character,v_listing_seller,v_actor,v_listing_price,v_listing_commission,v_fee,v_net);
    SET v_sale=LAST_INSERT_ID();
    INSERT INTO `economy_ledger` (`account_id`,`character_guid`,`kind`,`foc_delta_centi`,`gold_delta`,`ref_id`)
      VALUES (v_actor,v_listing_character,'character_sale_buy',-CAST(v_listing_price AS SIGNED),0,v_sale);
    INSERT INTO `economy_ledger` (`account_id`,`character_guid`,`kind`,`foc_delta_centi`,`gold_delta`,`ref_id`)
      VALUES (v_listing_seller,v_listing_character,'character_sale_sell',CAST(v_net AS SIGNED),0,v_sale);
    UPDATE `characters` SET `account`=v_actor WHERE `guid`=v_listing_character AND `account`=0 AND `online`=0;
    IF ROW_COUNT() <> 1 THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='El personaje cambió durante la compra; el cobro fue revertido.';
    END IF;
    UPDATE `character_market_listings`
       SET `status`='sold', `buyer_account_id`=v_actor, `sale_id`=v_sale, `closed_at`=NOW()
     WHERE `id`=v_listing AND `status`='active';
    IF ROW_COUNT() <> 1 THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='La publicación cambió durante la compra; el cobro fue revertido.';
    END IF;
    INSERT INTO `character_market_events`
      (`listing_id`,`command_id`,`event_type`,`actor_account_id`,`character_guid`,`price_foc_centi`,`detail`)
      VALUES (v_listing,p_command,'sold',v_actor,v_listing_character,v_listing_price,CONCAT('Vendedor ',v_listing_seller,'; bruto ',v_listing_price,'; comision ',v_fee,'; neto ',v_net));
    UPDATE `character_market_commands`
       SET `status`='completed', `result_code`='SOLD',
           `result_message`='Compra completada; el personaje ya pertenece a tu cuenta.', `finished_at`=NOW(3)
     WHERE `id`=p_command AND `status`='processing';
    IF ROW_COUNT() <> 1 THEN
      SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='El recibo cambió de estado.';
    END IF;
    COMMIT;

  ELSE
    SIGNAL SQLSTATE '45001' SET MESSAGE_TEXT='Acción de mercado desconocida.';
  END IF;
END$$

DELIMITER ;

-- El usuario de la API (forja_api) no necesita privilegios de escritura directa
-- sobre personajes, carteras, ventas ni auditoría. Solo lee estado y encola:
--   GRANT SELECT ON acore_characters.character_market_runtime_settings TO 'forja_api'@'%';
--   GRANT SELECT ON acore_characters.character_market_allowlist TO 'forja_api'@'%';
--   GRANT SELECT, INSERT ON acore_characters.character_market_commands TO 'forja_api'@'%';
--   GRANT SELECT ON acore_characters.character_market_listings TO 'forja_api'@'%';
--   GRANT SELECT ON acore_characters.character_market_sales TO 'forja_api'@'%';
-- La lectura de elegibilidad necesita además SELECT en mail, guild_member y
-- arena_team_member:
--   GRANT SELECT ON acore_characters.mail TO 'forja_api'@'%';
--   GRANT SELECT ON acore_characters.guild_member TO 'forja_api'@'%';
--   GRANT SELECT ON acore_characters.arena_team_member TO 'forja_api'@'%';
-- El PROCEDURE y las tablas de negocio solo los usa el
-- trabajador del mundo; la API nunca recibe EXECUTE ni UPDATE/DELETE aquí.
-- Aplicar esos GRANT una vez como root y FLUSH PRIVILEGES (no se ejecutan en
-- esta migración para no asumir el nombre/host de la cuenta en otros entornos).
