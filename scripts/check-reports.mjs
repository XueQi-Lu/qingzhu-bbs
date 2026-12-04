// M-B3.5 举报入口 / 作者删帖 / 页脚免责的断言。跑法（顺序不能反）：
//   npm run dev
//   npm run db:reset:local && npm run db:fixture:local && npm run db:fixture:write
//   npm run check:reports          # 放在 check:admin 之后：本套件会自己播种并登录审核台
// 说明：
//   · 举报一律走真实 /report 提交；删帖走真实 /delete，作者身份用独立重算的签名 cookie。
//     不直接 INSERT reports 来证明「提交路径」，只有每日上限的计数器用 SQL 预置。
//   · IP 用 192.0.2.x（TEST-NET-1），和 203.0.113.x（写入）、198.51.100.x（审核）错开。
//   · 播种 id 8200+，避开只读/注入（1~8）、写入（7000+）、审核（8100+）的号段。
//   · 排序断言故意「先旧后新」地用两条 created_at 明确的举报，再按页面里出现的顺序比。
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BASE = process.env.BBS_BASE ?? 'http://127.0.0.1:8787';
const SALT = process.env.BBS_SALT ?? 'local-dev-only-insecure-salt';
const ADMIN_KEY = process.env.BBS_ADMIN_KEY ?? 'local-only-admin-key-not-a-real-secret';
const WRANGLER = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));

let pass = 0;
const fails = [];
function check(name, ok, detail = '') {
  if (ok) { pass += 1; console.log(`  ok   ${name}`); }
  else { fails.push(`${name}${detail ? ' — ' + detail : ''}`); console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}

const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256Hex = async (s) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));
async function hmacHex(secret, input) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(input))));
}

const DAY = new Date().toISOString().slice(0, 10);
const ipHashOf = (ip) => sha256Hex(`${SALT}|ip|${DAY}|${ip}`);
const authorHashOf = (vid) => sha256Hex(`${SALT}|vid|${vid}`);
const signVisitor = async (vid) => `${vid}.${await hmacHex(SALT, vid)}`;
const NOW_TS = () => Math.floor(Date.now() / 1000);
const ago = (sec) => new Date(Date.now() - sec * 1000).toISOString();
const ipOf = (n) => `192.0.2.${n}`;
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";

const VID_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const VID_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const COOKIE_A = 'bbs_vid=' + (await signVisitor(VID_A));
const COOKIE_B = 'bbs_vid=' + (await signVisitor(VID_B));
const FORGED_COOKIE = 'bbs_vid=' + VID_A + '.' + '0'.repeat(64);
const HASH_A = await authorHashOf(VID_A);
const HASH_B = await authorHashOf(VID_B);

// 本套件用到的来源：登录/动作（1）、举报（11~13）、上限（20）、XSS/蜜罐/时间戳/畸形（21~26）、
// 删帖（30~32）、排序种子（40~41）。
const probeIps = [1, 11, 12, 13, 20, 21, 22, 23, 24, 25, 26, 30, 31, 32, 40, 41].map(ipOf);
const probeHashes = [];
for (const ip of probeIps) probeHashes.push(q(await ipHashOf(ip)));

function d1(sql) {
  let out;
  try {
    out = execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', 'bbs', '--local', '--command', sql, '--json'], {
      encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch (err) {
    throw new Error('d1 调用失败：' + (String(err.stdout ?? '') + String(err.stderr ?? '')).slice(0, 400));
  }
  const json = JSON.parse(out.slice(out.indexOf(out.trim().startsWith('{') ? '{' : '[')));
  const first = Array.isArray(json) ? (json[0] ?? {}) : json;
  if (first.error) throw new Error('d1 报错：' + first.error.text);
  if (first.success === false) throw new Error('d1 失败：' + JSON.stringify(first.errors ?? first));
  return first.results ?? [];
}

async function get(path, cookie = '', ip = ipOf(1)) {
  const res = await fetch(BASE + path, { redirect: 'manual', headers: { 'CF-Connecting-IP': ip, ...(cookie ? { Cookie: cookie } : {}) } });
  return { status: res.status, headers: res.headers, body: await res.text(), cookies: res.headers.getSetCookie?.() ?? [] };
}

function prg(res) {
  const loc = res.headers.get('location') ?? '';
  let path = '';
  let query = new URLSearchParams();
  try {
    const u = new URL(loc, BASE);
    path = u.pathname;
    query = u.searchParams;
  } catch { /* 交给断言判负 */ }
  return {
    status: res.status,
    loc,
    path,
    query,
    done: query.get('done') ?? '',
    e: query.get('e') ?? '',
    cookies: res.headers.getSetCookie?.() ?? [],
  };
}

async function post(path, fields, { cookie = '', ip = ipOf(1), origin = '' } = {}) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'CF-Connecting-IP': ip,
      ...(cookie ? { Cookie: cookie } : {}),
      ...(origin ? { Origin: origin } : {}),
    },
    body: new URLSearchParams(fields).toString(),
  });
  return prg(res);
}

