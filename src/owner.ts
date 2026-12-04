/**
 * 站长发文（B4.15）。不是访客账号：复用审核台的 ADMIN_KEY 会话，
 * 固定署名 OWNER_NAME，直接 approved；置顶/精华在发布时勾选。
 * 文章落在望月台；正文仍走公开页的 Markdown 渲染与链接规则。
 */
import type { Env } from './env';
import { adminEnabled, isProduction } from './config';
import { adminSession } from './admin';
import { OWNER_HASH, OWNER_NAME } from './owner-identity';
import { getBoard } from './queries';
import { adminHtml, esc, page, redirect, tooLarge, unsupportedType } from './render';
import { clientIp, ipHash, readCookie, sameOrigin, verifyOwner, OWNER_COOKIE } from './security';
import { cleanBody, cleanOneLine, LIMITS } from './write';
import { readUrlEncoded } from './forms';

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

function writePage(): string {
  return `<h1>写文章</h1>
<p class="crumb"><a href="/admin">← 回审核台</a></p>
<p class="dim small">发布到望月台，以 ${esc(OWNER_NAME)} 署名，直接过审。置顶/精华随文章一起生效。</p>
<form method="post" action="/admin/write" class="wform">
  <label>标题<input type="text" name="title" maxlength="${LIMITS.titleMax}" required></label>
  <label>正文<textarea name="body" rows="14" maxlength="${LIMITS.bodyMax}" required placeholder="支持 Markdown；链接最多两条"></textarea></label>
  <p><label><input type="checkbox" name="pinned" value="1"> 置顶</label> <label><input type="checkbox" name="featured" value="1"> 精华</label></p>
  <button type="submit">发布文章</button>
</form>`;
}

export async function handleOwnerWrite(env: Env, request: Request): Promise<Response> {
  const gate = adminEnabled(env);
  if (!gate.open) return closed();
  if (!(await adminSession(env, request))) return unauthorized();

  if (request.method === 'GET') {
    return adminHtml(page({ title: '写文章 · 望月台', path: '/admin/write', noindex: true, body: writePage() }));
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
  const title = cleanOneLine(form.get('title') ?? '');
  const body = cleanBody(form.get('body') ?? '');
  if (!title || !body) return bad('标题和正文都不能为空。');
  if ([...title].length > LIMITS.titleMax || [...body].length > LIMITS.bodyMax) return bad('内容超过长度上限。');

  const board = await getBoard(env.BBS_DB, 'log');
  if (!board || board.locked) return bad('望月台当前不可写。');

  const salt = env.AUTH_SALT as string;
  const nowIso = new Date().toISOString();
  const ipH = await ipHash(salt, clientIp(request, isProduction(env)), nowIso.slice(0, 10));
  const pinned = form.get('pinned') === '1';
  const featured = form.get('featured') === '1';

  const result = await env.BBS_DB.prepare(
    `INSERT INTO posts (board_id, title, slug, body_md, author_name, author_hash, ip_hash, nick_hash, status, created_at, approved_at, pinned, featured, flags, flag_level)
     VALUES ('log', ?1, NULL, ?2, ?3, NULL, ?4, NULL, 'approved', ?5, ?5, ?6, ?7, NULL, 0)`,
  )
    .bind(title, body, OWNER_NAME, ipH, nowIso, pinned ? 1 : 0, featured ? 1 : 0)
    .run();
  const id = Number(result.meta.last_row_id);
  await env.BBS_DB.prepare(
    `INSERT INTO mod_log (action, target_type, target_id, actor, reason, created_at, ip_hash)
     VALUES ('owner_publish', 'post', ?1, 'admin', 'owner', ?2, ?3)`,
  )
    .bind(id, nowIso, ipH)
    .run();

  return redirect(`/post/${id}`);
}

async function ownerLoggedIn(env: Env, request: Request): Promise<boolean> {
  if (!env.ADMIN_KEY) return false;
  return verifyOwner(env.ADMIN_KEY, readCookie(request.headers.get('Cookie'), OWNER_COOKIE));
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
  if (!(await ownerLoggedIn(env, request))) return ownerError(401, '401 · 站长会话过期', '请重新到 /admin 登录。');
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
    const result = await env.BBS_DB.prepare(
      `INSERT INTO posts (board_id, title, slug, body_md, author_name, author_hash, ip_hash, nick_hash, status, created_at, approved_at, pinned, featured, flags, flag_level)
       VALUES (?1, ?2, NULL, ?3, ?4, ?5, ?6, NULL, 'approved', ?7, ?7, ?8, ?9, NULL, 0)`,
    )
      .bind(boardId, title, body, OWNER_NAME, OWNER_HASH, ipH, nowIso, pinned, featured)
      .run();
    const id = Number(result.meta.last_row_id);
    await env.BBS_DB.prepare(
      `INSERT INTO mod_log (action, target_type, target_id, actor, reason, created_at, ip_hash)
       VALUES ('owner_publish', 'post', ?1, 'admin', 'owner', ?2, ?3)`,
    ).bind(id, nowIso, ipH).run();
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
  await env.BBS_DB.batch([
    env.BBS_DB.prepare(
      `INSERT INTO replies (post_id, parent_reply_id, body_md, author_name, author_hash, ip_hash, nick_hash, status, created_at, approved_at, flags, flag_level)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, 'approved', ?7, ?7, NULL, 0)`,
    ).bind(Number(targetId), parentId || null, body, OWNER_NAME, OWNER_HASH, ipH, nowIso),
    env.BBS_DB.prepare(
      `UPDATE posts SET
          reply_count = (SELECT COUNT(*) FROM replies WHERE post_id = posts.id AND status = 'approved'),
          last_reply_at = (SELECT MAX(created_at) FROM replies WHERE post_id = posts.id AND status = 'approved')
        WHERE id = (SELECT post_id FROM replies WHERE id = last_insert_rowid())`,
    ),
    env.BBS_DB.prepare(
      `INSERT INTO mod_log (action, target_type, target_id, actor, reason, created_at, ip_hash)
       VALUES ('owner_reply', 'reply', last_insert_rowid(), 'admin', 'owner', ?1, ?2)`,
    ).bind(nowIso, ipH),
  ]);
  return redirect(href);
}
