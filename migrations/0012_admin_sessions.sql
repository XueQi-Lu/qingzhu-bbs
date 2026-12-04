-- 0012_admin_sessions.sql — 服务端管理员会话与审计身份（B5.3/B5.4）
--
-- bbs_admin / bbs_owner 都只携带 session_id + 过期时刻的 HMAC；真正的状态在库里。
-- 退出、过期、关闭站长模式或轮换会话后，旧 cookie 即使被复制也不能继续用。
-- 只能执行一次：CREATE IF NOT EXISTS + ALTER ADD COLUMN。

CREATE TABLE IF NOT EXISTS admin_sessions (
  session_id  TEXT PRIMARY KEY,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  revoked_at  TEXT,
  owner_mode  INTEGER NOT NULL DEFAULT 0 CHECK (owner_mode IN (0, 1)),
  ip_hash     TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS admin_sessions_expires ON admin_sessions(expires_at);

ALTER TABLE mod_log ADD COLUMN actor_name TEXT NOT NULL DEFAULT '';
