-- 0009_short_board_notices.sql — 板块定位/公告重写，政策只留入站须知
--
-- 可重复执行；不改表结构。

UPDATE boards
   SET tagline = '杂谈闲聊：日常、见闻、随口一说',
       notice = '杂谈闲聊：日常、见闻、随口一说。图片单张 ≤ 2 MB。'
 WHERE id = 'tea';

UPDATE boards
   SET tagline = '开发技术分享：工具、代码与可复现的做法',
       notice = '开发技术分享：工具、代码、可复现的做法。写清版本/环境。'
 WHERE id = 'tech';

UPDATE boards
   SET tagline = '个人心得与困惑交流',
       notice = '个人心得与困惑交流：慢功夫、长线积累。'
 WHERE id = 'xinfa';

UPDATE boards
   SET tagline = '站主个人文章区',
       notice = '站主个人文章区：长文与随笔；访客可回复。'
 WHERE id = 'log';

UPDATE boards
   SET tagline = '收藏精选：只读归档',
       notice = '收藏精选：只读归档，收录值得留下的帖子。'
 WHERE id = 'case';
