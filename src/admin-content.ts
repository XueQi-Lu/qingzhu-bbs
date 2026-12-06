/**
 * 后台内容管理（B5.2）：全站帖子/回复查询、筛选、分页、编辑、删除、置顶/精华。
 *
 * 与审核台分开：这里只处理已发布（approved）内容，不碰待审队列。
 * 所有动作先过服务端管理员会话，再校验目标与参数；作者身份列不提供任何输入字段。
 */
import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
import type { Env } from './env';
import { adminEnabled, isProduction } from './config';
import { authorLabel } from './author';
import { adminNav } from './admin-nav';
import { boardClass, boardTag } from './board-tag';
import { flagsJson, scan, scanSubmission } from './lexicon';
import { LIMITS, cleanBody, cleanOneLine } from './write';
import { clientIp, ipHash, sameOrigin } from './security';
import { adminHtml, esc, page, redirect } from './render';
import { fmt } from './pages';
import { listBoards, threadUrl, type Board } from './queries';
import { setPostFlag } from './moderation';
import { getAdminSession, ADMIN_ACTOR_NAME } from './admin-session';
import { readUrlEncoded } from './forms';

type Row = Record<string, unknown>;
const s = (row: Row, key: string): string => String(row[key] ?? '');
const n = (row: Row, key: string): number => Number(row[key] ?? 0);

export type ContentKind = 'all' | 'post' | 'reply';
export type ContentRole = 'all' | 'visitor' | 'owner';

export interface ContentFilters {
  kind: ContentKind;
  board: string;
  role: ContentRole;
  from: string;
  to: string;
  q: string;
  page: number;
}

export interface ContentItem {
  kind: 'post' | 'reply';
  id: number;
  post_id: number;
  board_id: string;
  board_name: string;
  title: string;
  body_md: string;
  author_name: string;
  author_role: string;
  created_at: string;
  pinned: boolean;
  featured: boolean;
  reply_count: number;
  parent_reply_id: number;
  image_id: number;
  slug: string;
}

export interface ContentPage {
  items: ContentItem[];
  total: number;
  page: number;
  pages: number;
}

export const CONTENT_SIZE = 30;

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const BOARD = /^[a-z0-9_-]{1,24}$/;
const ID = /^\d{1,9}$/;

function dateIso(value: string, end: boolean): string {
  return value ? `${value}T${end ? '23:59:59.999' : '00:00:00.000'}Z` : '';
}

export function readContentFilters(query: URLSearchParams): ContentFilters {
  const kindRaw = query.get('kind') ?? 'all';
  const board = (query.get('board') ?? '').slice(0, 24);
  const roleRaw = query.get('role') ?? 'all';
  const fromRaw = (query.get('from') ?? '').slice(0, 10);
  const toRaw = (query.get('to') ?? '').slice(0, 10);
  const pageRaw = Number(query.get('page')) || 1;
  return {
    kind: kindRaw === 'post' || kindRaw === 'reply' ? kindRaw : 'all',
    board: BOARD.test(board) ? board : '',
    role: roleRaw === 'visitor' || roleRaw === 'owner' ? roleRaw : 'all',
    from: DATE.test(fromRaw) ? fromRaw : '',
    to: DATE.test(toRaw) ? toRaw : '',
    q: (query.get('q') ?? '').slice(0, 100),
    page: Math.min(Math.max(1, Math.trunc(pageRaw) || 1), 1000),
  };
}

export function contentHref(f: ContentFilters, over: Record<string, string | number> = {}): string {
  const merged: Record<string, string | number> = {
    kind: f.kind,
    board: f.board,
    role: f.role,
    from: f.from,
    to: f.to,
    q: f.q,
    page: f.page,
    ...over,
  };
  const parts: string[] = [];
  for (const [k, v] of Object.entries(merged)) {
    const value = String(v);
    if (!value || value === 'all' || (k === 'page' && Number(value) <= 1)) continue;
    parts.push(`${k}=${encodeURIComponent(value)}`);
  }
  return parts.length ? `?${parts.join('&')}` : '';
}

