import type { Ctx } from '../../src/env';
import { threadHtml } from '../../src/pages';
import { bumpThreadViews, getBoard, threadById, threadUrl } from '../../src/queries';
import { getSiteNotice } from '../../src/settings';
import { html, methodNotAllowed, notFound, page } from '../../src/render';
import { buildWriteCtx, personalizationHeaders } from '../../src/write';

const ID = /^\d{1,9}$/;

export const onRequest = async ({ env, params, request }: Ctx): Promise<Response> => {
  const raw = params.id ?? '';
  if (request.method !== 'GET') return methodNotAllowed(`/post/${raw}`);
  if (!ID.test(raw)) return notFound(`/post/${raw}`);

  await bumpThreadViews(env.BBS_DB, Number(raw));
  const thread = await threadById(env.BBS_DB, Number(raw));
  if (!thread) return notFound(`/post/${raw}`);
  const replyRaw = new URL(request.url).searchParams.get('reply') ?? '';
  const replyTo = ID.test(replyRaw) ? thread.replies.find((r) => r.id === Number(replyRaw)) ?? null : null;

  const board = await getBoard(env.BBS_DB, thread.board_id);
  const canonical = threadUrl(thread);
  const write = await buildWriteCtx(env, request);
  const siteNotice = await getSiteNotice(env.BBS_DB);
  return html(
    page({
      title: `${thread.title} · 小竹峰 BBS`,
      description: thread.title,
      path: canonical,
      siteNotice,
      body: threadHtml({ thread, board: board ?? undefined, replyTo }, write),
    }),
    200,
    personalizationHeaders(write),
  );
};
