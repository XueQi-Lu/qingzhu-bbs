import type { Ctx } from '../../../src/env';
import { getAdminSession } from '../../../src/admin-session';
import { adminEnabled } from '../../../src/config';

const ID = /^\d{1,9}$/;

/**
 * 审核台看图：待审图片必须先让审核人看到，所以这里不查目标状态，只认 /admin 会话。
 * 路径在 /admin 下，bbs_admin 的 Path=/admin 会带上；公开侧拿不到这张图的响应。
 */
export const onRequest = async ({ env, params, request }: Ctx): Promise<Response> => {
  const raw = params.id ?? '';
  if (request.method !== 'GET') {
    return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  if (!adminEnabled(env).open) {
    return new Response('Service Unavailable', { status: 503, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' } });
  }
  if (!(await getAdminSession(env, request))) {
    return new Response('Unauthorized', { status: 401, headers: { 'Cache-Control': 'no-store' } });
  }
  if (!ID.test(raw) || !env.BBS_MEDIA) {
    return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }

  const row = await env.BBS_DB.prepare('SELECT r2_key, mime FROM attachments WHERE id = ?1')
    .bind(Number(raw))
    .first<Record<string, unknown>>();
  if (!row) return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });

  const obj = await env.BBS_MEDIA.get(String(row.r2_key));
  if (!obj) return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });

  return new Response(obj.body, {
    headers: {
      'Content-Type': String(row.mime),
      'Content-Length': String(obj.size),
      ETag: obj.httpEtag,
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'inline',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
};
