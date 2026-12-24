-- Single-use upload links issued to assistants with the upload permission. Only the link hash is stored.
CREATE TABLE IF NOT EXISTS rhea_upload_tickets (
  hash TEXT PRIMARY KEY,
  grant_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  expires INTEGER NOT NULL,
  consumed INTEGER
);