const CONTENT_BASE = `
  SELECT 'post' AS kind, p.id AS id, p.id AS post_id, p.board_id AS board_id, b.name AS board_name,
         p.title AS title, p.body_md AS body_md, p.author_name AS author_name, p.author_role AS author_role,
         p.created_at AS created_at, p.pinned AS pinned, p.featured AS featured, p.reply_count AS reply_count,
         0 AS parent_reply_id, COALESCE(a.id, 0) AS image_id, COALESCE(p.slug, '') AS slug
    FROM posts p
    JOIN boards b ON b.id = p.board_id
    LEFT JOIN attachments a ON a.target_type = 'post' AND a.target_id = p.id
   WHERE p.status = 'approved'
     AND (?1 = 'all' OR ?1 = 'post')
     AND (?2 = '' OR p.board_id = ?2)
     AND (?3 = 'all' OR p.author_role = ?3)
     AND (?4 = '' OR p.title LIKE ?4 ESCAPE '\\' OR p.body_md LIKE ?4 ESCAPE '\\' OR p.author_name LIKE ?4 ESCAPE '\\')
     AND (?5 = '' OR p.created_at >= ?5)
     AND (?6 = '' OR p.created_at <= ?6)
  UNION ALL
  SELECT 'reply', r.id, r.post_id, p.board_id, b.name,
         p.title, r.body_md, r.author_name, r.author_role,
         r.created_at, 0, 0, 0, COALESCE(r.parent_reply_id, 0), COALESCE(a.id, 0), COALESCE(p.slug, '')
    FROM replies r
    JOIN posts p ON p.id = r.post_id
    JOIN boards b ON b.id = p.board_id
    LEFT JOIN attachments a ON a.target_type = 'reply' AND a.target_id = r.id
   WHERE r.status = 'approved'
     AND p.status = 'approved'
     AND (?1 = 'all' OR ?1 = 'reply')
     AND (?2 = '' OR p.board_id = ?2)
     AND (?3 = 'all' OR r.author_role = ?3)
     AND (?4 = '' OR p.title LIKE ?4 ESCAPE '\\' OR r.body_md LIKE ?4 ESCAPE '\\' OR r.author_name LIKE ?4 ESCAPE '\\')
     AND (?5 = '' OR r.created_at >= ?5)
     AND (?6 = '' OR r.created_at <= ?6)`;

function toItem(row: Row): ContentItem {
  return {
    kind: s(row, 'kind') === 'reply' ? 'reply' : 'post',
    id: n(row, 'id'),
    post_id: n(row, 'post_id'),
    board_id: s(row, 'board_id'),
    board_name: s(row, 'board_name'),
    title: s(row, 'title'),
    body_md: s(row, 'body_md'),
    author_name: s(row, 'author_name'),
    author_role: s(row, 'author_role') || 'visitor',
    created_at: s(row, 'created_at'),
    pinned: n(row, 'pinned') !== 0,
    featured: n(row, 'featured') !== 0,
    reply_count: n(row, 'reply_count'),
    parent_reply_id: n(row, 'parent_reply_id'),
    image_id: n(row, 'image_id'),
    slug: s(row, 'slug'),
  };
}

export async function contentPage(db: D1Database, f: ContentFilters): Promise<ContentPage> {
  const pattern = f.q ? `%${f.q.replace(/[\\%_]/g, '\\$&')}%` : '';
  const binds = [f.kind, f.board, f.role, pattern, dateIso(f.from, false), dateIso(f.to, true)];
  const [rows, countRow] = await db.batch<Row>([
    db.prepare(`${CONTENT_BASE} ORDER BY created_at DESC, kind DESC, id DESC LIMIT ?7 OFFSET ?8`).bind(
      ...binds,
      CONTENT_SIZE,
      (f.page - 1) * CONTENT_SIZE,
    ),
    db.prepare(`SELECT COUNT(*) AS n FROM (${CONTENT_BASE})`).bind(...binds),
  ]);
  const total = countRow?.results[0] ? n(countRow.results[0], 'n') : 0;
  return {
    items: (rows?.results ?? []).map(toItem),
    total,
    page: f.page,
    pages: Math.max(1, Math.ceil(total / CONTENT_SIZE)),
  };
}

