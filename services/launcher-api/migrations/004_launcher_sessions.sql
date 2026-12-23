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