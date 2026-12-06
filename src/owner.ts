/**
 * 后台发帖（B4.15 / B5.10）。复用审核台的管理员会话：
 *   - 站长署名：固定 OWNER_NAME，直接 approved，可勾选置顶/精华；
 *   - 匿名暖场：随机武侠别名，author_role 仍是 visitor，直接 approved。
 * 两种入口都在 /admin/write，POST 后留在后台并给出查看链接。
 */
import type { Env } from './env';
import { adminEnabled, isProduction } from './config';
import { ADMIN_ACTOR_NAME, getAdminSession, getOwnerSession } from './admin-session';
import { OWNER_NAME } from './owner-identity';
import { publishAnonymousPost, publishOwnerPost, publishOwnerReply } from './owner-write';
import { getBoard, listBoards } from './queries';
import { adminNav } from './admin-nav';
import { ASSET_VERSION, adminHtml, esc, page, redirect, tooLarge, unsupportedType } from './render';
import { toolbarHtml } from './pages';
import { authorHash, clientIp, ipHash, newVisitorId, requireSalt, sameOrigin } from './security';
import { aliasFor } from './alias';
import { flagsJson, scanSubmission } from './lexicon';
import { cleanBody, cleanOneLine, LIMITS } from './write';
import { readUrlEncoded } from './forms';
import type { Board } from './queries';

function closed(): Response {
  return adminHtml(
    page({
      title: '503 · 审核台未开放',
      path: '/admin/write',
      noindex: true,
      body: '<h1>503</h1><p class="dim">审核台暂未开放。</p><p><a href="/">← 回主板</a></p>',
    }),
    503,
  );
}

function unauthorized(): Response {
  return adminHtml(
    page({
      title: '401 · 先看口令',
      path: '/admin/write',
      noindex: true,
      body: '<h1>401</h1><p class="dim">写文章需要审核台口令。</p><p><a href="/admin">← 去登录</a></p>',
    }),
    401,
  );
}

function bad(message: string): Response {
  return adminHtml(
    page({
      title: '400 · 不能发布',
      path: '/admin/write',
      noindex: true,
      body: `<h1>400</h1><p class="dim">${esc(message)}</p><p><a href="/admin/write">← 返回修改</a></p>`,
    }),
    400,
  );
}

function boardOptions(boards: Board[], selected: string): string {
  return boards
    .map((b) => `<option value="${esc(b.id)}"${b.id === selected ? ' selected' : ''}>${esc(b.name)}</option>`)
    .join('');
}

function writeNotice(query: URLSearchParams): string {
  const done = query.get('done') ?? '';
  if (done !== 'owner' && done !== 'anonymous') return '';
  const rawId = query.get('id') ?? '';
  const id = /^\d{1,9}$/.test(rawId) ? rawId : '';
  const text = done === 'owner' ? '已以站长身份发布。' : '已作为匿名访客发布。';
  return `<p class="notice">${text}${id ? ` <a href="/post/${id}">查看帖子 →</a>` : ''}</p>`;
}

