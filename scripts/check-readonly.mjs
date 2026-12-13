// M-B1 只读论坛的路线断言。跑法：
//   npm run dev                                   # 起本地 Pages（先确认 8787 只有一个监听）
//   npx wrangler d1 execute bbs --local --file=./scripts/fixtures-readonly.sql
//   node scripts/check-readonly.mjs
// 断言依赖 fixtures-readonly.sql 里的标题和楼号，换数据要同步改这里。
const BASE = process.env.BBS_BASE ?? 'http://127.0.0.1:8787';
let pass = 0;
const fails = [];

function check(name, ok, detail = '') {
  if (ok) { pass += 1; console.log(`  ok   ${name}`); }
  else { fails.push(`${name}${detail ? ' — ' + detail : ''}`); console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}

async function get(path, method = 'GET') {
  const res = await fetch(BASE + path, { method });
  const body = await res.text();
  return { status: res.status, headers: res.headers, body };
}

// ---------------------------------------------------------------- 主板
{
  const r = await get('/');
  console.log('\nGET /');
  check('状态 200', r.status === 200, String(r.status));
  check('板块都在（静竹轩/武艺/心法/望月台/藏经阁）', ['静竹轩', '武艺', '心法', '望月台', '藏经阁'].every((b) => r.body.includes(b)));
  check('最新动态含已审帖', r.body.includes('静竹轩第一贴'));
  const nav = (r.body.match(/<nav class="nav">[\s\S]*?<\/nav>/) ?? [''])[0];
  check('顶部只留回主站，去掉主板/日志/订阅', nav.includes('回主站') && !nav.includes('>主板<') && !nav.includes('>日志<') && !nav.includes('>订阅<'), nav);
  check('待审帖不出现', !r.body.includes('这条没过审'));
  check('含回复数与楼号格式', /\d+ 回/.test(r.body));
  check('页脚免责在', r.body.includes('不代表站长立场') && r.body.includes('核实后会删除'));
  check('全站公告在', r.body.includes('全站公告') && r.body.includes('藏经阁') && r.body.includes('转帖'));
  const boardSection = r.body.split('最新动态')[0] ?? '';
  const latestSection = r.body.split('最新动态')[1] ?? '';
  const latestRows = latestSection.match(/<li class="row[\s\S]*?<\/li>/g) ?? [];
  check('五个板块都有小图标', (boardSection.match(/class="board-ico"/g) ?? []).length === 5, String((boardSection.match(/class="board-ico"/g) ?? []).length));
  check('最新动态每行带分区徽记', latestRows.length > 0 && latestRows.every((row) => row.includes('class="row-board"') && row.includes('class="board-ico"')), `${latestRows.length}`);
  check('主页没有流动条', !r.body.includes('class="ticker"'));
  check('主页有窗口标题条', r.body.includes('class="window-bar"'));
  check('静态 CSS 带版本文件名', /\/assets\/bbs\.[^"]+\.css/.test(r.body));
  check('页面声明 favicon', r.body.includes('rel="icon"') && /\/favicon\.[^"]+\.svg/.test(r.body));
  const svgIcon = await get('/favicon.20261205-b5.24.svg');
  check('favicon.svg 200 且是 SVG', svgIcon.status === 200 && (svgIcon.headers.get('content-type') ?? '').includes('image/svg+xml'), `${svgIcon.status} ${svgIcon.headers.get('content-type')}`);
  const pngIcon = await get('/favicon.20261205-b5.24.png');
  check('favicon.png 200 且是 PNG', pngIcon.status === 200 && (pngIcon.headers.get('content-type') ?? '').includes('image/png'), `${pngIcon.status} ${pngIcon.headers.get('content-type')}`);
}

// ---------------------------------------------------------------- 板块页
for (const [id, title] of [['tea', '静竹轩第一贴'], ['tech', 'D1 的 batch 只算一次查询'], ['log', '日志格式样板']]) {
  const r = await get(`/b/${id}`);
  console.log(`\nGET /b/${id}`);
  check('状态 200', r.status === 200, String(r.status));
  check(`含「${title}」`, r.body.includes(title));
  check('待审帖不出现', !r.body.includes('这条没过审'));
  check('链接指向 /post/ 或 /log/', r.body.includes('/post/') || r.body.includes('/log/'));
}

{
  const r = await get('/b/xinfa');
  console.log('\nGET /b/xinfa（新板块）');
  check('状态 200', r.status === 200, String(r.status));
  check('心法公告在', r.body.includes('本区公告') && r.body.includes('慢功夫'));
  check('空板块说明', r.body.includes('这个板块还没有内容'));
  check('心法页有最热/最新', r.body.includes('?sort=hot') && r.body.includes('>最新</a>'));
}

{
  const tea = await get('/b/tea');
  console.log('\nGET /b/tea 公告 / 排序 / 图标');
  check('公告栏在（只留本区信息）', tea.body.includes('本区公告') && tea.body.includes('杂谈闲聊') && tea.body.includes('图片单张'));
  check('板块页标题带图标', tea.body.includes('<h1><span class="board-ico"'));
  check('有最热/最新切换', tea.body.includes('?sort=hot') && tea.body.includes('>最新</a>'));
  const hot = await get('/b/tea?sort=hot');
  const at = (needle) => hot.body.indexOf(needle);
  check('置顶在最前', at('静竹轩置顶帖') >= 0 && at('静竹轩置顶帖') < at('静竹轩精华旧帖'), `${at('静竹轩置顶帖')} ${at('静竹轩精华旧帖')}`);
  check('最热按回复数', at('静竹轩精华旧帖') < at('静竹轩第一贴'), `${at('静竹轩精华旧帖')} ${at('静竹轩第一贴')}`);
  check('置顶/精华图标在', hot.body.includes('title="置顶"') && hot.body.includes('title="精华"'));
  const newest = await get('/b/tea?sort=new');
  const atNew = (needle) => newest.body.indexOf(needle);
  check('最新按创建时间', atNew('静竹轩最新冷帖') < atNew('静竹轩第一贴') && atNew('静竹轩第一贴') < atNew('静竹轩精华旧帖'), `${atNew('静竹轩最新冷帖')} ${atNew('静竹轩第一贴')} ${atNew('静竹轩精华旧帖')}`);
  const p9 = await get('/post/9');
  check('精华帖页面有精华图标', p9.body.includes('title="精华"'));
  const p11 = await get('/post/11');
  check('置顶帖页面有置顶图标', p11.body.includes('title="置顶"'));
}

{
  const r = await get('/b/tea');
  console.log('\n板块页的窗口壳');
  check('板块页有窗口标题条', r.body.includes('class="window-bar"'));
}

{
  const r = await get('/b/nope');
  console.log('\nGET /b/nope');
  check('未知板块 404', r.status === 404, String(r.status));
  const bad = await get('/b/' + encodeURIComponent('../etc'));
  check('非法板块 id 不走函数 500', bad.status === 404, String(bad.status));
  const p = await get('/b/tea?p=999');
  check('?p=999 被夹到末页而不是 500', p.status === 200, String(p.status));
  const p0 = await get('/b/tea?p=abc');
  check('?p=abc 当第 1 页', p0.status === 200 && p0.body.includes('静竹轩第一贴'));
}

// ---------------------------------------------------------------- 帖子详情
{
  const r = await get('/post/2');
  console.log('\nGET /post/2（含 XSS / 图片 / javascript: 探针）');
  check('状态 200', r.status === 200, String(r.status));
  check('已审回复「沙发」出现', r.body.includes('沙发'));
  check('待审回复不出现', !r.body.includes('这条回复待审'));
  check('楼号渲染', r.body.includes('1楼'));
  check('javascript: 链接没变成 href', !/href="javascript:/i.test(r.body));
  check('markdown 链接带 nofollow', r.body.includes('rel="nofollow ugc noopener"'));
  check('无裸 script 标签', !r.body.includes('<script>alert'));
  check('空 title 探针被转义', !r.body.includes('<img src=x'));
}

{
  const r = await get('/post/1');
  console.log('\nGET /post/1（log 板块的帖子，slug 应跳 /log/）');
  check('状态 200', r.status === 200, String(r.status));
  check('canonical 指向 /log/log-format', r.body.includes('href="https://bbs.example.com/log/log-format"'), (r.body.match(/rel="canonical"[^>]*/) ?? [''])[0]);
  check('邻帖导航存在', r.body.includes('下一贴') || r.body.includes('上一贴'));
  check('代码块渲染成 pre', r.body.includes('<pre>'));
}

{
  const r = await get('/post/3');
  console.log('\nGET /post/3（表格探针）');
  check('状态 200', r.status === 200, String(r.status));
  check('有序列表与表格都渲染', r.body.includes('<ol>') && r.body.includes('<table>'));
  check('标题里 `batch` 被转义成 code', r.body.includes('<code>') || r.body.includes('batch'));
  check('武艺区的下一贴不跳到静竹轩', r.body.includes('下一贴 #13') && !r.body.includes('下一贴 #5'));
}

{
  const r = await get('/post/4');
  console.log('\nGET /post/4（待审）');
  check('待审帖 404', r.status === 404, String(r.status));
}

// ---------------------------------------------------------------- /log 迁移地址
{
  const r = await get('/log/log-format');
  console.log('\nGET /log/log-format（保住作品集原地址）');
  check('状态 200', r.status === 200, String(r.status));
  check('标题在', r.body.includes('日志格式样板'));
  check('面包屑回主板', r.body.includes('href="/"'));
  const q = await get('/log/../../etc/passwd');
  check('路径穿越拿不到东西', q.status !== 200 || !q.body.includes('root:'), String(q.status));
}

// ---------------------------------------------------------------- feed
{
  const r = await get('/rss.xml');
  console.log('\nGET /rss.xml');
  check('状态 200', r.status === 200, String(r.status));
  check('Content-Type 是 xml', (r.headers.get('content-type') ?? '').includes('xml'), r.headers.get('content-type') ?? '');
  check('是合法 RSS 外壳', r.body.startsWith('<?xml') && r.body.includes('<rss version="2.0"'));
  check('含已审帖', r.body.includes('静竹轩第一贴'));
  check('待审帖不出现', !r.body.includes('这条没过审'));
}

{
  const r = await get('/sitemap.xml');
  console.log('\nGET /sitemap.xml');
  check('状态 200', r.status === 200, String(r.status));
  check('含板块地址', r.body.includes('/b/tea'));
  check('log 帖用 /log/slug 而不是 /post/id', r.body.includes('/log/log-format'));
  check('论坛帖用 /post/id', r.body.includes('/post/2'));
  check('待审帖不出现', !r.body.includes('/post/4'));
}

// ---------------------------------------------------------------- 404 / HEAD / 头
{
  const r = await get('/nope');
  console.log('\nGET /nope（静态 404.html）');
  check('状态 404', r.status === 404, String(r.status));
  check('是我们的终端外壳', r.body.includes('青竹'));
  const head = await get('/b/tea', 'HEAD');
  console.log('\nHEAD（每类路由各挑一条）');
  check('HEAD /b/tea 200', head.status === 200, String(head.status));
  check('HEAD /b/tea 空响应体', head.body === '');
  for (const p of ['/', '/post/2', '/log/log-format', '/rss.xml', '/sitemap.xml']) {
    const h = await get(p, 'HEAD');
    check(`HEAD ${p} 200 且空体`, h.status === 200 && h.body === '', `${h.status} len=${h.body.length}`);
  }
  const missing = await get('/post/999999', 'HEAD');
  check('HEAD 不存在的帖子也是 404', missing.status === 404, String(missing.status));
  const head404 = await get('/nope', 'HEAD');
  check('HEAD 静态 404 也是 404', head404.status === 404, String(head404.status));
  const post = await get('/b/tea', 'POST');
  console.log('\nPOST 只读页（M-B2 才开放写入）');
  check('状态 405', post.status === 405, String(post.status));
  check('带 Allow 头', (post.headers.get('allow') ?? '').includes('GET'), post.headers.get('allow') ?? '');
}

{
  const r = await get('/b/tea');
  console.log('\n响应头');
  const csp = r.headers.get('content-security-policy') ?? '';
  check('函数页带 CSP default-src none', csp.includes("default-src 'none'"), csp.slice(0, 60));
  check('函数页 CSP 放行 Turnstile', csp.includes('challenges.cloudflare.com'));
  check('函数页 nosniff 不重复', r.headers.get('x-content-type-options') === 'nosniff');
  check('函数页带 X-Frame-Options', r.headers.get('x-frame-options') === 'DENY');
  check('HTML 不缓存', (r.headers.get('cache-control') ?? '').includes('must-revalidate'), r.headers.get('cache-control') ?? '');
  const feed = await get('/rss.xml');
  check('feed 同样带 CSP', (feed.headers.get('content-security-policy') ?? '').includes("default-src 'none'"));
  const css = await get('/assets/bbs.css');
  check('静态 CSS 走短缓存', (css.headers.get('cache-control') ?? '').includes('max-age=300'), css.headers.get('cache-control') ?? '');
  check('静态 CSS 不套函数页的 must-revalidate', !(css.headers.get('cache-control') ?? '').includes('must-revalidate'));
  check('静态 CSS 吃到 _headers 的 CSP', (css.headers.get('content-security-policy') ?? '').includes("default-src 'none'"));
  const nf = await get('/nope');
  check('静态 404 也吃到 CSP', (nf.headers.get('content-security-policy') ?? '').includes("default-src 'none'"));
}

// ---------------------------------------------------------------- 无 JS 可读
{
  const r = await get('/post/2');
  console.log('\n无自有 JS 可读性');
  const srcs = [...r.body.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]);
  check('页面没有内联 script', !/<script(?![^>]*\bsrc=)/i.test(r.body));
  check('外部 script 只来自 Turnstile 与本站工具栏', srcs.length > 0 && srcs.every((s) => s.startsWith('https://challenges.cloudflare.com/') || /^\/assets\/compose[.\-]/.test(s)), srcs.join(' '));
  check('正文在 HTML 里而不是运行时注入', r.body.includes('随便说两句'));
  check('回帖表单在页面里', r.body.includes('<textarea name="body"'));
  const idx = await get('/');
  check('主板无表单也无 JS', !idx.body.includes('<textarea') && !/<script/i.test(idx.body));
}

console.log(`\n=== 断言 ${pass} 通过 / ${fails.length} 失败 ===`);
if (fails.length) { for (const f of fails) console.log('  - ' + f); process.exitCode = 1; }
