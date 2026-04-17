-- ============================================================
--  Exora Finance Tracker — Seed Data
--  Run AFTER schema.sql: sqlite3 exora.db < seed.sql
--  Default login → username: admin | password: admin123
--  (password is SHA-256 hash of 'admin123')
-- ============================================================

INSERT OR IGNORE INTO users (username, password)
VALUES (
    'admin',
    '240be518fabd2724ddb6f04eeb1da5967448d7e831c08c8fa822809f74c720a9'
);
