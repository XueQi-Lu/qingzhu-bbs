// 注入面断言：HTML、XML（RSS/sitemap）、响应头三条输出路径。
// 跑法：
//   npm run dev
//   npm run db:fixture:local && npm run db:fixture:injection
//   npm run check:injection
// 探针数据在 scripts/fixtures-injection.sql，故意全部 approved。
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const BASE = process.env.BBS_BASE ?? 'http://127.0.0.1:8787';
const TMP = 'D:/tmp';
let pass = 0;
const fails = [];

function check(name, ok, detail = '') {
  if (ok) { pass += 1; console.log(`  ok   ${name}`); }
  else { fails.push(`${name}${detail ? ' — ' + detail : ''}`); console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}

const preview = (s, n = 80) => JSON.stringify(s.length > n ? s.slice(0, n) + '…' : s);
const C0 = /[\x00-\x08\x0B\x0C\x0E-\x1F]/g;

async function get(path) {
  const res = await fetch(BASE + path);
  return { status: res.status, headers: res.headers, body: await res.text() };
}

/** M-B2 起，页面里唯一允许的 script 是 Turnstile 的 api.js；其余（内联、第三方、探针注入）都算失败。 */
function foreignScripts(body) {
  const inline = [...body.matchAll(/<script(?![^>]*\bsrc=)/gi)].map(() => '[inline]');
  const external = [...body.matchAll(/<script[^>]*\bsrc="([^"]+)"/gi)]
    .map((m) => m[1])
    .filter((s) => !/^https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/.test(s ?? '') && !/^\/assets\/compose\.js(\?|$)/.test(s ?? ''));
  return [...inline, ...external];
}

// ---------------------------------------------------------------- HTML
const thread = await get('/post/5');
console.log('\nGET /post/5（标签 / 实体 / 协议 / 引号探针）');
check('状态 200', thread.status === 200, String(thread.status));
check('除了 Turnstile 与本站工具栏没有 script', foreignScripts(thread.body).length === 0, preview(foreignScripts(thread.body).join(' ')));
check('没有 onerror 落进标签属性', !/<[a-z]+[^>]*\sonerror=/i.test(thread.body), preview(thread.body.match(/<[^>]{0,80}onerror[^>]{0,40}>/i)?.[0] ?? ''));
check('没有 javascript: href', !/href="javascript:/i.test(thread.body));
check('折叠渲染成原生 details', thread.body.includes('class="md-fold"'));
check(
  '折叠里的原始 HTML 被转义、没变成元素',
  thread.body.includes('&lt;img src=x onerror=alert(9)&gt;') && !thread.body.includes('<img src=x onerror=alert(9)>'),
);
check('没有 data: href', !/href="data:/i.test(thread.body));
check('HTML 实体没绕过协议白名单', !/href="[^"]*avascript:/i.test(thread.body), preview(thread.body.match(/href="[^"]{0,60}/gi)?.find((h) => /ascript/i.test(h)) ?? ''));
check('URL 里的引号没能顶出属性', !thread.body.includes('"><script>'));
check('原始 <?php 没出现在输出里', !thread.body.includes('<?php'));
check('C0 控制字符不落在 HTML 里', !C0.test(thread.body), preview([...new Set((thread.body.match(C0) ?? []).map((c) => c.charCodeAt(0)))]));
check('正文里的 https 链接带 nofollow', thread.body.includes('rel="nofollow ugc noopener"'));

const replyLinks = thread.body.slice(thread.body.indexOf('<ol class="replies">'));
check('前两条链接保留', replyLinks.includes('href="https://ok.example/1"') && replyLinks.includes('href="http://ok.example/2"'));
check('第 3、4 条降级成文字', !replyLinks.includes('href="https://three.example/3"') && replyLinks.includes('三') && !replyLinks.includes('href="https://four.example/4"'));

const board = await get('/b/tea');
console.log('\nGET /post/6（正文里的 ESC 与 NUL）');
const ctrl = await get('/post/6');
check('状态 200', ctrl.status === 200, String(ctrl.status));
check('正文路径也没有 C0', !C0.test(ctrl.body), preview([...new Set((ctrl.body.match(C0) ?? []).map((c) => c.charCodeAt(0)))]));

console.log('\nGET /b/tea 与 /（标题进列表页）');
check('列表页 200', board.status === 200, String(board.status));
check('标题里的 </title> 没顶出 head', !/<\/title>[\s\S]{0,40}<script/i.test(board.body));
check('列表页没有 C0 控制字符', !C0.test(board.body), preview([...new Set((board.body.match(C0) ?? []).map((c) => c.charCodeAt(0)))]));
const index = await get('/');
check('主板页没有 C0 控制字符', !C0.test(index.body));
const logPage = await get('/log/' + encodeURIComponent('../weird]]>&'));
console.log('\nGET /log/<怪 slug>（路由白名单）');
check('怪 slug 被正则挡在门外', logPage.status === 404 || logPage.status === 400, String(logPage.status));

// ---------------------------------------------------------------- 响应头
console.log('\n响应头注入');
for (const path of ['/post/7', '/post/6', '/b/tea']) {
  const r = await get(path);
  const pairs = [...r.headers.entries()];
  const dirty = pairs.filter(([, v]) => /[\r\n]/.test(v));
  check(`${path} 头值里没有 CR/LF`, dirty.length === 0, preview(dirty.map(([k]) => k).join(',')));
  check(`${path} 没有多出来的 Set-Cookie`, !pairs.some(([k]) => k === 'set-cookie'));
  check(`${path} 头数量正常（${pairs.length} 条）`, pairs.length <= 12);
}

// ---------------------------------------------------------------- XML
function strictParse(file) {
  // 必须用 XmlDocument.Load：它按 XML 声明里的 encoding 自己解码。
  // 先前写成 `[xml](Get-Content -Raw …)`，Windows PowerShell 5.1 默认按 cp936 读文件，
  // 中文字节把后面的 `<` 吞掉，好好的 RSS 被判成「开始标记 title 与结束标记 item 不匹配」——假警报。
  const script =
    "$ErrorActionPreference='Stop'; $x = New-Object System.Xml.XmlDocument; " +
    `try { $x.Load('${TMP}/${file}'); 'ok ' + $x.DocumentElement.Name } catch { 'ERR ' + $_.Exception.Message }`;
  const raw = execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'buffer' });
  // PowerShell 往 stdout 写的是 cp936，不解码就看不到它报的中文原因。
  return new TextDecoder('gbk').decode(raw).trim();
}

