import type { Ctx } from '../src/env';
import { boardIndexHtml } from '../src/pages';
import { listBoards, recentThreads } from '../src/queries';
import { html, methodNotAllowed, page } from '../src/render';

export const onRequest = async ({ env, request }: Ctx): Promise<Response> => {
  if (request.method !== 'GET') return methodNotAllowed('/');
  const boards = await listBoards(env.BBS_DB);
  const recent = await recentThreads(env.BBS_DB, 10);
  return html(page({ title: '小竹峰 BBS · 主板', path: '/', body: boardIndexHtml(boards, recent) }));
};
