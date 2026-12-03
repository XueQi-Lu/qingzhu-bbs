-- 0004_reports.sql — 举报入口（M-B3.5）
--
-- 0001 建 reports 表时只有 reason/contact，够记「谁举报了哪条、为什么」，
-- 但挡不住同一个人把队列刷满：没有来源哈希就没法做按天去重与每日上限。
-- 这里补两列，并给去重查询配索引。
--
-- 只能跑一次：SQLite 没有 ADD COLUMN IF NOT EXISTS，重跑报 duplicate column name。
-- 本地重来直接 npm run db:reset:local；已有的库只单独执行本文件。
-- ip_hash 与 posts/replies 同口径：sha256(AUTH_SALT || 'ip' || UTC 日 || IP)，不存原始 IP。

ALTER TABLE reports ADD COLUMN detail  TEXT NOT NULL DEFAULT '';
ALTER TABLE reports ADD COLUMN ip_hash TEXT NOT NULL DEFAULT '';

-- 每日上限：WHERE ip_hash = ? AND created_at >= ?
CREATE INDEX IF NOT EXISTS reports_ip_window ON reports(ip_hash, created_at);
-- 同目标去重：WHERE ip_hash = ? AND target_type = ? AND target_id = ? AND created_at >= ?
CREATE INDEX IF NOT EXISTS reports_dedupe ON reports(ip_hash, target_type, target_id, created_at);