export async function getContentItem(db: D1Database, kind: 'post' | 'reply', id: number): Promise<ContentItem | null> {
  const rows = await db
    .prepare(`SELECT * FROM (${CONTENT_BASE}) WHERE kind = ?7 AND id = ?8 LIMIT 1`)
    .bind('all', '', 'all', '', '', '', kind, id)
    .all<Row>();
  return rows.results[0] ? toItem(rows.results[0]) : null;
}

function logStmt(
  db: D1Database,
  action: string,
  kind: 'post' | 'reply',
  id: number,
  reason: string,
  nowIso: string,
  ipH: string,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO mod_log (action, target_type, target_id, actor, actor_name, reason, created_at, ip_hash)
       VALUES (?1, ?2, ?3, 'admin', ?4, ?5, ?6, ?7)`,
    )
    .bind(action, kind, id, ADMIN_ACTOR_NAME, reason, nowIso, ipH);
}

export async function editContentPost(
  db: D1Database,
  id: number,
  title: string,
  body: string,
  flags: string | null,
  level: number,
  action: 'edit' | 'owner_edit',
  nowIso: string,
  ipH: string,
): Promise<boolean> {
  const [res] = await db.batch([
    db
      .prepare(
        `UPDATE posts SET title = ?1, body_md = ?2, flags = ?3, flag_level = ?4,
                edited_at = ?5, updated_at = ?5
          WHERE id = ?6 AND status = 'approved'`,
      )
      .bind(title, body, flags, level, nowIso, id),
    logStmt(db, action, 'post', id, 'admin_content', nowIso, ipH),
  ]);
  return (res?.meta.changes ?? 0) > 0;
}

export async function editContentReply(
  db: D1Database,
  id: number,
  body: string,
  flags: string | null,
  level: number,
  action: 'edit' | 'owner_edit',
  nowIso: string,
  ipH: string,
): Promise<boolean> {
  const [res] = await db.batch([
    db
      .prepare(
        `UPDATE replies SET body_md = ?1, flags = ?2, flag_level = ?3,
                edited_at = ?4, updated_at = ?4
          WHERE id = ?5 AND status = 'approved'`,
      )
      .bind(body, flags, level, nowIso, id),
    logStmt(db, action, 'reply', id, 'admin_content', nowIso, ipH),
  ]);
  return (res?.meta.changes ?? 0) > 0;
}

export async function deleteContentPost(
  db: D1Database,
  id: number,
  action: 'delete' | 'owner_delete',
  nowIso: string,
  ipH: string,
): Promise<boolean> {
  const [, postRes] = await db.batch([
    db.prepare(`UPDATE replies SET status = 'deleted', updated_at = ?1 WHERE post_id = ?2 AND status IN ('pending', 'approved')`).bind(nowIso, id),
    db.prepare(`UPDATE posts SET status = 'deleted', reply_count = 0, last_reply_at = NULL, updated_at = ?1 WHERE id = ?2 AND status = 'approved'`).bind(nowIso, id),
    logStmt(db, action, 'post', id, 'admin_content', nowIso, ipH),
  ]);
  return (postRes?.meta.changes ?? 0) > 0;
}

export async function deleteContentReply(
  db: D1Database,
  id: number,
  action: 'delete' | 'owner_delete',
  nowIso: string,
  ipH: string,
): Promise<boolean> {
  const [res] = await db.batch([
    db.prepare(`UPDATE replies SET status = 'deleted', updated_at = ?1 WHERE id = ?2 AND status IN ('pending', 'approved')`).bind(nowIso, id),
    db.prepare(
      `UPDATE posts SET
          reply_count = (SELECT COUNT(*) FROM replies WHERE post_id = posts.id AND status = 'approved'),
          last_reply_at = (SELECT MAX(created_at) FROM replies WHERE post_id = posts.id AND status = 'approved')
        WHERE id = (SELECT post_id FROM replies WHERE id = ?1)`,
    ).bind(id),
    logStmt(db, action, 'reply', id, 'admin_content', nowIso, ipH),
  ]);
  return (res?.meta.changes ?? 0) > 0;
}

function excerpt(body: string): string {
  const one = body.replace(/\s+/g, ' ').trim();
  const chars = [...one];
  return chars.length > 180 ? `${chars.slice(0, 180).join('')}…` : one;
}

function filtersHtml(f: ContentFilters, boards: Board[]): string {
  const boardOptions = ['<option value="">全板块</option>']
    .concat(boards.map((b) => `<option value="${esc(b.id)}"${b.id === f.board ? ' selected' : ''}>${esc(b.name)}</option>`))
    .join('');
  const role = (value: ContentRole, label: string) =>
    `<option value="${value}"${f.role === value ? ' selected' : ''}>${label}</option>`;
  const kind = (value: ContentKind, label: string) =>
    `<option value="${value}"${f.kind === value ? ' selected' : ''}>${label}</option>`;
  return `<form method="get" action="/admin/content" class="filters">
<input type="search" name="q" value="${esc(f.q)}" placeholder="标题、正文或作者" maxlength="100">
<select name="kind">${kind('all', '全部内容')}${kind('post', '只看主题')}${kind('reply', '只看回复')}</select>
<select name="board">${boardOptions}</select>
<select name="role">${role('all', '全部身份')}${role('visitor', '访客')}${role('owner', '站长')}</select>
<label>从 <input type="date" name="from" value="${esc(f.from)}"></label>
<label>到 <input type="date" name="to" value="${esc(f.to)}"></label>
<button class="btn" type="submit">筛选</button>
</form>`;
}

function itemHref(item: ContentItem): string {
  const base = threadUrl({ id: item.post_id, slug: item.slug });
  return item.kind === 'reply' ? `${base}#r-${item.id}` : base;
}

