/**
 * 审核台的数据层（M-B3）。和 src/queries.ts 分开：那边是前台读路径，只认 status='approved'；
 * 这边要碰 pending/rejected/deleted，混在一起最容易出的错就是「前台不小心把待审的放出去了」。
 *
 * 预算口径和别处一样：一个页面路径 = 一个 db.batch()（D1 Free 把 batch 记作 1 次查询）。
 * kind / board / level / action 全部走绑定参数，SQL 文本里不拼外部值；
 * 只有 status 与时间列名来自下面的常量映射（同 queries.ts 里 loadThread 的 where 参数口径）。
 */
import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';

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
  image_id: number;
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
         p.flag_level AS flag_level, p.flags AS flags, COALESCE(a.id, 0) AS image_id
    FROM posts p
    LEFT JOIN attachments a ON a.target_type = 'post' AND a.target_id = p.id
   WHERE p.status = 'pending' AND (?1 = 'all' OR ?1 = 'post')
     AND (?2 = '' OR p.board_id = ?2) AND p.flag_level >= ?3
  UNION ALL
  SELECT 'reply', r.id, p.board_id, r.post_id, p.title, r.body_md, r.author_name, r.created_at,
         r.flag_level, r.flags, COALESCE(a.id, 0)
    FROM replies r JOIN posts p ON p.id = r.post_id
    LEFT JOIN attachments a ON a.target_type = 'reply' AND a.target_id = r.id
   WHERE r.status = 'pending' AND p.status = 'approved'
     AND (?1 = 'all' OR ?1 = 'reply')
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
    image_id: n(r, 'image_id'),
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
  openReports: number;
  boards: { id: string; name: string; notice: string }[];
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
        (SELECT COUNT(*) FROM replies WHERE status='approved') AS approved_replies,
        (SELECT COUNT(*) FROM reports WHERE status='open') AS open_reports`),
    db.prepare('SELECT id, name, notice FROM boards ORDER BY ord, id'),
  ]);
  const r = row?.results[0] ?? {};
  return {
    postsPending: n(r, 'posts_pending'),
    repliesPending: n(r, 'replies_pending'),
    deny: n(r, 'deny'),
    priority: n(r, 'priority'),
    approvedPosts: n(r, 'approved_posts'),
    approvedReplies: n(r, 'approved_replies'),
    openReports: n(r, 'open_reports'),
    boards: (boards?.results ?? []).map((b) => ({ id: s(b, 'id'), name: s(b, 'name'), notice: s(b, 'notice') })),
  };
}

export interface AdminPost {
  id: number;
  board_id: string;
  title: string;
  pinned: boolean;
  featured: boolean;
  reply_count: number;
  created_at: string;
}

/** 审核台的「已过审帖」管理列表：置顶/精华只能作用在已过审的帖子上。 */
export async function approvedRecent(db: D1Database, limit = 12): Promise<AdminPost[]> {
  const rows = await db
    .prepare(
      `SELECT id, board_id, title, pinned, featured, reply_count, created_at
         FROM posts WHERE status = 'approved'
        ORDER BY created_at DESC, id DESC LIMIT ?1`,
    )
    .bind(limit)
    .all<Row>();
  return rows.results.map((r) => ({
    id: n(r, 'id'),
    board_id: s(r, 'board_id'),
    title: s(r, 'title'),
    pinned: n(r, 'pinned') !== 0,
    featured: n(r, 'featured') !== 0,
    reply_count: n(r, 'reply_count'),
    created_at: s(r, 'created_at'),
  }));
}

/** 置顶/精华：只动 approved 行；每次动作写 mod_log。列名来自常量映射。 */
export async function setPostFlag(
  db: D1Database,
  id: number,
  flag: 'pinned' | 'featured',
  value: boolean,
  nowIso: string,
  ipH: string | null,
  actorName = '',
): Promise<boolean> {
  const column = flag === 'pinned' ? 'pinned' : 'featured';
  const action = flag === 'pinned' ? (value ? 'pin' : 'unpin') : value ? 'feature' : 'unfeature';
  const [res] = await db.batch([
    db
      .prepare(`UPDATE posts SET ${column} = ?1, updated_at = ?2 WHERE id = ?3 AND status = 'approved'`)
      .bind(value ? 1 : 0, nowIso, id),
    logStmt(db, action, 'post', id, '', nowIso, ipH, actorName),
  ]);
  return (res?.meta.changes ?? 0) > 0;
}

export async function setBoardNotice(
  db: D1Database,
  board: string,
  notice: string,
  nowIso: string,
  ipH: string | null,
  actorName = '',
): Promise<boolean> {
  const [res] = await db.batch([
    db.prepare('UPDATE boards SET notice = ?1 WHERE id = ?2').bind(notice, board),
    logStmt(db, 'notice', 'board', 0, board, nowIso, ipH, actorName),
  ]);
  return (res?.meta.changes ?? 0) > 0;
}

export async function setSiteNotice(
  db: D1Database,
  notice: string,
  nowIso: string,
  ipH: string | null,
  actorName = '',
): Promise<void> {
  await db.batch([
    db
      .prepare("INSERT INTO settings (key, value) VALUES ('site_notice', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .bind(notice),
    logStmt(db, 'notice', 'site', 0, 'site', nowIso, ipH, actorName),
  ]);
}

export interface OpenReport {
  id: number;
  target_type: 'post' | 'reply';
  target_id: number;
  reason: string;
  detail: string;
  contact: string;
  created_at: string;
  title: string;
  body_md: string;
  board_id: string;
  slug: string;
  post_id: number;
  target_status: string;
}

export const OPEN_REPORTS_LIMIT = 20;

/**
 * 待处理举报：最老的排前面（先来先看），只取 20 条。
 * 目标可能已经被作者或别的动作删掉，所以一律 LEFT JOIN，字段空了就按「目标不存在」渲染。
 */
export async function openReports(db: D1Database, limit = OPEN_REPORTS_LIMIT): Promise<OpenReport[]> {
  const rows = await db
    .prepare(
      `SELECT r.id, r.target_type, r.target_id, r.reason, r.detail, r.contact, r.created_at,
              COALESCE(p.title, pp.title, '') AS title,
              COALESCE(p.body_md, rr.body_md, '') AS body_md,
              COALESCE(p.board_id, pp.board_id, '') AS board_id,
              COALESCE(p.slug, pp.slug, '') AS slug,
              COALESCE(p.id, rr.post_id, 0) AS post_id,
              COALESCE(p.status, rr.status, '') AS target_status
         FROM reports r
         LEFT JOIN posts p   ON r.target_type = 'post' AND p.id = r.target_id
         LEFT JOIN replies rr ON r.target_type = 'reply' AND rr.id = r.target_id
         LEFT JOIN posts pp  ON pp.id = rr.post_id
        WHERE r.status = 'open'
        ORDER BY r.created_at ASC, r.id ASC
        LIMIT ?1`,
    )
    .bind(limit)
    .all<Row>();
  return rows.results.map((r) => ({
    id: n(r, 'id'),
    target_type: s(r, 'target_type') === 'reply' ? 'reply' : 'post',
    target_id: n(r, 'target_id'),
    reason: s(r, 'reason'),
    detail: s(r, 'detail'),
    contact: s(r, 'contact'),
    created_at: s(r, 'created_at'),
    title: s(r, 'title'),
    body_md: s(r, 'body_md'),
    board_id: s(r, 'board_id'),
    slug: s(r, 'slug'),
    post_id: n(r, 'post_id'),
    target_status: s(r, 'target_status'),
  }));
}

export type ReportAction = 'report_handle' | 'report_dismiss' | 'delete_target';
export const REPORT_ACTIONS: readonly ReportAction[] = ['report_handle', 'report_dismiss', 'delete_target'];

function logStmt(
  db: D1Database,
  action: string,
  targetType: string,
  targetId: number,
  reason: string,
  nowIso: string,
  ipH: string | null,
  actorName = '',
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO mod_log (action, target_type, target_id, actor, actor_name, reason, created_at, ip_hash)
       VALUES (?1, ?2, ?3, 'admin', ?4, ?5, ?6, ?7)`,
    )
    .bind(action, targetType, targetId, actorName, reason, nowIso, ipH);
}

