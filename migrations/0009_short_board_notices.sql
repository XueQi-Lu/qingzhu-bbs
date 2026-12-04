-- 0009_short_board_notices.sql — 使用须知移入入站弹层，板块公告只留本区信息
--
-- 可重复执行；不改表结构。

UPDATE boards
   SET notice = '闲话、见闻、临时起念。图片单张 ≤ 2 MB。'
 WHERE id = 'tea';

UPDATE boards
   SET notice = '只收可复现的招式、工具与做法；写清版本/环境。'
 WHERE id = 'tech';

UPDATE boards
   SET notice = '慢功夫和长线积累。'
 WHERE id = 'xinfa';

UPDATE boards
   SET notice = '站主长文，访客可回复。'
 WHERE id = 'log';

UPDATE boards
   SET notice = '旧帖只读归档，不接受新帖与新回复。'
 WHERE id = 'case';