function writePage(boards: Board[], notice: string): string {
  return `<h1>后台发帖</h1>
${adminNav('write')}
${notice}
<p class="crumb"><a href="/admin">← 回审核台</a></p>
<section class="admin-write-block">
  <h2>站长署名 <span class="tag role-owner">天琊剑主</span></h2>
  <form method="post" action="/admin/write" class="wform admin-write-form">
    <div class="admin-write-main">
      <label>标题<input type="text" name="title" maxlength="${LIMITS.titleMax}" required placeholder="一句话说清楚"></label>
      ${toolbarHtml()}
      <label>正文<textarea name="body" rows="18" maxlength="${LIMITS.bodyMax}" required placeholder="支持 Markdown；链接最多两条"></textarea></label>
    </div>
    <aside class="admin-write-side">
      <section class="admin-write-card">
        <h2>发布设置</h2>
        <label>板块<select name="board">${boardOptions(boards, 'log')}</select></label>
        <p class="checks"><label><input type="checkbox" name="pinned" value="1"> 置顶</label><label><input type="checkbox" name="featured" value="1"> 精华</label></p>
      </section>
      <section class="admin-write-card">
        <h2>署名</h2>
        <p>${esc(OWNER_NAME)} <span class="tag role-owner">天琊剑主</span></p>
        <p class="dim small">作者身份由服务端固定，不经过匿名别名。</p>
      </section>
      <button class="btn admin-write-submit" type="submit">发布文章</button>
    </aside>
  </form>
</section>
<section class="admin-write-block" id="anonymous">
  <h2>匿名访客 <span class="tag">暖场</span></h2>
  <p class="dim small">以随机武侠别名直接发布，公开页按普通访客显示；不进待审队列。</p>
  <form method="post" action="/admin/write" class="wform admin-write-form">
    <input type="hidden" name="op" value="anonymous">
    <div class="admin-write-main">
      <label>标题<input type="text" name="title" maxlength="${LIMITS.titleMax}" required placeholder="一句话说清楚"></label>
      ${toolbarHtml()}
      <label>正文<textarea name="body" rows="8" maxlength="${LIMITS.bodyMax}" required placeholder="支持 Markdown；链接最多两条"></textarea></label>
    </div>
    <aside class="admin-write-side">
      <section class="admin-write-card">
        <h2>发布到</h2>
        <label>板块<select name="board">${boardOptions(boards, 'tea')}</select></label>
      </section>
      <section class="admin-write-card">
        <h2>署名</h2>
        <p class="dim small">发布时分配一个随机匿名别名；之后可在内容管理里编辑或删除。</p>
      </section>
      <button class="btn admin-write-submit" type="submit">匿名发布</button>
    </aside>
  </form>
</section>
<script src="/assets/compose.${ASSET_VERSION}.js" defer></script>`;
}

export async function handleOwnerWrite(env: Env, request: Request): Promise<Response> {
  const gate = adminEnabled(env);
  if (!gate.open) return closed();
  if (!(await getAdminSession(env, request))) return unauthorized();

  if (request.method === 'GET') {
    const boards = (await listBoards(env.BBS_DB)).filter((b) => !b.locked);
    const notice = writeNotice(new URL(request.url).searchParams);
    return adminHtml(page({ title: '后台发帖 · 审核台', path: '/admin/write', noindex: true, body: writePage(boards, notice) }));
  }
  if (request.method !== 'POST') {
    return adminHtml(page({ title: '405', path: '/admin/write', noindex: true, body: '<h1>405</h1><p class="dim">只接受 GET 和 POST。</p>' }), 405, { Allow: 'GET, POST' });
  }
  if (!sameOrigin(request)) {
    return adminHtml(page({ title: '403', path: '/admin/write', noindex: true, body: '<h1>403</h1><p class="dim">这个动作不是从本站发起的。</p>' }), 403);
  }

  const read = await readUrlEncoded(request, LIMITS.formBytesMax);
  if ('error' in read) return read.error === 'type' ? unsupportedType('/admin/write') : tooLarge('/admin/write');
  const form = read.form;
  const boardId = form.get('board') ?? 'log';
  const title = cleanOneLine(form.get('title') ?? '');
  const body = cleanBody(form.get('body') ?? '');
  if (!title || !body) return bad('标题和正文都不能为空。');
  if ([...title].length > LIMITS.titleMax || [...body].length > LIMITS.bodyMax) return bad('内容超过长度上限。');
  if (!/^[a-z0-9_-]{1,24}$/.test(boardId)) return bad('板块不正确。');

  const board = await getBoard(env.BBS_DB, boardId);
  if (!board || board.locked) return bad('这个板块当前不可写。');

  const salt = requireSalt(env);
  const nowIso = new Date().toISOString();
  const ipH = await ipHash(salt, clientIp(request, isProduction(env)), nowIso.slice(0, 10));

  if (form.get('op') === 'anonymous') {
    const vid = newVisitorId();
    const hit = scanSubmission(title, body);
    const id = await publishAnonymousPost(env.BBS_DB, {
      boardId,
      title,
      body,
      authorName: aliasFor(vid),
      authorHash: await authorHash(salt, vid),
      flags: flagsJson(hit),
      flagLevel: hit.level,
      ipHash: ipH,
      nowIso,
      actorName: ADMIN_ACTOR_NAME,
    });
    return redirect(`/admin/write?done=anonymous&id=${id}`);
  }

  const pinned = form.get('pinned') === '1';
  const featured = form.get('featured') === '1';
  const id = await publishOwnerPost(env.BBS_DB, { boardId, title, body, ipHash: ipH, nowIso, pinned, featured });
  return redirect(`/admin/write?done=owner&id=${id}`);
}

