CREATE TABLE staff_salary (
  t TEXT NOT NULL,
  user TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK(amount >= 0),
  updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY(t,user),
  FOREIGN KEY(t,user) REFERENCES users(t,id)
);
