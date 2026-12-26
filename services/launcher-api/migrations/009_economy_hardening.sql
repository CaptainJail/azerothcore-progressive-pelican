-- Forge of Azeroth — refuerzo de concurrencia económica (API 0.8.1).
-- Aplicar UNA sola vez como root, con copia previa y sin pedidos u operaciones
-- activos duplicados. Los valores NULL no colisionan en índices únicos: solo
-- existe un pedido activo por personaje+artículo y una operación activa por objeto.

SET NAMES utf8mb4;

ALTER TABLE `acore_characters`.`shop_orders`
  ADD COLUMN `active_lock` VARCHAR(96)
    GENERATED ALWAYS AS (
      CASE
        WHEN `status` IN ('pending', 'processing') THEN CONCAT(`guid`, ':', `sku`)
        ELSE NULL
      END
    ) STORED,
  ADD UNIQUE KEY `uq_shop_orders_active` (`active_lock`);

ALTER TABLE `acore_characters`.`economy_operations`
  ADD COLUMN `active_item_guid` BIGINT UNSIGNED
    GENERATED ALWAYS AS (
      CASE
        WHEN `status` IN ('pending', 'processing') AND `item_guid` IS NOT NULL THEN `item_guid`
        ELSE NULL
      END
    ) STORED,
  ADD UNIQUE KEY `uq_economy_operations_active_item` (`active_item_guid`);

-- Una operación/pedido solo puede generar un asiento de cada tipo.
ALTER TABLE `acore_characters`.`economy_ledger`
  ADD UNIQUE KEY `uq_economy_ledger_ref` (`kind`, `ref_id`);
