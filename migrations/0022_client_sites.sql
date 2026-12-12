CREATE TABLE IF NOT EXISTS client_sites (
  slug TEXT PRIMARY KEY NOT NULL COLLATE NOCASE,
  name TEXT NOT NULL,
  t TEXT UNIQUE REFERENCES tenants(id),
  invitation TEXT,
  valid_until INTEGER,
  CHECK(length(slug) BETWEEN 2 AND 48 AND slug NOT GLOB '*[^a-z0-9-]*' AND slug NOT LIKE '-%' AND slug NOT LIKE '%-'),
  CHECK(t IS NULL OR (invitation IS NULL AND valid_until IS NULL))
);
