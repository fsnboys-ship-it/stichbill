ALTER TABLE purchase_drafts ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE purchase_drafts ADD COLUMN reference TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX purchase_supplier_reference ON purchase_drafts(t,supplier,reference COLLATE NOCASE) WHERE reference!='';
ALTER TABLE outgoings ADD COLUMN request_key TEXT;
ALTER TABLE outgoings ADD COLUMN fingerprint TEXT;
ALTER TABLE outgoings ADD COLUMN actor TEXT;
ALTER TABLE outgoings ADD COLUMN additional_reason TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX outgoing_request ON outgoings(t,request_key) WHERE request_key IS NOT NULL;
CREATE INDEX salary_period ON outgoings(t,staff,period,voided);
CREATE TRIGGER prevent_duplicate_salary BEFORE INSERT ON outgoings
WHEN NEW.kind='payroll' AND NEW.additional_reason='' AND EXISTS (SELECT 1 FROM outgoings WHERE t=NEW.t AND staff=NEW.staff AND period=NEW.period AND kind='payroll' AND voided=0)
BEGIN SELECT RAISE(ABORT,'Salary already recorded for this period'); END;
DROP TRIGGER shop_limit;
CREATE TRIGGER shop_limit BEFORE INSERT ON shops WHEN NOT EXISTS (SELECT 1 FROM shops WHERE t=NEW.t AND id=NEW.id) AND (SELECT COUNT(*) FROM shops WHERE t=NEW.t)>=(SELECT p.shops FROM plans p JOIN tenants a ON a.plan=p.id WHERE a.id=NEW.t) BEGIN SELECT RAISE(ABORT,'shop limit'); END;
CREATE TABLE expense_changes(t TEXT NOT NULL,record TEXT NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,before_json TEXT NOT NULL,after_json TEXT NOT NULL,FOREIGN KEY(t,record) REFERENCES outgoings(t,id),FOREIGN KEY(t,actor) REFERENCES users(t,id));
CREATE TABLE expense_receipts(t TEXT NOT NULL,record TEXT NOT NULL,content_type TEXT NOT NULL,bytes BLOB NOT NULL CHECK(length(bytes)<=1500000),PRIMARY KEY(t,record),FOREIGN KEY(t,record) REFERENCES outgoings(t,id));
ALTER TABLE outgoings ADD COLUMN revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE purchase_drafts ADD COLUMN interstate INTEGER NOT NULL DEFAULT 0;
