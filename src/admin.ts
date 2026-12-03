/**
 * 审核台（M-B3-C）。口令进、待审队列按 flags 排序、命中词高亮、通过/驳回/删除。
 *
 * 边界写在这里，不散到路由文件：
 *   1. 唯一的秘密是 ADMIN_KEY。会话 cookie 是 `过期时刻.HMAC(ADMIN_KEY, 'admin|'+过期时刻)`，
 *      不含口令本身，也不含 AUTH_SALT；改口令即让所有已发 cookie 失效。
 *   2. 未过审的内容只在带合法 cookie 时出现。没登录一律 401，页面里一个待审字节都没有——
 *      队列标题本身就是别人还没公开的话，不能在登录页上漏出去。
 *   3. 正文以**转义原文**呈现，不走 marked 渲染。审核台要看的是作者到底提交了什么，
 *      渲染过的话，一段能骗过前台的 HTML 在后台反而会先咬审核人一口。
 *   4. 命中只排序、只高亮，不提供任何「按词表拒绝」的按钮。风险由先审后放兜住（README 同口径）。
 *   5. 零自有 JS：CSP 是 default-src 'none'，这里所有交互都是普通表单与链接。
 */
import type { Env } from './env';
import type { Flags } from './lexicon';
import { locate, parseFlags } from './lexicon';
import { adminHtml, esc, page, redirect, stripC0 } from './render';
import { fmt } from './pages';
import { constantTimeEqual, hmacHex, ipHash, readCookie, sha256Hex } from './security';
import {
  approvedRecent,
  loginFailures,
  moderate,
  MOD_ACTIONS,
  noteLogin,
  openReports,
  OPEN_REPORTS_LIMIT,
  pendingQueue,
  queueSize,
  queueStats,
  recentActions,
  resolveReport,
  REPORT_ACTIONS,
  setBoardNotice,
  setPostFlag,
  type AdminPost,
  type ModAction,
  type OpenReport,
  type QueueFilters,
  type QueueItem,
  type QueueStats,
  type ReportAction,
} from './moderation';
import { reasonLabel, targetHref } from './reports';

export const ADMIN_COOKIE = 'bbs_admin';
const SESSION_TTL_SECONDS = 8 * 3600;
/** 口令只有管理员知道，猜中的概率≈0，所以限流是为了挡住「脚本一直撞」而不是「撞对」。 */
const LOGIN_WINDOW_MS = 15 * 60_000;
const LOGIN_MAX_FAILS = 5;
const ID = /^\d{1,9}$/;
const BOARD = /^[a-z0-9_-]{1,24}$/;
const NOTICE_MAX = 1000;

export function adminEnabled(env: Env): { open: boolean; reason: string } {
  if (!env.ADMIN_KEY) return { open: false, reason: '缺少 ADMIN_KEY' };
  if (/PLACEHOLDER/i.test(env.ADMIN_KEY)) return { open: false, reason: 'ADMIN_KEY 仍是占位值' };
  // 登录失败按 ip_hash 计窗口，没有盐就只能拿到裸 IP 的无盐哈希——那不如不记。
  if (!env.AUTH_SALT) return { open: false, reason: '缺少 AUTH_SALT' };
  return { open: true, reason: '' };
}

function closed(reason: string): Response {
  console.warn(`admin closed: ${reason}`);
  return adminHtml(
    page({
      title: '503 · 审核台未开放',
      path: '/admin',
      noindex: true,
      body: `<h1>503</h1>
<p class="dim">审核台暂未开放，前台读帖不受影响。</p>
<p><a href="/">← 回主板</a></p>`,
    }),
    503,
  );
}

async function signSession(secret: string, expSeconds: number): Promise<string> {
  return `${expSeconds}.${await hmacHex(secret, `admin|${expSeconds}`)}`;
}

