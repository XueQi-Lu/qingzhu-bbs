-- 注入探针数据，只给本地验收用（配 scripts/check-injection.mjs），不要往远端库上跑。
-- 这些行故意 approved，因为它们要出现在 HTML、RSS/sitemap、响应头三条输出路径上。
-- id 5~8 是硬约定：check-injection.mjs 直接按 /post/5~8 断言，别靠自增（写入套件的播种会占号）。

INSERT INTO posts (id, board_id, title, slug, body_md, author_name, ip_hash, status, created_at, approved_at, reply_count, last_reply_at)
VALUES
 (5,'tea', '实体与标签：& < > " '' </title><script>alert(1)</script> ]]>', NULL,
  '原始 HTML：<b>粗</b> <img src=x onerror=alert(1)>

实体绕过的 javascript：[点我](javascript:alert(1)) 与 [编码版](&#106;avascript:alert(1))

data 协议：[伪链接](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)

带引号的 URL：[炸属性](https://example.com/"><script>alert(1)</script>)

CDATA 结束符 ]]> 与 <?php phpinfo(); ?>

:::fold 折叠里的探针
[折](javascript:alert(9)) 与 <img src=x onerror=alert(9)>
:::',
  '岛友' || char(1) || '甲', 'seed', 'approved', '2026-12-04T12:00:00.000Z', '2026-12-04T12:00:00.000Z', 1, '2026-12-04T12:30:00.000Z'),
 (6,'tea', '控制字符：' || char(1) || char(2) || char(8) || char(11) || char(14) || char(31) || '与制表' || char(9) || '与换行' || char(10), NULL,
  '正文里也来一发：' || char(27) || 'ESC 与 NUL' || char(0), '岛友乙', 'seed', 'approved', '2026-12-04T12:05:00.000Z', '2026-12-04T12:05:00.000Z', 0, '2026-12-04T12:05:00.000Z'),
 (7,'tea', 'CRLF' || char(13) || char(10) || 'Set-Cookie 注入尝试', NULL,
  '看响应头有没有被顶出去。', '岛友丙', 'seed', 'approved', '2026-12-04T12:10:00.000Z', '2026-12-04T12:10:00.000Z', 0, '2026-12-04T12:10:00.000Z'),
 (8,'tea', '长 slug 与怪字符', '../weird]]>&',
  'slug 会进 sitemap 的 loc。', '岛友丁', 'seed', 'approved', '2026-12-04T12:15:00.000Z', '2026-12-04T12:15:00.000Z', 0, '2026-12-04T12:15:00.000Z')
ON CONFLICT (id) DO UPDATE SET
  board_id = excluded.board_id, title = excluded.title, slug = excluded.slug, body_md = excluded.body_md,
  author_name = excluded.author_name, ip_hash = excluded.ip_hash, status = excluded.status,
  created_at = excluded.created_at, approved_at = excluded.approved_at,
  reply_count = excluded.reply_count, last_reply_at = excluded.last_reply_at;

INSERT INTO replies (id, post_id, body_md, author_name, ip_hash, status, created_at, approved_at)
VALUES
 (5, 5, '四条链接只该留两条：[一](https://ok.example/1) [二](http://ok.example/2) [三](https://three.example/3) [四](https://four.example/4)；再来一发 <script>alert(2)</script>', '回帖' || char(7), 'seed', 'approved', '2026-12-04T12:30:00.000Z', '2026-12-04T12:30:00.000Z')
ON CONFLICT (id) DO UPDATE SET
  post_id = excluded.post_id, body_md = excluded.body_md, author_name = excluded.author_name,
  ip_hash = excluded.ip_hash, status = excluded.status, created_at = excluded.created_at, approved_at = excluded.approved_at;
