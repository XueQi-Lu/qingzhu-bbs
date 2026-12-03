/**
 * 审核台的数据层（M-B3）。和 src/queries.ts 分开：那边是前台读路径，只认 status='approved'；
 * 这边要碰 pending/rejected/deleted，混在一起最容易出的错就是「前台不小心把待审的放出去了」。
 *
 * 预算口径和别处一样：一个页面路径 = 一个 db.batch()（D1 Free 把 batch 记作 1 次查询）。
 * kind / board / level / action 全部走绑定参数，SQL 文本里不拼外部值；
 * 只有 status 与时间列名来自下面的常量映射（同 queries.ts 里 loadThread 的 where 参数口径）。
 */
import type { D1Database } from '@cloudflare/workers-types';

type Row = Record<string, unknown>;

const s = (row: Row, key: string): string => String(row[key] ?? '');
const n = (row: Row, key: string): number => Number(row[key] ?? 0);

export interface QueueItem {
  kind: 'post' | 'reply';
  id: number;
  board_id: string;
  post_id: number;
  title: string;
  body_md: string;
  author_name: string;
  created_at: string;
  flag_level: number;
  flags: string | null;
}

export interface QueueFilters {
  kind: 'all' | 'post' | 'reply';
  board: string;
  level: number;
  page: number;
}

const QUEUE_SIZE = 30;
export const queueSize = QUEUE_SIZE;

const QUEUE_BODY = `
  SELECT 'post' AS kind, p.id AS id, p.board_id AS board_id, p.id AS post_id, p.title AS title,
         p.body_md AS body_md, p.author_name AS author_name, p.created_at AS created_at,
         p.flag_level AS flag_level, p.flags AS flags
    FROM posts p
   WHERE p.status = 'pending' AND (?1 = 'all' OR ?1 = 'post')
     AND (?2 = '' OR p.board_id = ?2) AND p.flag_level >= ?3
  UNION ALL
  SELECT 'reply', r.id, p.board_id, r.post_id, p.title, r.body_md, r.author_name, r.created_at,
         r.flag_level, r.flags
    FROM replies r JOIN posts p ON p.id = r.post_id
   WHERE r.status = 'pending' AND (?1 = 'all' OR ?1 = 'reply')
     AND (?2 = '' OR p.board_id = ?2) AND r.flag_level >= ?3`;

export interface QueuePage {
  items: QueueItem[];
  total: number;
  page: number;
  pages: number;
}

/**
 * 排序：flag_level DESC 把撞了重词的顶到前面，created_at ASC 让老帖不会被后来的干净帖一直压着。
 * 两个方向不冲突——先按等级分堆，堆内还是先来先审。
 */
export async function pendingQueue(db: D1Database, f: QueueFilters): Promise<QueuePage> {
  const safePage = Math.min(Math.max(1, Math.trunc(f.page) || 1), 200);
  const [rows, countRow] = await db.batch<Row>([
    db.prepare(`${QUEUE_BODY}
     ORDER BY flag_level DESC, created_at ASC, id DESC LIMIT ?4 OFFSET ?5`).bind(
      f.kind,
      f.board,
      f.level,
      QUEUE_SIZE,
      (safePage - 1) * QUEUE_SIZE,
    ),
    db.prepare(`SELECT COUNT(*) AS n FROM (${QUEUE_BODY})`).bind(f.kind, f.board, f.level),
  ]);
  const total = countRow?.results[0] ? n(countRow.results[0], 'n') : 0;
  const items = (rows?.results ?? []).map((r) => ({
    kind: (s(r, 'kind') === 'reply' ? 'reply' : 'post') as QueueItem['kind'],
    id: n(r, 'id'),
    board_id: s(r, 'board_id'),
    post_id: n(r, 'post_id'),
    title: s(r, 'title'),
    body_md: s(r, 'body_md'),
    author_name: s(r, 'author_name'),
    created_at: s(r, 'created_at'),
    flag_level: n(r, 'flag_level'),
    flags: r.flags === null || r.flags === undefined ? null : String(r.flags),
  }));
  return { items, total, page: safePage, pages: Math.max(1, Math.ceil(total / QUEUE_SIZE)) };
}

export interface QueueStats {
  postsPending: number;
  repliesPending: number;
  deny: number;
  priority: number;
  approvedPosts: number;
  approvedReplies: number;
  boards: { id: string; name: string }[];
}

