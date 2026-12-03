-- 只给本地验收用的演示数据（配 scripts/check-readonly.mjs），不要往远端库上跑。
-- 三个坑都踩过：
--   slug 必须 NULL 而不是 ''（列上有 UNIQUE，多个空串互撞）
--   SQLite 的字符串字面量不解释 \n，要换行就直接在引号里换行
--   id 一律写死：注入套件按 /post/5~8 断言，写入套件按 7000+ 播种，
--   靠自增分区间的话，fixture 的先后顺序一变，两边就都错得莫名其妙。

INSERT INTO posts (id, board_id, title, slug, body_md, author_name, ip_hash, status, created_at, approved_at, reply_count, last_reply_at)
VALUES
 (1,'log','日志格式样板','log-format','## 小标题

正文一行，含 `code` 与 <script>alert(1)</script>。

- 项目一
- 项目二

```js
const a = 1
```
','Lu Xueqi','seed','approved','2026-12-03T12:00:00.000Z','2026-12-03T12:00:00.000Z',2,'2026-12-04T01:00:00.000Z'),
 (2,'tea','茶馆第一贴',NULL,'随便说两句，[链接](https://example.com) 和一个 [假协议](javascript:alert(1))。

> 引用一行。','路人甲','seed','approved','2026-12-04T00:10:00.000Z','2026-12-04T00:12:00.000Z',1,'2026-12-04T00:30:00.000Z'),
 (3,'tech','D1 的 batch 只算一次查询',NULL,'实测记录：

1. 单次调用 50 次查询上限
2. batch() 记 1 次

| 指标 | 值 |
| --- | --- |
| CPU | 10ms |','雪琪','seed','approved','2026-12-04T00:20:00.000Z','2026-12-04T00:21:00.000Z',0,'2026-12-04T00:20:00.000Z'),
 (4,'tea','这条没过审',NULL,'不该出现在任何前台页面。','机器人','seed','pending','2026-12-04T00:40:00.000Z',NULL,0,NULL)
ON CONFLICT (id) DO UPDATE SET
  board_id = excluded.board_id, title = excluded.title, slug = excluded.slug, body_md = excluded.body_md,
  author_name = excluded.author_name, ip_hash = excluded.ip_hash, status = excluded.status,
  created_at = excluded.created_at, approved_at = excluded.approved_at,
  reply_count = excluded.reply_count, last_reply_at = excluded.last_reply_at;

INSERT INTO replies (id, post_id, body_md, author_name, ip_hash, status, created_at, approved_at)
VALUES
 (1,1,'第一楼回复，含 <img src=x onerror=alert(1)> 和 ![图](https://example.com/a.png)','回帖人','seed','approved','2026-12-03T13:00:00.000Z','2026-12-03T13:00:00.000Z'),
 (2,1,'第二楼','路人乙','seed','approved','2026-12-04T01:00:00.000Z','2026-12-04T01:00:00.000Z'),
 (3,2,'沙发','板凳','seed','approved','2026-12-04T00:30:00.000Z','2026-12-04T00:30:00.000Z'),
 (4,2,'这条回复待审，不该出现','灌水','seed','pending','2026-12-04T00:31:00.000Z',NULL)
ON CONFLICT (id) DO UPDATE SET
  post_id = excluded.post_id, body_md = excluded.body_md, author_name = excluded.author_name,
  ip_hash = excluded.ip_hash, status = excluded.status, created_at = excluded.created_at, approved_at = excluded.approved_at;
