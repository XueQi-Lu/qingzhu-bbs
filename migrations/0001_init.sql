-- 0001_init.sql — bbs.luxueqi.cc.cd 初始 schema
--
-- 约束来自 Cloudflare 官方文档（抓取日期 2026-12-03）：
--   D1 Free：单库上限 500 MB、行/字符串上限 2 MB、SQL 语句 ≤100 KB、绑定参数 ≤100、
--            单次 Worker 调用 ≤50 次查询（db.batch() 记 1 次）
--   Workers Free：每次调用 10 ms CPU；静态资源请求免费且不限量
-- 所以：正文只存 Markdown、渲染在请求期做；列表查询必须命中索引，避免全表扫（行读数是计费口径）。
-- 引用完整性由端点校验保证，不依赖外键。

CREATE TABLE IF NOT EXISTS boards (
  id       TEXT PRIMARY KEY,          -- 'tea' / 'tech' / 'log' …，进 URL，定了就别改
  name     TEXT NOT NULL,
  tagline  TEXT NOT NULL DEFAULT '',
  ord      INTEGER NOT NULL,          -- 板块显示顺序
  locked   INTEGER NOT NULL DEFAULT 0 -- 1 = 只读，不接受新帖与新回复
);

CREATE TABLE IF NOT EXISTS posts (
  id           INTEGER PRIMARY KEY,   -- 楼号，直接进 URL：/post/123
  board_id     TEXT NOT NULL,
  title        TEXT NOT NULL,
  slug         TEXT UNIQUE,           -- 只有从作品集 /log 搬进来的文章带 slug，用来保住原地址；论坛帖必须是 NULL——列上有 UNIQUE，多个 '' 会互撞（本地实测）
  body_md      TEXT NOT NULL,
  author_name  TEXT NOT NULL,         -- 昵称，仅展示用，不是身份
  author_hash  TEXT,                  -- sha256(AUTH_SALT || 访客 id)，用于「删自己的贴」；id 与签名都不落库
  ip_hash      TEXT NOT NULL,         -- sha256(AUTH_SALT || IP || 日)，限流用，不存原始 IP
  nick_hash    TEXT,                  -- sha256(AUTH_SALT || 昵称 || 日)，弱额度桶；匿名帖为 NULL，不与他人共用
  status       TEXT NOT NULL DEFAULT 'pending',
  pinned       INTEGER NOT NULL DEFAULT 0,
  reply_count  INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,         -- ISO-8601 UTC
  updated_at   TEXT,
  approved_at  TEXT,
  rejected_at  TEXT,
  last_reply_at TEXT,
  CHECK (status IN ('pending', 'approved', 'rejected', 'deleted'))
);

CREATE TABLE IF NOT EXISTS replies (
  id          INTEGER PRIMARY KEY,
  post_id     INTEGER NOT NULL,
  body_md     TEXT NOT NULL,
  author_name TEXT NOT NULL,
  author_hash TEXT,
  ip_hash     TEXT NOT NULL,
  nick_hash   TEXT,                   -- 同 posts.nick_hash
  status      TEXT NOT NULL DEFAULT 'pending',
  created_at  TEXT NOT NULL,
  updated_at  TEXT,
  approved_at TEXT,
  rejected_at TEXT,
  CHECK (status IN ('pending', 'approved', 'rejected', 'deleted'))
);

CREATE TABLE IF NOT EXISTS reports (
  id          INTEGER PRIMARY KEY,
  target_type TEXT NOT NULL,          -- 'post' | 'reply'
  target_id   INTEGER NOT NULL,
  reason      TEXT NOT NULL,
  contact     TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'open',
  created_at  TEXT NOT NULL,
  CHECK (target_type IN ('post', 'reply')),
  CHECK (status IN ('open', 'handled', 'dismissed'))
);

CREATE TABLE IF NOT EXISTS mod_log (
  id          INTEGER PRIMARY KEY,
  action      TEXT NOT NULL,          -- 'approve' | 'reject' | 'delete' | 'pin' | 'lock' …
  target_type TEXT NOT NULL,
  target_id   INTEGER NOT NULL,
  actor       TEXT NOT NULL,          -- 'admin' | 'author' | 'system'
  reason      TEXT NOT NULL DEFAULT '',
  created_at  TEXT NOT NULL
);

-- 设置项（敏感词、限流阈值等）用键值存，改起来不用迁移
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 索引：每个列表页都按 (scope, status, 时间) 取一页，必须走索引
CREATE INDEX IF NOT EXISTS posts_board_list ON posts(board_id, status, created_at);
CREATE INDEX IF NOT EXISTS posts_board_pinned ON posts(board_id, status, pinned, created_at);
CREATE INDEX IF NOT EXISTS posts_queue ON posts(status, created_at);
CREATE INDEX IF NOT EXISTS posts_ip_window ON posts(ip_hash, created_at);
CREATE INDEX IF NOT EXISTS posts_nick_window ON posts(nick_hash, created_at);
CREATE INDEX IF NOT EXISTS posts_author_window ON posts(author_hash, created_at);
CREATE INDEX IF NOT EXISTS replies_post_list ON replies(post_id, status, created_at);
CREATE INDEX IF NOT EXISTS replies_queue ON replies(status, created_at);
CREATE INDEX IF NOT EXISTS replies_ip_window ON replies(ip_hash, created_at);
CREATE INDEX IF NOT EXISTS replies_nick_window ON replies(nick_hash, created_at);
CREATE INDEX IF NOT EXISTS replies_author_window ON replies(author_hash, created_at);
CREATE INDEX IF NOT EXISTS reports_open ON reports(status, created_at);
