-- Forge of Azeroth — movimientos de inventario/baúl atómicos (API 0.8.1).
-- Aplicar UNA vez como root. Los CALL se hacen desde forja_economia.lua mientras
-- la operación ya está en estado 'processing'. Cualquier error revierte TODO el
-- movimiento y deja la operación fallida; nunca queda un objeto duplicado o perdido.

USE `acore_characters`;

DELIMITER $$

DROP PROCEDURE IF EXISTS `forja_vault_deposit`$$
CREATE PROCEDURE `forja_vault_deposit`(IN p_op BIGINT UNSIGNED)
SQL SECURITY DEFINER
BEGIN
  DECLARE v_account INT UNSIGNED DEFAULT 0;
  DECLARE v_guid INT UNSIGNED DEFAULT 0;
  DECLARE v_item BIGINT UNSIGNED DEFAULT 0;
  DECLARE v_entry INT UNSIGNED DEFAULT 0;
  DECLARE v_count INT UNSIGNED DEFAULT 0;
  DECLARE v_capacity INT UNSIGNED DEFAULT 0;
  DECLARE v_used INT UNSIGNED DEFAULT 0;

  DECLARE EXIT HANDLER FOR NOT FOUND
  BEGIN
    ROLLBACK;
    UPDATE `economy_operations` SET `status`='failed', `error`='No se encontraron los datos necesarios; movimiento revertido.', `processed_at`=NOW() WHERE `id`=p_op AND `status`='processing';
  END;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    UPDATE `economy_operations`
       SET `status`='failed', `error`='No se pudo guardar el objeto en el baúl; movimiento revertido.', `processed_at`=NOW()
     WHERE `id`=p_op AND `status`='processing';
  END;

  START TRANSACTION;
  SELECT `account_id`, `character_guid`, `item_guid`
    INTO v_account, v_guid, v_item
    FROM `economy_operations`
   WHERE `id`=p_op AND `status`='processing' AND `kind`='vault_deposit' AND `item_guid` IS NOT NULL
   FOR UPDATE;

  SELECT CAST(`vault_capacity` AS UNSIGNED) INTO v_capacity
    FROM `economy_settings` WHERE `id`=1 FOR UPDATE;
  SELECT COUNT(*) INTO v_used FROM `economy_vault_items` WHERE `account_id`=v_account;
  IF v_used >= v_capacity THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='El baúl está lleno.';
  END IF;

  SELECT ii.`itemEntry`, ii.`count`
    INTO v_entry, v_count
    FROM `character_inventory` ci
    JOIN `item_instance` ii ON ii.`guid`=ci.`item`
   WHERE ci.`guid`=v_guid AND ci.`item`=v_item
     AND NOT (ci.`bag`=0 AND ci.`slot` IN (19,20,21,22,63,64,65,66,67,68))
   FOR UPDATE;

  INSERT INTO `economy_vault_items` (`account_id`,`item_guid`,`item_entry`,`count`,`stored_by_guid`)
  VALUES (v_account, v_item, v_entry, v_count, v_guid);
  DELETE FROM `character_inventory` WHERE `guid`=v_guid AND `item`=v_item;
  IF ROW_COUNT() <> 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='El objeto cambió durante el depósito.';
  END IF;

  UPDATE `economy_operations`
     SET `status`='completed', `error`=NULL, `processed_at`=NOW()
   WHERE `id`=p_op AND `status`='processing';
  IF ROW_COUNT() <> 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='La operación cambió de estado.';
  END IF;
  COMMIT;
END$$

DROP PROCEDURE IF EXISTS `forja_vault_withdraw`$$
CREATE PROCEDURE `forja_vault_withdraw`(IN p_op BIGINT UNSIGNED)
SQL SECURITY DEFINER
BEGIN
  DECLARE v_account INT UNSIGNED DEFAULT 0;
  DECLARE v_guid INT UNSIGNED DEFAULT 0;
  DECLARE v_item BIGINT UNSIGNED DEFAULT 0;
  DECLARE v_slot INT DEFAULT 0;
  DECLARE v_slot_i INT DEFAULT 23;
  DECLARE v_booked INT UNSIGNED DEFAULT 0;

  DECLARE EXIT HANDLER FOR NOT FOUND
  BEGIN
    ROLLBACK;
    UPDATE `economy_operations` SET `status`='failed', `error`='No se encontraron los datos necesarios; movimiento revertido.', `processed_at`=NOW() WHERE `id`=p_op AND `status`='processing';
  END;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    UPDATE `economy_operations`
       SET `status`='failed', `error`='No se pudo retirar el objeto del baúl; movimiento revertido.', `processed_at`=NOW()
     WHERE `id`=p_op AND `status`='processing';
  END;

  START TRANSACTION;
  SELECT `account_id`, `character_guid`, `item_guid`
    INTO v_account, v_guid, v_item
    FROM `economy_operations`
   WHERE `id`=p_op AND `status`='processing' AND `kind`='vault_withdraw' AND `item_guid` IS NOT NULL
   FOR UPDATE;

  IF NOT EXISTS (SELECT 1 FROM `characters` WHERE `guid`=v_guid AND `account`=v_account) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='El personaje ya no pertenece a la cuenta.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM `economy_vault_items` WHERE `account_id`=v_account AND `item_guid`=v_item FOR UPDATE) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='El objeto ya no está en el baúl.';
  END IF;
  IF EXISTS (SELECT 1 FROM `character_inventory` WHERE `item`=v_item) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='El objeto ya está en un inventario.';
  END IF;

  WHILE v_slot_i <= 38 AND v_slot=0 DO
    IF NOT EXISTS (SELECT 1 FROM `character_inventory` WHERE `guid`=v_guid AND `bag`=0 AND `slot`=v_slot_i) THEN
      SET v_slot=v_slot_i;
    END IF;
    SET v_slot_i=v_slot_i+1;
  END WHILE;
  IF v_slot=0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='La mochila está llena.';
  END IF;

  INSERT INTO `character_inventory` (`guid`,`bag`,`slot`,`item`) VALUES (v_guid,0,v_slot,v_item);
  DELETE FROM `economy_vault_items` WHERE `account_id`=v_account AND `item_guid`=v_item;
  IF ROW_COUNT() <> 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='El objeto cambió durante el retiro.';
  END IF;

  UPDATE `economy_operations`
     SET `status`='completed', `error`=NULL, `processed_at`=NOW()
   WHERE `id`=p_op AND `status`='processing';
  IF ROW_COUNT() <> 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='La operación cambió de estado.';
  END IF;
  COMMIT;
