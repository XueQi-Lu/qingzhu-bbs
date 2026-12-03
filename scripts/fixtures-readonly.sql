-- 只给本地验收用的演示数据（配 scripts/check-readonly.mjs），不要往远端库上跑。
-- 三个坑都踩过：
--   slug 必须 NULL 而不是 ''（列上有 UNIQUE，多个空串互撞）
--   SQLite 的字符串字面量不解释 \n，要换行就直接在引号里换行
--   id 一律写死：注入套件按 /post/5~8 断言，写入套件按 7000+ 播种，
--   靠自增分区间的话，fixture 的先后顺序一变，两边就都错得莫名其妙。

INSERT INTO posts (id, board_id, title, slug, body_md, author_name, ip_hash, status, created_at, approved_at, reply_count, last_reply_at, pinned, featured)
VALUES
 (1,'log','日志格式样板','log-format','## 小标题

正文一行，含 `code` 与 <script>alert(1)</script>。

- 项目一
- 项目二

```js
const a = 1
```
','Lu Xueqi','seed','approved','2026-12-03T12:00:00.000Z','2026-12-03T12:00:00.000Z',2,'2026-12-04T01:00:00.000Z',0,0),
 (2,'tea','静竹轩第一贴',NULL,'随便说两句，[链接](https://example.com) 和一个 [假协议](javascript:alert(1))。

> 引用一行。','路人甲','seed','approved','2026-12-04T00:10:00.000Z','2026-12-04T00:12:00.000Z',1,'2026-12-04T00:30:00.000Z',0,0),
 (3,'tech','D1 的 batch 只算一次查询',NULL,'实测记录：

1. 单次调用 50 次查询上限
2. batch() 记 1 次

| 指标 | 值 |
| --- | --- |
| CPU | 10ms |','雪琪','seed','approved','2026-12-04T00:20:00.000Z','2026-12-04T00:21:00.000Z',0,'2026-12-04T00:20:00.000Z',0,0),
 (4,'tea','这条没过审',NULL,'不该出现在任何前台页面。','机器人','seed','pending','2026-12-04T00:40:00.000Z',NULL,0,NULL,0,0),
 (9,'tea','静竹轩精华旧帖',NULL,'这是一条精华帖，用来验证精华图标和最热排序。','旧岛民','seed','approved','2026-12-02T10:00:00.000Z','2026-12-02T10:00:00.000Z',3,'2026-12-02T12:00:00.000Z',0,1),
 (10,'tea','静竹轩最新冷帖',NULL,'最新但没有回复，用来看最新排序。','新岛民','seed','approved','2026-12-04T02:00:00.000Z','2026-12-04T02:00:00.000Z',0,NULL,0,0),
 (11,'tea','静竹轩置顶帖',NULL,'置顶帖在两种排序里都应排在最前。','站务','seed','approved','2026-12-01T08:00:00.000Z','2026-12-01T08:00:00.000Z',0,'2026-12-01T08:00:00.000Z',1,0),
 (12,'log','日志第二篇',NULL,'用来验证 log 区内部的上一贴/下一贴。','Lu Xueqi','seed','approved','2026-12-03T10:00:00.000Z','2026-12-03T10:00:00.000Z',0,'2026-12-03T10:00:00.000Z',0,0),
 (13,'tech','武艺第二贴',NULL,'用来验证武艺区的下一贴不会跳到静竹轩。','雪琪','seed','approved','2026-12-03T12:00:00.000Z','2026-12-03T12:00:00.000Z',0,'2026-12-03T12:00:00.000Z',0,0)
ON CONFLICT (id) DO UPDATE SET
  board_id = excluded.board_id, title = excluded.title, slug = excluded.slug, body_md = excluded.body_md,
  author_name = excluded.author_name, ip_hash = excluded.ip_hash, status = excluded.status,
  created_at = excluded.created_at, approved_at = excluded.approved_at,
  reply_count = excluded.reply_count, last_reply_at = excluded.last_reply_at,
  pinned = excluded.pinned, featured = excluded.featured;

INSERT INTO replies (id, post_id, body_md, author_name, ip_hash, status, created_at, approved_at)
VALUES
 (1,1,'第一楼回复，含 <img src=x onerror=alert(1)> 和 ![图](https://example.com/a.png)','回帖人','seed','approved','2026-12-03T13:00:00.000Z','2026-12-03T13:00:00.000Z'),
 (2,1,'第二楼','路人乙','seed','approved','2026-12-04T01:00:00.000Z','2026-12-04T01:00:00.000Z'),
 (3,2,'沙发','板凳','seed','approved','2026-12-04T00:30:00.000Z','2026-12-04T00:30:00.000Z'),
 (4,2,'这条回复待审，不该出现','灌水','seed','pending','2026-12-04T00:31:00.000Z',NULL),
 (6,9,'精华旧帖的一楼','旧岛友','seed','approved','2026-12-02T11:00:00.000Z','2026-12-02T11:00:00.000Z'),
 (7,9,'精华旧帖的二愣','路人丙','seed','approved','2026-12-02T11:30:00.000Z','2026-12-02T11:30:00.000Z'),
 (8,9,'精华旧帖的三楼','路人丁','seed','approved','2026-12-02T12:00:00.000Z','2026-12-02T12:00:00.000Z')
ON CONFLICT (id) DO UPDATE SET
  post_id = excluded.post_id, body_md = excluded.body_md, author_name = excluded.author_name,
  ip_hash = excluded.ip_hash, status = excluded.status, created_at = excluded.created_at, approved_at = excluded.approved_at;
