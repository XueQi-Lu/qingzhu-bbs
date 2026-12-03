import type { Ctx } from '../../src/env';

const ID = /^\d{1,9}$/;

/**
 * 公开图片：只有目标已过审才吐字节。
 * 图片是 Functions 响应而不是静态资源——静态资源没法按 posts/replies 的状态做门禁。
 * 缓存 5 分钟：删帖后浏览器可能还留一会儿，但不会像静态资源那样 immutable 一年。
 */
export const onRequest = async ({ env, params, request }: Ctx): Promise<Response> => {
  const raw = params.id ?? '';
  if (request.method !== 'GET') {
    return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  if (!ID.test(raw) || !env.BBS_MEDIA) {
    return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }

  const row = await env.BBS_DB.prepare(
    `SELECT a.r2_key, a.mime,
            CASE WHEN a.target_type = 'post'
                 THEN EXISTS(SELECT 1 FROM posts p WHERE p.id = a.target_id AND p.status = 'approved')
                 ELSE EXISTS(SELECT 1 FROM replies r JOIN posts p ON p.id = r.post_id
                              WHERE r.id = a.target_id AND r.status = 'approved' AND p.status = 'approved')
            END AS visible
       FROM attachments a WHERE a.id = ?1`,
  )
    .bind(Number(raw))
    .first<Record<string, unknown>>();
  if (!row || !Number(row.visible)) {
    return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }

  const obj = await env.BBS_MEDIA.get(String(row.r2_key));
  if (!obj) return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });

  return new Response(obj.body, {
    headers: {
      'Content-Type': String(row.mime),
      'Content-Length': String(obj.size),
      ETag: obj.httpEtag,
      'Cache-Control': 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'inline',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
};
