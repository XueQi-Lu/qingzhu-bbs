import type { Ctx } from '../src/env';
import { rssXml } from '../src/feeds';
import { recentThreads } from '../src/queries';
import { methodNotAllowed, xml } from '../src/render';

export const onRequest = async ({ env, request }: Ctx): Promise<Response> => {
  if (request.method !== 'GET') return methodNotAllowed('/rss.xml');
  const threads = await recentThreads(env.BBS_DB, 20);
  const builtAt = threads[0]?.created_at ?? new Date().toISOString();
  return xml(rssXml(threads, builtAt), 'rss');
};
