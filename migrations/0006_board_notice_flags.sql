-- 0006_board_notice_flags.sql — 分区公告 + 精华（M-B3.9）
--
-- 只能跑一次：两条 ALTER TABLE ADD COLUMN。
-- notice 是每块板块的一段公告（管理员在 /admin 编辑）；
-- featured 是「精华」标记；pinned 已有，两个图标都进前台。
-- 排序索引：热榜按 reply_count，最新按 created_at；两者都先把 pinned 顶上去。

ALTER TABLE boards ADD COLUMN notice   TEXT NOT NULL DEFAULT '';
ALTER TABLE posts  ADD COLUMN featured INTEGER NOT NULL DEFAULT 0;

UPDATE boards SET notice = '先审后放：主题与图片先审，干净纯文本回复自动发布；图片单张 ≤ 2 MB。' WHERE id = 'tea';
UPDATE boards SET notice = '只收可复现的做法与工具记录；请写清版本/环境，问诊请附最小复现。' WHERE id = 'tech';
UPDATE boards SET notice = '站主长文归档区，访客可回复；新日志帖仍走审核。' WHERE id = 'log';

CREATE INDEX IF NOT EXISTS posts_board_hot ON posts(board_id, status, pinned, reply_count, created_at);
CREATE INDEX IF NOT EXISTS posts_board_new ON posts(board_id, status, pinned, created_at);
