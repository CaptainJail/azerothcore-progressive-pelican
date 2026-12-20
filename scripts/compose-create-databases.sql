-- Solo para las pruebas locales con docker-compose.yml.
-- Usuario/clave acore/acore y nombres acore_*. NO usar en producción.

CREATE DATABASE IF NOT EXISTS `acore_auth`       CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS `acore_world`      CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS `acore_characters` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE DATABASE IF NOT EXISTS `acore_playerbots` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE USER IF NOT EXISTS 'acore'@'%' IDENTIFIED BY 'acore';
ALTER USER 'acore'@'%' IDENTIFIED BY 'acore';

GRANT ALL PRIVILEGES ON `acore_auth`.*       TO 'acore'@'%';
GRANT ALL PRIVILEGES ON `acore_world`.*      TO 'acore'@'%';
GRANT ALL PRIVILEGES ON `acore_characters`.* TO 'acore'@'%';
GRANT ALL PRIVILEGES ON `acore_playerbots`.* TO 'acore'@'%';

FLUSH PRIVILEGES;