export async function queueStats(db: D1Database): Promise<QueueStats> {
  const [row, boards] = await db.batch<Row>([
    db.prepare(`SELECT
        (SELECT COUNT(*) FROM posts WHERE status='pending') AS posts_pending,
        (SELECT COUNT(*) FROM replies WHERE status='pending') AS replies_pending,
        (SELECT COUNT(*) FROM posts WHERE status='pending' AND flag_level=2)
          + (SELECT COUNT(*) FROM replies WHERE status='pending' AND flag_level=2) AS deny,
        (SELECT COUNT(*) FROM posts WHERE status='pending' AND flag_level=1)
          + (SELECT COUNT(*) FROM replies WHERE status='pending' AND flag_level=1) AS priority,
        (SELECT COUNT(*) FROM posts WHERE status='approved') AS approved_posts,
        (SELECT COUNT(*) FROM replies WHERE status='approved') AS approved_replies`),
    db.prepare('SELECT id, name FROM boards ORDER BY ord, id'),
  ]);
  const r = row?.results[0] ?? {};
  return {
    postsPending: n(r, 'posts_pending'),
    repliesPending: n(r, 'replies_pending'),
    deny: n(r, 'deny'),
    priority: n(r, 'priority'),
    approvedPosts: n(r, 'approved_posts'),
    approvedReplies: n(r, 'approved_replies'),
    boards: (boards?.results ?? []).map((b) => ({ id: s(b, 'id'), name: s(b, 'name') })),
  };
}

export type ModAction = 'approve' | 'reject' | 'delete';
export const MOD_ACTIONS: readonly ModAction[] = ['approve', 'reject', 'delete'];

const NEXT_STATUS: Record<ModAction, string> = { approve: 'approved', reject: 'rejected', delete: 'deleted' };
const STAMP_COLUMN: Record<ModAction, string> = { approve: 'approved_at', reject: 'rejected_at', delete: 'updated_at' };

/**
 * 一次动作 = 一个 batch：改状态 → （回复的话）结算楼上计数 → 记 mod_log。
 * 只有 status='pending' 的行会被改，所以重复点第二次不会把计数算两遍。
 */
export async function moderate(
  db: D1Database,
  kind: 'post' | 'reply',
  id: number,
  action: ModAction,
  nowIso: string,
  ipH: string | null,
): Promise<void> {
  const table = kind === 'post' ? 'posts' : 'replies';
  const status = NEXT_STATUS[action];
  const stamp = STAMP_COLUMN[action];
  const stmts = [
    db
      .prepare(
        `UPDATE ${table} SET status = ?2, ${stamp} = ?1, updated_at = ?1
          WHERE id = ?3 AND status = 'pending'`,
      )
      .bind(nowIso, status, id),
  ];
  if (kind === 'reply') {
    // 楼上的计数只算过审的回复，所以三种动作之后都重算一遍：驳回/删除一条排队的回复时它是 0 增量，
    // 但走同一条 SQL 比给每种动作配一份计数器代码更容易对上账。
    stmts.push(
      db.prepare(
        `UPDATE posts SET
            reply_count = (SELECT COUNT(*) FROM replies WHERE post_id = posts.id AND status = 'approved'),
            last_reply_at = (SELECT MAX(created_at) FROM replies WHERE post_id = posts.id AND status = 'approved')
         WHERE id = (SELECT post_id FROM replies WHERE id = ?1)`,
      ).bind(id),
    );
  }
  stmts.push(
    db.prepare(
      `INSERT INTO mod_log (action, target_type, target_id, actor, reason, created_at, ip_hash)
       VALUES (?1, ?2, ?3, 'admin', '', ?4, ?5)`,
    ).bind(action, kind, id, nowIso, ipH),
  );
  await db.batch(stmts);
}

/** 登录失败计数：窗口内的 login_fail 行，不为这点状态再建一张表。 */
export async function loginFailures(db: D1Database, ipH: string, sinceIso: string): Promise<number> {
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM mod_log WHERE action = 'login_fail' AND ip_hash = ?1 AND created_at >= ?2`)
    .bind(ipH, sinceIso)
    .first<Row>();
  return row ? n(row, 'n') : 0;
}

export async function noteLogin(db: D1Database, action: 'login' | 'login_fail', ipH: string, nowIso: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO mod_log (action, target_type, target_id, actor, reason, created_at, ip_hash)
       VALUES (?1, 'session', 0, 'admin', '', ?2, ?3)`,
    )
    .bind(action, nowIso, ipH)
    .run();
}

/** 队顶那行「最近处理了什么」，只回动作与目标，不把内容再抄一遍进日志页。 */
export async function recentActions(
  db: D1Database,
  limit = 8,
): Promise<{ action: string; target_type: string; target_id: number; created_at: string }[]> {
  const rows = await db
    .prepare(
      `SELECT action, target_type, target_id, created_at FROM mod_log
        WHERE action IN ('approve','reject','delete') ORDER BY id DESC LIMIT ?1`,
    )
    .bind(limit)
    .all<Row>();
  return rows.results.map((r) => ({
    action: s(r, 'action'),
    target_type: s(r, 'target_type'),
    target_id: n(r, 'target_id'),
    created_at: s(r, 'created_at'),
  }));
}