function actionsHtml(item: ContentItem, f: ContentFilters): string {
  const back = contentHref(f);
  const hidden = `<input type="hidden" name="kind" value="${item.kind}"><input type="hidden" name="id" value="${item.id}">`;
  const edit = `<a class="btn" href="/admin/content${contentHref(f, { edit: item.kind, id: item.id })}">编辑</a>`;
  const del = `<button class="btn delete" type="submit" name="op" value="delete">删除</button>`;
  const flags = item.kind === 'post'
    ? `<button class="btn" type="submit" name="op" value="pin">${item.pinned ? '取消置顶' : '置顶'}</button>
<button class="btn" type="submit" name="op" value="feature">${item.featured ? '取消精华' : '加精'}</button>`
    : '';
  return `<form method="post" action="/admin/content${back}" class="actbar">${hidden}<p>${edit} ${flags} ${del}</p></form>`;
}

function itemHtml(item: ContentItem, f: ContentFilters): string {
  const type = item.kind === 'post' ? '主题' : `回复 · 楼 #${item.post_id}`;
  const quote = item.kind === 'reply' && item.parent_reply_id ? ` · 引用 #${item.parent_reply_id}` : '';
  return `<article class="content-row ${boardClass(item.board_id)}">
<div class="content-head"><span class="tag">${type}</span> ${boardTag(item.board_id, item.board_name)} <a href="${esc(itemHref(item))}">${esc(item.title)}</a>${item.kind === 'reply' ? ` <span class="dim small">#${item.id}</span>` : ''}${quote}</div>
<div class="content-body">${esc(excerpt(item.body_md))}</div>
<p class="meta">${authorLabel(item.author_name, item.author_role)} · ${esc(fmt(item.created_at))} · ${item.kind === 'post' ? `${item.reply_count} 回` : `回复 #${item.id}`}</p>
${actionsHtml(item, f)}
</article>`;
}

function pagerHtml(f: ContentFilters, pageNow: number, pages: number): string {
  if (pages <= 1) return '';
  const links: string[] = [];
  for (let p = Math.max(1, pageNow - 3); p <= Math.min(pages, pageNow + 3); p += 1) {
    links.push(p === pageNow ? `<span class="now">${p}</span>` : `<a href="/admin/content${contentHref(f, { page: p })}">${p}</a>`);
  }
  return `<p class="pager">${links.join(' ')}</p>`;
}

function contentNotice(query: URLSearchParams): string {
  const done = query.get('done') ?? '';
  if (done === 'edited') return '<p class="notice">内容已保存，仍保持已发布状态。</p>';
  if (done === 'deleted') return '<p class="notice">内容已删除。</p>';
  if (done === 'flag') return '<p class="notice">标记已更新。</p>';
  const code = query.get('e') ?? '';
  if (!code) return '';
  const text = code === 'missing' ? '目标不存在或已不在已发布状态。' : code === 'empty' ? '标题和正文不能为空。' : code === 'long' ? '超过长度上限。' : '请求不正确。';
  return `<p class="notice err">${esc(text)}</p>`;
}

function listHtml(result: ContentPage, f: ContentFilters, boards: Board[]): string {
  return `<h1>内容管理</h1>
${adminNav('content')}
${filtersHtml(f, boards)}
<p class="meta">已发布 ${result.total} 条；本页 ${result.items.length} 条，每页 ${CONTENT_SIZE} 条。</p>
${result.items.length ? result.items.map((item) => itemHtml(item, f)).join('\n') : '<p class="dim">没有符合条件的内容。</p>'}
${pagerHtml(f, result.page, result.pages)}`;
}

function editHtml(item: ContentItem, f: ContentFilters, message = ''): string {
  const title = item.kind === 'post'
    ? `<label>标题<input type="text" name="title" maxlength="${LIMITS.titleMax}" required value="${esc(item.title)}"></label>`
    : '';
  return `<h1>编辑 ${item.kind === 'post' ? '主题' : '回复'}</h1>
${adminNav('content')}
${message}
<p class="crumb"><a href="/admin/content${contentHref(f)}">← 回内容列表</a></p>
<p class="meta">${authorLabel(item.author_name, item.author_role)} · #${item.id} · 作者身份不会被编辑改变。</p>
<form method="post" action="/admin/content${contentHref(f)}" class="wform">
<input type="hidden" name="op" value="edit">
<input type="hidden" name="kind" value="${item.kind}">
<input type="hidden" name="id" value="${item.id}">
${title}
<label>正文<textarea name="body" rows="14" maxlength="${LIMITS.bodyMax}" required>${esc(item.body_md)}</textarea></label>
<p class="dim small">保存后保持已发布状态，不进入普通用户审核队列；会重新清洗并记录管理员编辑日志。</p>
<button class="btn" type="submit">保存</button>
</form>`;
}

function closed(): Response {
  return adminHtml(
    page({ title: '503 · 内容管理未开放', path: '/admin/content', noindex: true, body: '<h1>503</h1><p class="dim">审核台暂未开放。</p>' }),
    503,
  );
}

function unauthorized(): Response {
  return adminHtml(
    page({
      title: '401 · 先看口令',
      path: '/admin/content',
      noindex: true,
      body: `<h1>401</h1>
<form method="post" action="/admin/login" class="wform"><p><label for="k">口令</label><br>
<input id="k" type="password" name="key" autocomplete="off" required maxlength="256"></p>
<p><button class="btn" type="submit">登录</button></p></form>
<p><a href="/">← 回主板</a></p>`,
    }),
    401,
  );
}

export async function handleContent(env: Env, request: Request): Promise<Response> {
  const gate = adminEnabled(env);
  if (!gate.open) return closed();
  if (!(await getAdminSession(env, request))) return unauthorized();
  const url = new URL(request.url);
  const f = readContentFilters(url.searchParams);
  const boards = await listBoards(env.BBS_DB);

  if (request.method === 'GET') {
    const editKind = url.searchParams.get('edit');
    if (editKind === 'post' || editKind === 'reply') {
      const rawId = url.searchParams.get('id') ?? '';
      if (!ID.test(rawId)) return adminHtml(page({ title: '400', path: '/admin/content', noindex: true, body: '<h1>400</h1><p class="dim">目标不正确。</p>' }), 400);
      const item = await getContentItem(env.BBS_DB, editKind, Number(rawId));
      if (!item) return adminHtml(page({ title: '404', path: '/admin/content', noindex: true, body: '<h1>404</h1><p class="dim">目标不存在或已不在已发布状态。</p>' }), 404);
      return adminHtml(page({ title: '编辑内容 · 审核台', path: '/admin/content', noindex: true, body: editHtml(item, f) }));
    }
    const result = await contentPage(env.BBS_DB, f);
    const notice = contentNotice(url.searchParams);
    return adminHtml(page({ title: '内容管理 · 审核台', path: '/admin/content', noindex: true, body: `${notice}${listHtml(result, f, boards)}` }));
  }

  if (request.method !== 'POST') {
    return adminHtml(page({ title: '405', path: '/admin/content', noindex: true, body: '<h1>405</h1><p class="dim">只接受 GET 和 POST。</p>' }), 405, { Allow: 'GET, POST' });
  }
  if (!sameOrigin(request)) {
    return adminHtml(page({ title: '403', path: '/admin/content', noindex: true, body: '<h1>403</h1><p class="dim">这个动作不是从本站发起的。</p>' }), 403);
  }

  const read = await readUrlEncoded(request, LIMITS.formBytesMax);
  if ('error' in read) {
    return adminHtml(page({ title: '400', path: '/admin/content', noindex: true, body: '<h1>400</h1><p class="dim">表单不正确。</p>' }), 400);
  }
  const form = read.form;
  const op = form.get('op') ?? '';
  const kind = form.get('kind') ?? '';
  const rawId = form.get('id') ?? '';
  if ((kind !== 'post' && kind !== 'reply') || !ID.test(rawId)) {
    return redirect(`/admin/content${contentHref(f, { e: 'bad' })}`);
  }
  const id = Number(rawId);
  const item = await getContentItem(env.BBS_DB, kind, id);
  if (!item) return redirect(`/admin/content${contentHref(f, { e: 'missing' })}`);

  const nowIso = new Date().toISOString();
  const ipH = await ipHash(env.AUTH_SALT as string, clientIp(request, isProduction(env)), nowIso.slice(0, 10));

  if (op === 'delete') {
    const action = item.author_role === 'owner' ? 'owner_delete' : 'delete';
    const ok = kind === 'post'
      ? await deleteContentPost(env.BBS_DB, id, action, nowIso, ipH)
      : await deleteContentReply(env.BBS_DB, id, action, nowIso, ipH);
    return redirect(`/admin/content${contentHref(f, ok ? { done: 'deleted' } : { e: 'missing' })}`);
  }

  if (op === 'pin' || op === 'feature') {
    if (kind !== 'post') return redirect(`/admin/content${contentHref(f, { e: 'bad' })}`);
    const flag = op === 'pin' ? 'pinned' : 'featured';
    const value = op === 'pin' ? !item.pinned : !item.featured;
    await setPostFlag(env.BBS_DB, id, flag, value, nowIso, ipH, ADMIN_ACTOR_NAME);
    return redirect(`/admin/content${contentHref(f, { done: 'flag' })}`);
  }

  if (op !== 'edit') return redirect(`/admin/content${contentHref(f, { e: 'bad' })}`);

  const title = kind === 'post' ? cleanOneLine(form.get('title') ?? '') : '';
  const body = cleanBody(form.get('body') ?? '');
  if ((kind === 'post' && !title) || !body) return redirect(`/admin/content${contentHref(f, { e: 'empty', edit: kind, id })}`);
  if ([...title].length > LIMITS.titleMax || [...body].length > LIMITS.bodyMax) {
    return redirect(`/admin/content${contentHref(f, { e: 'long', edit: kind, id })}`);
  }
  const hit = kind === 'post' ? scanSubmission(title, body) : scan(body);
  const action = item.author_role === 'owner' ? 'owner_edit' : 'edit';
  if (kind === 'post') await editContentPost(env.BBS_DB, id, title, body, flagsJson(hit), hit.level, action, nowIso, ipH);
  else await editContentReply(env.BBS_DB, id, body, flagsJson(hit), hit.level, action, nowIso, ipH);
  return redirect(`/admin/content${contentHref(f, { done: 'edited' })}`);
}
