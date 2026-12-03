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

export interface PageInput {
  title: string;
  description?: string;
  path: string;
  body: string;
}

export function page({ title, description, path, body }: PageInput): string {
  const canonical = `https://bbs.luxueqi.cc.cd${path.startsWith('/') ? path : `/${path}`}`;
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${description ? `<meta name="description" content="${esc(description)}">` : ''}
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:type" content="website">
<link rel="stylesheet" href="/assets/bbs.css">
</head>
<body>
<header class="top">
  <div class="shell top-inner">
    <a class="brand" href="/"><span class="glyph">神雷</span>BBS</a>
    <nav class="nav"><a href="/">主板</a><a href="/b/log">日志</a><a href="/rss.xml">订阅</a><a href="https://www.luxueqi.cc.cd/">← 回草阁</a></nav>
  </div>
</header>
<main class="shell">
${body}
</main>
<footer class="foot">
  <p>Lu Xueqi · @ailciat · 发言为访客匿名提交，先审后放。</p>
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
    'script-src https://challenges.cloudflare.com',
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
<p class="dim">这里只接受 GET，另有用途的地址会在 M-B2 开放 POST。</p>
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