function cookieValue(setCookies, name) {
  for (const c of setCookies) if (c.startsWith(name + '=')) return c.split(';')[0];
  return '';
}

/**
 * 从页面 HTML 里读表单字段，不手抄。上一轮审核台的教训：
 * 端点要求什么、页面给了什么，对不上就该在断言里红，而不是等真实用户提交失败。
 */
function formFields(body, action) {
  const re = new RegExp(`<form method="post" action="${action}"[\\s\\S]*?<\\/form>`);
  const form = (body.match(re) ?? [''])[0];
  const fields = {};
  for (const m of form.matchAll(/<[^>]*name="([^"]+)"[^>]*>/g)) {
    const value = /value="([^"]*)"/.exec(m[0]);
    fields[m[1]] = value ? value[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'") : '';
  }
  return fields;
}

async function reportPost(fields, { ip, cookie = '' } = {}) {
  const base = { _t: String(NOW_TS() - 60), _hp: '', reason: 'spam', detail: '', contact: '' };
  const body = new URLSearchParams({ ...base, ...fields });
  for (const [k, v] of Object.entries(fields)) if (v === null) body.delete(k);
  const res = await fetch(BASE + '/report', {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': ip, ...(cookie ? { Cookie: cookie } : {}) },
    body: body.toString(),
  });
  return prg(res);
}

// ---------------------------------------------------------------- 清场 + 播种
d1(`DELETE FROM posts WHERE id BETWEEN 8200 AND 8299`);
d1(`DELETE FROM replies WHERE id BETWEEN 8210 AND 8299`);
d1(`DELETE FROM reports WHERE ip_hash IN (${probeHashes.join(',')}) OR target_id BETWEEN 8200 AND 8299 OR id BETWEEN 9000 AND 9199`);
d1(`DELETE FROM mod_log WHERE ip_hash IN (${probeHashes.join(',')}) OR target_id BETWEEN 8200 AND 8299 OR target_type = 'report'`);

const seedAt = '2026-11-30T00:00:00.000Z';
const seedReplyAt = '2026-11-30T01:00:00.000Z';
const seedPosts = [
  [8200, '举报验收楼A', '自有楼正文。', HASH_A, 'approved'],
  [8201, '举报验收待审楼A', '待审楼正文。', HASH_A, 'pending'],
  [8202, '举报验收别人的楼B', '别人的楼正文。', HASH_B, 'approved'],
  [8203, '举报验收被举报帖B', '举报验收被举报帖B <script>alert(2)</script>', HASH_B, 'approved'],
  [8204, '举报验收回复所在的楼B', '回复所在的楼正文。', HASH_B, 'approved'],
  [8205, '举报验收先报后删楼B', '先被举报、随后作者自己删掉的楼。', HASH_B, 'approved'],
  [8206, '举报验收已驳回楼A', '已驳回的楼。', HASH_A, 'rejected'],
];
d1(`INSERT INTO posts (id, board_id, title, slug, body_md, author_name, author_hash, ip_hash, status, created_at, approved_at, rejected_at, reply_count, last_reply_at)
    VALUES ${seedPosts
      .map(([id, title, body, hash, status]) =>
        `(${id},'tea',${q(title)},NULL,${q(body)},'验收作者',${q(hash)},'seed',${q(status)},${q(seedAt)},` +
        `${status === 'approved' ? q(seedAt) : 'NULL'},${status === 'rejected' ? q(seedAt) : 'NULL'},0,NULL)`)
      .join(',\n')}`);
d1(`INSERT INTO replies (id, post_id, body_md, author_name, author_hash, ip_hash, status, created_at, approved_at)
    VALUES (8210, 2, '举报验收自有回复A', '验收作者', ${q(HASH_A)}, 'seed', 'approved', ${q(seedReplyAt)}, ${q(seedReplyAt)}),
           (8212, 8204, '举报验收被举报回复B <script>alert(3)</script>', '验收作者', ${q(HASH_B)}, 'seed', 'approved', ${q(seedReplyAt)}, ${q(seedReplyAt)})`);
