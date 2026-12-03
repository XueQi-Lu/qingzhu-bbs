const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** 一切进 HTML 的东西都过这里。Markdown 渲染在 M-B1 接，届时同样只允许转义后的原文。 */
export function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESCAPES[ch] ?? ch);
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
    <nav class="nav"><a href="/">主板</a><a href="/log">日志</a><a href="https://www.luxueqi.cc.cd/">← 回草阁</a></nav>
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

export function html(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=0, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
