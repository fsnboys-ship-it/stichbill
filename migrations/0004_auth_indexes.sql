CREATE INDEX user_tenant ON users(t,active);
CREATE INDEX session_expiry ON sessions(expires);
