-- 0007_boards_rebrand.sql — 板块改名与新增（M-B3.11 / M-B3.12）
--
-- 可重复执行：UPDATE + INSERT ... ON CONFLICT，没有 ADD COLUMN。
-- 所有 id 保持不变（/b/tea、/b/tech、/b/log、/b/case 的 URL 都不动），只改显示名。
-- 现役五块：静竹轩 / 武艺 / 心法 / 望月台 / 藏经阁（只读）。

UPDATE boards SET name = '静竹轩' WHERE id = 'tea';

UPDATE boards
   SET name = '武艺',
       tagline = '招式、工具、可复现的做法',
       notice = '武艺区：只收可复现的招式、工具与做法；写清版本/环境。'
 WHERE id = 'tech';

INSERT INTO boards (id, name, tagline, ord, locked) VALUES
  ('xinfa', '心法', '内功、心性、长线积累', 3, 0)
ON CONFLICT (id) DO UPDATE SET
  name = excluded.name,
  tagline = excluded.tagline,
  ord = excluded.ord,
  locked = excluded.locked;

UPDATE boards
   SET notice = '心法区：慢功夫和长线积累；主题/图片仍先审，干净纯文本回复自动发布。'
 WHERE id = 'xinfa';

UPDATE boards
   SET name = '望月台',
       notice = '站主长文，访客可回复；新日志帖仍走审核。'
 WHERE id = 'log';

UPDATE boards SET ord = 4 WHERE id = 'log';

INSERT INTO boards (id, name, tagline, ord, locked) VALUES
  ('case', '藏经阁', '只读：历史帖仍可阅读，不接受新帖与新回复', 9, 1)
ON CONFLICT (id) DO UPDATE SET
  name = excluded.name,
  tagline = excluded.tagline,
  ord = excluded.ord,
  locked = excluded.locked;

UPDATE boards
   SET notice = '藏经阁：旧帖只读归档，不接受新帖与新回复。'
 WHERE id = 'case';