export async function adminSession(env: Env, request: Request): Promise<boolean> {
  const secret = env.ADMIN_KEY;
  if (!secret) return false;
  const raw = readCookie(request.headers.get('Cookie'), ADMIN_COOKIE);
  if (!raw) return false;
  const at = raw.lastIndexOf('.');
  if (at <= 0) return false;
  const exp = raw.slice(0, at);
  const mac = raw.slice(at + 1);
  if (!/^\d{1,20}$/.test(exp) || !/^[0-9a-f]{64}$/.test(mac)) return false;
  if (Number(exp) * 1000 <= Date.now()) return false;
  return constantTimeEqual(mac, await hmacHex(secret, `admin|${exp}`));
}

/** Path=/admin：这个 cookie 对 /submit、/ 一律不发，前台路径拿不到审核凭据。 */
function sessionCookie(signed: string, secure: boolean): string {
  return `${ADMIN_COOKIE}=${encodeURIComponent(signed)}; Path=/admin; Max-Age=${SESSION_TTL_SECONDS}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

function clearCookie(secure: boolean): string {
  return `${ADMIN_COOKIE}=; Path=/admin; Max-Age=0; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

/** 表单值只回显到 URL 的固定片段里（我们自己的枚举），用户可控文本一律不进 HTML。 */
function loginFormHtml(notice: string): string {
  return `<h1>审核台</h1>
${notice}
<form method="post" action="/admin/login" class="wform">
<p><label for="k">口令</label><br>
<input id="k" type="password" name="key" autocomplete="off" required maxlength="256"></p>
<p><button class="btn" type="submit">进来</button></p>
</form>
<p class="dim small">会话 8 小时过期，只在 /admin 下发送；退出即失效。</p>
<p><a href="/">← 回主板</a></p>`;
}

async function loginPage(env: Env, status: number, noticeCode: string): Promise<Response> {
  const gate = adminEnabled(env);
  if (!gate.open) return closed(gate.reason);
  const text = noticeCode === 'bad' ? '口令不对。' : noticeCode === 'throttle' ? '试太多次了，等一会儿再来。' : '';
  return adminHtml(
    page({ title: '登录 · 审核台', path: '/admin/login', noindex: true, body: loginFormHtml(text ? `<p class="notice err">${esc(text)}</p>` : '') }),
    status,
  );
}

/**
 * 未登录时把表单直接放在 401 页上：少一次跳转，也保证这一页没有任何待审内容。
 * 状态码坚持 401（而不是 200 的登录页）——脚本抓队列时，正确的语义比省一次点击有用。
 */
function unauthorized(): Response {
  return adminHtml(
    page({
      title: '401 · 先看口令',
      path: '/admin',
      noindex: true,
      body: `<h1>401</h1>
<p class="dim">这里需要审核口令。</p>
<form method="post" action="/admin/login" class="wform">
<p><label for="k">口令</label><br>
<input id="k" type="password" name="key" autocomplete="off" required maxlength="256"></p>
<p><button class="btn" type="submit">进来</button></p>
</form>
<p><a href="/">← 回主板</a></p>`,
    }),
    401,
  );
}

/** 只吃 urlencoded，整包限制在 8KB：口令和动作根本用不了更多。 */
async function readForm(request: Request): Promise<URLSearchParams | null> {
  const type = (request.headers.get('Content-Type') ?? '').toLowerCase();
  if (!type.startsWith('application/x-www-form-urlencoded')) return null;
  const buf = await request.arrayBuffer();
  if (buf.byteLength > 8 * 1024) return null;
  return new URLSearchParams(new TextDecoder('utf-8').decode(buf));
}

/**
 * 跨站表单提交：SameSite=Strict 已经让 cookie 不带过来，这里再挡一层「浏览器明确声明了别的源」。
 * 没有 Origin/Referer 的请求放行——同源老浏览器与命令行测试都不带，拒掉等于把正常操作也锁门外。
 */
function sameOrigin(request: Request): boolean {
  const host = new URL(request.url).host;
  const origin = request.headers.get('Origin');
  if (origin && new URL(origin).host !== host) return false;
  const referer = request.headers.get('Referer');
  if (referer && new URL(referer).host !== host) return false;
  return true;
}

export async function handleLogin(env: Env, request: Request): Promise<Response> {
  if (request.method === 'GET') return loginPage(env, 200, '');
  if (request.method !== 'POST') {
    return adminHtml(page({ title: '405', path: '/admin/login', noindex: true, body: '<h1>405</h1><p class="dim">登录只接受表单 POST。</p>' }), 405, { Allow: 'GET, POST' });
  }
  if (!sameOrigin(request)) return loginPage(env, 403, 'bad');
  const gate = adminEnabled(env);
  if (!gate.open) return closed(gate.reason);

  const form = await readForm(request);
  if (!form) return loginPage(env, 415, 'bad');

  const salt = env.AUTH_SALT as string;
  const day = new Date().toISOString().slice(0, 10);
  const ipH = await ipHash(salt, request.headers.get('CF-Connecting-IP') ?? request.headers.get('X-Forwarded-For') ?? 'unknown', day);
  const since = new Date(Date.now() - LOGIN_WINDOW_MS).toISOString();
  if ((await loginFailures(env.BBS_DB, ipH, since)) >= LOGIN_MAX_FAILS) {
    // 已在窗口内限住：不再写 login_fail，否则脚本能把这张表灌满。
    return loginPage(env, 429, 'throttle');
  }

  // 比哈希而不是比原文：长度和逐字符提前返回都不该带出口令信息。
  const want = await sha256Hex(env.ADMIN_KEY as string);
  const got = await sha256Hex(form.get('key') ?? '');
  if (!constantTimeEqual(want, got)) {
    await noteLoginSafe(env, 'login_fail', ipH);
    return loginPage(env, 401, 'bad');
  }

  const secure = new URL(request.url).protocol === 'https:';
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  await noteLoginSafe(env, 'login', ipH);
  return redirect('/admin', { 'Set-Cookie': sessionCookie(await signSession(env.ADMIN_KEY as string, exp), secure) });
}

/** 记日志失败不该把登录流程整体打断（口令已经验过了），所以这里吞掉异常，只在服务端留话。 */
async function noteLoginSafe(env: Env, action: 'login' | 'login_fail', ipH: string): Promise<void> {
  try {
    await noteLogin(env.BBS_DB, action, ipH, new Date().toISOString());
  } catch (err) {
    console.warn(`mod_log 写入失败: ${String(err)}`);
  }
}

export async function handleLogout(env: Env, request: Request): Promise<Response> {
  const secure = new URL(request.url).protocol === 'https:';
  return redirect('/', { 'Set-Cookie': clearCookie(secure) });
}

const KINDS = ['all', 'post', 'reply'];
const LEVELS = [0, 1, 2];

/** query → 队列条件：非法值一律退回默认，不给 SQL 拼任何东西。 */
function readFilters(query: URLSearchParams): QueueFilters {
  const kind = query.get('kind') ?? 'all';
  const board = (query.get('board') ?? '').slice(0, 24);
  const level = LEVELS.includes(Number(query.get('level'))) ? Number(query.get('level')) : 0;
  const pageNum = Number(query.get('page')) || 1;
  return {
    kind: KINDS.includes(kind) ? (kind as QueueFilters['kind']) : 'all',
    board: /^[a-z0-9_-]{1,24}$/.test(board) ? board : '',
    level,
    page: Math.min(Math.max(1, Math.trunc(pageNum) || 1), 200),
  };
}

export function buildQuery(f: QueueFilters, over: Record<string, string | number> = {}): string {
  const merged = { kind: f.kind, board: f.board, level: f.level, ...over };
  const parts: string[] = [];
  for (const [k, v] of Object.entries(merged)) {
    const value = String(v);
    if (k === 'board' && !value) continue;
    if (k === 'page' && Number(value) <= 1) continue;
    parts.push(`${k}=${encodeURIComponent(value)}`);
  }
  return parts.length ? `?${parts.join('&')}` : '';
}

/** 命中词包进 <mark>；转义按切片做，所以标记不会被原文里的尖括号带跑。 */
function marked(text: string, terms: string[]): string {
  if (!terms.length) return esc(text);
  let out = '';
  let at = 0;
  for (const [from, to] of locate(text, terms)) {
    if (from < at) continue;
    out += esc(text.slice(at, from)) + '<mark>' + esc(text.slice(from, to)) + '</mark>';
    at = to;
  }
  return out + esc(text.slice(at));
}

function chips(flags: Flags): string {
  const parts: string[] = [];
  if (flags.deny.length) parts.push(`<span class="chip d">重词 ${flags.deny.length}</span>`);
  if (flags.priority.length) parts.push(`<span class="chip p">优先 ${flags.priority.length}</span>`);
  if (flags.truncated) parts.push('<span class="chip x">只扫了前 8000 字</span>');
  const terms = [...flags.deny, ...flags.priority].map((t) => `<span class="term">${esc(t.replace(/^~/, ''))}</span>`);
  return parts.length || terms.length
    ? `<p class="chips">${parts.join(' ')}${terms.length ? `<span class="dim small"> 命中：${terms.join(' ')}</span>` : ''}</p>`
    : '';
}

function actionForm(item: QueueItem, filters: QueueFilters): string {
  const back = buildQuery(filters);
  const hidden = [
    `<input type="hidden" name="kind" value="${esc(item.kind)}">`,
    `<input type="hidden" name="id" value="${item.id}">`,
    `<input type="hidden" name="level" value="${esc(String(filters.level))}">`,
    `<input type="hidden" name="page" value="${esc(String(filters.page))}">`,
    filters.board ? `<input type="hidden" name="board" value="${esc(filters.board)}">` : '',
  ].join('');
  const buttons = MOD_ACTIONS.map((a) => `<button class="btn ${a}" type="submit" name="action" value="${a}">${LABEL[a]}</button>`).join('');
  return `<form method="post" action="/admin${back}" class="actbar">${hidden}<p>${buttons}</p></form>`;
}

const LABEL: Record<ModAction, string> = { approve: '通过', reject: '驳回', delete: '删除' };
const DONE_LABEL: Record<string, string> = {
  approve: '通过',
  reject: '驳回',
  delete: '删除',
  report_handle: '处理',
  report_dismiss: '忽略',
  delete_target: '删除并结案',
  notice: '保存公告',
  post_flag: '更新标记',
};
const RECENT_LABEL: Record<string, string> = {
  approve: '通过',
  reject: '驳回',
  delete: '删除',
  auto_approve: '自动放行',
  report_handle: '已处理',
  report_dismiss: '已忽略',
};
const TARGET_STATUS: Record<string, string> = {
  approved: '已过审',
  pending: '待审',
  rejected: '已驳回',
  deleted: '已删除',
};
const targetLabel = (type: string): string => (type === 'reply' ? '回复' : type === 'report' ? '举报' : '帖');

function reportCard(r: OpenReport, filters: QueueFilters): string {
  const href = targetHref({ kind: r.target_type, id: r.target_id, post_id: r.post_id, slug: r.slug });
  const status = Object.hasOwn(TARGET_STATUS, r.target_status) ? (TARGET_STATUS[r.target_status] ?? '目标不存在') : '目标不存在';
  const title = r.title || '（目标已不存在）';
  // 内容还在才给链接；已删/已驳回的链接只会 404，不如直接给文字。
  const target = r.target_status === 'approved' ? `<a href="${esc(href)}">${esc(title)}</a>` : esc(title);
  const excerpt = r.body_md.length > 320 ? `${r.body_md.slice(0, 320)}…` : r.body_md;
  const removable = r.target_status === 'pending' || r.target_status === 'approved';
  const buttons = [
    '<button class="btn" type="submit" name="action" value="report_handle">已处理</button>',
    '<button class="btn" type="submit" name="action" value="report_dismiss">忽略</button>',
    removable ? '<button class="btn delete" type="submit" name="action" value="delete_target">删除内容并结案</button>' : '',
  ].join('');
  return `<article class="qcard report">
<h2 class="qhead">举报 · ${esc(reasonLabel(r.reason))} <span class="dim small">#${r.id}</span></h2>
<p class="meta"><span class="num">${r.target_type === 'reply' ? '回复' : '帖'} #${r.target_id}</span> · ${target} · ${esc(status)} · <time datetime="${esc(r.created_at)}">${esc(fmt(r.created_at))}</time></p>
${r.detail ? `<div class="qbody">${esc(r.detail)}</div>` : ''}
${r.contact ? `<p class="meta">联系方式：${esc(r.contact)}</p>` : ''}
${excerpt ? `<div class="qbody">${esc(excerpt)}</div>` : ''}
<form method="post" action="/admin${buildQuery(filters)}" class="actbar">
<input type="hidden" name="id" value="${r.id}">
<p>${buttons}</p>
</form>
</article>`;
}

function noticeForms(boards: QueueStats['boards']): string {
  return `<h2 id="notices">分区公告</h2>
<p class="dim small">每块板块一段纯文本公告，显示在板块页顶部；留空即撤下。</p>
${boards
  .map(
    (b) => `<form method="post" action="/admin" class="noticeform">
<input type="hidden" name="op" value="notice">
<input type="hidden" name="board" value="${esc(b.id)}">
<label>${esc(b.name)}<textarea name="notice" rows="3" maxlength="${NOTICE_MAX}">${esc(b.notice)}</textarea></label>
<button class="btn" type="submit">保存公告</button>
</form>`,
  )
  .join('\n')}`;
}

function approvedHtml(posts: AdminPost[], boardNames: Map<string, string>): string {
  return `<h2 id="approved">已过审帖 · 置顶 / 精华</h2>
<p class="dim small">最近 ${posts.length} 条已过审帖；置顶在两种排序里都排最前，精华只做标记。</p>
${posts.length
  ? posts
      .map(
        (p) => `<div class="flagrow">
<span class="flag-title"><a href="/post/${p.id}">${p.pinned ? '<span class="badge pin" title="置顶">▲</span>' : ''}${p.featured ? '<span class="badge feature" title="精华">★</span>' : ''}${esc(p.title)}</a> <span class="dim small">#${p.id} · ${esc(boardNames.get(p.board_id) ?? p.board_id)} · ${p.reply_count} 回</span></span>
<form method="post" action="/admin" class="actbar">
<input type="hidden" name="op" value="post_flag">
<input type="hidden" name="id" value="${p.id}">
<button class="btn" type="submit" name="flag" value="pinned:${p.pinned ? 0 : 1}">${p.pinned ? '取消置顶' : '置顶'}</button>
<button class="btn" type="submit" name="flag" value="featured:${p.featured ? 0 : 1}">${p.featured ? '取消精华' : '设精华'}</button>
</form>
</div>`,
      )
      .join('\n')
  : '<p class="dim">（还没有已过审帖）</p>'}`;
}

function itemHtml(item: QueueItem, filters: QueueFilters, boardNames: Map<string, string>): string {
  const flags = parseFlags(item.flags);
  const terms = [...flags.deny, ...flags.priority];
  const where = item.kind === 'post' ? `新帖 #${item.id}` : `回复 #${item.id} · 楼上 ${item.post_id}`;
  // 待审的帖子前台本来就不存在，给它自己的链接只会 404；回复所在的楼是已过审的，那个链接有用。
  const link =
    item.kind === 'post'
      ? `<a class="dim" href="/b/${encodeURIComponent(item.board_id)}">看板块</a>`
      : `<a class="dim" href="/post/${item.post_id}">看所在楼</a>`;
  return `<article class="qcard l${flags.level}">
<h2 class="qhead">${marked(item.title || '（无标题）', terms)}</h2>
<p class="meta"><span class="num">${esc(where)}</span> · ${esc(boardNames.get(item.board_id) ?? item.board_id)} · ${esc(item.author_name)} · <time datetime="${esc(item.created_at)}">${esc(fmt(item.created_at))}</time> ${link}</p>
${chips(flags)}
<div class="qbody">${marked(item.body_md, terms)}</div>
${item.image_id ? `<img class="qimg" src="/admin/image/${item.image_id}" alt="待审图片" loading="lazy">` : ''}
${actionForm(item, filters)}
</article>`;
}

function filtersHtml(f: QueueFilters, stats: QueueStats): string {
  const tab = (label: string, value: QueueFilters['kind']) =>
    `<a class="${f.kind === value ? 'on' : ''}" href="/admin${buildQuery({ ...f, kind: value, page: 1 })}">${label}</a>`;
  const levels = LEVELS.map((lv) => `<a class="${f.level === lv ? 'on' : ''}" href="/admin${buildQuery({ ...f, level: lv, page: 1 })}">${lv === 0 ? '全部' : lv === 2 ? '只撞重词' : '只撞优先'}</a>`);
  // 板块用名字显示、id 进 URL：审核人看的是「茶楼」，不是「tea」。
  const names = new Map(stats.boards.map((b) => [b.id, b.name]));
  const boards = ['', ...stats.boards.map((b) => b.id)]
    .map((id) => `<a class="${f.board === id ? 'on' : ''}" href="/admin${buildQuery({ ...f, board: id, page: 1 })}">${esc(id === '' ? '全板块' : (names.get(id) ?? id))}</a>`)
    .join('');
  return `<p class="filters">${tab('全部', 'all')}${tab('只看帖', 'post')}${tab('只看回复', 'reply')}</p>
<p class="filters">${levels.join('')}</p>
<p class="filters">${boards}</p>`;
}

function pagerHtml(f: QueueFilters, pageNow: number, pages: number): string {
  if (pages <= 1) return '';
  const links: string[] = [];
  for (let p = Math.max(1, pageNow - 3); p <= Math.min(pages, pageNow + 3); p += 1) {
    links.push(p === pageNow ? `<span class="now">${p}</span>` : `<a href="/admin${buildQuery(f, { page: p })}">${p}</a>`);
  }
  return `<p class="pager">${links.join(' ')}</p>`;
}

export async function handleQueue(env: Env, request: Request): Promise<Response> {
  const gate = adminEnabled(env);
  if (!gate.open) return closed(gate.reason);
  if (!(await adminSession(env, request))) return unauthorized();

  const url = new URL(request.url);
  const filters = readFilters(url.searchParams);
  const [queue, stats, reports, approved, recent] = await Promise.all([
    pendingQueue(env.BBS_DB, filters),
    queueStats(env.BBS_DB),
    openReports(env.BBS_DB),
    approvedRecent(env.BBS_DB),
    recentActions(env.BBS_DB, 8),
  ]);
  const notice = url.searchParams.get('done') ?? '';
  const doneLabel = Object.hasOwn(DONE_LABEL, notice) ? DONE_LABEL[notice] : '';
  const done = doneLabel
    ? `<p class="notice">#${esc(url.searchParams.get('id')?.slice(0, 9) ?? '')} 已${esc(doneLabel)}。</p>`
    : '';
  const boardNames = new Map(stats.boards.map((bd) => [bd.id, bd.name]));

  const body = `<h1>待审队列</h1>
${done}
<p class="meta">待审 ${stats.postsPending} 帖 / ${stats.repliesPending} 回复 · 待处理举报 ${stats.openReports} · 撞重词 ${stats.deny} · 只撞优先 ${stats.priority} · 前台可见 ${stats.approvedPosts} 帖 / ${stats.approvedReplies} 回复</p>
${filtersHtml(filters, stats)}
<p class="dim small">排序：命中等级从重到轻，同级按提交时间从早到晚。本页不分页渲染 Markdown，看到的是原文。</p>
${queue.total === 0 ? '<p class="dim">队列空了。</p>' : queue.items.map((it) => itemHtml(it, filters, boardNames)).join('\n')}
${pagerHtml(filters, queue.page, queue.pages)}
<p class="meta">本页每页 ${queueSize} 条，共 ${queue.total} 条。</p>
<h2 id="reports">待处理举报（${stats.openReports}）</h2>
<p class="dim small">按提交时间从早到晚，最多显示 ${OPEN_REPORTS_LIMIT} 条；举报只排队、不自动判定。</p>
${reports.length ? reports.map((r) => reportCard(r, filters)).join('\n') : '<p class="dim">没有待处理举报。</p>'}
${noticeForms(stats.boards)}
${approvedHtml(approved, boardNames)}
<h2>最近处理</h2>
${recent.length ? `<ul class="list">${recent.map((a) => `<li class="row"><span class="t">${esc(Object.hasOwn(RECENT_LABEL, a.action) ? (RECENT_LABEL[a.action] ?? a.action) : a.action)} ${esc(targetLabel(a.target_type))} #${a.target_id}</span><span class="meta"><time datetime="${esc(a.created_at)}">${esc(fmt(a.created_at))}</time></span></li>`).join('\n')}</ul>` : '<p class="dim">（还没有处理记录）</p>'}
<form method="post" action="/admin/logout" class="actbar"><p><button class="btn" type="submit">退出登录</button></p></form>
<p><a href="/">← 回主板</a></p>`;

  return adminHtml(page({ title: '待审队列 · 审核台', path: '/admin', noindex: true, body }));
}

export async function handleAction(env: Env, request: Request): Promise<Response> {
  const gate = adminEnabled(env);
  if (!gate.open) return closed(gate.reason);
  if (!(await adminSession(env, request))) return unauthorized();
  if (!sameOrigin(request)) return adminHtml(page({ title: '403', path: '/admin', noindex: true, body: '<h1>403</h1><p class="dim">这个动作不是从本站发起的。</p>' }), 403);

  const form = await readForm(request);
  const back = new URL(request.url).searchParams;
  const filters = readFilters(back);
  const action = form?.get('action') ?? '';
  const kind = form?.get('kind') ?? '';
  const id = form?.get('id') ?? '';

  const ip = request.headers.get('CF-Connecting-IP') ?? request.headers.get('X-Forwarded-For') ?? 'unknown';
  const ipH = await ipHash(env.AUTH_SALT as string, ip, new Date().toISOString().slice(0, 10));
  const nowIso = new Date().toISOString();
  const op = form?.get('op') ?? '';

  if (op === 'notice') {
    const board = form?.get('board') ?? '';
    const text = stripC0(form?.get('notice') ?? '').replace(/\r\n?/g, '\n').trim();
    if (!BOARD.test(board) || [...text].length > NOTICE_MAX) {
      return redirect(`/admin${buildQuery(filters, { e: 'bad' })}`);
    }
    await setBoardNotice(env.BBS_DB, board, text, nowIso, ipH);
    return redirect(`/admin${buildQuery(filters, { done: 'notice', id: board })}`);
  }

  if (op === 'post_flag') {
    const rawId = form?.get('id') ?? '';
    const match = /^(pinned|featured):(0|1)$/.exec(form?.get('flag') ?? '');
    if (!ID.test(rawId) || !match) return redirect(`/admin${buildQuery(filters, { e: 'bad' })}`);
    await setPostFlag(env.BBS_DB, Number(rawId), match[1] as 'pinned' | 'featured', match[2] === '1', nowIso, ipH);
    return redirect(`/admin${buildQuery(filters, { done: 'post_flag', id: rawId })}`);
  }

  if (REPORT_ACTIONS.includes(action as ReportAction)) {
    if (!ID.test(id)) return redirect(`/admin${buildQuery(filters, { e: 'bad' })}`);
    await resolveReport(env.BBS_DB, Number(id), action as ReportAction, nowIso, ipH);
    return redirect(`/admin${buildQuery(filters, { done: action, id })}`);
  }

  if (!MOD_ACTIONS.includes(action as ModAction) || (kind !== 'post' && kind !== 'reply') || !ID.test(id)) {
    return redirect(`/admin${buildQuery(filters, { e: 'bad' })}`);
  }
  await moderate(env.BBS_DB, kind, Number(id), action as ModAction, nowIso, ipH);
  return redirect(`/admin${buildQuery(filters, { done: action, id })}`);
}

/** 非 GET/POST 的方法在 /admin 上没有意义。 */
export function adminMethodNotAllowed(): Response {
  return adminHtml(
    page({ title: '405', path: '/admin', noindex: true, body: '<h1>405</h1><p class="dim">审核台只接受 GET（看队列）和 POST（处理动作）。</p>' }),
    405,
    { Allow: 'GET, POST' },
  );
}
