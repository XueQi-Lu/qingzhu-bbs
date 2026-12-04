-- 0010_thread_features.sql — 浏览量 / 编辑标记 / 回复层级（B4.5）
--
-- 只能执行一次：ALTER TABLE ADD COLUMN。

ALTER TABLE posts ADD COLUMN views INTEGER NOT NULL DEFAULT 0;
ALTER TABLE posts ADD COLUMN edited_at TEXT;
ALTER TABLE replies ADD COLUMN edited_at TEXT;
ALTER TABLE replies ADD COLUMN parent_reply_id INTEGER;

CREATE INDEX IF NOT EXISTS replies_parent ON replies(parent_reply_id);
