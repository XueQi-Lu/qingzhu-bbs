/**
 * 只做两件事：
 *   1. 把 HEAD 变成 GET 再剥掉响应体（路由匹配在中间件之前，见下）。
 *   2. 未确认入站须知时，把确认层注入公开 HTML；不碰 /admin、非 HTML、非 GET。
 *
 * 实测（workerd 1.20261129.1，本地）：路由匹配发生在中间件之前、按原始方法挑处理器，
 * 所以 `next(new Request(..., {method:'GET'}))` 救不了只导出 onRequestGet 的页面，HEAD 仍是 404。
 * 页面路由因此改用通用 onRequest，HEAD 才会落到这里剥掉响应体。
 * 另：`public/_headers` 管不到 Functions 的响应，安全头在 src/render.ts 里自带。
 * Content-Length 交给平台按空体重算，不在这里手动改。
 */
import { NOTICE_COOKIE, NOTICE_VALUE, noticeGateHtml } from '../src/notice';
import { readCookie } from '../src/security';

export const onRequest = async (context: {
  request: Request;
  next: (req?: Request) => Promise<Response>;
}): Promise<Response> => {
  const { request, next } = context;
  if (request.method === 'HEAD') {
    const response = await next(new Request(request.url, { method: 'GET', headers: request.headers }));
    return new Response(null, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  }

  const response = await next();
  if (request.method !== 'GET') return response;
  if (!(response.headers.get('content-type') ?? '').includes('text/html')) return response;

  const url = new URL(request.url);
  if (url.pathname.startsWith('/admin')) return response;
  const forced = url.searchParams.get('notice') === '1';
  const accepted = readCookie(request.headers.get('Cookie'), NOTICE_COOKIE) === NOTICE_VALUE;
  if (accepted && !forced) return response;

  const params = new URLSearchParams(url.searchParams);
  params.delete('notice');
  const search = params.toString();
  const back = `${url.pathname}${search ? `?${search}` : ''}`;
  const body = await response.text();
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  headers.delete('content-encoding');
  return new Response(body.replace('</body>', `${noticeGateHtml(back)}</body>`), {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};
