import type { Ctx } from '../../src/env';
import { threadHtml } from '../../src/pages';
import { getBoard, threadById, threadUrl } from '../../src/queries';
import { html, methodNotAllowed, notFound, page } from '../../src/render';
import { buildWriteCtx } from '../../src/write';

const ID = /^\d{1,9}$/;

export const onRequest = async ({ env, params, request }: Ctx): Promise<Response> => {
  const raw = params.id ?? '';
  if (request.method !== 'GET') return methodNotAllowed(`/post/${raw}`);
  if (!ID.test(raw)) return notFound(`/post/${raw}`);

  const thread = await threadById(env.BBS_DB, Number(raw));
  if (!thread) return notFound(`/post/${raw}`);

  const board = await getBoard(env.BBS_DB, thread.board_id);
  const canonical = threadUrl(thread);
  return html(
    page({
      title: `${thread.title} · 小竹峰 BBS`,
      description: thread.title,
      path: canonical,
      body: threadHtml({ thread, board: board ?? undefined }, await buildWriteCtx(env, request)),
    }),
  );
};