END$$

DROP PROCEDURE IF EXISTS `forja_item_transfer`$$
CREATE PROCEDURE `forja_item_transfer`(IN p_op BIGINT UNSIGNED)
SQL SECURITY DEFINER
BEGIN
  DECLARE v_account INT UNSIGNED DEFAULT 0;
  DECLARE v_source INT UNSIGNED DEFAULT 0;
  DECLARE v_target INT UNSIGNED DEFAULT 0;
  DECLARE v_item BIGINT UNSIGNED DEFAULT 0;
  DECLARE v_fee BIGINT UNSIGNED DEFAULT 0;
  DECLARE v_slot INT DEFAULT 0;
  DECLARE v_slot_i INT DEFAULT 23;
  DECLARE v_money BIGINT UNSIGNED DEFAULT 0;
  DECLARE v_acct INT UNSIGNED DEFAULT 0;

  DECLARE EXIT HANDLER FOR NOT FOUND
  BEGIN
    ROLLBACK;
    UPDATE `economy_operations` SET `status`='failed', `error`='No se encontraron los datos necesarios; movimiento revertido.', `processed_at`=NOW() WHERE `id`=p_op AND `status`='processing';
  END;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    UPDATE `economy_operations`
       SET `status`='failed', `error`='No se pudo transferir el objeto; movimiento y comisión revertidos.', `processed_at`=NOW()
     WHERE `id`=p_op AND `status`='processing';
  END;

  START TRANSACTION;
  SELECT `account_id`, `character_guid`, `target_guid`, `item_guid`, `fee_copper`
    INTO v_account, v_source, v_target, v_item, v_fee
    FROM `economy_operations`
   WHERE `id`=p_op AND `status`='processing' AND `kind`='item_transfer'
     AND `item_guid` IS NOT NULL AND `target_guid` IS NOT NULL
   FOR UPDATE;

  IF v_source=v_target THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Origen y destino no pueden coincidir.';
  END IF;
  SELECT `account`, `money` INTO v_acct, v_money
    FROM `characters` WHERE `guid`=v_source FOR UPDATE;
  IF v_acct <> v_account OR v_money < v_fee THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='El emisor no pertenece a la cuenta o no tiene oro para la comisión.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM `characters` WHERE `guid`=v_target FOR UPDATE) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='El personaje destinatario ya no existe.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM `character_inventory` ci JOIN `item_instance` ii ON ii.`guid`=ci.`item`
     WHERE ci.`guid`=v_source AND ci.`item`=v_item
       AND NOT (ci.`bag`=0 AND ci.`slot` IN (19,20,21,22,63,64,65,66,67,68)) FOR UPDATE
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='El objeto ya no está en el inventario emisor.';
  END IF;

  WHILE v_slot_i <= 38 AND v_slot=0 DO
    IF NOT EXISTS (SELECT 1 FROM `character_inventory` WHERE `guid`=v_target AND `bag`=0 AND `slot`=v_slot_i) THEN
      SET v_slot=v_slot_i;
    END IF;
    SET v_slot_i=v_slot_i+1;
  END WHILE;
  IF v_slot=0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='La mochila destinataria está llena.';
  END IF;

  UPDATE `character_inventory` SET `guid`=v_target, `bag`=0, `slot`=v_slot
   WHERE `guid`=v_source AND `item`=v_item;
  IF ROW_COUNT() <> 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='El objeto cambió durante el traspaso.';
  END IF;
  IF v_fee > 0 THEN
    UPDATE `characters` SET `money`=`money`-v_fee WHERE `guid`=v_source AND `money`>=v_fee;
    IF ROW_COUNT() <> 1 THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='No se pudo cobrar la comisión.';
    END IF;
    INSERT INTO `economy_ledger` (`account_id`,`character_guid`,`kind`,`foc_delta_centi`,`gold_delta`,`ref_id`)
    VALUES (v_account,v_source,'item_transfer_fee',0,-CAST(v_fee AS SIGNED),p_op);
  END IF;

  UPDATE `economy_operations`
     SET `status`='completed', `error`=NULL, `processed_at`=NOW()
   WHERE `id`=p_op AND `status`='processing';
  IF ROW_COUNT() <> 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='La operación cambió de estado.';
  END IF;
  COMMIT;
END$$

DELIMITER ;
