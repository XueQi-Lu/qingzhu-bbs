import type { Ctx } from '../../src/env';
import { threadHtml } from '../../src/pages';
import { bumpThreadViewsBySlug, getBoard, threadBySlug } from '../../src/queries';
import { getSiteNotice } from '../../src/settings';
import { html, methodNotAllowed, notFound, page } from '../../src/render';
import { buildWriteCtx, personalizationHeaders } from '../../src/write';

const SLUG = /^[a-z0-9_-]{1,80}$/;
const ID = /^\d{1,9}$/;

/** 从作品集 /log 搬进来的文章保留原地址形状：/log/<slug>，这样 301 指过来不会变样。 */
export const onRequest = async ({ env, params, request }: Ctx): Promise<Response> => {
  const slug = params.slug ?? '';
  if (request.method !== 'GET') return methodNotAllowed(`/log/${slug}`);
  if (!SLUG.test(slug)) return notFound(`/log/${slug}`);

  await bumpThreadViewsBySlug(env.BBS_DB, slug);
  const thread = await threadBySlug(env.BBS_DB, slug);
  if (!thread) return notFound(`/log/${slug}`);
  const replyRaw = new URL(request.url).searchParams.get('reply') ?? '';
  const replyTo = ID.test(replyRaw) ? thread.replies.find((r) => r.id === Number(replyRaw)) ?? null : null;

  const board = await getBoard(env.BBS_DB, thread.board_id);
  const write = await buildWriteCtx(env, request);
  const siteNotice = await getSiteNotice(env.BBS_DB);
  return html(
    page({
      title: `${thread.title} · 小竹峰 BBS`,
      description: thread.title,
      path: `/log/${slug}`,
      siteNotice,
      body: threadHtml({ thread, board: board ?? undefined, replyTo }, write),
    }),
    200,
    personalizationHeaders(write),
  );
};