d1(`UPDATE posts SET
      reply_count = (SELECT COUNT(*) FROM replies WHERE post_id = posts.id AND status = 'approved'),
      last_reply_at = (SELECT MAX(created_at) FROM replies WHERE post_id = posts.id AND status = 'approved')
    WHERE id IN (2, 8204)`);

// 排序种子：9001 更早、9002 更晚，页面必须按时间从早到晚。
const oldReportAt = ago(2 * 3600);
const newReportAt = ago(3600);
const orderOldHash = await ipHashOf(ipOf(40));
const orderNewHash = await ipHashOf(ipOf(41));
d1(`INSERT INTO reports (id, target_type, target_id, reason, detail, contact, ip_hash, status, created_at)
    VALUES (9001, 'post', 1, 'other', '最早的一条', '', ${q(orderOldHash)}, 'open', ${q(oldReportAt)}),
           (9002, 'post', 2, 'spam', '后一条', '', ${q(orderNewHash)}, 'open', ${q(newReportAt)})`);

// 每日上限：10 条已结案的举报也算进当日额度，但不出现在待处理列表里。
const capHash = await ipHashOf(ipOf(20));
const capRows = [];
for (let i = 0; i < 10; i += 1) capRows.push(`(${9100 + i}, 'post', ${i + 1}, 'other', '', '', ${q(capHash)}, 'dismissed', ${q(new Date().toISOString())})`);
d1(`INSERT INTO reports (id, target_type, target_id, reason, detail, contact, ip_hash, status, created_at) VALUES ${capRows.join(',')}`);

