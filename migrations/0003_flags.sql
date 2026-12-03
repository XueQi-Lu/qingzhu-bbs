-- 0003_flags.sql — 审核词库命中随提交一起落库（M-B3）
--
-- 口径：命中只用来排序和标色，**不参与拒绝**。写入端点扫一次（src/lexicon.ts），
-- 结果和那条 INSERT 同批写进来，所以这里加的列不能引入第二次查询。
--   flags      = 命中词 JSON，如 {"d":["…"],"p":["…"],"x":1}；没命中就是 NULL，不写 '{}'。
--   flag_level = 0 干净 / 1 只撞 priority / 2 撞了 deny。队列要 ORDER BY 它，所以单独成列，
--                不去 JSON 里现算（D1 没有 JSON 索引，函数表达式排序会退化成全表扫）。
--
-- 注意：SQLite 没有 ADD COLUMN IF NOT EXISTS。这个文件**只能跑一次**，
-- 重跑会报 "duplicate column name"。本地重来的话直接删 .wrangler/state 重建，别写幂等版本——
-- 线上 D1 只 apply 一次，幂等分支反而会把「跑没跑过」这件事藏起来。
-- 引用完整性照 0001 的口径由端点保证，这里不加外键。

ALTER TABLE posts ADD COLUMN flags TEXT;
ALTER TABLE posts ADD COLUMN flag_level INTEGER NOT NULL DEFAULT 0;

ALTER TABLE replies ADD COLUMN flags TEXT;
ALTER TABLE replies ADD COLUMN flag_level INTEGER NOT NULL DEFAULT 0;

-- 审核台口令的失败次数按 IP 桶限流，不另建表：mod_log 本来就是「谁在什么时候干了什么」。
-- 存哈希而不是原始 IP，和 posts/replies 的 ip_hash 同一套公式（src/security.ts）。
ALTER TABLE mod_log ADD COLUMN ip_hash TEXT;
CREATE INDEX IF NOT EXISTS mod_log_login_window ON mod_log(action, ip_hash, created_at);

-- 待审队列：WHERE status='pending' ORDER BY flag_level DESC, created_at ASC。
-- 列顺序按「先等值过滤、再取排序首列」排，flag_level 放在 created_at 前面才吃得住这个 ORDER BY。
CREATE INDEX IF NOT EXISTS posts_pending_flags ON posts(status, flag_level, created_at);
CREATE INDEX IF NOT EXISTS replies_pending_flags ON replies(status, flag_level, created_at);

-- 老数据（M-B2 期间提交的 pending 帖）没有扫过，留在 flag_level=0。
-- 回填交给审核台：人工看过就是看过，不打算再跑一遍词库把它们按「别人语境的表」排到前面去。
