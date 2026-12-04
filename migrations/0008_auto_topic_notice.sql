-- 0008_auto_topic_notice.sql — 干净主题也自动放行（B4.3）
--
-- 只改公告文案，不改表结构；可重复执行。

UPDATE boards
   SET notice = '先审后放：图片、链接与命中词先审；干净主题与回复自动发布；图片单张 ≤ 2 MB。'
 WHERE id = 'tea';

UPDATE boards
   SET notice = '武艺区：只收可复现的招式、工具与做法；写清版本/环境。图片/链接/命中词先审，干净主题与回复自动发布。'
 WHERE id = 'tech';

UPDATE boards
   SET notice = '心法区：慢功夫和长线积累；图片/链接/命中词先审，干净主题与回复自动发布。'
 WHERE id = 'xinfa';

UPDATE boards
   SET notice = '站主长文，访客可回复；图片/链接/命中词仍先审，干净主题与回复自动发布。'
 WHERE id = 'log';
