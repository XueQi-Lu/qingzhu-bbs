// B4.1 安全专项：环境门禁、Cookie、IP 来源、同源检查，再加几条只读 HTTP 回归。
// 跑法：npm run dev（本地 .dev.vars 已建）+ npm run check:security
// 生产门禁用纯函数验证，不伪造生产实例；HTTP 部分只打本地实例。
import { adminEnabled, deletesEnabled, reportsEnabled, runtimeMode, secureCookies, writesEnabled } from '../src/config.ts';
import {
  adminCookie,
  adminCookieClear,
  clientIp,
  readCookie,
  sameOrigin,
  visitorCookie,
} from '../src/security.ts';

const BASE = process.env.BBS_BASE ?? 'http://127.0.0.1:8787';
let pass = 0;
const fails = [];
function check(name, ok, detail = '') {
  if (ok) {
    pass += 1;
    console.log(`  ok   ${name}`);
  } else {
    fails.push(`${name}${detail ? ' — ' + detail : ''}`);
    console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`);
  }
}

const LOCAL_SALT = 'local-dev-only-insecure-salt';
const LOCAL_ADMIN = 'local-only-admin-key-not-a-real-secret';
const TEST_SITE = '1x00000000000000000000AA';
const TEST_SECRET = '1x0000000000000000000000000000000AA';

const local = (over = {}) => ({
  BBS_ENV: 'local',
  AUTH_SALT: LOCAL_SALT,
  ADMIN_KEY: LOCAL_ADMIN,
  TURNSTILE_SITEKEY: TEST_SITE,
  TURNSTILE_SECRET: TEST_SECRET,
  ...over,
});

// 只用来验门禁格式的合成值，不是任何环境里的真实密钥。
const PROD_SALT = 'S'.repeat(32);
const PROD_ADMIN = 'A'.repeat(24);
const PROD_SITE = '0x' + 'K'.repeat(22);
const PROD_SECRET = '0x' + 'Q'.repeat(33);
const production = (over = {}) => ({
  BBS_ENV: 'production',
  AUTH_SALT: PROD_SALT,
  ADMIN_KEY: PROD_ADMIN,
  TURNSTILE_SITEKEY: PROD_SITE,
  TURNSTILE_SECRET: PROD_SECRET,
  ...over,
});

const allClosed = (env) =>
  !writesEnabled(env).open && !adminEnabled(env).open && !reportsEnabled(env).open && !deletesEnabled(env).open;

console.log('\nBBS_ENV 与门禁');
check('BBS_ENV 缺失 → invalid', runtimeMode({}) === 'invalid');
check('BBS_ENV 缺失 → 发帖/举报/删帖/审核台全关', allClosed({}));
check('BBS_ENV 拼错 → invalid', runtimeMode(local({ BBS_ENV: 'prod' })) === 'invalid');
check('BBS_ENV 大小写不对 → invalid', runtimeMode(local({ BBS_ENV: 'Production' })) === 'invalid');
check('本地完整配置 → 全开', runtimeMode(local()) === 'local' && writesEnabled(local()).open && adminEnabled(local()).open && reportsEnabled(local()).open && deletesEnabled(local()).open);
check('本地占位盐 → 发帖/审核台关', !writesEnabled(local({ AUTH_SALT: 'PLACEHOLDER-SALT' })).open && !adminEnabled(local({ AUTH_SALT: 'PLACEHOLDER-SALT' })).open);
check('本地占位 Turnstile → 发帖关', !writesEnabled(local({ TURNSTILE_SITEKEY: 'PLACEHOLDER-SITEKEY' })).open);

console.log('\n生产门禁');
check('生产完整配置 → 全开', runtimeMode(production()) === 'production' && writesEnabled(production()).open && adminEnabled(production()).open && reportsEnabled(production()).open && deletesEnabled(production()).open);
check('生产缺 AUTH_SALT → 发帖/审核台关', !writesEnabled(production({ AUTH_SALT: '' })).open && !adminEnabled(production({ AUTH_SALT: '' })).open);
check('生产缺 ADMIN_KEY → 审核台关、发帖仍开', !adminEnabled(production({ ADMIN_KEY: '' })).open && writesEnabled(production({ ADMIN_KEY: '' })).open);
check('生产缺 Turnstile → 发帖关、审核台仍开', !writesEnabled(production({ TURNSTILE_SITEKEY: '' })).open && !writesEnabled(production({ TURNSTILE_SECRET: '' })).open && adminEnabled(production({ TURNSTILE_SITEKEY: '', TURNSTILE_SECRET: '' })).open);
check('生产误用本地盐 → 发帖关', !writesEnabled(production({ AUTH_SALT: LOCAL_SALT })).open);
check('生产误用本地管理员口令 → 审核台关', !adminEnabled(production({ ADMIN_KEY: LOCAL_ADMIN })).open);
check('生产误用 Turnstile 测试 Site Key → 发帖关', !writesEnabled(production({ TURNSTILE_SITEKEY: TEST_SITE })).open);
check('生产误用 Turnstile 测试 Secret → 发帖关', !writesEnabled(production({ TURNSTILE_SECRET: TEST_SECRET })).open);
check('生产 ADMIN_KEY 与 AUTH_SALT 相同 → 审核台关', !adminEnabled(production({ ADMIN_KEY: PROD_SALT })).open);
check('生产盐太短 → 发帖关', !writesEnabled(production({ AUTH_SALT: 'short-salt' })).open);
check('生产管理员口令太短 → 审核台关', !adminEnabled(production({ ADMIN_KEY: 'short-admin' })).open);
check('生产密钥含空白/控制字符 → 关', !writesEnabled(production({ AUTH_SALT: 'S'.repeat(31) + ' ' })).open && !adminEnabled(production({ ADMIN_KEY: 'A'.repeat(23) + '\t' })).open);
const leakEnv = production({ AUTH_SALT: LOCAL_SALT, ADMIN_KEY: LOCAL_ADMIN, TURNSTILE_SITEKEY: TEST_SITE, TURNSTILE_SECRET: TEST_SECRET });
const reasons = [writesEnabled(leakEnv).reason, adminEnabled(leakEnv).reason].join(' ');
check('失败原因只写标签，不回显密钥原文', !reasons.includes(LOCAL_SALT) && !reasons.includes(LOCAL_ADMIN) && !reasons.includes(TEST_SITE));

console.log('\nCookie 与 Secure');
const http = new Request('http://bbs.test/');
const https = new Request('https://bbs.test/');
check('生产 http 也强制 Secure', secureCookies(production(), http) === true);
check('本地 http 不加 Secure（否则浏览器不存）', secureCookies(local(), http) === false);
check('本地 https 自动加 Secure', secureCookies(local(), https) === true);
const ac = adminCookie('123.abc', true, 28800);
check('管理员 cookie：Path=/admin', /Path=\/admin/i.test(ac));
check('管理员 cookie：HttpOnly + SameSite=Strict', /HttpOnly/i.test(ac) && /SameSite=Strict/i.test(ac));
check('管理员 cookie：Secure + 8 小时', /Secure/i.test(ac) && /Max-Age=28800/i.test(ac));
const acLocal = adminCookie('123.abc', false, 28800);
check('本地管理员 cookie 不带 Secure、其余属性仍在', !/Secure/i.test(acLocal) && /Path=\/admin/i.test(acLocal) && /HttpOnly/i.test(acLocal));
const clear = adminCookieClear(true);
check('退出 cookie 立即过期且带 Secure', /Max-Age=0/i.test(clear) && /Secure/i.test(clear));
const vc = visitorCookie('abc.def', true);
check('访客 cookie：Path=/ + SameSite=Lax + HttpOnly + Secure', /Path=\/;/i.test(vc) && /SameSite=Lax/i.test(vc) && /HttpOnly/i.test(vc) && /Secure/i.test(vc));

console.log('\n客户端 IP');
const both = new Request('http://bbs.test/', { headers: { 'CF-Connecting-IP': '198.51.100.9', 'X-Forwarded-For': '203.0.113.1' } });
const xffOnly = new Request('http://bbs.test/', { headers: { 'X-Forwarded-For': '203.0.113.1' } });
check('生产优先 CF-Connecting-IP', clientIp(both, true) === '198.51.100.9');
check('生产无 CF 头时忽略伪造 XFF', clientIp(xffOnly, true) === 'unknown');
check('本地允许 XFF 兜底（只取第一跳）', clientIp(xffOnly, false) === '203.0.113.1');

console.log('\nCookie 解析');
check('合法百分号编码正常解码', readCookie('bbs_vid=%E4%BD%A0', 'bbs_vid') === '你');
check('畸形百分号编码返回 null，不抛异常', readCookie('bbs_vid=%E0%A4%A', 'bbs_vid') === null);
check('别的畸形 cookie 不影响目标 cookie', readCookie('x=%E0%A4%A; bbs_vid=ok', 'bbs_vid') === 'ok');

console.log('\n同源检查');
const req = (headers) => new Request('http://bbs.test/admin', { method: 'POST', headers });
check('没有 Origin/Referer：放行（命令行/老浏览器）', sameOrigin(req({})));
check('同 host Origin：放行', sameOrigin(req({ Origin: 'http://bbs.test' })));
check('别的 host Origin：拒绝', !sameOrigin(req({ Origin: 'https://evil.test' })));
check('Origin: null：拒绝而不是 500', !sameOrigin(req({ Origin: 'null' })));
check('畸形 Origin：拒绝而不是 500', !sameOrigin(req({ Origin: 'http://[' })));
check('畸形 Referer：拒绝而不是 500', !sameOrigin(req({ Referer: 'not a url' })));
check('别的 host Referer：拒绝', !sameOrigin(req({ Referer: 'https://evil.test/x' })));

// ---------------------------------------------------------------- HTTP
async function get(path, headers = {}) {
  const res = await fetch(BASE + path, { redirect: 'manual', headers });
  return { status: res.status, body: await res.text() };
}
async function post(path, headers = {}, body = 'key=wrong') {
  const res = await fetch(BASE + path, { method: 'POST', redirect: 'manual', headers, body });
  return { status: res.status, body: await res.text() };
}

console.log(`\n本地实例 ${BASE}`);
const homeBadCookie = await get('/', { Cookie: 'bbs_vid=%E0%A4%A' });
check('畸形访客 cookie：主页仍 200（不是 500）', homeBadCookie.status === 200, String(homeBadCookie.status));
const postBadCookie = await get('/post/2', { Cookie: 'bbs_vid=%E0%A4%A' });
check('畸形访客 cookie：帖子页仍 200 且正文在', postBadCookie.status === 200 && postBadCookie.body.includes('沙发'), String(postBadCookie.status));
const adminBadCookie = await get('/admin', { Cookie: 'bbs_admin=%E0%A4%A' });
check('畸形管理员 cookie：401 而不是 500', adminBadCookie.status === 401, String(adminBadCookie.status));
const nullOrigin = await post('/admin/login', { 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': '203.0.113.241', Origin: 'null' });
check('登录带 Origin: null：403 而不是 500', nullOrigin.status === 403, String(nullOrigin.status));
const badOrigin = await post('/admin/login', { 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': '203.0.113.242', Origin: 'http://[' });
check('登录带畸形 Origin：403 而不是 500', badOrigin.status === 403, String(badOrigin.status));
const badReferer = await post('/admin/login', { 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': '203.0.113.243', Referer: 'not a url' });
check('登录带畸形 Referer：403 而不是 500', badReferer.status === 403, String(badReferer.status));
const board = await get('/b/tea');
check('本地配置完整：板块页 200 且有发帖表单', board.status === 200 && board.body.includes('name="body"'), String(board.status));
const adminAnon = await get('/admin');
check('本地配置完整：审核台 401（开放但未登录）', adminAnon.status === 401, String(adminAnon.status));

console.log('\n入站须知');
const gate = await get('/');
check('首次访问出现入站须知', gate.body.includes('class="notice-gate"') && gate.body.includes('我已阅读并同意'));
check('须知不引入表单或脚本', !gate.body.includes('<form') && !gate.body.includes('<script'));
const acceptedHome = await get('/', { Cookie: 'bbs_notice=v1' });
check('同意后返回页面不再弹', !acceptedHome.body.includes('notice-gate'));
const forced = await get('/?notice=1', { Cookie: 'bbs_notice=v1' });
check('?notice=1 可重新打开', forced.body.includes('notice-gate'));
const acceptRes = await fetch(BASE + '/notice/accept?next=%2Fb%2Ftea', { redirect: 'manual' });
const acceptCookies = acceptRes.headers.getSetCookie?.() ?? [];
check('同意链接 303 回原页', acceptRes.status === 303 && (acceptRes.headers.get('location') ?? '') === '/b/tea', `${acceptRes.status} ${acceptRes.headers.get('location')}`);
check(
  '同意 cookie 30 天 + HttpOnly + SameSite=Lax',
  acceptCookies.some((c) => c.startsWith('bbs_notice=v1') && /Max-Age=2592000/.test(c) && /HttpOnly/.test(c) && /SameSite=Lax/.test(c)),
  acceptCookies.join(' | '),
);
const badNext = await fetch(BASE + '/notice/accept?next=%2F%2Fevil.test', { redirect: 'manual' });
check('next 不允许 // 外跳', badNext.status === 303 && (badNext.headers.get('location') ?? '') === '/', `${badNext.status} ${badNext.headers.get('location')}`);

console.log(`\n=== 安全断言 ${pass} 通过 / ${fails.length} 失败 ===`);
if (fails.length) {
  for (const f of fails) console.log('  - ' + f);
  process.exitCode = 1;
}
