-- 0002_boards.sql — 板块种子
-- id 会进 URL，定下就别改；改名字只动 name/tagline。

INSERT INTO boards (id, name, tagline, ord, locked) VALUES
  ('tea',  '茶馆',   '闲话、见闻、临时起念',       1, 0),
  ('tech', '技术',   '工具、坑、可复现的做法',     2, 0),
  ('log',  '日志',   '我自己的长文，从 www 搬过来', 3, 0)
ON CONFLICT (id) DO UPDATE SET
  name = excluded.name,
  tagline = excluded.tagline,
  ord = excluded.ord;
