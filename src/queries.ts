/**
 * 数据层。前台可见 = status='approved'，没有例外。
 * 每次调用最多一个 db.batch()（D1 Free 的「单次调用 50 次查询」把 batch 记作 1 次），
 * 这样一条页面路径只花一次查询额度，也少几个网络往返。
 */
import type { Env } from './env';

type Row = Record<string, unknown>;

export interface Board {
  id: string;
  name: string;
  tagline: string;
  notice: string;
  ord: number;
  locked: boolean;
  threads: number;
}

export interface Thread {
  id: number;
  board_id: string;
  title: string;
  author_name: string;
  author_role: string;
  created_at: string;
  reply_count: number;
  last_reply_at: string;
  pinned: boolean;
  featured: boolean;
  slug: string;
  views: number;
}

export interface Message {
  id: number;
  author_name: string;
  author_hash: string;
  author_role: string;
  created_at: string;
  body_md: string;
  image_id: number;
  edited_at: string;
  parent_reply_id: number;
}

export interface ThreadDetail {
  id: number;
  board_id: string;
  title: string;
  created_at: string;
  author_name: string;
  author_hash: string;
  author_role: string;
  body_md: string;
  pinned: boolean;
  featured: boolean;
  slug: string;
  views: number;
  edited_at: string;
  image_id: number;
  replies: Message[];
  prevId: number;
  nextId: number;
}

const PAGE_SIZE = 20;
export const pageSize = PAGE_SIZE;

const s = (row: Row, key: string): string => String(row[key] ?? '');
const n = (row: Row, key: string): number => Number(row[key] ?? 0);
const b = (row: Row, key: string): boolean => n(row, key) !== 0;

function toBoard(row: Row): Board {
  return {
    id: s(row, 'id'),
    name: s(row, 'name'),
    tagline: s(row, 'tagline'),
    notice: s(row, 'notice'),
    ord: n(row, 'ord'),
    locked: b(row, 'locked'),
    threads: 0,
  };
}

function toThread(row: Row): Thread {
  return {
    id: n(row, 'id'),
    board_id: s(row, 'board_id'),
    title: s(row, 'title'),
    author_name: s(row, 'author_name'),
    author_role: s(row, 'author_role') || 'visitor',
    created_at: s(row, 'created_at'),
    reply_count: n(row, 'reply_count'),
    last_reply_at: s(row, 'last_reply_at') || s(row, 'created_at'),
    pinned: b(row, 'pinned'),
    featured: b(row, 'featured'),
    slug: s(row, 'slug'),
    views: n(row, 'views'),
  };
}

/** 单板块页只要这一块的名字，别为了标题去扫全表。 */
export async function getBoard(db: D1Database, id: string): Promise<Board | null> {
  const row = await db
    .prepare('SELECT id, name, tagline, notice, ord, locked FROM boards WHERE id = ?1')
    .bind(id)
    .first<Row>();
  return row ? toBoard(row) : null;
}

export async function listBoards(db: D1Database): Promise<Board[]> {
  const [boardRows, countRows] = await db.batch<Row>([
    db.prepare('SELECT id, name, tagline, notice, ord, locked FROM boards ORDER BY ord, id'),
    db.prepare(`SELECT board_id, COUNT(*) AS n FROM posts WHERE status = 'approved' GROUP BY board_id`),
  ]);
  const counts = new Map((countRows?.results ?? []).map((r) => [s(r, 'board_id'), n(r, 'n')]));
  return (boardRows?.results ?? []).map(toBoard).map((board) => ({ ...board, threads: counts.get(board.id) ?? 0 }));
}

export interface ThreadPage {
  threads: Thread[];
  total: number;
  page: number;
  pages: number;
}

export type ThreadSort = 'hot' | 'new';

