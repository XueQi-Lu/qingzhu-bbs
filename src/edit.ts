/**
 * 作者编辑（B4.5）：只认发帖时那枚签名 cookie 的 author_hash。
 * 保存后一律回 pending——已放行内容被改过就重新审，避免用编辑绕过审核。
 * 图片不在这里改：换图仍走删除重发。
 */
import type { Env } from './env';
import { deletesEnabled, isProduction } from './config';
import { readUrlEncoded } from './forms';
import { flagsJson, scan, scanSubmission } from './lexicon';
import { editablePost, editableReply } from './queries';
import { badRequest, esc, forbidden, html, methodNotAllowed, page, redirect, tooLarge, unsupportedType, unavailable } from './render';
import { authorHash, clientIp, ipHash, readCookie, verifyVisitor, VISITOR_COOKIE } from './security';
import { cleanBody, cleanOneLine, LIMITS } from './write';

const ID = /^\d{1,9}$/;

function threadHref(slug: string, postId: number): string {
  return slug ? `/log/${encodeURIComponent(slug)}` : `/post/${postId}`;
}

function editFormHtml(kind: 'post' | 'reply', id: number, title: string, body: string, cancel: string): string {
  return `<h1>编辑</h1>
<p class="crumb"><a href="${esc(cancel)}">← 取消，回原处</a></p>
<section class="window">
  <div class="window-bar"><span class="window-dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="window-title">修改内容</span></div>
  <form method="post" action="/edit" class="wform">
    <input type="hidden" name="kind" value="${kind}">
    <input type="hidden" name="id" value="${id}">
    ${kind === 'post' ? `<label>标题<input type="text" name="title" maxlength="120" required value="${esc(title)}"></label>` : ''}
    <label>正文<textarea name="body" rows="12" maxlength="20000" required>${esc(body)}</textarea></label>
    <p class="dim small">保存后这条会回到待审队列，重新放行前前台看不到；图片保持原样。</p>
    <button type="submit">保存修改</button>
  </form>
</section>`;
}

export async function handleEdit(env: Env, request: Request): Promise<Response> {
  const gate = deletesEnabled(env);
  if (!gate.open) return unavailable('/edit', gate.reason);
  if (request.method !== 'GET' && request.method !== 'POST') return methodNotAllowed('/edit');

  const url = new URL(request.url);
  const salt = env.AUTH_SALT as string;
  const vid = await verifyVisitor(salt, readCookie(request.headers.get('Cookie'), VISITOR_COOKIE));
  if (!vid) return forbidden('/edit', '这条不是你发的，或者浏览器里的凭据已经失效。');
  const aHash = await authorHash(salt, vid);

  if (request.method === 'GET') {
    const kind = url.searchParams.get('kind') ?? '';
    const rawId = url.searchParams.get('id') ?? '';
    if ((kind !== 'post' && kind !== 'reply') || !ID.test(rawId)) return badRequest('/edit', '编辑请求的形状不对。');
    if (kind === 'post') {
      const row = await editablePost(env.BBS_DB, Number(rawId), aHash);
      if (!row) return forbidden('/edit', '这条不是你发的，或者已经不能再编辑了。');
      return html(
        page({
          title: '编辑 · 小竹峰 BBS',
          path: '/edit',
          noindex: true,
          body: editFormHtml('post', row.id, row.title, row.body_md, threadHref(row.slug, row.id)),
        }),
      );
    }
    const row = await editableReply(env.BBS_DB, Number(rawId), aHash);
    if (!row) return forbidden('/edit', '这条不是你发的，或者已经不能再编辑了。');
    return html(
      page({
        title: '编辑 · 小竹峰 BBS',
        path: '/edit',
        noindex: true,
        body: editFormHtml('reply', row.id, '', row.body_md, threadHref(row.slug, row.post_id)),
      }),
    );
  }

  const read = await readUrlEncoded(request, LIMITS.formBytesMax);
  if ('error' in read) return read.error === 'type' ? unsupportedType('/edit') : tooLarge('/edit');
  const form = read.form;
  const postedKind = form.get('kind') ?? '';
  const postedId = form.get('id') ?? '';
  if ((postedKind !== 'post' && postedKind !== 'reply') || !ID.test(postedId)) return badRequest('/edit', '编辑请求的形状不对。');

  const row = postedKind === 'post' ? await editablePost(env.BBS_DB, Number(postedId), aHash) : await editableReply(env.BBS_DB, Number(postedId), aHash);
  if (!row) return forbidden('/edit', '这条不是你发的，或者已经不能再编辑了。');

  const title = postedKind === 'post' ? cleanOneLine(form.get('title') ?? '') : '';
  const body = cleanBody(form.get('body') ?? '');
  if ((postedKind === 'post' && !title) || !body) return badRequest('/edit', '标题和正文都不能为空。');
  if ([...title].length > LIMITS.titleMax || [...body].length > LIMITS.bodyMax) return badRequest('/edit', '内容超过长度上限。');

  const hit = postedKind === 'post' ? scanSubmission(title, body) : scan(body);
  const flags = flagsJson(hit);
  const level = hit.level;
  const nowIso = new Date().toISOString();
  const ipH = await ipHash(salt, clientIp(request, isProduction(env)), nowIso.slice(0, 10));

  if (postedKind === 'post' && 'board_id' in row) {
    await env.BBS_DB.batch([
      env.BBS_DB
        .prepare(
          `UPDATE posts SET title = ?1, body_md = ?2, status = 'pending', approved_at = NULL, rejected_at = NULL,
                  edited_at = ?3, updated_at = ?3, flags = ?4, flag_level = ?5
            WHERE id = ?6 AND author_hash = ?7 AND status IN ('pending', 'approved')`,
        )
        .bind(title, body, nowIso, flags, level, row.id, aHash),
      env.BBS_DB
        .prepare(
          `INSERT INTO mod_log (action, target_type, target_id, actor, reason, created_at, ip_hash)
           VALUES ('edit', 'post', ?1, 'author', 'self_edit', ?2, ?3)`,
        )
        .bind(row.id, nowIso, ipH),
    ]);
    return redirect(`/b/${encodeURIComponent(row.board_id)}?done=edited`);
  }

  if (!('post_id' in row)) return badRequest('/edit', '编辑请求的形状不对。');
  await env.BBS_DB.batch([
    env.BBS_DB
      .prepare(
        `UPDATE replies SET body_md = ?1, status = 'pending', approved_at = NULL, rejected_at = NULL,
                edited_at = ?2, updated_at = ?2, flags = ?3, flag_level = ?4
          WHERE id = ?5 AND author_hash = ?6 AND status IN ('pending', 'approved')`,
      )
      .bind(body, nowIso, flags, level, row.id, aHash),
    env.BBS_DB
      .prepare(
        `INSERT INTO mod_log (action, target_type, target_id, actor, reason, created_at, ip_hash)
         VALUES ('edit', 'reply', ?1, 'author', 'self_edit', ?2, ?3)`,
      )
      .bind(row.id, nowIso, ipH),
  ]);
  return redirect(`${threadHref(row.slug, row.post_id)}?done=edited`);
}
