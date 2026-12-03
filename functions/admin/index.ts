import type { Ctx } from '../../src/env';
import { adminMethodNotAllowed, handleAction, handleQueue } from '../../src/admin';

/**
 * 通用 onRequest：路由匹配发生在中间件之前、按原始方法挑处理器（见 _middleware.ts 的实测注释）。
 * GET 看队列，POST 处理动作，其余 405。
 */
export const onRequest = async ({ env, request }: Ctx): Promise<Response> => {
  if (request.method === 'POST') return handleAction(env, request);
  if (request.method === 'GET') return handleQueue(env, request);
  return adminMethodNotAllowed();
};