export async function listThreads(db: D1Database, boardId: string, page: number, sort: ThreadSort = 'new'): Promise<ThreadPage> {
  const safePage = Math.min(Math.max(1, Math.trunc(page) || 1), 50);
  const order =
    sort === 'hot'
      ? 'pinned DESC, reply_count DESC, created_at DESC, id DESC'
      : 'pinned DESC, created_at DESC, id DESC';
  const [rows, totalRow] = await db.batch<Row>([
    db.prepare(
      `SELECT id, board_id, title, author_name, author_role, created_at, reply_count, last_reply_at, pinned, featured, slug, views
       FROM posts
       WHERE board_id = ?1 AND status = 'approved'
       ORDER BY ${order}
       LIMIT ?2 OFFSET ?3`,
    ).bind(boardId, PAGE_SIZE, (safePage - 1) * PAGE_SIZE),
    db.prepare(`SELECT COUNT(*) AS n FROM posts WHERE board_id = ?1 AND status = 'approved'`).bind(boardId),
  ]);
  const total = totalRow?.results[0] ? n(totalRow.results[0], 'n') : 0;
  const threads = (rows?.results ?? []).map(toThread);
  return { threads, total, page: safePage, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
}

export async function recentThreads(db: D1Database, limit = 10): Promise<Thread[]> {
  const rows = await db
    .prepare(
      `SELECT id, board_id, title, author_name, author_role, created_at, reply_count, last_reply_at, pinned, featured, slug, views
       FROM posts
       WHERE status = 'approved'
       ORDER BY COALESCE(last_reply_at, created_at) DESC, id DESC
       LIMIT ?1`,
    )
    .bind(limit)
    .all<Row>();
  return rows.results.map(toThread);
}

/** 只有本函数传进来的两个常量串，不接受任何外部输入拼进 SQL。 */
async function loadThread(db: D1Database, where: 'id = ?1' | 'slug = ?1', value: string | number): Promise<ThreadDetail | null> {
  const head = await db
    .prepare(
      `SELECT p.id, p.board_id, p.title, p.author_name, p.author_hash, p.author_role, p.created_at, p.body_md, p.pinned, p.featured, p.slug, p.views, p.edited_at,
              COALESCE(a.id, 0) AS image_id
         FROM posts p
         LEFT JOIN attachments a ON a.target_type = 'post' AND a.target_id = p.id
        WHERE p.${where} AND p.status = 'approved' LIMIT 1`,
    )
    .bind(value)
    .first<Row>();
  if (!head) return null;
  const id = n(head, 'id');

  const [replyRows, neighbours] = await db.batch<Row>([
    db.prepare(
      `SELECT r.id, r.author_name, r.author_hash, r.author_role, r.created_at, r.body_md, r.edited_at, COALESCE(r.parent_reply_id, 0) AS parent_reply_id,
              COALESCE(a.id, 0) AS image_id
         FROM replies r
         LEFT JOIN attachments a ON a.target_type = 'reply' AND a.target_id = r.id
        WHERE r.post_id = ?1 AND r.status = 'approved' ORDER BY r.id ASC LIMIT 200`,
    ).bind(id),
    db.prepare(
      `SELECT (SELECT id FROM posts
                WHERE id < ?1 AND status = 'approved'
                  AND board_id = (SELECT board_id FROM posts WHERE id = ?1)
                ORDER BY id DESC LIMIT 1) AS prev,
              (SELECT id FROM posts
                WHERE id > ?1 AND status = 'approved'
                  AND board_id = (SELECT board_id FROM posts WHERE id = ?1)
                ORDER BY id ASC LIMIT 1) AS next`,
    ).bind(id),
  ]);

  const replies: Message[] = (replyRows?.results ?? []).map((r) => ({
    id: n(r, 'id'),
    author_name: s(r, 'author_name'),
    author_hash: s(r, 'author_hash'),
    author_role: s(r, 'author_role') || 'visitor',
    created_at: s(r, 'created_at'),
    body_md: s(r, 'body_md'),
    image_id: n(r, 'image_id'),
    edited_at: s(r, 'edited_at'),
    parent_reply_id: n(r, 'parent_reply_id'),
  }));
  const near = neighbours?.results[0] ?? {};

  return {
    id,
    board_id: s(head, 'board_id'),
    title: s(head, 'title'),
    created_at: s(head, 'created_at'),
    author_name: s(head, 'author_name'),
    author_hash: s(head, 'author_hash'),
    author_role: s(head, 'author_role') || 'visitor',
    body_md: s(head, 'body_md'),
    pinned: b(head, 'pinned'),
    featured: b(head, 'featured'),
    slug: s(head, 'slug'),
    views: n(head, 'views'),
    edited_at: s(head, 'edited_at'),
    image_id: n(head, 'image_id'),
    replies,
    prevId: n(near, 'prev'),
    nextId: n(near, 'next'),
  };
}

export function threadById(db: D1Database, id: number): Promise<ThreadDetail | null> {
  return loadThread(db, 'id = ?1', id);
}

export function threadBySlug(db: D1Database, slug: string): Promise<ThreadDetail | null> {
  return loadThread(db, 'slug = ?1', slug);
}

/** 公开帖子页每次访问 +1；只对 approved 生效。 */
export async function bumpThreadViews(db: D1Database, id: number): Promise<void> {
  await db.prepare("UPDATE posts SET views = views + 1 WHERE id = ?1 AND status = 'approved'").bind(id).run();
}

export async function bumpThreadViewsBySlug(db: D1Database, slug: string): Promise<void> {
  await db.prepare("UPDATE posts SET views = views + 1 WHERE slug = ?1 AND status = 'approved'").bind(slug).run();
}

export interface EditablePost {
  id: number;
  board_id: string;
  title: string;
  body_md: string;
  slug: string;
}

export interface EditableReply {
  id: number;
  post_id: number;
  body_md: string;
  slug: string;
}

export async function editablePost(db: D1Database, id: number, authorHash: string): Promise<EditablePost | null> {
  const row = await db
    .prepare(
      `SELECT id, board_id, title, body_md, COALESCE(slug, '') AS slug
         FROM posts
        WHERE id = ?1 AND author_hash = ?2 AND status IN ('pending', 'approved') LIMIT 1`,
    )
    .bind(id, authorHash)
    .first<Row>();
  return row
    ? { id: n(row, 'id'), board_id: s(row, 'board_id'), title: s(row, 'title'), body_md: s(row, 'body_md'), slug: s(row, 'slug') }
    : null;
}

export async function editableReply(db: D1Database, id: number, authorHash: string): Promise<EditableReply | null> {
  const row = await db
    .prepare(
      `SELECT r.id, r.post_id, r.body_md, COALESCE(p.slug, '') AS slug
         FROM replies r JOIN posts p ON p.id = r.post_id
        WHERE r.id = ?1 AND r.author_hash = ?2 AND r.status IN ('pending', 'approved') LIMIT 1`,
    )
    .bind(id, authorHash)
    .first<Row>();
  return row
    ? { id: n(row, 'id'), post_id: n(row, 'post_id'), body_md: s(row, 'body_md'), slug: s(row, 'slug') }
    : null;
}

/**
 * 带 slug 的（从作品集 /log 搬进来的文章）保留原来的 /log/<slug>，
 * 让 301 指过来还是同一个地址；其余一律楼号。
 */
export function threadUrl(thread: { id: number; slug: string }): string {
  return thread.slug ? `/log/${encodeURIComponent(thread.slug)}` : `/post/${thread.id}`;
}

export async function sitemapEntries(env: Env): Promise<{ path: string; updated: string }[]> {
  const rows = await env.BBS_DB.prepare(
    `SELECT id, slug, COALESCE(updated_at, created_at) AS updated FROM posts
     WHERE status = 'approved' ORDER BY id DESC LIMIT 500`,
  ).all<Row>();
  return rows.results.map((r) => ({
    path: threadUrl({ id: n(r, 'id'), slug: s(r, 'slug') }),
    updated: s(r, 'updated').slice(0, 10),
  }));
}
