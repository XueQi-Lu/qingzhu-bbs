import { binaryChars } from './binary';
import { DEFAULT_SITE_NOTICE } from './settings';
import { HOME_URL, SITE_ORIGIN } from './site-config';

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/**
 * C0 控制字符（留 \t \n \r）一律删掉：本地实测它们能一路走到 RSS，
 * 而 System.Xml 对 0x01 直接报「无效字符」——整份订阅就废了。HTML 侧浏览器会替成 U+FFFD，
 * 但那等于把垃圾存进库里再让每个读者看到方块，所以出口先清，M-B2 的入口再挡。
 */
const C0 = /[\x00-\x08\x0B\x0C\x0E-\x1F]/g;

export function stripC0(value: string): string {
  return value.replace(C0, '');
}

/** 一切进 HTML / XML 的东西都过这里。 */
export function esc(value: unknown): string {
  return stripC0(String(value ?? '')).replace(/[&<>"']/g, (ch) => ESCAPES[ch] ?? ch);
}

/** 改样式时同步 bump；线上静态资源可能被 CDN 缓存，URL 换版本才会立即取新。 */
const PAGE_BINARY = binaryChars(40000);
export const ASSET_VERSION = '20261205-b5.24';

export interface PageInput {
  title: string;
  description?: string;
  path: string;
  body: string;
  /** 审核台不给索引：robots 头之外再补一条 meta，防止将来换托管把响应头丢了。 */
  noindex?: boolean;
  /** 公开页的全站公告；审核台不显示。 */
  siteNotice?: string;
}

export function page({ title, description, path, body, noindex, siteNotice }: PageInput): string {
  const canonical = `${SITE_ORIGIN}${path.startsWith('/') ? path : `/${path}`}`;
  const notice = siteNotice ?? DEFAULT_SITE_NOTICE;
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${description ? `<meta name="description" content="${esc(description)}">` : ''}
${noindex ? '<meta name="robots" content="noindex, nofollow">' : ''}
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:type" content="website">
<link rel="stylesheet" href="/assets/bbs.${ASSET_VERSION}.css">
<link rel="icon" href="/favicon.${ASSET_VERSION}.svg" type="image/svg+xml">
<link rel="icon" href="/favicon.${ASSET_VERSION}.png" sizes="32x32" type="image/png">
</head>
<body>
${path.startsWith('/admin') ? '' : `<div class="page-binary" aria-hidden="true">${PAGE_BINARY}</div>`}
<header class="top">
  <div class="shell top-inner">
    <a class="brand" href="/"><span class="glyph">青竹</span><b>BBS</b></a>
    <nav class="nav"><a href="${HOME_URL}">← 回主站</a></nav>
  </div>
</header>
${path.startsWith('/admin') || !notice ? '' : `<div class="site-notice" role="note"><div class="shell"><span class="site-notice-label">全站公告</span><span>${esc(notice)}</span></div></div>`}
<main class="shell${path.startsWith('/admin') ? ' admin-shell' : ''}">
${body}
</main>
<footer class="foot">
  <p class="foot-links"><a href="${path.startsWith('/admin') ? '/?notice=1' : '?notice=1'}">使用须知</a><span>·</span><a href="/rss.xml">RSS</a><span>·</span><a href="${HOME_URL}">回主站</a></p>
  ${path.startsWith('/admin') ? '<p class="dim small">审核台 · 仅站长使用</p>' : '<p class="dim small foot-note">© 2026 青竹论坛 · 个人站点 · 内容由访客匿名发布，不代表站长立场；违规内容核实后会删除。</p><p class="dim small">本站不存原始 IP · 无广告 · 匿名发言 · Powered by Cloudflare Pages</p>'}
</footer>
</body>
</html>
`;
}

/**
 * 安全头必须在这里自己带：本地实测 `public/_headers` 只作用于静态资源，
 * Functions 生成的响应一条都拿不到（CSP 缺失就是这么测出来的）。
 * 静态侧仍留在 _headers，两边内容保持一致。
 */
const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': [
    "default-src 'none'",
    "script-src 'self' https://challenges.cloudflare.com",
    'frame-src https://challenges.cloudflare.com',
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    'upgrade-insecure-requests',
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), storage-access=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
};

export function html(body: string, status = 200, extra: HeadersInit = {}): Response {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=0, must-revalidate',
      ...SECURITY_HEADERS,
      ...extra,
    },
  });
}

export function xml(body: string, type: 'rss' | 'sitemap'): Response {
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': type === 'rss' ? 'application/rss+xml; charset=utf-8' : 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=600',
      ...SECURITY_HEADERS,
    },
  });
}

/** 只读页遇到 GET/HEAD 以外的方法。HEAD 已在 _middleware 里换成 GET，所以放行条件是 GET。 */
export function methodNotAllowed(path: string): Response {
  return html(
    page({
      title: '405 · 只读',
      path,
      body: `<h1>405</h1>
<p class="dim">这里只接受 GET；发言请走 <code>/submit</code>。</p>
<p><a href="/">← 回主板</a></p>`,
    }),
    405,
    { Allow: 'GET, HEAD' },
  );
}

export function notFound(path: string): Response {
  return html(
    page({
      title: '404 · 没这地方',
      path,
      body: `<h1>404</h1>
<p class="dim">${esc(path)} 不存在，或者还没过审。</p>
<p><a href="/">← 回主板</a></p>`,
    }),
    404,
  );
}

/**
 * 审核台专用：no-store（队列里有待审内容，任何中间缓存都不该留）+ X-Robots-Tag。
 * 不复用 html() 的默认缓存策略，也不靠调用方每次记得传 extra。
 */
export function adminHtml(body: string, status = 200, extra: HeadersInit = {}): Response {
  return html(body, status, { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', ...extra });
}

/**
 * 303 See Other：POST 之后必须让浏览器改用 GET 落到目标页，
 * 否则刷新=重发。状态码选 303 而不是 302 就是为这个语义。
 */
export function redirect(location: string, extra: HeadersInit = {}): Response {
  return new Response(null, {
    status: 303,
    headers: { Location: location, 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...extra },
  });
}

/** 写入端点只吃 POST；GET 到这里给 405 而不是 404，方便确认路由确实存在。 */
export function submitMethodNotAllowed(path: string): Response {
  return html(
    page({
      title: '405 · 这个入口只收 POST',
      path,
      body: `<h1>405</h1>
<p class="dim">发言入口只接受表单 POST。</p>
<p><a href="/">← 回主板</a></p>`,
    }),
    405,
    { Allow: 'POST' },
  );
}

/** 删帖这类「只可能由本站表单发起」的入口，GET 也回 405，而不是让人以为可以点进来。 */
export function postOnly(path: string, message = '这个入口只接受表单 POST。'): Response {
  return html(
    page({
      title: '405 · 这个入口只收 POST',
      path,
      body: `<h1>405</h1>
<p class="dim">${esc(message)}</p>
<p><a href="/">← 回主板</a></p>`,
    }),
    405,
    { Allow: 'POST' },
  );
}

export function forbidden(path: string, message = '这个动作不被允许。'): Response {
  return html(
    page({
      title: '403 · 不能这么做',
      path,
      body: `<h1>403</h1>
<p class="dim">${esc(message)}</p>
<p><a href="/">← 回主板</a></p>`,
    }),
    403,
  );
}

export function badRequest(path: string, message = '这个请求的形状不对。'): Response {
  return html(
    page({
      title: '400 · 请求形状不对',
      path,
      body: `<h1>400</h1>
<p class="dim">${esc(message)}</p>
<p><a href="/">← 回主板</a></p>`,
    }),
    400,
  );
}

/** 表单体量超限：整包退回，不做「截断后收下」。 */
export function tooLarge(path: string): Response {
  return html(
    page({
      title: '413 · 太长了',
      path,
      body: `<h1>413</h1>
<p class="dim">这一整包表单超过了允许的大小，请少写一点。</p>
<p><a href="/">← 回主板</a></p>`,
    }),
    413,
  );
}

export function unsupportedType(path: string): Response {
  return html(
    page({
      title: '415 · 只收表单',
      path,
      body: `<h1>415</h1>
<p class="dim">发言入口只接受 <code>application/x-www-form-urlencoded</code>。</p>
<p><a href="/">← 回主板</a></p>`,
    }),
    415,
    { Accept: 'application/x-www-form-urlencoded' },
  );
}

/** 写入没配好（缺密钥/还是占位值）时的 503。理由只进日志和 README，不回显给访客。 */
export function unavailable(path: string, reason: string): Response {
  console.warn(`writes closed: ${reason}`);
  return html(
    page({
      title: '503 · 发言暂时关闭',
      path,
      body: `<h1>503</h1>
<p class="dim">发言入口暂时不可用，读帖不受影响。</p>
<p><a href="/">← 回主板</a></p>`,
    }),
    503,
  );
}
