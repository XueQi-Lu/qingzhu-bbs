import type { Ctx } from '../../src/env';
import { boardHtml } from '../../src/pages';
import { getBoard, listThreads } from '../../src/queries';
import { getSiteNotice } from '../../src/settings';
import { html, methodNotAllowed, notFound, page } from '../../src/render';
import { buildWriteCtx, personalizationHeaders } from '../../src/write';

const BOARD = /^[a-z0-9_-]{1,24}$/;

export const onRequest = async ({ env, params, request }: Ctx): Promise<Response> => {
  if (request.method !== 'GET') return methodNotAllowed(`/b/${params.board ?? ''}`);
  const boardId = params.board ?? '';
  if (!BOARD.test(boardId)) return notFound(`/b/${boardId}`);

  const board = await getBoard(env.BBS_DB, boardId);
  if (!board) return notFound(`/b/${boardId}`);

  const url = new URL(request.url);
  const sort = url.searchParams.get('sort') === 'hot' ? 'hot' : 'new';
  const data = await listThreads(env.BBS_DB, board.id, Number(url.searchParams.get('p') ?? '1'), sort);
  const write = await buildWriteCtx(env, request);
  const siteNotice = await getSiteNotice(env.BBS_DB);
  return html(
    page({
      title: `${board.name} · 小竹峰 BBS`,
      description: board.tagline,
      path: `/b/${board.id}`,
      siteNotice,
      body: boardHtml(board, data, write, sort),
    }),
    200,
    personalizationHeaders(write),
  );
};
