import type { Ctx } from '../src/env';
import { sitemapXml } from '../src/feeds';
import { listBoards, sitemapEntries } from '../src/queries';
import { methodNotAllowed, xml } from '../src/render';

export const onRequest = async ({ env, request }: Ctx): Promise<Response> => {
  if (request.method !== 'GET') return methodNotAllowed('/sitemap.xml');
  const [boards, threads] = await Promise.all([listBoards(env.BBS_DB), sitemapEntries(env)]);
  return xml(
    sitemapXml([
      { path: '/' },
      ...boards.map((board) => ({ path: `/b/${board.id}` })),
      ...threads,
    ]),
    'sitemap',
  );
};
