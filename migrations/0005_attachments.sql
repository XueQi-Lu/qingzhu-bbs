-- 0005_attachments.sql — 用户图片（M-B3.6）
--
-- 图片不进 D1：R2 存字节，D1 只存「哪条内容挂了哪张图」。
-- 一条帖子/回复最多一张图，用唯一索引兜住；target_id 是先 INSERT 再 last_insert_rowid() 取的。
-- 这张表只记元数据，能不能公开由 posts/replies 的 status + /img 路由判断。
-- 可重复执行：CREATE ... IF NOT EXISTS，没有 ADD COLUMN。

CREATE TABLE IF NOT EXISTS attachments (
  id          INTEGER PRIMARY KEY,
  target_type TEXT NOT NULL,          -- 'post' | 'reply'
  target_id   INTEGER NOT NULL,
  r2_key      TEXT NOT NULL UNIQUE,   -- 随机 UUID + 扩展名，不含原文件名
  mime        TEXT NOT NULL,          -- 服务端 magic 嗅探的结果，不信浏览器
  bytes       INTEGER NOT NULL,       -- 剥完元数据后的字节数
  created_at  TEXT NOT NULL,
  CHECK (target_type IN ('post', 'reply'))
);

CREATE UNIQUE INDEX IF NOT EXISTS attachments_target ON attachments(target_type, target_id);
