/**
 * 作者删自己的帖（M-B3.5）。
 *
 * 身份只有一样东西：发帖时服务端下发、HMAC 签过的 `bbs_vid` cookie。
 * 不落原始凭据，只存 sha256(AUTH_SALT || 'vid' || visitorId) 到 author_hash；
 * 校验时重新算一遍再比，伪造 cookie 过不了 verifyVisitor。
 *
 * 边界：
 *   · 只认 POST；只吃 urlencoded，8 KB 上限。
 *   · pending / approved 可删；deleted 幂等返回成功；rejected 不再允许。
 *   · 删回复要把楼上的 reply_count / last_reply_at 重新结算，和审核台删回复同一条 SQL。
 *   · 每次真实删除写一行 mod_log（actor='author', reason='self'），不写原始 IP。
 *   · CSRF 靠 cookie 的 SameSite=Lax：跨站 POST 带不上这枚 cookie，没 cookie 一律 403。
 */
import type { Env } from './env';
import { deletesEnabled, isProduction } from './config';
import { readUrlEncoded } from './forms';
import { badRequest, forbidden, redirect, tooLarge, unsupportedType, unavailable } from './render';
import { authorHash, clientIp, ipHash, readCookie, requireSalt, verifyVisitor, VISITOR_COOKIE } from './security';

const ID = /^\d{1,9}$/;
const FORM_MAX = 8 * 1024;
const DENIED = '这条不是你发的，或者已经不能再删了。';

export async function handleDelete(env: Env, request: Request): Promise<Response> {
  const gate = deletesEnabled(env);
  if (!gate.open) return unavailable('/delete', gate.reason);

  const read = await readUrlEncoded(request, FORM_MAX);
  if ('error' in read) return read.error === 'type' ? unsupportedType('/delete') : tooLarge('/delete');
  const form = read.form;
  const kind = form.get('kind') ?? '';
  const rawId = form.get('id') ?? '';
  if ((kind !== 'post' && kind !== 'reply') || !ID.test(rawId)) return badRequest('/delete', '删帖请求的形状不对。');

  const salt = requireSalt(env);
  const vid = await verifyVisitor(salt, readCookie(request.headers.get('Cookie'), VISITOR_COOKIE));
  if (!vid) return forbidden('/delete', DENIED);

  const aHash = await authorHash(salt, vid);
  const nowIso = new Date().toISOString();
  const ipH = await ipHash(salt, clientIp(request, isProduction(env)), nowIso.slice(0, 10));
  const id = Number(rawId);

  if (kind === 'post') {
    const row = await env.BBS_DB.prepare('SELECT board_id, status FROM posts WHERE id = ?1 AND author_hash = ?2')
      .bind(id, aHash)
      .first<Record<string, unknown>>();
    if (!row) return forbidden('/delete', DENIED);
    const status = String(row.status ?? '');
    if (status !== 'deleted' && status !== 'pending' && status !== 'approved') {
      return forbidden('/delete', '这条已经不能再删了。');
    }
    if (status !== 'deleted') {
      await env.BBS_DB.batch([
        env.BBS_DB.prepare(
          `UPDATE posts SET status = 'deleted', reply_count = 0, last_reply_at = NULL, updated_at = ?1
            WHERE id = ?2 AND author_hash = ?3 AND status IN ('pending', 'approved')`,
        ).bind(nowIso, id, aHash),
        env.BBS_DB.prepare(
          `UPDATE replies SET status = 'deleted', updated_at = ?1
            WHERE post_id = ?2 AND status IN ('pending', 'approved')`,
        ).bind(nowIso, id),
        env.BBS_DB.prepare(
          `INSERT INTO mod_log (action, target_type, target_id, actor, reason, created_at, ip_hash)
           VALUES ('delete', 'post', ?1, 'author', 'self', ?2, ?3)`,
        ).bind(id, nowIso, ipH),
      ]);
    }
    return redirect(`/b/${encodeURIComponent(String(row.board_id ?? ''))}?done=deleted`);
  }

  const row = await env.BBS_DB.prepare(
    `SELECT r.post_id, r.status, p.slug
       FROM replies r LEFT JOIN posts p ON p.id = r.post_id
      WHERE r.id = ?1 AND r.author_hash = ?2`,
  )
    .bind(id, aHash)
    .first<Record<string, unknown>>();
  if (!row) return forbidden('/delete', DENIED);
  const status = String(row.status ?? '');
  if (status !== 'deleted' && status !== 'pending' && status !== 'approved') {
    return forbidden('/delete', '这条已经不能再删了。');
  }
  if (status !== 'deleted') {
    await env.BBS_DB.batch([
      env.BBS_DB.prepare(
        `UPDATE replies SET status = 'deleted', updated_at = ?1
          WHERE id = ?2 AND author_hash = ?3 AND status IN ('pending', 'approved')`,
      ).bind(nowIso, id, aHash),
      env.BBS_DB.prepare(
        `UPDATE posts SET
            reply_count = (SELECT COUNT(*) FROM replies WHERE post_id = posts.id AND status = 'approved'),
            last_reply_at = (SELECT MAX(created_at) FROM replies WHERE post_id = posts.id AND status = 'approved')
         WHERE id = (SELECT post_id FROM replies WHERE id = ?1)`,
      ).bind(id),
      env.BBS_DB.prepare(
        `INSERT INTO mod_log (action, target_type, target_id, actor, reason, created_at, ip_hash)
         VALUES ('delete', 'reply', ?1, 'author', 'self', ?2, ?3)`,
      ).bind(id, nowIso, ipH),
    ]);
  }
  const postId = Number(row.post_id ?? 0);
  const slug = String(row.slug ?? '');
  return redirect(`${slug ? `/log/${encodeURIComponent(slug)}` : `/post/${postId}`}?done=deleted`);
}
