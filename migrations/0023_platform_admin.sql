CREATE TABLE IF NOT EXISTS platform_admin (
  slot INTEGER PRIMARY KEY CHECK(slot=1),
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  email TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_sessions (
  token TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES platform_admin(user_id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);

CREATE TRIGGER IF NOT EXISTS platform_login_changed
AFTER UPDATE OF email, active, role, hash, salt ON users
WHEN OLD.email<>NEW.email OR OLD.active<>NEW.active OR OLD.role<>NEW.role
  OR OLD.hash<>NEW.hash OR OLD.salt<>NEW.salt
BEGIN
  DELETE FROM platform_sessions WHERE user_id=OLD.id;
END;
