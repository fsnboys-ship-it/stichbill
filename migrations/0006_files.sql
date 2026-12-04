CREATE TABLE files(
  t TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL,
  content_type TEXT NOT NULL CHECK(content_type IN ('image/png','image/jpeg')),
  bytes BLOB NOT NULL CHECK(length(bytes) <= 2000000),
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(t,id)
);