function ownerError(status: number, title: string, message: string): Response {
  return adminHtml(
    page({
      title,
      path: '/owner/submit',
      noindex: true,
      body: `<h1>${status}</h1><p class="dim">${esc(message)}</p><p><a href="/">← 回主板</a></p>`,
    }),
    status,
  );
}

/** 站长在公开页发主题/回复：固定 OWNER_NAME，直接 approved，无 Turnstile。 */
export async function handleOwnerSubmit(env: Env, request: Request): Promise<Response> {
  const gate = adminEnabled(env);
  if (!gate.open) return ownerError(503, '503 · 站长入口不可用', '审核台暂未开放。');
  if (!(await getOwnerSession(env, request))) return ownerError(401, '401 · 站长身份未开启', '请先到 /admin 开启公开站长身份。');
  if (request.method !== 'POST') return ownerError(405, '405', '只接受 POST。');
  if (!sameOrigin(request)) return ownerError(403, '403', '这个动作不是从本站发起的。');

  const read = await readUrlEncoded(request, LIMITS.formBytesMax);
  if ('error' in read) return read.error === 'type' ? unsupportedType('/owner/submit') : tooLarge('/owner/submit');
  const form = read.form;
  const intent = form.get('intent') ?? '';
  const boardId = form.get('board') ?? '';
  const targetId = form.get('post') ?? '';
  const parentRaw = form.get('parent') ?? '';
  const boardBack = /^[a-z0-9_-]{1,24}$/.test(boardId) ? `/b/${boardId}` : '/';
  const targetBack = /^\d{1,9}$/.test(targetId) ? `/post/${targetId}` : '/';

  const title = intent === 'post' ? cleanOneLine(form.get('title') ?? '') : '';
  const body = cleanBody(form.get('body') ?? '');
  if (!body || (intent === 'post' && !title)) return redirect(`${intent === 'post' ? boardBack : targetBack}?e=owner`);
  if ([...title].length > LIMITS.titleMax || [...body].length > LIMITS.bodyMax) return redirect(`${intent === 'post' ? boardBack : targetBack}?e=owner`);

  const salt = env.AUTH_SALT as string;
  const nowIso = new Date().toISOString();
  const ipH = await ipHash(salt, clientIp(request, isProduction(env)), nowIso.slice(0, 10));
  const pinned = form.get('pinned') === '1' ? 1 : 0;
  const featured = form.get('featured') === '1' ? 1 : 0;

  if (intent === 'post') {
    const board = await getBoard(env.BBS_DB, boardId);
    if (!board || board.locked) return redirect(`${boardBack}?e=owner`);
    const id = await publishOwnerPost(env.BBS_DB, {
      boardId,
      title,
      body,
      ipHash: ipH,
      nowIso,
      pinned: pinned === 1,
      featured: featured === 1,
    });
    return redirect(`/post/${id}`);
  }

  if (intent !== 'reply' || !/^\d{1,9}$/.test(targetId)) return redirect('/?e=owner');
  const parentId = /^\d{1,9}$/.test(parentRaw) ? Number(parentRaw) : 0;
  const target = await env.BBS_DB.prepare(
    `SELECT p.id, p.status, p.slug, b.locked
       FROM posts p JOIN boards b ON b.id = p.board_id WHERE p.id = ?1`,
  ).bind(Number(targetId)).first<Record<string, unknown>>();
  if (!target || String(target.status) !== 'approved' || Number(target.locked)) return redirect(`${targetBack}?e=owner`);
  if (parentId) {
    const parent = await env.BBS_DB.prepare(
      `SELECT COUNT(*) AS n FROM replies WHERE id = ?1 AND post_id = ?2 AND status = 'approved'`,
    ).bind(parentId, Number(targetId)).first<Record<string, unknown>>();
    if (!parent || !Number(parent.n)) return redirect(`${targetBack}?e=parent`);
  }

  const slug = String(target.slug ?? '');
  const href = slug ? `/log/${encodeURIComponent(slug)}` : `/post/${targetId}`;
  await publishOwnerReply(env.BBS_DB, {
    postId: Number(targetId),
    parentId,
    body,
    ipHash: ipH,
    nowIso,
  });
  return redirect(href);
}