async function validateXml(path, file) {
  const r = await get(path);
  console.log(`\nGET ${path}`);
  check('状态 200', r.status === 200, String(r.status));
  writeFileSync(`${TMP}/${file}`, r.body, 'utf8');
  const illegal = r.body.match(C0) ?? [];
  check('无 XML 1.0 非法控制字符', illegal.length === 0, [...new Set(illegal.map((c) => c.charCodeAt(0).toString(16)))].join(' '));
  const cdata = r.body.indexOf(']]>');
  check('无裸露的 ]]> 序列', cdata === -1, cdata >= 0 ? preview(r.body.slice(Math.max(0, cdata - 40), cdata + 10)) : '');
  check('裸 & 都成实体', !/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;)/.test(r.body), preview((r.body.match(/&[^;\s]{0,10}/g) ?? []).filter((x) => !/^&(amp|lt|gt|quot|apos|#\d)/.test(x)).slice(0, 3)));
  const parsed = strictParse(file);
  check(`严格解析通过（${file}）`, parsed.startsWith('ok'), parsed.slice(0, 160));
  return r.body;
}

const rss = await validateXml('/rss.xml', 'bbs-rss.xml');
check('RSS 标题里的尖括号变成实体', rss.includes('&lt;script&gt;') && !rss.includes('<script>'));
check('RSS 条目数够（含探针帖）', (rss.match(/<item>/g) ?? []).length >= 7, String((rss.match(/<item>/g) ?? []).length));
const map = await validateXml('/sitemap.xml', 'bbs-sitemap.xml');
check('sitemap 里怪 slug 被编码', map.includes('%3C') || map.includes('&lt;') || !map.includes('../'), preview(map.match(/<loc>[^<]*weird[^<]*<\/loc>/)?.[0] ?? ''));

console.log(`\n=== 注入断言 ${pass} 通过 / ${fails.length} 失败 ===`);
if (fails.length) { for (const f of fails) console.log('  - ' + f); process.exitCode = 1; }
