CREATE TABLE IF NOT EXISTS rhea_asset_receipts (
  owner TEXT NOT NULL,
  artifact TEXT NOT NULL,
  payload TEXT NOT NULL,
  updated INTEGER NOT NULL,
  PRIMARY KEY (owner, artifact)
);

CREATE TABLE IF NOT EXISTS rhea_asset_leases (
  owner TEXT PRIMARY KEY,
  token TEXT NOT NULL,
  expires INTEGER NOT NULL
);
