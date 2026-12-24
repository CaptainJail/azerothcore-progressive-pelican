-- Forge of Azeroth — mensajes del launcher para amigos de WoW.
-- Aplicar como root en acore_characters.

CREATE TABLE IF NOT EXISTS `acore_characters`.`launcher_friend_messages` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `from_guid` INT UNSIGNED NOT NULL,
  `from_name` VARCHAR(64) NOT NULL,
  `to_guid` INT UNSIGNED NOT NULL,
  `message` VARCHAR(255) NOT NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'pending',
  `error` VARCHAR(255) NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `delivered_at` TIMESTAMP NULL,
  KEY `idx_launcher_friend_messages_status` (`status`, `id`),
  KEY `idx_launcher_friend_messages_pair` (`from_guid`, `to_guid`, `id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Permisos para el usuario de la API:
-- GRANT SELECT, INSERT, UPDATE, DELETE ON acore_characters.launcher_friend_messages TO 'forja_api'@'%';
-- FLUSH PRIVILEGES;
