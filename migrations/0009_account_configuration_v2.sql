PRAGMA foreign_keys = ON;

-- Account & Configuration V2. Additive only; existing sessions, admins and settings remain valid.
CREATE TABLE IF NOT EXISTS account_secure_settings (
  setting_key TEXT PRIMARY KEY,
  encrypted_value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS account_users (
  discord_id TEXT PRIMARY KEY,
  username TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK(role IN ('owner','admin','staff')),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_account_users_role_active
  ON account_users(role, active);

CREATE TABLE IF NOT EXISTS account_oauth_states (
  state TEXT PRIMARY KEY,
  code_verifier TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_account_oauth_states_expiry
  ON account_oauth_states(expires_at);

CREATE TABLE IF NOT EXISTS account_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_discord_id TEXT NOT NULL DEFAULT '',
  event_type TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_account_audit_logs_created
  ON account_audit_logs(created_at DESC);

DELETE FROM account_oauth_states WHERE expires_at < unixepoch();
