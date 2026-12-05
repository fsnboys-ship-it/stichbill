ALTER TABLE purchase_drafts ADD COLUMN invoice_date TEXT NOT NULL DEFAULT '';
CREATE TABLE transfer_requests (
  t TEXT NOT NULL, id TEXT NOT NULL, source TEXT NOT NULL, destination TEXT NOT NULL,
  actor TEXT NOT NULL, payload TEXT NOT NULL, doc TEXT, created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(t,id), CHECK(source<>destination),
  FOREIGN KEY(t,source) REFERENCES branches(t,id), FOREIGN KEY(t,destination) REFERENCES branches(t,id),
  FOREIGN KEY(t,actor) REFERENCES users(t,id), FOREIGN KEY(t,doc) REFERENCES docs(t,id)
);
CREATE INDEX transfer_destination ON transfer_requests(t,destination,doc);
ALTER TABLE purchase_drafts ADD COLUMN additional_cost INTEGER NOT NULL DEFAULT 0 CHECK(additional_cost>=0);
