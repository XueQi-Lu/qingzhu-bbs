-- 0007_boards_rebrand.sql — 技术 → 武艺、新开心法（M-B3.11）
--
-- 可重复执行：UPDATE + INSERT ... ON CONFLICT，没有 ADD COLUMN。
-- tech 的 id 保持不变（/b/tech 的 URL 不动），只改显示名、tagline 和公告。
-- xinfa 排在武艺下面（ord 3），日志顺延到 ord 4。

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

UPDATE boards SET ord = 4 WHERE id = 'log';
