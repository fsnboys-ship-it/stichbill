-- Measurements are branch-private history; an order keeps an independent snapshot.
CREATE TABLE customer_measurements (
  t TEXT NOT NULL,
  id TEXT NOT NULL,
  branch TEXT NOT NULL,
  customer TEXT NOT NULL,
  garment_type TEXT NOT NULL CHECK(garment_type IN ('shirt', 'trousers')),
  "values" TEXT NOT NULL CHECK(json_type("values") = 'object'),
  taken_on TEXT NOT NULL,
  taken_by TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  idem TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  PRIMARY KEY(t,id),
  UNIQUE(t,branch,idem),
  UNIQUE(t,branch,customer,garment_type,id),
  FOREIGN KEY(t,branch) REFERENCES branches(t,id),
  FOREIGN KEY(t,customer) REFERENCES contacts(t,id),
  FOREIGN KEY(t,taken_by) REFERENCES users(t,id)
);

CREATE INDEX customer_measurement_latest ON customer_measurements
  (t,branch,customer,garment_type,taken_on DESC,created_at DESC);
CREATE INDEX customer_measurement_history ON customer_measurements
  (t,branch,customer,taken_on DESC,created_at DESC);

CREATE TABLE garment_orders (
  t TEXT NOT NULL,
  id TEXT NOT NULL,
  branch TEXT NOT NULL,
  customer TEXT NOT NULL,
  garment_type TEXT NOT NULL CHECK(garment_type IN ('shirt', 'trousers')),
  "values" TEXT NOT NULL CHECK(json_type("values") = 'object'),
  source_measurement TEXT,
  created_by TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  idem TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  PRIMARY KEY(t,id),
  UNIQUE(t,branch,idem),
  FOREIGN KEY(t,branch) REFERENCES branches(t,id),
  FOREIGN KEY(t,customer) REFERENCES contacts(t,id),
  FOREIGN KEY(t,created_by) REFERENCES users(t,id),
  FOREIGN KEY(t,branch,customer,garment_type,source_measurement)
    REFERENCES customer_measurements(t,branch,customer,garment_type,id)
);

CREATE INDEX garment_order_history ON garment_orders
  (t,branch,customer,created_at DESC);

CREATE TRIGGER new_customer_measurement_audit AFTER INSERT ON customer_measurements BEGIN
  INSERT INTO audit(t,user,action,entity) VALUES(NEW.t,NEW.taken_by,'customer measurement',NEW.id);
END;
CREATE TRIGGER new_garment_order_audit AFTER INSERT ON garment_orders BEGIN
  INSERT INTO audit(t,user,action,entity) VALUES(NEW.t,NEW.created_by,'garment order',NEW.id);
END;
