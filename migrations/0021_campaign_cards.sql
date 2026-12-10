CREATE TABLE campaign_cards (
  t TEXT NOT NULL,
  campaign TEXT NOT NULL,
  branch TEXT NOT NULL,
  design TEXT NOT NULL CHECK (design IN ('onam','eid','christmas','diwali','birthday')),
  offer TEXT NOT NULL,
  code TEXT,
  image TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  PRIMARY KEY (t,campaign),
  UNIQUE (t,branch,code),
  FOREIGN KEY (t,campaign) REFERENCES campaigns(t,id),
  FOREIGN KEY (t,branch) REFERENCES branches(t,id),
  FOREIGN KEY (t,image) REFERENCES files(t,id)
);
CREATE TABLE campaign_redemptions (
  t TEXT NOT NULL,
  doc TEXT NOT NULL,
  campaign TEXT NOT NULL,
  PRIMARY KEY (t,doc),
  FOREIGN KEY (t,doc) REFERENCES docs(t,id),
  FOREIGN KEY (t,campaign) REFERENCES campaign_cards(t,campaign)
);
CREATE INDEX campaign_redemptions_campaign ON campaign_redemptions(t,campaign);
