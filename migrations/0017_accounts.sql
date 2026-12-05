ALTER TABLE contacts ADD COLUMN notes TEXT NOT NULL DEFAULT '';
CREATE TABLE cashier_closes(
 t TEXT NOT NULL,branch TEXT NOT NULL,day TEXT NOT NULL,actor TEXT NOT NULL,
 opening INTEGER NOT NULL,expected INTEGER NOT NULL,counted INTEGER NOT NULL,detail TEXT NOT NULL,
 PRIMARY KEY(t,branch,day,actor),FOREIGN KEY(t,branch) REFERENCES branches(t,id),FOREIGN KEY(t,actor) REFERENCES users(t,id)
);
ALTER TABLE outgoings ADD COLUMN void_reason TEXT NOT NULL DEFAULT '';
