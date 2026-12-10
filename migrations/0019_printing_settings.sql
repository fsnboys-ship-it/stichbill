CREATE TABLE branch_printing_settings (
  t TEXT NOT NULL,
  branch TEXT NOT NULL,
  paper_width INTEGER NOT NULL DEFAULT 80 CHECK(paper_width IN (58, 80)),
  copies INTEGER NOT NULL DEFAULT 1 CHECK(copies IN (1, 2, 3)),
  show_logo INTEGER NOT NULL DEFAULT 1 CHECK(show_logo IN (0, 1)),
  PRIMARY KEY(t, branch),
  FOREIGN KEY(t, branch) REFERENCES branches(t, id)
);
