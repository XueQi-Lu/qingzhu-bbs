// M-B2 的两条「关掉写入」路径，用另一台 dev 实例跑，免得动主实例的配置。
// 一次只跑一台：多台 dev 实例共用 `.wrangler/state` 会把 workerd 跑崩（本地实测连刷
// "Workers runtime crashed"，请求全超时），所以要么先停主实例，要么给负例单独一份 --persist-to。
//   npx wrangler pages dev --persist-to .wrangler/state --port 8791 -b TURNSTILE_SECRET=2x0000000000000000000000000000000AA   # 官方 always-fail 测试密钥
//   MODE=turnstile BBS_BASE=http://127.0.0.1:8791 node scripts/check-write-negative.mjs
//
//   npx wrangler pages dev --persist-to .wrangler/state --port 8792 -b TURNSTILE_SITEKEY=PLACEHOLDER-SITEKEY              # 配置没给全
//   MODE=gate BBS_BASE=http://127.0.0.1:8792 node scripts/check-write-negative.mjs
//
// 为什么要单独跑：主实例用的是官方 always-pass 密钥，实测它对任意非空 token 都返回 success，
// 拒绝分支（success:false / 域名不符 / 站点未配置）在这台机器上永远走不到，只能换密钥证。
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BASE = process.env.BBS_BASE ?? 'http://127.0.0.1:8788';
const MODE = process.env.MODE ?? 'turnstile';
const SALT = process.env.BBS_SALT ?? 'local-dev-only-insecure-salt';
const WRANGLER = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));

let pass = 0;
const fails = [];
function check(name, ok, detail = '') {
  if (ok) { pass += 1; console.log(`  ok   ${name}`); }
  else { fails.push(`${name}${detail ? ' — ' + detail : ''}`); console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}

const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const DAY = new Date().toISOString().slice(0, 10);
const IP = '203.0.113.200';
const ipHash = await sha256Hex(`${SALT}|ip|${DAY}|${IP}`);
async function sha256Hex(s) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));
}
function d1(sql) {
  const out = execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', 'bbs-local', '--local', '--command', sql, '--json'], {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
  return (JSON.parse(out.slice(out.indexOf('[')))[0] ?? {}).results ?? [];
}
async function post(fields) {
  const res = await fetch(BASE + '/submit', {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': IP },
    body: new URLSearchParams(fields).toString(),
  });
  const loc = res.headers.get('location') ?? '';
  let code = '';
  try {
    code = new URL(loc, BASE).searchParams.get('e') ?? '';
  } catch {
    /* 没有 Location 就是错误码为空 */
  }
  return { status: res.status, loc, code, body: await res.text().catch(() => '') };
}
async function get(path) {
  const res = await fetch(BASE + path);
  return { status: res.status, body: await res.text() };
}

console.log(`\n实例 ${BASE} · 模式 ${MODE}`);
const rows = () => d1(`SELECT (SELECT COUNT(*) FROM posts WHERE ip_hash = '${ipHash}') + (SELECT COUNT(*) FROM replies WHERE ip_hash = '${ipHash}') AS n`)[0]?.n ?? -1;
const before = Number(rows());

if (MODE === 'turnstile') {
  const bad = await post({
    intent: 'post',
    board: 'tea',
    title: '负例：验证密钥判负',
    body: 'always-fail 测试密钥下这条不该进库。',
    _t: String(Math.floor(Date.now() / 1000) - 60),
    'cf-turnstile-response': 'XXXX.DUMMY.TOKEN.XXXX',
  });
  console.log('\n表单本身完全合法，只欠人机验证');
  check('303 回板块页', bad.status === 303, String(bad.status));
  check('错误码是 turnstile', bad.code === 'turnstile', `${bad.code} @ ${bad.loc}`);
  check('一条都没落库', Number(rows()) === before, `${before} → ${rows()}`);

  const reply = await post({
    intent: 'reply',
    board: 'tea',
    post: '2',
    body: 'always-fail 密钥下的回复。',
    _t: String(Math.floor(Date.now() / 1000) - 60),
    'cf-turnstile-response': 'whatever-non-empty',
  });
  check('回帖同样被挡', reply.code === 'turnstile', reply.code);
  check('回帖也没落库', Number(rows()) === before, `${before} → ${rows()}`);

  const page = await get('/b/tea');
  console.log('\n读侧不受影响');
  check('板块页照常 200', page.status === 200, String(page.status));
  check('表单照样渲染（是验证判负，不是入口关闭）', page.body.includes('<textarea name="body"'));
  check('提示文案指向人机验证', (await get('/b/tea?e=turnstile')).body.includes('人机验证没通过'));
} else if (MODE === 'gate') {
  const r = await post({
    intent: 'post',
    board: 'tea',
    title: '负例：站点密钥是占位值',
    body: '配置不全时一律 503。',
    _t: String(Math.floor(Date.now() / 1000) - 60),
    'cf-turnstile-response': 'XXXX.DUMMY.TOKEN.XXXX',
  });
  console.log('\n写入入口未配置（Turnstile 仍是占位值）');
  check('POST /submit 503', r.status === 503, String(r.status));
  check('不把配置细节吐给访客', !/PLACEHOLDER|AUTH_SALT|Turnstile/i.test(r.body), (r.body.match(/503[\s\S]{0,60}/) ?? [''])[0]);
  check('一条都没落库', Number(rows()) === before, `${before} → ${rows()}`);
  const page = await get('/b/tea');
  check('板块页 200', page.status === 200, String(page.status));
  check('页面上没有表单', !page.body.includes('<textarea name="body"'));
  check('页面写明入口未开放', page.body.includes('发言入口暂未开放'));
  const thread = await get('/post/2');
  check('帖子页同样无表单且可读', !thread.body.includes('<textarea name="body"') && thread.body.includes('沙发'));
} else {
  console.log('MODE 只认 turnstile / gate');
  process.exitCode = 2;
}

console.log(`\n=== 断言 ${pass} 通过 / ${fails.length} 失败 ===`);
if (fails.length) { for (const f of fails) console.log('  - ' + f); process.exitCode = 1; }
