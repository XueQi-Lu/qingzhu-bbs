import type { Ctx } from '../../src/env';
import { secureCookies } from '../../src/config';
import { noticeCookie } from '../../src/notice';
import { redirect } from '../../src/render';

/**
 * 入站须知确认：链接 GET 即可，写 30 天 cookie 后回原页。
 * next 只接受站内绝对路径，挡住 //evil 和反斜杠变体。
 */
export const onRequest = async ({ env, request }: Ctx): Promise<Response> => {
  if (request.method !== 'GET' && request.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, POST' } });
  }
  const raw = new URL(request.url).searchParams.get('next') ?? '/';
  const safe = raw.startsWith('/') && !raw.startsWith('//') && !raw.includes('\\') && !/[\r\n]/.test(raw) ? raw : '/';
  return redirect(safe, { 'Set-Cookie': noticeCookie(secureCookies(env, request)) });
};
