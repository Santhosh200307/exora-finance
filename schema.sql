-- ============================================================
--  Exora Finance Tracker — Database Schema
--  Run this file with: sqlite3 exora.db < schema.sql
-- ============================================================

-- Budget limits per category
CREATE TABLE IF NOT EXISTS budgets (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    category      TEXT UNIQUE NOT NULL,
    monthly_limit REAL NOT NULL CHECK(monthly_limit > 0),
    created_at    TEXT DEFAULT (datetime('now')),
    updated_at    TEXT DEFAULT (datetime('now'))
);

-- Users table (login credentials)
CREATE TABLE IF NOT EXISTS users (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    username   TEXT    UNIQUE NOT NULL,
    password   TEXT    NOT NULL,
    created_at TEXT    DEFAULT (datetime('now'))
);

-- Transactions table (all financial records)
CREATE TABLE IF NOT EXISTS transactions (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    type       TEXT    NOT NULL CHECK(type IN ('in', 'out', 'auto')),
    company    TEXT    NOT NULL,
    amount     REAL    NOT NULL CHECK(amount > 0),
    category   TEXT,
    tx_date    TEXT    NOT NULL,
    reason     TEXT,
    frequency  TEXT,
    next_due   TEXT,
    created_at TEXT    DEFAULT (datetime('now')),
    updated_at TEXT    DEFAULT (datetime('now'))
);

-- Indexes for faster filtering
CREATE INDEX IF NOT EXISTS idx_tx_type ON transactions(type);
CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(tx_date);
CREATE INDEX IF NOT EXISTS idx_tx_cat  ON transactions(category);
