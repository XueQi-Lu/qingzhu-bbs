import type { Ctx } from '../src/env';
import { submitMethodNotAllowed } from '../src/render';
import { handleSubmit } from '../src/write';

/**
 * 发帖与回帖共用一个入口：intent 决定落 posts 还是 replies。
 * 必须是通用 onRequest——Pages 在中间件之前按「原始方法」选路由，
 * 只导出 onRequestPost 的话，GET /submit 会绕过它落到静态 404，测不出 405 这条路。
 */
export const onRequest = async ({ env, request }: Ctx): Promise<Response> => {
  if (request.method !== 'POST') return submitMethodNotAllowed('/submit');
  return handleSubmit(env, request);
};
