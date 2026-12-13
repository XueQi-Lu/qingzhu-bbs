import type { Thread } from './queries';
import { threadUrl } from './queries';
import { esc } from './render';
import { SITE_NAME, SITE_ORIGIN } from './site-config';

const ORIGIN = SITE_ORIGIN;
const SITE = SITE_NAME;

/**
 * RSS 2.0。列表查询不带正文，所以 description 只有标题与作者——
 * 订阅者点进去看全文，不值得为了摘要多打一次库。
 */
export function rssXml(threads: Thread[], builtAt: string): string {
  const items = threads
    .map((t) => {
      const link = `${ORIGIN}${threadUrl(t)}`;
      return `    <item>
      <title>${esc(t.title)}</title>
      <link>${esc(link)}</link>
      <guid isPermaLink="true">${esc(link)}</guid>
      <pubDate>${new Date(t.created_at).toUTCString()}</pubDate>
      <description>${esc(`${t.title} — ${t.author_name} · ${t.reply_count} 回复`)}</description>
    </item>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0">
  <channel>
    <title>${esc(SITE)}</title>
    <link>${ORIGIN}/</link>
    <description>黑白终端风论坛，先审后放。</description>
    <language>zh-CN</language>
    <lastBuildDate>${new Date(builtAt).toUTCString()}</lastBuildDate>
${items}
  </channel>
</rss>
`;
}

export function sitemapXml(entries: { path: string; updated?: string }[]): string {
  const urls = entries
    .map((e) =>
      e.updated
        ? `  <url><loc>${esc(ORIGIN + e.path)}</loc><lastmod>${esc(e.updated)}</lastmod></url>`
        : `  <url><loc>${esc(ORIGIN + e.path)}</loc></url>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}
