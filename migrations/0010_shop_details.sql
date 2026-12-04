CREATE TABLE shop_details (
  t TEXT NOT NULL,
  shop TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  instagram TEXT NOT NULL DEFAULT '',
  google_review TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(t,shop),
  FOREIGN KEY(t,shop) REFERENCES shops(t,id)
);
