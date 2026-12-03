-- M-B2 写入验收用的演示数据（配 scripts/check-write.mjs），只跑本地库，别往远端推。
-- 依赖 scripts/fixtures-readonly.sql 已经建好的帖子：#2 approved（静竹轩）、#4 pending（静竹轩）。
-- 这里只补「只读板块」这条路径需要的东西：一块 locked=1 的板块，和它里面一条已过审的帖子。
-- 帖子 id 用 900，避开其他 fixture 的自增区间。

INSERT INTO boards (id, name, tagline, ord, locked) VALUES
  ('case', '藏经阁', '只读：历史帖仍可阅读，不接受新帖与新回复', 9, 1)
ON CONFLICT (id) DO UPDATE SET
  name = excluded.name,
  tagline = excluded.tagline,
  ord = excluded.ord,
  locked = 1;

INSERT INTO posts (id, board_id, title, slug, body_md, author_name, ip_hash, status, created_at, approved_at)
VALUES (900, 'case', '藏经阁唯一一条已过审帖子', NULL, '这条存在的意义只有一个：验证回帖会被只读板块挡下。',
        '归档者', 'seed', 'approved', '2026-12-01T09:00:00.000Z', '2026-12-01T09:05:00.000Z')
ON CONFLICT (id) DO NOTHING;
