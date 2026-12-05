CREATE TABLE product_details(t TEXT NOT NULL,product TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',unit TEXT NOT NULL DEFAULT 'piece',scale INTEGER NOT NULL DEFAULT 1 CHECK(scale IN (1,10,100,1000)),active INTEGER NOT NULL DEFAULT 1,PRIMARY KEY(t,product),FOREIGN KEY(t,product) REFERENCES products(t,id));
CREATE TABLE variant_status(t TEXT NOT NULL,variant TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,PRIMARY KEY(t,variant),FOREIGN KEY(t,variant) REFERENCES variants(t,id));
CREATE TABLE line_values(t TEXT NOT NULL,doc TEXT NOT NULL,variant TEXT NOT NULL,extended_cost INTEGER,category TEXT,PRIMARY KEY(t,doc,variant),FOREIGN KEY(t,doc,variant) REFERENCES lines(t,doc,variant));
CREATE TABLE stock_values(t TEXT NOT NULL,branch TEXT NOT NULL,variant TEXT NOT NULL,value INTEGER NOT NULL CHECK(value>=0),PRIMARY KEY(t,branch,variant),FOREIGN KEY(t,branch) REFERENCES branches(t,id),FOREIGN KEY(t,variant) REFERENCES variants(t,id));
INSERT INTO stock_values(t,branch,variant,value) SELECT s.t,s.branch,s.variant,s.qty*v.cost FROM stock s JOIN variants v ON v.t=s.t AND v.id=s.variant;
-- Historic category was not snapshotted by the prior release. Freeze the oldest available classification.
INSERT INTO line_values(t,doc,variant,extended_cost,category)
SELECT l.t,l.doc,l.variant,l.cost*l.qty,p.category FROM lines l JOIN variants v ON v.t=l.t AND v.id=l.variant JOIN products p ON p.t=v.t AND p.id=v.product;
