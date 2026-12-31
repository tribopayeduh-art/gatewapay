CREATE TABLE IF NOT EXISTS pix_charges (
  id TEXT PRIMARY KEY,
  merchant TEXT NOT NULL,
  reference TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  fingerprint TEXT NOT NULL,
  provider_id TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'creating',
  pix_code TEXT,
  expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (merchant, reference)
);