/** 紧跟状态 UPDATE 的审计：只有该 UPDATE 真的改了行才落库。 */
function changedLogStmt(
  db: D1Database,
  action: string,
  targetType: string,
  targetId: number,
  nowIso: string,
  ipH: string | null,
  actorName = '',
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO mod_log (action, target_type, target_id, actor, actor_name, reason, created_at, ip_hash)
       SELECT ?1, ?2, ?3, 'admin', ?4, '', ?5, ?6
        WHERE changes() > 0`,
    )
    .bind(action, targetType, targetId, actorName, nowIso, ipH);
}

/**
 * 举报的三种收口：
 *   · report_handle / report_dismiss：只改举报状态，内容不动；
 *   · delete_target：先软删目标（帖子或回复 + 楼上结算），再把举报标成 handled。
 * 目标已经是 deleted/rejected 时只结案、不重复写删除日志；举报本身不是 open 时整体幂等。
 */
export async function resolveReport(
  db: D1Database,
  reportId: number,
  action: ReportAction,
  nowIso: string,
  ipH: string | null,
  actorName = '',
): Promise<{ targetType: 'post' | 'reply'; targetId: number } | null> {
  const row = await db
    .prepare(
      `SELECT r.target_type, r.target_id, r.status, r.reason,
              CASE WHEN r.target_type = 'post'
                   THEN (SELECT status FROM posts   WHERE id = r.target_id)
                   ELSE (SELECT status FROM replies WHERE id = r.target_id) END AS target_status
         FROM reports r WHERE r.id = ?1`,
    )
    .bind(reportId)
    .first<Row>();
  if (!row) return null;

  const targetType: 'post' | 'reply' = s(row, 'target_type') === 'reply' ? 'reply' : 'post';
  const targetId = n(row, 'target_id');
  const reason = s(row, 'reason');
  if (s(row, 'status') !== 'open') return { targetType, targetId };

  const targetStatus = s(row, 'target_status');
  const removable = targetStatus === 'pending' || targetStatus === 'approved';
  const stmts: D1PreparedStatement[] = [];

  if (action === 'delete_target') {
    if (removable) {
      if (targetType === 'post') {
        stmts.push(
          db
            .prepare(
              `UPDATE posts SET status = 'deleted', reply_count = 0, last_reply_at = NULL, updated_at = ?1
                WHERE id = ?2 AND status IN ('pending', 'approved')`,
            )
            .bind(nowIso, targetId),
        );
        stmts.push(
          db
            .prepare(
              `UPDATE replies SET status = 'deleted', updated_at = ?1
                WHERE post_id = ?2 AND status IN ('pending', 'approved')`,
            )
            .bind(nowIso, targetId),
        );
      } else {
        stmts.push(
          db
            .prepare(`UPDATE replies SET status = 'deleted', updated_at = ?1 WHERE id = ?2 AND status IN ('pending', 'approved')`)
            .bind(nowIso, targetId),
        );
        stmts.push(
          db
            .prepare(
              `UPDATE posts SET
                  reply_count = (SELECT COUNT(*) FROM replies WHERE post_id = posts.id AND status = 'approved'),
                  last_reply_at = (SELECT MAX(created_at) FROM replies WHERE post_id = posts.id AND status = 'approved')
               WHERE id = (SELECT post_id FROM replies WHERE id = ?1)`,
            )
            .bind(targetId),
        );
      }
      stmts.push(logStmt(db, 'delete', targetType, targetId, 'from_report', nowIso, ipH, actorName));
    }
    stmts.push(db.prepare(`UPDATE reports SET status = 'handled' WHERE id = ?1 AND status = 'open'`).bind(reportId));
    stmts.push(logStmt(db, 'report_handle', 'report', reportId, reason, nowIso, ipH, actorName));
  } else {
    const next = action === 'report_handle' ? 'handled' : 'dismissed';
    stmts.push(db.prepare(`UPDATE reports SET status = ?1 WHERE id = ?2 AND status = 'open'`).bind(next, reportId));
    stmts.push(logStmt(db, action, 'report', reportId, reason, nowIso, ipH, actorName));
  }

  await db.batch(stmts);
  return { targetType, targetId };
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
  actorName = '',
): Promise<void> {
  const table = kind === 'post' ? 'posts' : 'replies';
  const current = kind === 'post'
    ? await db.prepare('SELECT status FROM posts WHERE id = ?1').bind(id).first<Row>()
    : await db
        .prepare(`SELECT r.status, p.status AS post_status FROM replies r LEFT JOIN posts p ON p.id = r.post_id WHERE r.id = ?1`)
        .bind(id)
        .first<Row>();
  if (!current || s(current, 'status') !== 'pending') return;
  // 父帖已经删除/驳回时，旧回复不能被重新放行；放行 SQL 里也带同一条件，防竞态。
  if (kind === 'reply' && action === 'approve' && s(current, 'post_status') !== 'approved') return;

  const status = NEXT_STATUS[action];
  const stamp = STAMP_COLUMN[action];
  const deletingPost = kind === 'post' && action === 'delete';
  const update = deletingPost
    ? db
        .prepare(
          `UPDATE posts SET status = 'deleted', reply_count = 0, last_reply_at = NULL, updated_at = ?1
            WHERE id = ?2 AND status = 'pending'`,
        )
        .bind(nowIso, id)
    : db
        .prepare(
          `UPDATE ${table} SET status = ?2, ${stamp} = ?1, updated_at = ?1
            WHERE id = ?3 AND status = 'pending'${
              kind === 'reply' && action === 'approve'
                ? " AND EXISTS (SELECT 1 FROM posts p WHERE p.id = replies.post_id AND p.status = 'approved')"
                : ''
            }`,
        )
        .bind(nowIso, status, id);
  const stmts = [update, changedLogStmt(db, action, kind, id, nowIso, ipH, actorName)];
  if (deletingPost) {
    stmts.push(
      db
        .prepare(
          `UPDATE replies SET status = 'deleted', updated_at = ?1
            WHERE post_id = ?2 AND status IN ('pending', 'approved')`,
        )
        .bind(nowIso, id),
    );
  }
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

export async function noteLogin(
  db: D1Database,
  action: 'login' | 'logout' | 'login_fail',
  ipH: string,
  nowIso: string,
  actorName = '',
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO mod_log (action, target_type, target_id, actor, actor_name, reason, created_at, ip_hash)
       VALUES (?1, 'session', 0, 'admin', ?2, '', ?3, ?4)`,
    )
    .bind(action, actorName, nowIso, ipH)
    .run();
}

/** 队顶那行「最近处理了什么」，只回动作与目标，不把内容再抄一遍进日志页。 */
export async function recentActions(
  db: D1Database,
  limit = 8,
): Promise<{ action: string; target_type: string; target_id: number; actor_name: string; created_at: string }[]> {
  const rows = await db
    .prepare(
      `SELECT action, target_type, target_id, actor_name, created_at FROM mod_log
        WHERE action IN ('approve','reject','delete','auto_approve','report_handle','report_dismiss',
                         'edit','owner_edit','owner_delete','owner_publish','owner_reply',
                         'pin','unpin','feature','unfeature','identity_enable','identity_disable','login','logout')
        ORDER BY id DESC LIMIT ?1`,
    )
    .bind(limit)
    .all<Row>();
  return rows.results.map((r) => ({
    action: s(r, 'action'),
    target_type: s(r, 'target_type'),
    target_id: n(r, 'target_id'),
    actor_name: s(r, 'actor_name'),
    created_at: s(r, 'created_at'),
  }));
}
