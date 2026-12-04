// B5.3/B5.4 身份与会话专项：角色回填、默认匿名、站长开关、服务端撤销、审计 actor_name。
// 跑法：npm run dev（本地），然后 npm run check:admin-identity。
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = process.env.BBS_BASE ?? 'http://127.0.0.1:8787';
const SALT = process.env.BBS_SALT ?? 'local-dev-only-insecure-salt';
const ADMIN_KEY = process.env.BBS_ADMIN_KEY ?? 'local-only-admin-key-not-a-real-secret';
const WRANGLER = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
const TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';

let pass = 0;
const fails = [];
function check(name, ok, detail = '') {
  if (ok) { pass += 1; console.log(`  ok   ${name}`); }
  else { fails.push(`${name}${detail ? ' — ' + detail : ''}`); console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256Hex = async (str) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str))));
const ipHashOf = async (ip) => sha256Hex(`${SALT}|ip|${new Date().toISOString().slice(0, 10)}|${ip}`);
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const n = (v) => Number(v ?? 0);
const now = () => Math.floor(Date.now() / 1000);
const ipOf = (x) => `198.51.100.${x}`;

function runWrangler(args) {
  return execFileSync(process.execPath, [WRANGLER, ...args], {
    encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
  });
}
function parseD1(out) {
  const start = out.search(/[\[{]/);
  const json = JSON.parse(out.slice(start));
  const first = Array.isArray(json) ? (json[0] ?? {}) : json;
  if (first.error) throw new Error('d1 报错：' + first.error.text);
  return first.results ?? [];
}
function d1(sql) {
  return parseD1(runWrangler(['d1', 'execute', 'bbs', '--local', '--command', sql, '--json']));
}
function d1File(dir, file) {
  return parseD1(runWrangler(['d1', 'execute', 'bbs', '--local', '--persist-to', dir, '--file', file, '--json']));
}
function d1Dir(dir, sql) {
  return parseD1(runWrangler(['d1', 'execute', 'bbs', '--local', '--persist-to', dir, '--command', sql, '--json']));
}

// ---------------------------------------------------------------- 0011 历史回填
console.log('\n0011 历史身份回填');
{
  const dir = mkdtempSync(join(tmpdir(), 'bbs-b51-'));
  try {
    d1File(dir, './migrations/0001_init.sql');
    d1Dir(dir, `INSERT INTO posts (id, board_id, title, body_md, author_name, author_hash, ip_hash, status, created_at)
                VALUES (1, 'tea', 'legacy-owner', 'x', 'Lu Xueqi', NULL, 'x', 'approved', '2026-12-01T00:00:00.000Z'),
                       (2, 'tea', 'legacy-name-only', 'x', 'Lu Xueqi', NULL, 'x', 'approved', '2026-12-01T00:00:00.000Z')`);
    d1Dir(dir, `INSERT INTO replies (id, post_id, body_md, author_name, author_hash, ip_hash, status, created_at)
                VALUES (1, 1, 'owner reply', 'Lu Xueqi', NULL, 'x', 'approved', '2026-12-01T00:00:00.000Z'),
                       (2, 1, 'visitor reply', 'Lu Xueqi', NULL, 'x', 'approved', '2026-12-01T00:00:00.000Z')`);
    d1Dir(dir, `INSERT INTO mod_log (action, target_type, target_id, actor, reason, created_at)
                VALUES ('owner_publish', 'post', 1, 'admin', 'owner', '2026-12-01T00:00:00.000Z'),
                       ('owner_reply', 'reply', 1, 'admin', 'owner', '2026-12-01T00:00:00.000Z')`);
    d1File(dir, './migrations/0011_admin_identity.sql');
    const posts = d1Dir(dir, `SELECT id, author_role, author_name, author_hash FROM posts ORDER BY id`);
    check('owner_publish 帖回填 owner', posts[0].author_role === 'owner' && posts[0].author_hash === 'owner', JSON.stringify(posts[0]));
    check('只有同名、没有日志的帖仍是 visitor', posts[1].author_role === 'visitor' && posts[1].author_hash === null, JSON.stringify(posts[1]));
    const replies = d1Dir(dir, `SELECT id, author_role, author_hash FROM replies ORDER BY id`);
    check('owner_reply 回复回填 owner', replies[0].author_role === 'owner' && replies[0].author_hash === 'owner', JSON.stringify(replies[0]));
    check('没有日志的同名回复仍是 visitor', replies[1].author_role === 'visitor' && replies[1].author_hash === null, JSON.stringify(replies[1]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- HTTP helpers
async function get(path, cookie = '') {
  const res = await fetch(BASE + path, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
  return { status: res.status, body: await res.text(), headers: res.headers, cookies: res.headers.getSetCookie?.() ?? [] };
}
async function post(path, fields, cookie = '', origin = BASE, ip = ipOf(90)) {
  const res = await fetch(BASE + path, {
    method: 'POST', redirect: 'manual',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'CF-Connecting-IP': ip,
      ...(cookie ? { Cookie: cookie } : {}),
      ...(origin ? { Origin: origin } : {}),
    },
    body: new URLSearchParams(fields).toString(),
  });
  const loc = res.headers.get('location') ?? '';
  let done = '';
  let e = '';
  try {
    const u = new URL(loc, BASE);
    done = u.searchParams.get('done') ?? '';
    e = u.searchParams.get('e') ?? '';
  } catch { /* 断言处理 */ }
  return { status: res.status, loc, path: (() => { try { return new URL(loc, BASE).pathname; } catch { return ''; } })(), done, e, body: await res.text(), cookies: res.headers.getSetCookie?.() ?? [] };
}
function cookieValue(cookies, name) {
  for (const c of cookies) if (c.startsWith(name + '=')) return c.split(';')[0];
  return '';
}
async function login(ip) {
  const res = await post('/admin/login', { key: ADMIN_KEY }, '', '', ip);
  return { ...res, admin: cookieValue(res.cookies, 'bbs_admin'), owner: cookieValue(res.cookies, 'bbs_owner') };
}

const P = 8800;
const R = 8820;
const T = {
  adminWrite: 'B53站长发帖',
  ownerPost: 'B53站长公开帖',
  ownerReply: 'B53站长公开回复',
  ownerQuote: 'B53站长引用回复',
  ownerOtherReply: 'B53回复他人主题',
  visitorTamper: 'B53访客伪造字段',
  forgedOwner: 'B53伪造站长',
};
const marks = Object.values(T).map(q).join(',');
const testIps = [90, 91, 92, 93].map(ipOf);
const testHashes = [];
for (const ip of testIps) testHashes.push(q(await ipHashOf(ip)));

d1(`DELETE FROM replies WHERE id BETWEEN ${R} AND ${R + 20} OR body_md IN (${marks})`);
d1(`DELETE FROM posts WHERE id BETWEEN ${P} AND ${P + 20} OR title IN (${marks})`);
d1(`DELETE FROM mod_log WHERE target_id BETWEEN ${P} AND ${P + 20} OR target_id BETWEEN ${R} AND ${R + 20}`);
d1(`DELETE FROM admin_sessions WHERE ip_hash IN (${testHashes.join(',')})`);

// ---------------------------------------------------------------- 登录默认匿名 + 会话落库
console.log('\n登录、默认匿名与服务端会话');
let admin = '';
let owner = '';
{
  const ok = await login(ipOf(90));
  admin = ok.admin;
  owner = ok.owner;
  check('登录 303', ok.status === 303 && ok.path === '/admin', `${ok.status} ${ok.loc}`);
  check('登录不再自动发 bbs_owner', ok.owner === 'bbs_owner=', ok.owner);
  check('bbs_admin 是 session_id.exp.mac', /^bbs_admin=[0-9a-f]{32}\.[0-9]+\.[0-9a-f]{64}$/.test(admin), admin.slice(0, 40));
  const sid = admin.slice('bbs_admin='.length).split('.')[0];
  const row = d1(`SELECT owner_mode, revoked_at, ip_hash, expires_at FROM admin_sessions WHERE session_id = ${q(sid)}`)[0] ?? {};
  check('会话落库且默认 owner_mode=0', Number(row.owner_mode) === 0, JSON.stringify(row));
  check('会话只存 ip_hash（64 位）', typeof row.ip_hash === 'string' && row.ip_hash.length === 64, String(row.ip_hash));
  check('会话有过期时间', !!row.expires_at, String(row.expires_at));
  const pub = await get('/b/tea', admin);
  check('管理员登录后公开页仍是匿名表单', pub.body.includes('action="/submit"') && !pub.body.includes('action="/owner/submit"'));
  const anonPage = await get('/b/tea');
  const anonCache = anonPage.headers.get('cache-control') ?? '';
  check('匿名页仍是 default public/must-revalidate', /public/.test(anonCache) && /must-revalidate/.test(anonCache), anonCache);
  check('匿名页不套 private/no-store', !/private|no-store/i.test(anonCache), anonCache);
  check('匿名页不发送 Vary: Cookie', !/cookie/i.test(anonPage.headers.get('vary') ?? ''), anonPage.headers.get('vary') ?? '');
  const onlyOwner = await get('/admin', owner);
  check('只有 bbs_owner 不能进后台', onlyOwner.status === 401, String(onlyOwner.status));
  const writeOnlyOwner = await get('/admin/write', owner);
  check('只有 bbs_owner 不能进后台发文', writeOnlyOwner.status === 401, String(writeOnlyOwner.status));
}

// ---------------------------------------------------------------- 后台发文：任意开放板块 + 角色
console.log('\n后台发文');
let adminPost = 0;
{
  d1(`DELETE FROM posts WHERE title = ${q(T.adminWrite)}`);
  const res = await post('/admin/write', { board: 'tech', title: T.adminWrite, body: 'B53 后台发文正文。' }, admin, BASE, ipOf(90));
  check('后台发文到武艺 303', res.status === 303, `${res.status} ${res.loc}`);
  const row = d1(`SELECT id, board_id, author_name, author_hash, author_role, status FROM posts WHERE title = ${q(T.adminWrite)} LIMIT 1`)[0] ?? {};
  adminPost = n(row.id);
  check('后台发文落 tech + owner 角色', row.board_id === 'tech' && row.author_role === 'owner' && row.author_hash === 'owner', JSON.stringify(row));
  check('后台发文直接 approved', row.status === 'approved', String(row.status));
  const log = d1(`SELECT actor_name FROM mod_log WHERE action='owner_publish' AND target_type='post' AND target_id=${adminPost}`)[0] ?? {};
  check('owner_publish 日志带 actor_name', log.actor_name === 'Lu Xueqi', String(log.actor_name));
}

// ---------------------------------------------------------------- 开启站长身份 + 公开发帖/回复
console.log('\n站长公开身份开关');
let ownerCookie = '';
let ownerPost = 0;
let visitorPost = 0;
{
  const toggle = await post('/admin/identity', { on: '1' }, admin, BASE, ipOf(90));
  ownerCookie = cookieValue(toggle.cookies, 'bbs_owner');
  check('开启站长身份 303', toggle.status === 303 && toggle.done === 'identity_on', `${toggle.status} ${toggle.done}`);
  check('发出 bbs_owner', /^bbs_owner=[0-9a-f]{32}\.[0-9]+\.[0-9a-f]{64}$/.test(ownerCookie), ownerCookie.slice(0, 40));
  const sid = admin.slice('bbs_admin='.length).split('.')[0];
  check('服务端 owner_mode=1', Number(d1(`SELECT owner_mode FROM admin_sessions WHERE session_id=${q(sid)}`)[0]?.owner_mode) === 1);
  const pub = await get('/b/tea', ownerCookie);
  check('站长 cookie 下公开表单切 owner', pub.body.includes('action="/owner/submit"') && !pub.body.includes('data-turnstile'));
  check('站长公开页 private/no-store', /private/.test(pub.headers.get('cache-control') ?? '') && /no-store/.test(pub.headers.get('cache-control') ?? ''), pub.headers.get('cache-control') ?? '');
  check('站长公开页 Vary: Cookie', /cookie/i.test(pub.headers.get('vary') ?? ''), pub.headers.get('vary') ?? '');

  const res = await post('/owner/submit', {
    intent: 'post', board: 'tea', title: T.ownerPost, body: 'B53 站长正文。',
    author_role: 'visitor', author_hash: 'forged', author_name: '伪造名',
  }, ownerCookie, BASE, ipOf(90));
  check('站长公开发帖 303', res.status === 303, `${res.status} ${res.loc}`);
  const row = d1(`SELECT id, author_name, author_hash, author_role, status FROM posts WHERE title = ${q(T.ownerPost)} LIMIT 1`)[0] ?? {};
  ownerPost = n(row.id);
  check('角色由服务端决定，忽略表单 author_role/name/hash', row.author_role === 'owner' && row.author_name === 'Lu Xueqi' && row.author_hash === 'owner', JSON.stringify(row));
  check('站长帖直接 approved', row.status === 'approved', String(row.status));

  const rr = await post('/owner/submit', {
    intent: 'reply', post: String(ownerPost), body: T.ownerReply,
    author_role: 'visitor', author_hash: 'forged', author_name: '伪造名',
  }, ownerCookie, BASE, ipOf(90));
  check('站长公开回复 303', rr.status === 303, `${rr.status} ${rr.loc}`);
  const reply = d1(`SELECT id, author_name, author_hash, author_role, status FROM replies WHERE post_id=${ownerPost} ORDER BY id DESC LIMIT 1`)[0] ?? {};
  const replyId = n(reply.id);
  check('站长回复同样固定 owner', reply.author_role === 'owner' && reply.author_name === 'Lu Xueqi' && reply.author_hash === 'owner', JSON.stringify(reply));
  check('站长回复 approved', reply.status === 'approved', String(reply.status));

  const quote = await post('/owner/submit', { intent: 'reply', post: String(ownerPost), parent: String(replyId), body: T.ownerQuote }, ownerCookie, BASE, ipOf(90));
  check('站长引用回复 303', quote.status === 303, String(quote.status));
  const page = await get(`/post/${ownerPost}`);
  check('帖子页显示站长徽标', page.body.includes('role-owner">站长') && page.body.includes('role-owner'));
  check('回复与引用都带站长徽标', (page.body.match(/role-owner/g) ?? []).length >= 4, String((page.body.match(/role-owner/g) ?? []).length));
  check('引用块保留父楼作者', page.body.includes('reply-quote') && page.body.includes('Lu Xueqi'));
}

// ---------------------------------------------------------------- 访客伪造身份
console.log('\n访客不能伪造站长');
{
  const countBefore = d1(`SELECT COUNT(*) AS n FROM posts`)[0]?.n ?? 0;
  const denied = await post('/owner/submit', {
    intent: 'post', board: 'tea', title: T.forgedOwner, body: 'B53 伪造站长正文。',
    author_role: 'owner', author_hash: 'owner', author_name: 'Lu Xueqi',
  }, '', BASE, ipOf(91));
  check('没有 bbs_owner 的 /owner/submit 401', denied.status === 401, String(denied.status));
  check('伪造请求没有落库', n(d1(`SELECT COUNT(*) AS n FROM posts`)[0]?.n) === n(countBefore), String(d1(`SELECT COUNT(*) AS n FROM posts`)[0]?.n));

  const visitor = await post('/submit', {
    intent: 'post', board: 'tea', title: T.visitorTamper, body: 'B53 访客正文。',
    author_role: 'owner', author_hash: 'owner', author_name: 'Lu Xueqi',
    _t: String(now() - 60), 'cf-turnstile-response': TOKEN,
  }, '', BASE, ipOf(92));
  check('访客提交 303', visitor.status === 303, `${visitor.status} ${visitor.loc}`);
  const visitorCookie = cookieValue(visitor.cookies, 'bbs_vid');
  check('访客提交下发有效 bbs_vid', /^bbs_vid=[0-9a-f]{32}\.[0-9a-f]{64}$/.test(visitorCookie), visitorCookie.slice(0, 40));
  const row = d1(`SELECT id, author_name, author_hash, author_role FROM posts WHERE title=${q(T.visitorTamper)} LIMIT 1`)[0] ?? {};
  visitorPost = n(row.id);
  check('访客字段被忽略，角色仍 visitor', row.author_role === 'visitor', String(row.author_role));
  check('访客名字仍是系统别名', row.author_name !== 'Lu Xueqi' && row.author_hash !== 'owner', `${row.author_name}/${row.author_hash}`);
  const authorPage = await get(`/post/${visitorPost}`, visitorCookie);
  const authorCache = authorPage.headers.get('cache-control') ?? '';
  check('访客作者页 private/no-store', /private/.test(authorCache) && /no-store/.test(authorCache), authorCache);
  check('访客作者页 Vary: Cookie', /cookie/i.test(authorPage.headers.get('vary') ?? ''), authorPage.headers.get('vary') ?? '');
  check('访客作者页显示自己的编辑链接', authorPage.body.includes(`/edit?kind=post&amp;id=${visitorPost}`), '');

  // 站长可以回复其他访客的主题，仍固定 owner。
  const other = await post('/owner/submit', { intent: 'reply', post: String(visitorPost), body: T.ownerOtherReply }, ownerCookie, BASE, ipOf(90));
  check('站长回复他人主题 303', other.status === 303, `${other.status} ${other.loc}`);
  const otherReply = d1(`SELECT author_name, author_hash, author_role FROM replies WHERE post_id=${visitorPost} ORDER BY id DESC LIMIT 1`)[0] ?? {};
  check('回复他人主题仍固定 owner', otherReply.author_name === 'Lu Xueqi' && otherReply.author_hash === 'owner' && otherReply.author_role === 'owner', JSON.stringify(otherReply));
}

// ---------------------------------------------------------------- 关闭身份 + 会话撤销 + 过期
console.log('\n关闭身份、退出撤销与过期');
{
  const off = await post('/admin/identity', { on: '0' }, admin, BASE, ipOf(90));
  check('关闭站长身份 303', off.status === 303 && off.done === 'identity_off', `${off.status} ${off.done}`);
  const pub = await get('/b/tea', ownerCookie);
  check('关闭后旧 bbs_owner 立即回到匿名表单', pub.body.includes('action="/submit"') && !pub.body.includes('action="/owner/submit"'));
  const denied = await post('/owner/submit', { intent: 'post', board: 'tea', title: 'B53关闭后', body: 'x' }, ownerCookie, BASE, ipOf(90));
  check('关闭后旧 bbs_owner 发帖 401', denied.status === 401, String(denied.status));
  check('关闭不影响后台权限', (await get('/admin', admin)).status === 200);
  const cross = await post('/admin/identity', { on: '1' }, admin, 'https://evil.example', ipOf(90));
  check('跨源开关身份 403', cross.status === 403, String(cross.status));

  // 再开启一次，退出时连公开身份一起撤销。
  const on = await post('/admin/identity', { on: '1' }, admin, BASE, ipOf(90));
  const ownerForLogout = cookieValue(on.cookies, 'bbs_owner');
  const out = await post('/admin/logout', {}, admin, BASE, ipOf(90));
  check('退出 303', out.status === 303 && out.path === '/', `${out.status} ${out.path}`);
  check('退出后旧 bbs_admin 立即失效', (await get('/admin', admin)).status === 401);
  check('退出后旧 bbs_owner 立即失效', (await get('/b/tea', ownerForLogout)).body.includes('action="/submit"'));
  const sid = admin.slice('bbs_admin='.length).split('.')[0];
  check('会话行有 revoked_at', !!d1(`SELECT revoked_at FROM admin_sessions WHERE session_id=${q(sid)}`)[0]?.revoked_at);

  const ok2 = await login(ipOf(90));
  const sid2 = ok2.admin.slice('bbs_admin='.length).split('.')[0];
  d1(`UPDATE admin_sessions SET expires_at='2026-01-01T00:00:00.000Z' WHERE session_id=${q(sid2)}`);
  check('服务端过期会话 401', (await get('/admin', ok2.admin)).status === 401, '');
}

// ---------------------------------------------------------------- 审计与日志页
console.log('\n审计 actor_name 与管理日志');
{
  const ownerLog = d1(`SELECT actor_name FROM mod_log WHERE action='owner_publish' AND target_id=${ownerPost}`)[0] ?? {};
  check('owner_publish 记录 Lu Xueqi', ownerLog.actor_name === 'Lu Xueqi', String(ownerLog.actor_name));
  const idLogs = d1(`SELECT action, actor_name FROM mod_log WHERE action IN ('identity_enable','identity_disable') ORDER BY id DESC LIMIT 2`);
  check('身份开关有审计', idLogs.length === 2 && idLogs.every((r) => r.actor_name === 'Lu Xueqi'), JSON.stringify(idLogs));
  const loginLog = d1(`SELECT actor_name FROM mod_log WHERE action='login' ORDER BY id DESC LIMIT 1`)[0] ?? {};
  check('登录审计带 actor_name', loginLog.actor_name === 'Lu Xueqi', String(loginLog.actor_name));
  const ok3 = await login(ipOf(93));
  const adminPage = await get('/admin', ok3.admin);
  check('管理导航含内容/公告/发帖/日志', adminPage.body.includes('href="/admin/content"') && adminPage.body.includes('href="/admin/notice"') && adminPage.body.includes('href="/admin/write"') && adminPage.body.includes('href="/admin/log"'), '');
  check('导航不再重复身份模式/写文章入口', !adminPage.body.includes('/admin#identity') && (adminPage.body.match(/href="\/admin\/write"/g) ?? []).length === 1, '');
  const logPage = await get('/admin/log', ok3.admin);
  check('管理日志页 200', logPage.status === 200, String(logPage.status));
  check('日志页识别管理员名字', logPage.body.includes('Lu Xueqi'));
  check('日志页 no-store', (logPage.headers.get('cache-control') ?? '') === 'no-store');
  check('后台页面仍零自有 JS', !adminPage.body.includes('<script') && !logPage.body.includes('<script'));
  await post('/admin/logout', {}, ok3.admin, BASE, ipOf(93));
}

// ---------------------------------------------------------------- 清场
d1(`DELETE FROM replies WHERE id BETWEEN ${R} AND ${R + 20} OR body_md IN (${marks})`);
d1(`DELETE FROM posts WHERE id BETWEEN ${P} AND ${P + 20} OR title IN (${marks})`);
d1(`DELETE FROM mod_log WHERE target_id BETWEEN ${P} AND ${P + 20} OR target_id BETWEEN ${R} AND ${R + 20}`);
d1(`DELETE FROM admin_sessions WHERE ip_hash IN (${testHashes.join(',')})`);

console.log(`\n=== 断言 ${pass} 通过 / ${fails.length} 失败 ===`);
if (fails.length) { for (const f of fails) console.log('  - ' + f); process.exitCode = 1; }
