import type { Env } from './env';
import { adminEnabled, isProduction } from './config';
import { getAdminSession, ADMIN_ACTOR_NAME } from './admin-session';
import { adminNav } from './admin-nav';
import { adminHtml, esc, page, redirect, stripC0 } from './render';
import { readUrlEncoded } from './forms';
import { clientIp, ipHash, sameOrigin } from './security';
import { listBoards, type Board } from './queries';
import { setBoardNotice, setSiteNotice } from './moderation';
import { getSiteNotice } from './settings';

const NOTICE_MAX = 1000;
const BOARD = /^[a-z0-9_-]{1,24}$/;

function noticeHtml(siteNotice: string, boards: Board[], message = ''): string {
  return `<h1>公告</h1>
${adminNav('notice')}
${message}
<form method="post" action="/admin/notice" class="noticeform notice-form notice-form-site">
<input type="hidden" name="op" value="site">
<label>全站公告<textarea name="notice" rows="2" maxlength="${NOTICE_MAX}">${esc(siteNotice)}</textarea></label>
<button class="btn" type="submit">保存全站公告</button>
</form>
<h2>分区公告</h2>
<p class="dim small">每块板块一段纯文本公告，显示在板块页顶部；留空即撤下。</p>
<div class="notice-grid">
${boards
  .map(
    (b) => `<form method="post" action="/admin/notice" class="noticeform notice-form">
<input type="hidden" name="op" value="board">
<input type="hidden" name="board" value="${esc(b.id)}">
<label>${esc(b.name)}<textarea name="notice" rows="2" maxlength="${NOTICE_MAX}">${esc(b.notice)}</textarea></label>
<button class="btn" type="submit">保存分区公告</button>
</form>`,
  )
  .join('\n')}
</div>`;
}

function closed(): Response {
  return adminHtml(page({ title: '503 · 公告未开放', path: '/admin/notice', noindex: true, body: '<h1>503</h1><p class="dim">审核台暂未开放。</p>' }), 503);
}

function unauthorized(): Response {
  return adminHtml(page({ title: '401 · 先看口令', path: '/admin/notice', noindex: true, body: '<h1>401</h1><p class="dim">这里需要审核口令。</p><p><a href="/admin/login">去登录</a></p>' }), 401);
}

export async function handleNotice(env: Env, request: Request): Promise<Response> {
  if (!adminEnabled(env).open) return closed();
  if (!(await getAdminSession(env, request))) return unauthorized();

  if (request.method === 'GET') {
    const [siteNotice, boards] = await Promise.all([getSiteNotice(env.BBS_DB), listBoards(env.BBS_DB)]);
    const done = new URL(request.url).searchParams.get('done') ?? '';
    const message = done === 'site' ? '<p class="notice">全站公告已保存。</p>' : done === 'board' ? '<p class="notice">分区公告已保存。</p>' : '';
    return adminHtml(page({ title: '公告 · 审核台', path: '/admin/notice', noindex: true, body: noticeHtml(siteNotice, boards, message) }));
  }

  if (request.method !== 'POST') {
    return adminHtml(page({ title: '405', path: '/admin/notice', noindex: true, body: '<h1>405</h1><p class="dim">只接受 GET 和 POST。</p>' }), 405, { Allow: 'GET, POST' });
  }
  if (!sameOrigin(request)) {
    return adminHtml(page({ title: '403', path: '/admin/notice', noindex: true, body: '<h1>403</h1><p class="dim">这个动作不是从本站发起的。</p>' }), 403);
  }

  const read = await readUrlEncoded(request, 32 * 1024);
  if ('error' in read) return redirect('/admin/notice');
  const form = read.form;
  const op = form.get('op') ?? '';
  const text = stripC0(form.get('notice') ?? '').replace(/\r\n?/g, '\n').trim();
  if ([...text].length > NOTICE_MAX) return redirect('/admin/notice?e=long');
  const nowIso = new Date().toISOString();
  const ipH = await ipHash(env.AUTH_SALT as string, clientIp(request, isProduction(env)), nowIso.slice(0, 10));

  if (op === 'site') {
    await setSiteNotice(env.BBS_DB, text, nowIso, ipH, ADMIN_ACTOR_NAME);
    return redirect('/admin/notice?done=site');
  }
  if (op === 'board') {
    const board = form.get('board') ?? '';
    if (!BOARD.test(board)) return redirect('/admin/notice?e=bad');
    await setBoardNotice(env.BBS_DB, board, text, nowIso, ipH, ADMIN_ACTOR_NAME);
    return redirect('/admin/notice?done=board');
  }
  return redirect('/admin/notice?e=bad');
}
