CREATE TABLE purchase_drafts (
  t TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL,
  branch TEXT NOT NULL,
  supplier TEXT NOT NULL,
  lines TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','validated')),
  doc TEXT,
  idem TEXT NOT NULL,
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(t,id),
  FOREIGN KEY(t,branch) REFERENCES branches(t,id),
  FOREIGN KEY(t,supplier) REFERENCES contacts(t,id),
  FOREIGN KEY(t,doc) REFERENCES docs(t,id)
);
CREATE INDEX purchase_drafts_branch ON purchase_drafts(t,branch,created);
