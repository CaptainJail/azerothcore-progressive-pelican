-- ---------------------------------------------------------------------------
-- Bases de datos para AzerothCore Progresivo
-- Ejecutar como administrador de MySQL (por ejemplo, root) en el servidor MySQL.
--
-- ANTES DE EJECUTAR:
--   1) Cambia 'CAMBIAR_ESTA_CLAVE' por una contraseña larga y aleatoria.
--   2) Si usas otros nombres de bases o de usuario, cámbialos aquí y en el egg.
--   3) El host '%' permite conexiones remotas. Si tu nodo tiene IP fija,
--      restringe el usuario a esa IP en lugar de '%'.
-- ---------------------------------------------------------------------------

CREATE DATABASE IF NOT EXISTS `acore_auth`       CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS `acore_world`      CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS `acore_characters` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS `acore_playerbots` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE USER IF NOT EXISTS 'acore'@'%' IDENTIFIED BY 'CAMBIAR_ESTA_CLAVE';
ALTER USER 'acore'@'%' IDENTIFIED BY 'CAMBIAR_ESTA_CLAVE';

GRANT ALL PRIVILEGES ON `acore_auth`.*       TO 'acore'@'%';
GRANT ALL PRIVILEGES ON `acore_world`.*      TO 'acore'@'%';
GRANT ALL PRIVILEGES ON `acore_characters`.* TO 'acore'@'%';
GRANT ALL PRIVILEGES ON `acore_playerbots`.* TO 'acore'@'%';

FLUSH PRIVILEGES;
