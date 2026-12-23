CREATE TABLE IF NOT EXISTS launcher_sessions (
    token_hash CHAR(64) NOT NULL PRIMARY KEY,
    account_id INT UNSIGNED NOT NULL,
    expires_at BIGINT UNSIGNED NOT NULL,
    created_at BIGINT UNSIGNED NOT NULL,
    last_seen_at BIGINT UNSIGNED NOT NULL,
    INDEX idx_launcher_sessions_account (account_id),
    INDEX idx_launcher_sessions_expires (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS launcher_password_resets (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    account_id INT UNSIGNED NOT NULL,
    code_hash CHAR(64) NOT NULL,
    expires_at BIGINT UNSIGNED NOT NULL,
    used_at BIGINT UNSIGNED NULL,
    created_at BIGINT UNSIGNED NOT NULL,
    INDEX idx_launcher_password_resets_account (account_id),
    INDEX idx_launcher_password_resets_code (code_hash)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
-- Permisos que necesita el usuario de la API (ejecutar como root; ajustar el usuario si no es forja_api):
-- GRANT SELECT, INSERT, UPDATE, DELETE ON acore_auth.launcher_sessions TO 'forja_api'@'%';
-- GRANT SELECT, INSERT, UPDATE, DELETE ON acore_auth.launcher_password_resets TO 'forja_api'@'%';
-- GRANT UPDATE ON acore_auth.account TO 'forja_api'@'%';
-- FLUSH PRIVILEGES;