// ---------------------------------------------------------------- 页脚 / 链接 / 归属可见性
console.log('\n页脚免责、举报链接、删帖入口');
{
  const home = await get('/');
  check('主板页脚有免责声明', home.body.includes('不代表站长立场'));
  const post2 = await get('/post/2');
  check('帖子旁有举报链接', /href="\/report\?kind=post&amp;id=2"/.test(post2.body), (post2.body.match(/href="\/report[^"]*"/) ?? [''])[0]);
  check('回复旁有举报链接', /href="\/report\?kind=reply&amp;id=3"/.test(post2.body));
  const own = await get('/post/8200', COOKIE_A, ipOf(30));
  check('作者能看到自己的删除入口', own.body.includes('action="/delete"') && own.body.includes('name="kind" value="post"') && own.body.includes('name="id" value="8200"'));
  check('作者自己的帖不再给举报链接', !/href="\/report\?kind=post&amp;id=8200"/.test(own.body));
  const stranger = await get('/post/8200', '', ipOf(31));
  check('没有 cookie 时没有删除入口', !stranger.body.includes('action="/delete"'));
  check('没有 cookie 时能举报', /href="\/report\?kind=post&amp;id=8200"/.test(stranger.body));
  const ownReply = await get('/post/2', COOKIE_A, ipOf(30));
  check('作者能删自己的回复', ownReply.body.includes('name="id" value="8210"'));
  check('别人的帖子没有删除入口', !ownReply.body.includes('name="id" value="2"'));
  const adminAnon = await get('/admin');
  check('审核页不带公开免责声明', !adminAnon.body.includes('不代表站长立场'));
}

// ---------------------------------------------------------------- 举报 GET
console.log('\n举报页的读取面');
{
  const p = await get('/report?kind=post&id=8203');
  check('举报页 200', p.status === 200, String(p.status));
  check('表单指向 /report 且 POST', p.body.includes('method="post" action="/report"'));
  check('带 kind/id 隐藏字段', p.body.includes('name="kind" value="post"') && p.body.includes('name="id" value="8203"'));
  check('字段齐全（理由/说明/联系方式/蜜罐/时间戳）', ['name="reason"', 'name="detail"', 'name="contact"', 'name="_hp"', 'name="_t"'].every((f) => p.body.includes(f)));
  check('理由枚举渲染', p.body.includes('广告 / 刷屏') && p.body.includes('value="spam"'));
  check('目标标题在', p.body.includes('举报验收被举报帖B'));
  check('目标正文尖括号被转义', p.body.includes('&lt;script&gt;alert(2)') && !p.body.includes('<script>alert(2)'));
  check('举报页 no-store', (p.headers.get('cache-control') ?? '').includes('no-store'));
  check('举报页 noindex 头', (p.headers.get('x-robots-tag') ?? '').includes('noindex'));
  check('举报页零自有 JS', !/<script/i.test(p.body));
  check('举报页也有免责声明', p.body.includes('不代表站长立场'));

  const r = await get('/report?kind=reply&id=8212');
  check('回复举报页 200', r.status === 200, String(r.status));
  check('回复举报页显示楼上的标题', r.body.includes('举报验收回复所在的楼B'));
  check('回复正文被转义', r.body.includes('被举报回复B') && !r.body.includes('<script>alert(3)'));
  check('待审目标不能举报（404）', (await get('/report?kind=post&id=8201')).status === 404);
  check('不存在目标 404', (await get('/report?kind=post&id=999999')).status === 404);
  check('把帖子 id 当回复 id 404', (await get('/report?kind=reply&id=8203')).status === 404);
  check('缺参数 404', (await get('/report')).status === 404);
  check('畸形 kind 404', (await get('/report?kind=' + encodeURIComponent('../etc') + '&id=1')).status === 404);

  const head = await fetch(BASE + '/report?kind=post&id=8203', { method: 'HEAD' });
  check('HEAD 举报页 200 且空体', head.status === 200 && (await head.text()) === '', String(head.status));
  const put = await fetch(BASE + '/report?kind=post&id=8203', { method: 'PUT' });
  check('PUT 举报页 405', put.status === 405, String(put.status));
  check('405 带 Allow: POST', (put.headers.get('allow') ?? '').includes('POST'), put.headers.get('allow') ?? '');
  const junk = await get('/report?kind=post&id=8203&e=toString');
  check('未知错误码只出兜底文案', junk.body.includes('这条举报没交出去') && !junk.body.includes('function'), (junk.body.match(/class="notice[^>]*>([^<]{0,30})/) ?? [''])[1]);
}

// ---------------------------------------------------------------- 举报 POST
console.log('\n举报提交：照页面表单走');
{
  const page = await get('/report?kind=post&id=8203');
  const fields = formFields(page.body, '/report');
  check('页面字段与端点一致', ['kind', 'id', '_t', '_hp', 'reason', 'detail', 'contact'].every((n) => n in fields), Object.keys(fields).join(','));
  fields.reason = 'spam';
  fields.detail = '<script>alert(1)</script> 详细说明';
  fields.contact = 'test@example.com';
  fields._t = String(NOW_TS() - 60);
  const res = await post('/report', fields, { ip: ipOf(21) });
  check('照页面表单提交 → 303 done', res.status === 303 && res.done === '1', `${res.status} ${res.loc}`);
  check('回到原目标', res.path === '/report' && res.query.get('kind') === 'post' && res.query.get('id') === '8203', res.loc);
  const rows = d1(`SELECT target_type, target_id, reason, detail, contact, ip_hash, status FROM reports WHERE ip_hash = ${q(await ipHashOf(ipOf(21)))}`);
  check('落了一行 open 举报', rows.length === 1 && rows[0].status === 'open', JSON.stringify(rows));
  check('理由/说明/联系方式原样落库', rows[0]?.reason === 'spam' && rows[0]?.detail === '<script>alert(1)</script> 详细说明' && rows[0]?.contact === 'test@example.com', JSON.stringify(rows[0]));
  check('ip_hash 按当天公式算', rows[0]?.ip_hash === await ipHashOf(ipOf(21)), String(rows[0]?.ip_hash));
}

console.log('\n举报提交：拒绝类');
{
  const replyRes = await reportPost({ kind: 'reply', id: '8212', reason: 'abuse', detail: '回复也举报' }, { ip: ipOf(11) });
  check('回复举报 303 done', replyRes.status === 303 && replyRes.done === '1', `${replyRes.status} ${replyRes.loc}`);
  const replyRow = d1(`SELECT target_type, target_id FROM reports WHERE ip_hash = ${q(await ipHashOf(ipOf(11)))}`);
  check('回复举报按 target_type=reply 落库', replyRow[0]?.target_type === 'reply' && replyRow[0]?.target_id === 8212, JSON.stringify(replyRow));

  const bad = await reportPost({ kind: 'post', id: '8202', reason: 'hax' }, { ip: ipOf(22) });
  check('非法理由 → e=bad', bad.e === 'bad', bad.e);
  check('非法理由不落库', d1(`SELECT COUNT(*) AS n FROM reports WHERE ip_hash = ${q(await ipHashOf(ipOf(22)))}`)[0].n === 0);

  const longDetail = await reportPost({ kind: 'post', id: '8202', detail: '字'.repeat(501) }, { ip: ipOf(25) });
  check('说明 501 字 → e=long', longDetail.e === 'long', longDetail.e);
  const longContact = await reportPost({ kind: 'post', id: '8202', contact: 'x'.repeat(121) }, { ip: ipOf(26) });
  check('联系方式 121 字 → e=long', longContact.e === 'long', longContact.e);

  const hp = await reportPost({ kind: 'post', id: '8202', _hp: '我是脚本' }, { ip: ipOf(23) });
  check('蜜罐 → done=1（不给识破提示）', hp.done === '1', hp.done);
  check('蜜罐不落库', d1(`SELECT COUNT(*) AS n FROM reports WHERE ip_hash = ${q(await ipHashOf(ipOf(23)))}`)[0].n === 0);

  const fast = await reportPost({ kind: 'post', id: '8202', _t: String(NOW_TS()) }, { ip: ipOf(24) });
  check('秒交 → e=fast', fast.e === 'fast', fast.e);
  const stale = await reportPost({ kind: 'post', id: '8202', _t: String(NOW_TS() - 7 * 3600) }, { ip: ipOf(24) });
  check('超 6 小时 → e=stale', stale.e === 'stale', stale.e);
  const noTs = await reportPost({ kind: 'post', id: '8202', _t: null }, { ip: ipOf(24) });
  check('没有时间戳 → e=fast', noTs.e === 'fast', noTs.e);
}

console.log('\n举报提交：去重与每日上限');
{
  const first = await reportPost({ kind: 'post', id: '8202', reason: 'other' }, { ip: ipOf(12) });
  const second = await reportPost({ kind: 'post', id: '8202', reason: 'abuse' }, { ip: ipOf(12) });
  check('首次举报 done', first.done === '1', first.e || first.done);
  check('同 IP 同目标再报仍 done', second.done === '1', second.e || second.done);
  const dupCount = d1(`SELECT COUNT(*) AS n FROM reports WHERE ip_hash = ${q(await ipHashOf(ipOf(12)))} AND target_id = 8202`)[0].n;
  check('同目标只有一行（第二次没添队列）', dupCount === 1, String(dupCount));
  const otherIp = await reportPost({ kind: 'post', id: '8202', reason: 'other' }, { ip: ipOf(13) });
  check('另一个来源可独立举报同一目标', otherIp.done === '1', otherIp.e || otherIp.done);

  const cap = await reportPost({ kind: 'post', id: '8203', reason: 'other' }, { ip: ipOf(20) });
  check('当日第 11 条举报 → e=rate', cap.e === 'rate', cap.e);
  check('被挡下的举报不落库', d1(`SELECT COUNT(*) AS n FROM reports WHERE ip_hash = ${q(capHash)}`)[0].n === 10);

  const pending = await reportPost({ kind: 'post', id: '8201' }, { ip: ipOf(22) });
  check('举报待审目标 404', pending.status === 404, String(pending.status));
}

console.log('\n举报提交：方法 / 体量 / 形状');
{
  const put = await fetch(BASE + '/report', { method: 'PUT' });
  check('PUT /report 405', put.status === 405, String(put.status));
  const json = await fetch(BASE + '/report', {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ipOf(22) },
    body: JSON.stringify({ kind: 'post', id: 8202 }),
  });
  check('JSON 举报 415', json.status === 415, String(json.status));
  const big = await fetch(BASE + '/report', {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': ipOf(22) },
    body: 'detail=' + encodeURIComponent('x'.repeat(40 * 1024)),
  });
  check('40KB 举报 413', big.status === 413, String(big.status));
  const badForm = await post('/report', { kind: 'dance', id: '8202', reason: 'spam', _t: String(NOW_TS() - 60) }, { ip: ipOf(22) });
  check('非法 kind 404', badForm.status === 404, String(badForm.status));
}

// ---------------------------------------------------------------- 审核台
console.log('\n审核台：举报列表');
let admin = '';
{
  const login = await post('/admin/login', { key: ADMIN_KEY }, { ip: ipOf(1) });
  admin = cookieValue(login.cookies, 'bbs_admin');
  check('审核台登录成功', login.status === 303 && admin !== '', `${login.status} ${login.loc}`);

  const openCount = d1(`SELECT COUNT(*) AS n FROM reports WHERE status = 'open'`)[0].n;
  const view = await get('/admin', admin, ipOf(1));
  check('计数与库里一致', view.body.includes(`待处理举报 ${openCount}`), (view.body.match(/待处理举报 \d+/) ?? [''])[0]);
  check('举报卡片数等于待处理条数', (view.body.match(/class="qcard report/g) ?? []).length === openCount, `${(view.body.match(/class="qcard report/g) ?? []).length} vs ${openCount}`);
  const xssCard = view.body.split('class="qcard report').find((c) => c.includes('举报验收被举报帖B')) ?? '';
  check('举报卡片显示理由', xssCard.includes('广告 / 刷屏'), xssCard.slice(0, 80));
  check('补充说明被转义（不咬审核人）', xssCard.includes('&lt;script&gt;alert(1)') && !xssCard.includes('<script>alert(1)'), xssCard.slice(0, 160));
  check('联系方式被转义', xssCard.includes('test@example.com'));
  check('目标链接指向 /post/8203', xssCard.includes('href="/post/8203"'));
  check('内容还在时给三个动作', ['report_handle', 'report_dismiss', 'delete_target'].every((a) => xssCard.includes(`value="${a}"`)), xssCard.slice(0, 200));

  const oldAt = view.body.indexOf('#9001');
  const newAt = view.body.indexOf('#9002');
  check('举报按提交时间从早到晚', oldAt >= 0 && newAt >= 0 && oldAt < newAt, `${oldAt} ${newAt}`);
}

console.log('\n审核台：处理 / 忽略 / 删除内容并结案');
{
  const handle = await post('/admin', { id: '9001', action: 'report_handle' }, { cookie: admin, ip: ipOf(1), origin: BASE });
  check('report_handle → 303 done=report_handle', handle.status === 303 && handle.done === 'report_handle', `${handle.status} ${handle.loc}`);
  check('举报状态 handled', d1(`SELECT status FROM reports WHERE id = 9001`)[0].status === 'handled');
  check('内容没被动', d1(`SELECT status FROM posts WHERE id = 1`)[0].status === 'approved');
  check('mod_log 记了 report_handle', d1(`SELECT COUNT(*) AS n FROM mod_log WHERE action = 'report_handle' AND target_type = 'report' AND target_id = 9001`)[0].n === 1);

  const dismiss = await post('/admin', { id: '9002', action: 'report_dismiss' }, { cookie: admin, ip: ipOf(1), origin: BASE });
  check('report_dismiss → 303 done=report_dismiss', dismiss.status === 303 && dismiss.done === 'report_dismiss', `${dismiss.status} ${dismiss.loc}`);
  check('举报状态 dismissed', d1(`SELECT status FROM reports WHERE id = 9002`)[0].status === 'dismissed');

  const xssReport = d1(`SELECT id FROM reports WHERE ip_hash = ${q(await ipHashOf(ipOf(21)))} AND target_id = 8203`)[0];
  const del = await post('/admin', { id: String(xssReport.id), action: 'delete_target' }, { cookie: admin, ip: ipOf(1), origin: BASE });
  check('delete_target → 303 done=delete_target', del.status === 303 && del.done === 'delete_target', `${del.status} ${del.loc}`);
  check('目标帖变 deleted', d1(`SELECT status FROM posts WHERE id = 8203`)[0].status === 'deleted');
  check('举报同时结案', d1(`SELECT status FROM reports WHERE id = ${xssReport.id}`)[0].status === 'handled');
  const delLog = d1(`SELECT actor, reason FROM mod_log WHERE action = 'delete' AND target_type = 'post' AND target_id = 8203`);
  check('mod_log 记 admin / from_report', delLog.length === 1 && delLog[0].actor === 'admin' && delLog[0].reason === 'from_report', JSON.stringify(delLog));
  check('删除后前台 404', (await get('/post/8203')).status === 404);
  check('板块页不再出现被删帖', !(await get('/b/tea')).body.includes('举报验收被举报帖B'));

  const replyReport = d1(`SELECT id FROM reports WHERE ip_hash = ${q(await ipHashOf(ipOf(11)))} AND target_type = 'reply'`)[0];
  const delReply = await post('/admin', { id: String(replyReport.id), action: 'delete_target' }, { cookie: admin, ip: ipOf(1), origin: BASE });
  check('回复 delete_target → 303', delReply.done === 'delete_target', delReply.loc);
  check('回复变 deleted', d1(`SELECT status FROM replies WHERE id = 8212`)[0].status === 'deleted');
  check('楼上计数结算为 0', d1(`SELECT reply_count FROM posts WHERE id = 8204`)[0].reply_count === 0);
  check('被删回复不在前台出现', !(await get('/post/8204')).body.includes('被举报回复B'));

  const r8205 = await reportPost({ kind: 'post', id: '8205', reason: 'illegal' }, { ip: ipOf(32) });
  check('先给 8205 留一条举报', r8205.done === '1', r8205.e || r8205.done);
  const selfB = await post('/delete', { kind: 'post', id: '8205' }, { cookie: COOKIE_B, ip: ipOf(32) });
  check('作者 B 删掉 8205', selfB.status === 303 && selfB.done === 'deleted', `${selfB.status} ${selfB.loc}`);
  const afterDelete = await get('/admin', admin, ipOf(1));
  const card8205 = afterDelete.body.split('class="qcard report').find((c) => c.includes('举报验收先报后删楼B')) ?? '';
  check('目标已删的举报卡片标出已删除', card8205.includes('已删除'), card8205.slice(0, 200));
  check('目标已删时不再给删除内容按钮', !card8205.includes('value="delete_target"'));
  const rid8205 = d1(`SELECT id FROM reports WHERE ip_hash = ${q(await ipHashOf(ipOf(32)))}`)[0].id;
  const handleDeleted = await post('/admin', { id: String(rid8205), action: 'report_handle' }, { cookie: admin, ip: ipOf(1), origin: BASE });
  check('目标已删的举报可以结案', handleDeleted.done === 'report_handle', handleDeleted.loc);

  const openDup = d1(`SELECT id FROM reports WHERE ip_hash = ${q(await ipHashOf(ipOf(12)))} AND status = 'open'`)[0];
  const unauth = await post('/admin', { id: String(openDup.id), action: 'report_handle' }, { ip: ipOf(1) });
  check('未登录不能处理举报', unauth.status === 401, String(unauth.status));
  check('未登录那一下没改状态', d1(`SELECT status FROM reports WHERE id = ${openDup.id}`)[0].status === 'open');
  const cross = await post('/admin', { id: String(openDup.id), action: 'report_handle' }, { cookie: admin, ip: ipOf(1), origin: 'https://evil.example' });
  check('跨源处理举报 403', cross.status === 403, String(cross.status));
  check('跨源那一下没改状态', d1(`SELECT status FROM reports WHERE id = ${openDup.id}`)[0].status === 'open');
  const junk = await post('/admin', { id: 'abc', action: 'report_handle' }, { cookie: admin, ip: ipOf(1), origin: BASE });
  check('举报动作 id 不合法 → e=bad', junk.status === 303 && junk.e === 'bad', `${junk.status} ${junk.loc}`);
  const ghost = await post('/admin', { id: '999999', action: 'report_handle' }, { cookie: admin, ip: ipOf(1), origin: BASE });
  check('不存在的举报幂等返回 done', ghost.done === 'report_handle', ghost.loc);

  const openNow = d1(`SELECT COUNT(*) AS n FROM reports WHERE status = 'open'`)[0].n;
  const view2 = await get('/admin', admin, ipOf(1));
  check('举报计数随之更新', view2.body.includes(`待处理举报 ${openNow}`), (view2.body.match(/待处理举报 \d+/) ?? [''])[0]);
  const logView = await get('/admin/log', admin, ipOf(1));
  check('管理日志列出举报动作', logView.body.includes('举报') && logView.body.includes('#9001'), (logView.body.match(/举报 #9001/) ?? [''])[0]);
}

// ---------------------------------------------------------------- 作者删帖
console.log('\n作者删帖：自己的帖 / 回复');
{
  const ownPage = await get('/post/8200', COOKIE_A, ipOf(30));
  const fields = formFields(ownPage.body, '/delete');
  check('删除表单字段是 kind/id', fields.kind === 'post' && fields.id === '8200', JSON.stringify(fields));
  const res = await post('/delete', fields, { cookie: COOKIE_A, ip: ipOf(30) });
  check('照页面表单删帖 → 303 回板块', res.status === 303 && res.path === '/b/tea' && res.done === 'deleted', `${res.status} ${res.loc}`);
  check('帖子变 deleted', d1(`SELECT status FROM posts WHERE id = 8200`)[0].status === 'deleted');
  const lg = d1(`SELECT actor, reason FROM mod_log WHERE action = 'delete' AND target_type = 'post' AND target_id = 8200`);
  check('mod_log 记 author / self', lg.length === 1 && lg[0].actor === 'author' && lg[0].reason === 'self', JSON.stringify(lg));
  check('删除后前台 404', (await get('/post/8200')).status === 404);
  check('板块页不再出现', !(await get('/b/tea')).body.includes('举报验收楼A'));

  const pending = await post('/delete', { kind: 'post', id: '8201' }, { cookie: COOKIE_A, ip: ipOf(30) });
  check('作者可收回自己的待审帖', pending.done === 'deleted', pending.loc);
  check('待审帖变 deleted', d1(`SELECT status FROM posts WHERE id = 8201`)[0].status === 'deleted');

  const other = await post('/delete', { kind: 'post', id: '8202' }, { cookie: COOKIE_A, ip: ipOf(30) });
  check('删别人的帖 403', other.status === 403, String(other.status));
  check('别人的帖状态没变', d1(`SELECT status FROM posts WHERE id = 8202`)[0].status === 'approved');
  const noCookie = await post('/delete', { kind: 'post', id: '8202' }, { ip: ipOf(31) });
  check('没有 cookie 删帖 403', noCookie.status === 403, String(noCookie.status));
  const forged = await post('/delete', { kind: 'post', id: '8202' }, { cookie: FORGED_COOKIE, ip: ipOf(31) });
  check('伪造 cookie 删帖 403', forged.status === 403, String(forged.status));
  const rejected = await post('/delete', { kind: 'post', id: '8206' }, { cookie: COOKIE_A, ip: ipOf(30) });
  check('已驳回的内容不能再删', rejected.status === 403, String(rejected.status));
}

console.log('\n作者删帖：回复与结算');
{
  const page = await get('/post/2', COOKIE_A, ipOf(30));
  const fields = formFields(page.body, '/delete');
  check('回复删除表单是 8210', fields.kind === 'reply' && fields.id === '8210', JSON.stringify(fields));
  const res = await post('/delete', fields, { cookie: COOKIE_A, ip: ipOf(30) });
  check('删回复 → 303 回楼里', res.status === 303 && res.path === '/post/2' && res.done === 'deleted', `${res.status} ${res.loc}`);
  check('回复变 deleted', d1(`SELECT status FROM replies WHERE id = 8210`)[0].status === 'deleted');
  check('楼上计数结算为 1', d1(`SELECT reply_count FROM posts WHERE id = 2`)[0].reply_count === 1);
  check('回复正文不再出现', !(await get('/post/2')).body.includes('举报验收自有回复A'));
  const twice = await post('/delete', fields, { cookie: COOKIE_A, ip: ipOf(30) });
  check('重复删除幂等 done', twice.done === 'deleted', twice.loc);
  check('重复删除不重复记日志', d1(`SELECT COUNT(*) AS n FROM mod_log WHERE action = 'delete' AND target_type = 'reply' AND target_id = 8210`)[0].n === 1);
}

console.log('\n作者删帖：方法 / 体量 / 形状');
{
  const getDel = await fetch(BASE + '/delete');
  check('GET /delete 405', getDel.status === 405, String(getDel.status));
  check('Allow 只写 POST', (getDel.headers.get('allow') ?? '') === 'POST', getDel.headers.get('allow') ?? '');
  const json = await fetch(BASE + '/delete', {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ipOf(31) },
    body: '{}',
  });
  check('JSON 删帖 415', json.status === 415, String(json.status));
  const big = await fetch(BASE + '/delete', {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': ipOf(31) },
    body: 'x=' + 'y'.repeat(9 * 1024),
  });
  check('9KB 删帖 413', big.status === 413, String(big.status));
  const bad = await post('/delete', { kind: 'dance', id: '1' }, { cookie: COOKIE_A, ip: ipOf(30) });
  check('畸形删帖参数 400', bad.status === 400, String(bad.status));

  const gone = await reportPost({ kind: 'post', id: '8203' }, { ip: ipOf(22) });
  check('已删内容不能再被举报', gone.status === 404, String(gone.status));
}

console.log(`\n=== 断言 ${pass} 通过 / ${fails.length} 失败 ===`);
if (fails.length) { for (const f of fails) console.log('  - ' + f); process.exitCode = 1; }
