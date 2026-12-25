-- Assistant connections the owner allowed to look at the illustration library. A row is the permission; deleting it revokes it.
CREATE TABLE IF NOT EXISTS rhea_preview_grants (
  grant_id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  created INTEGER NOT NULL
);
