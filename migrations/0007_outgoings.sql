CREATE TABLE outgoings (
  t TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL,
  branch TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('expense','payroll')),
  category TEXT NOT NULL,
  staff TEXT,
  period TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  amount INTEGER NOT NULL CHECK(amount > 0),
  method TEXT NOT NULL CHECK(method IN ('cash','UPI','card','bank')),
  paid_on TEXT NOT NULL,
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  voided INTEGER NOT NULL DEFAULT 0 CHECK(voided IN (0,1)),
  PRIMARY KEY(t,id),
  FOREIGN KEY(t,branch) REFERENCES branches(t,id),
  FOREIGN KEY(t,staff) REFERENCES users(t,id),
  CHECK((kind='expense' AND staff IS NULL AND period='') OR (kind='payroll' AND staff IS NOT NULL AND period!=''))
);
CREATE INDEX outgoings_branch_date ON outgoings(t,branch,paid_on);
