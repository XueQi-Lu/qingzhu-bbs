import type { Env } from './env';
import { adminEnabled, isProduction } from './config';
import { getAdminSession, ownerCookieFor, ownerCookieClearFor, ADMIN_ACTOR_NAME } from './admin-session';
import { readUrlEncoded } from './forms';
import { clientIp, ipHash, sameOrigin } from './security';
import { adminHtml, page, redirect } from './render';

/** 公开站长身份开关：只改当前服务端会话，不动后台权限。 */
export async function handleIdentity(env: Env, request: Request): Promise<Response> {
  const gate = adminEnabled(env);
  if (!gate.open) {
    return adminHtml(page({ title: '503', path: '/admin/identity', noindex: true, body: '<h1>503</h1><p class="dim">审核台暂未开放。</p>' }), 503);
  }
  const session = await getAdminSession(env, request);
  if (!session) {
    return adminHtml(page({ title: '401', path: '/admin/identity', noindex: true, body: '<h1>401</h1><p class="dim">需要审核台会话。</p>' }), 401);
  }
  if (request.method !== 'POST') {
    return adminHtml(page({ title: '405', path: '/admin/identity', noindex: true, body: '<h1>405</h1><p class="dim">只接受表单 POST。</p>' }), 405, { Allow: 'POST' });
  }
  if (!sameOrigin(request)) {
    return adminHtml(page({ title: '403', path: '/admin/identity', noindex: true, body: '<h1>403</h1><p class="dim">这个动作不是从本站发起的。</p>' }), 403);
  }

  const read = await readUrlEncoded(request, 8 * 1024);
  if ('error' in read) return redirect('/admin?e=identity');
  const on = read.form.get('on') === '1';
  const nowIso = new Date().toISOString();
  const ipH = await ipHash(env.AUTH_SALT as string, clientIp(request, isProduction(env)), nowIso.slice(0, 10));
  const action = on ? 'identity_enable' : 'identity_disable';

  await env.BBS_DB.batch([
    env.BBS_DB.prepare(`UPDATE admin_sessions SET owner_mode = ?1 WHERE session_id = ?2 AND revoked_at IS NULL`).bind(on ? 1 : 0, session.id),
    env.BBS_DB
      .prepare(
        `INSERT INTO mod_log (action, target_type, target_id, actor, actor_name, reason, created_at, ip_hash)
         VALUES (?1, 'session', 0, 'admin', ?2, '', ?3, ?4)`,
      )
      .bind(action, ADMIN_ACTOR_NAME, nowIso, ipH),
  ]);

  const response = redirect(`/admin?done=${on ? 'identity_on' : 'identity_off'}#identity`);
  response.headers.append('Set-Cookie', on ? await ownerCookieFor(env, request, session) : ownerCookieClearFor(env, request));
  return response;
}
