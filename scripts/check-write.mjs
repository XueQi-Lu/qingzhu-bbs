// M-B2 写入端点的断言。跑法（顺序不能反）：
//   npm run dev
//   npm run db:reset:local && npm run db:fixture:local && npm run db:fixture:write
//   npm run check:write
// 几点说明：
//   · 8787 被别的项目占了就换端口：`BBS_BASE=http://127.0.0.1:8793 npm run check:write`。
//     但一次只让一个 dev 实例挂着 `.wrangler/state`：本地实测三个实例共用同一份 SQLite 会把
//     workerd 跑崩（日志里连刷 "Workers runtime crashed"），请求直接超时。
//   · 每个场景独占一个 203.0.113.x（TEST-NET 保留段），所以「到底有没有落库」最后一条 SQL 就能核完，
//     不用来回查库——一次 wrangler d1 调用要好几秒。
//   · 这里的哈希公式是照 src/security.ts 独立重算的，没有 import 过来：
//     落库的 ip_hash / author_hash 是不是真按这套公式算，本身就是要被证明的东西。
//   · IP 桶按 UTC 日滚动。跨 UTC 零点跑会出现「昨天 seeded、今天提交」的假失败。
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BASE = process.env.BBS_BASE ?? 'http://127.0.0.1:8787';
const SALT = process.env.BBS_SALT ?? 'local-dev-only-insecure-salt';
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

// 与 src/security.ts 完全同构的三把哈希 + 访客 cookie 签名。
const DAY = new Date().toISOString().slice(0, 10);
const ipHashOf = (ip) => sha256Hex(`${SALT}|ip|${DAY}|${ip}`);
const authorHashOf = (vid) => sha256Hex(`${SALT}|vid|${vid}`);
const signVisitor = async (vid) => `${vid}.${await hmacHex(SALT, vid)}`;
const ago = (sec) => new Date(Date.now() - sec * 1000).toISOString();
const NOW_TS = () => Math.floor(Date.now() / 1000);
const ipOf = (n) => `203.0.113.${n}`;
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";

// 两个 32 位十六进制的访客 id：SEED 用来撑满访客桶，FRESH 用来验证「老 cookie 不再重发」。
const VID_SEED = '0123456789abcdef0123456789abcdef';
const VID_FRESH = 'fedcba9876543210fedcba9876543210';
const COOKIE_SEED = 'bbs_vid=' + (await signVisitor(VID_SEED));
const COOKIE_FRESH = 'bbs_vid=' + (await signVisitor(VID_FRESH));
// 形状对、签名错——伪造 cookie 不该被认成同一个人。
const COOKIE_FORGED = 'bbs_vid=0123456789abcdef0123456789abcdef.' + '0'.repeat(64);

const TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';
const { aliasFor } = await import('../src/alias.ts');

// ---------------------------------------------------------------- 场景编号
// EXPECT 里是该 IP 最终应留下的 (posts + replies) 行数：拒绝类全是 0，额度类等于预置数。
const S = {
  happyThread: 11, cleanTitle: 12, xssBody: 13,
  honeypot: 14, noToken: 15, emptyToken: 16, longToken: 17,
  tooFast: 18, stale: 19, noTitle: 20, longTitle: 21,
  replyHappy: 23, replyLogSlug: 24, autoAlias: 25, forgedCookie: 26, cookieReuse: 37, cjkBig: 27,
  replyShape: 48, replyEmptyBody: 49, postShape: 50,
  autoReply: 60,
  ipHour: 31, ipDay: 32, queue: 33, visitorDay: 35, minInterval: 36,
  unknownBoard: 41, lockedBoard: 42, replyPendingPost: 43, replyNoPost: 44, replyLockedBoard: 45, badBoard: 47,
};
const EXPECT = new Map([
  [S.happyThread, 1], [S.cleanTitle, 1], [S.xssBody, 1], [S.forgedCookie, 1], [S.cookieReuse, 1],
  [S.replyHappy, 1], [S.replyLogSlug, 1], [S.autoAlias, 1], [S.cjkBig, 1], [S.replyShape, 1], [S.postShape, 1],
  [S.autoReply, 1],
  [S.replyEmptyBody, 0],
  [S.honeypot, 0], [S.noToken, 0], [S.emptyToken, 0], [S.longToken, 0], [S.tooFast, 0], [S.stale, 0],
  [S.noTitle, 0], [S.longTitle, 0], [S.unknownBoard, 0], [S.lockedBoard, 0], [S.badBoard, 0],
  [S.replyPendingPost, 0], [S.replyNoPost, 0], [S.replyLockedBoard, 0],
  [S.ipHour, 6], [S.ipDay, 12], [S.queue, 8], [S.visitorDay, 10], [S.minInterval, 1],
]);

// ---------------------------------------------------------------- HTTP
async function submit(fields, { ip, cookie = '' } = {}) {
  const intent = fields.intent ?? 'post';
  const common = { _t: String(NOW_TS() - 60), 'cf-turnstile-response': TOKEN };
  // 基础字段照真实表单的形状拼：回帖表单只有 body/post，**没有 title**。
  // 旧版无论什么 intent 都默认带一个标题，正好把「回帖被当成缺标题」这条缺陷遮住了。
  const base = intent === 'reply'
    ? { intent: 'reply', body: '写入验收默认正文。', ...common }
    : { intent: 'post', board: 'tea', title: '写入验收默认标题', body: '写入验收默认正文。', ...common };
  const body = new URLSearchParams({ ...base, ...fields });
  // 传 null 表示「这个字段干脆不发」，和发空串是两条不同的路径。
  for (const [k, v] of Object.entries(fields)) if (v === null) body.delete(k);
  const res = await fetch(BASE + '/submit', {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'CF-Connecting-IP': ip,
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body.toString(),
  });
  return { ...prg(res), res };
}

/** 303 + ?e=<码> / ?done=1 是端点唯一的反馈通道，这里统一拆出来。 */
function prg(res) {
  const loc = res.headers.get('location') ?? '';
  let code = '';
  let path = '';
  let done = '';
  try {
    const u = new URL(loc, BASE);
    path = u.pathname;
    done = u.searchParams.get('done') ?? '';
    code = u.searchParams.get('e') ?? (done ? 'done' : '');
  } catch {
    /* Location 缺失或畸形，交给下面的断言判负 */
  }
  return { status: res.status, loc, path, code, done, cookies: res.headers.getSetCookie?.() ?? [] };
}

/**
 * 照页面渲染出来的表单提交：字段名从 HTML 里读，不手抄。
 * 这条专门挡住上一轮那类缺陷——端点要求 title、表单里根本没有 title，两边各说各话还能全绿。
 * `_t` 填「60 秒前」而不是页面刚给的那一秒，否则正好撞 minAge 的快填判断，测不到后面。
 */
async function submitAsRendered(path, values, ip) {
  const page = await get(path);
  const form = (page.body.match(/<form method="post" action="\/submit"[\s\S]*?<\/form>/) ?? [''])[0];
  const names = [];
  const fields = {};
  // hidden 字段带着 intent/board/post 的真值，必须照抄；可填字段留空让调用方覆盖。
  for (const m of form.matchAll(/<[^>]*name="([^"]+)"[^>]*>/g)) {
    if (names.includes(m[1])) continue;
    names.push(m[1]);
    const value = /value="([^"]*)"/.exec(m[0]);
    fields[m[1]] = value ? value[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'") : '';
  }
  Object.assign(fields, values);
  fields._t = String(NOW_TS() - 60);
  // Turnstile 的响应字段是 JS 注入的，HTML 里根本没有；真人提交一定带，所以照补。
  fields['cf-turnstile-response'] = TOKEN;
  const res = await fetch(BASE + '/submit', {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': ip },
    body: new URLSearchParams(fields).toString(),
  });
  return { ...prg(res), names, res };
}

async function get(path) {
  const res = await fetch(BASE + path);
  return { status: res.status, headers: res.headers, body: await res.text() };
}

function d1(sql) {
  let out;
  try {
    out = execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', 'bbs', '--local', '--command', sql, '--json'], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch (err) {
    const detail = String(err.stdout ?? '') + String(err.stderr ?? '');
    throw new Error('d1 调用失败：' + detail.slice(0, 400));
  }
  const json = JSON.parse(out.slice(out.indexOf(out.trim().startsWith('{') ? '{' : '[')));
  const first = Array.isArray(json) ? (json[0] ?? {}) : json;
  if (first.error) throw new Error('d1 报错：' + first.error.text);
  if (first.success === false) throw new Error('d1 失败：' + JSON.stringify(first.errors ?? first));
  return first.results ?? [];
}

// ---------------------------------------------------------------- 预置额度桶
const REPLY_MARK = '写入验收回复 2 号楼 https://example.com/reply';
const LOG_REPLY_MARK = '写入验收回复 log 楼 https://example.com/log';
const AUTO_MARK = '写入验收自动放行回复 (´･ω･`)';
const SEEDS = [
  // 小时桶：6 条都在最近一小时内、但比 60 秒早，确保撞的是 ipHour 而不是最小间隔。
  { n: S.ipHour, count: 6, age: 300, status: 'approved' },
  // 日桶：12 条放在 2 小时以前（ip_hash 本身按 UTC 日滚，created_at 只影响小时桶）。
  { n: S.ipDay, count: 12, age: 7200, status: 'approved' },
  // 待审桶：8 条 pending，同样压到 2 小时以前，免得先撞小时/日桶。
  { n: S.queue, count: 8, age: 7200, status: 'pending' },
  // 访客桶：10 条同一个 author_hash（同一个签名 cookie）。
  { n: S.visitorDay, count: 10, age: 7200, status: 'approved', vid: VID_SEED },
  // 最小间隔：1 条 10 秒前。
  { n: S.minInterval, count: 1, age: 10, status: 'approved' },
];

const tuples = [];
// id 从 7000 起写死：只读 / 注入两套 fixture 占 1~8，写入套件播种占 7000+，
// 谁先跑都不会把别人的自增号段挤掉（曾经就因为 seed 吃了 5~8，注入套件全线 404）。
let seedId = 7000;
for (const s of SEEDS) {
  const iph = await ipHashOf(ipOf(s.n));
  const ah = s.vid ? q(await authorHashOf(s.vid)) : 'NULL';
  for (let i = 0; i < s.count; i += 1) {
    tuples.push(
      `(${seedId++}, ${q(`seed 占位 ${s.n}-${i}`)}, 'tea', ${q(`seed 正文 ${s.n}-${i}`)}, 'seed 作者', ${q(s.status)}, ${q(ago(s.age + i * 60))}, ${ah}, NULL, ${q(iph)}, NULL)`,
    );
  }
}

console.log(`\n预置额度桶：${tuples.length} 行，一条 INSERT 写完`);
// 先把自己上一次的痕迹扫掉，脚本才能反复跑（复位整个本地库反而要重跑三条 wrangler）。
const probeIpHashes = [];
for (const n of Object.values(S)) probeIpHashes.push(q(await ipHashOf(ipOf(n))));
d1(`DELETE FROM posts WHERE id BETWEEN 7000 AND 7999 OR title LIKE 'seed 占位 %' OR ip_hash IN (${probeIpHashes.join(',')})`);
d1(`DELETE FROM replies WHERE ip_hash IN (${probeIpHashes.join(',')}) OR body_md IN (${q(REPLY_MARK)}, ${q(LOG_REPLY_MARK)})`);
// 上一次的回帖可能把 2/3 号楼的计数顶过；按当前 approved 回复重算，保证重复跑时 fixture 形状不变。
d1(`UPDATE posts SET
      reply_count = (SELECT COUNT(*) FROM replies WHERE post_id = posts.id AND status = 'approved'),
      last_reply_at = (SELECT MAX(created_at) FROM replies WHERE post_id = posts.id AND status = 'approved')
    WHERE id IN (2, 3)`);
d1(`INSERT INTO posts (id, title, board_id, body_md, author_name, status, created_at, author_hash, nick_hash, ip_hash, slug) VALUES ${tuples.join(',')}`);

// ---------------------------------------------------------------- 方法 / 体量
{
  const g = await fetch(BASE + '/submit');
  console.log('\nGET /submit 与 HEAD /submit');
  check('GET /submit 405', g.status === 405, String(g.status));
  check('Allow 只写 POST', (g.headers.get('allow') ?? '') === 'POST', g.headers.get('allow') ?? '');
  const h = await fetch(BASE + '/submit', { method: 'HEAD' });
  check('HEAD /submit 也 405', h.status === 405, String(h.status));

  const j = await fetch(BASE + '/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ipOf(S.noToken) },
    body: JSON.stringify({ intent: 'post', board: 'tea' }),
  });
  console.log('\n非表单 Content-Type 与超大体');
  check('JSON 提交 415', j.status === 415, String(j.status));
  check('415 带 Accept', (j.headers.get('accept') ?? '').includes('urlencoded'), j.headers.get('accept') ?? '');
  const big = await fetch(BASE + '/submit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': ipOf(S.noToken) },
    body: 'body=' + encodeURIComponent('x'.repeat(320 * 1024)),
  });
  check('320KB 表单 413', big.status === 413, String(big.status));
  const cjk = await submit({ body: '字'.repeat(19000) }, { ip: ipOf(S.cjkBig) });
  check('19000 个中文（urlencoded 后 ~170KB）不被体量挡下，仍能正常收下', cjk.code === 'done', `${cjk.code} / ${cjk.status}`);
}

// ---------------------------------------------------------------- 拒绝类（一律不落库）
console.log('\n蜜罐 / 时间戳 / 人机验证');
{
  const hpRes = await submit({ _hp: '我是脚本' }, { ip: ipOf(S.honeypot) });
  check('蜜罐填了也给 done=1（不给「你被识破」）', hpRes.code === 'done', hpRes.code);
  check('蜜罐 303', hpRes.status === 303, String(hpRes.status));

  const noTokenRes = await submit(
    { title: '写入验收缺 token', body: '没有 token 就不该往下走。', 'cf-turnstile-response': null },
    { ip: ipOf(S.noToken) },
  );
  check('完全没有 token 字段 → e=turnstile', noTokenRes.code === 'turnstile', noTokenRes.code);
  const emptyToken = await submit({ 'cf-turnstile-response': '' }, { ip: ipOf(S.emptyToken) });
  check('空 token → e=turnstile', emptyToken.code === 'turnstile', emptyToken.code);
  const longToken = await submit({ 'cf-turnstile-response': 'a'.repeat(3000) }, { ip: ipOf(S.longToken) });
  check('超长 token → e=turnstile', longToken.code === 'turnstile', longToken.code);

  const fast = await submit({ _t: String(NOW_TS()) }, { ip: ipOf(S.tooFast) });
  check('秒交 → e=fast', fast.code === 'fast', fast.code);
  const noTs = await submit({ _t: '' }, { ip: ipOf(S.tooFast) });
  check('没有时间戳字段 → e=fast', noTs.code === 'fast', noTs.code);
  const stale = await submit({ _t: String(NOW_TS() - 7 * 3600) }, { ip: ipOf(S.stale) });
  check('表单放超 6 小时 → e=stale', stale.code === 'stale', stale.code);
}

console.log('\n内容校验 / 目标合法性');
{
  const noTitle = await submit({ title: '   \n\t ' }, { ip: ipOf(S.noTitle) });
  check('只有空白当没写 → e=empty', noTitle.code === 'empty', noTitle.code);
  const noBody = await submit({ body: '' }, { ip: ipOf(S.noTitle) });
  check('空正文 → e=empty', noBody.code === 'empty', noBody.code);
  const longTitle = await submit({ title: '标'.repeat(121) }, { ip: ipOf(S.longTitle) });
  check('标题 121 字 → e=long（不是截断后收下）', longTitle.code === 'long', longTitle.code);
  const longBody = await submit({ body: '字'.repeat(20001) }, { ip: ipOf(S.longTitle) });
  check('正文 20001 字 → e=long', longBody.code === 'long', longBody.code);
  const unknown = await submit({ board: 'nope' }, { ip: ipOf(S.unknownBoard) });
  check('未知板块 404', unknown.status === 404, String(unknown.status));
  const badBoard = await submit({ board: '../etc' }, { ip: ipOf(S.badBoard) });
  check('畸形板块 id 404', badBoard.status === 404, String(badBoard.status));
  const noIntent = await submit({ intent: 'dance' }, { ip: ipOf(S.badBoard) });
  check('不认识的 intent 404', noIntent.status === 404, String(noIntent.status));
  const locked = await submit({ board: 'case' }, { ip: ipOf(S.lockedBoard) });
  check('只读板块发帖 → e=locked', locked.code === 'locked', locked.code);
  const pending = await submit({ intent: 'reply', post: '4', body: '给待审帖回帖' }, { ip: ipOf(S.replyPendingPost) });
  check('给待审帖回帖 404（不解释「还没过审」）', pending.status === 404, String(pending.status));
  const missing = await submit({ intent: 'reply', post: '999999', body: '给不存在的帖子回帖' }, { ip: ipOf(S.replyNoPost) });
  check('给不存在的帖子回帖 404', missing.status === 404, String(missing.status));
  // 表单声明一个开放板块，帖子其实落在只读板块：只认帖子自己的板块才算堵住这条绕过。
  const lockedReply = await submit({ intent: 'reply', post: '900', board: 'tea', body: '绕过只读板块的回帖' }, { ip: ipOf(S.replyLockedBoard) });
  check('回帖看帖子所在板块，不信表单里的 board', lockedReply.code === 'locked', lockedReply.code);
  const replyEmpty = await submit({ intent: 'reply', post: '2', body: '' }, { ip: ipOf(S.replyEmptyBody) });
  check('回帖空正文 → e=empty', replyEmpty.code === 'empty', replyEmpty.code);
}

// ---------------------------------------------------------------- 放行类
console.log('\n正常提交（干净主题自动放行）');
let happyAuthorHash = '';
let happyVid = '';
{
  const ok = await submit({}, { ip: ipOf(S.happyThread) });
  check('发帖 303', ok.status === 303, String(ok.status));
  check('干净主题自动发布，回到板块页带 done=live', ok.path === '/b/tea' && ok.done === 'live', `${ok.path} ${ok.done}`);
  check('响应缓存策略 no-store', (ok.res.headers.get('cache-control') ?? '').includes('no-store'), ok.res.headers.get('cache-control') ?? '');
  check('跳转响应也带 CSP', (ok.res.headers.get('content-security-policy') ?? '').includes("default-src 'none'"));
  const cookie = ok.cookies[0] ?? '';
  check('发了一个签名访客 cookie', /^bbs_vid=[0-9a-f]{32}\.[0-9a-f]{64}/.test(decodeURIComponent(cookie.split(';')[0])), cookie.slice(0, 50));
  check('cookie 是 HttpOnly + SameSite=Lax', /HttpOnly/.test(cookie) && /SameSite=Lax/.test(cookie), cookie);
  check('本地 http 下不加 Secure（否则浏览器不存）', !/Secure/.test(cookie), cookie);
  happyVid = decodeURIComponent(cookie.split('=')[1]).split('.')[0];
  happyAuthorHash = await authorHashOf(happyVid);

  const clean = await submit({ title: '  标题​\n\t带  换行\r\n和   空白  ', body: '空白压扁验收正文。' }, { ip: ipOf(S.cleanTitle) });
  check('带换行的标题照样收下', clean.code === 'done', clean.code);

  const xss = await submit(
    {
      title: '写入验收 XSS 探针',
      body: '<script>alert(1)</script>\n<img src=x onerror=alert(2)>\n[ javascript 链接 ](javascript:alert(3))\nhttps://example.com/xss-probe\n\n\n\n\n四个空行以上要压掉',
    },
    { ip: ipOf(S.xssBody) },
  );
  check('XSS 探针提交被收下（转义在渲染层，不在写入层）', xss.code === 'done', xss.code);

  const reply = await submit({ intent: 'reply', post: '2', board: 'tea', body: REPLY_MARK }, { ip: ipOf(S.replyHappy) });
  check('回帖回到 /post/2?done=1', reply.path === '/post/2' && reply.code === 'done', `${reply.path} ${reply.code}`);

  const logReply = await submit({ intent: 'reply', post: '1', board: 'log', body: LOG_REPLY_MARK }, { ip: ipOf(S.replyLogSlug) });
  check('log 板块的帖子跳 /log/<slug>（保住作品集原地址）', logReply.path === '/log/log-format' && logReply.code === 'done', `${logReply.path} ${logReply.code}`);

  // 上面几条都是脚本自己挑字段。这两条改成从页面 HTML 里读字段名再提交：
  // 端点要求什么、表单给了什么，对不上就该在这里红，而不是等真实用户回帖失败。
  const shapeReply = await submitAsRendered('/post/2', { body: '按 /post/2 渲染出的表单回帖 https://example.com/shape' }, ipOf(S.replyShape));
  check('表单形状：回帖字段里没有 title', shapeReply.names.length > 0 && !shapeReply.names.includes('title'), shapeReply.names.join(','));
  check('表单形状：照页面原样回帖能过（不再被 title 必填挡住）', shapeReply.code === 'done', `${shapeReply.status} ${shapeReply.code || shapeReply.loc}`);
  const shapePost = await submitAsRendered('/b/tea', { title: '按 /b/tea 渲染出的表单发帖', body: '字段名从 HTML 读出来，不手抄。' }, ipOf(S.postShape));
  check('表单形状：发帖带齐 intent/board/title/body/_hp/_t', ['intent', 'board', 'title', 'body', '_hp', '_t'].every((f) => shapePost.names.includes(f)), shapePost.names.join(','));
  check('表单形状：照页面原样发帖能过', shapePost.code === 'done', `${shapePost.status} ${shapePost.code || shapePost.loc}`);

  const alias = await submit({ title: '写入验收自动别名', body: '系统按访客 cookie 分配武侠别名。' }, { ip: ipOf(S.autoAlias) });
  check('自动别名提交成功', alias.code === 'done', alias.code);

  const forged = await submit({ title: '写入验收伪造 cookie', body: '签名不对的 cookie 只能当新访客。' }, { ip: ipOf(S.forgedCookie), cookie: COOKIE_FORGED });
  check('伪造签名 cookie 被当新访客', forged.code === 'done' && forged.cookies.length === 1, `${forged.code} ${forged.cookies.length}`);

  const reuse = await submit({ title: '写入验收复用 cookie', body: '已有合法 cookie 时不该重发。' }, { ip: ipOf(S.cookieReuse), cookie: COOKIE_FRESH });
  check('合法 cookie 直接复用', reuse.code === 'done', reuse.code);
  check('复用时不再发 Set-Cookie', reuse.cookies.length === 0, reuse.cookies.join(' | '));

  // 只回帖自动：无图、无链接、零命中的纯文本/颜文字直接发布。
  const auto = await submit({ intent: 'reply', post: '3', body: AUTO_MARK }, { ip: ipOf(S.autoReply) });
  check('纯文本/颜文字回复 303', auto.status === 303, String(auto.status));
  check('自动放行返回 done=live', auto.done === 'live', `${auto.done} ${auto.loc}`);
  check('自动放行回到 /post/3', auto.path === '/post/3', auto.path);
}

console.log('\n额度桶');
{
  const hour = await submit({}, { ip: ipOf(S.ipHour) });
  check('一小时内 6 条封顶 → e=rate', hour.code === 'rate', hour.code);
  const day = await submit({}, { ip: ipOf(S.ipDay) });
  check('一天 12 条封顶 → e=rate', day.code === 'rate', day.code);
  const queue = await submit({}, { ip: ipOf(S.queue) });
  check('待审堆到 8 条 → e=queue', queue.code === 'queue', queue.code);
  const visitor = await submit({ title: '写入验收访客桶', body: '换个 IP 也还是你。' }, { ip: ipOf(S.visitorDay), cookie: COOKIE_SEED });
  check('同一签名 cookie 一天 10 条 → e=rate', visitor.code === 'rate', visitor.code);
  const quick = await submit({}, { ip: ipOf(S.minInterval) });
  check('距上一条不足 60 秒 → e=rate', quick.code === 'rate', quick.code);
}

// ---------------------------------------------------------------- 落库复核
console.log('\n查库复核（一次 SELECT 把 26 个桶全读完）');
const cols = [];
for (const [name, n] of Object.entries(S)) {
  const h = await ipHashOf(ipOf(n));
  cols.push(`(SELECT COUNT(*) FROM posts WHERE ip_hash = ${q(h)}) + (SELECT COUNT(*) FROM replies WHERE ip_hash = ${q(h)}) AS "c_${name}"`);
}
cols.push(`(SELECT title FROM posts WHERE ip_hash = ${q(await ipHashOf(ipOf(S.cleanTitle)))} LIMIT 1) AS clean_title`);
cols.push(`(SELECT body_md FROM posts WHERE ip_hash = ${q(await ipHashOf(ipOf(S.xssBody)))} LIMIT 1) AS xss_body`);
cols.push(`(SELECT status FROM posts WHERE ip_hash = ${q(await ipHashOf(ipOf(S.happyThread)))} LIMIT 1) AS happy_status`);
cols.push(`(SELECT approved_at FROM posts WHERE ip_hash = ${q(await ipHashOf(ipOf(S.happyThread)))} LIMIT 1) AS happy_approved_at`);
cols.push(`(SELECT actor || '/' || reason FROM mod_log WHERE action = 'auto_approve' AND target_type = 'post' AND target_id = (SELECT id FROM posts WHERE ip_hash = ${q(await ipHashOf(ipOf(S.happyThread)))} LIMIT 1) LIMIT 1) AS happy_auto_actor`);
cols.push(`(SELECT author_name FROM posts WHERE ip_hash = ${q(await ipHashOf(ipOf(S.happyThread)))} LIMIT 1) AS happy_author`);
cols.push(`(SELECT slug FROM posts WHERE ip_hash = ${q(await ipHashOf(ipOf(S.happyThread)))} LIMIT 1) AS happy_slug`);
cols.push(`(SELECT nick_hash FROM posts WHERE ip_hash = ${q(await ipHashOf(ipOf(S.happyThread)))} LIMIT 1) AS happy_nick_hash`);
cols.push(`(SELECT author_hash FROM posts WHERE ip_hash = ${q(await ipHashOf(ipOf(S.happyThread)))} LIMIT 1) AS happy_author_hash`);
cols.push(`(SELECT author_hash FROM posts WHERE ip_hash = ${q(await ipHashOf(ipOf(S.cookieReuse)))} LIMIT 1) AS reuse_author_hash`);
cols.push(`(SELECT author_hash FROM posts WHERE ip_hash = ${q(await ipHashOf(ipOf(S.forgedCookie)))} LIMIT 1) AS forged_author_hash`);
cols.push(`(SELECT reply_count FROM posts WHERE id = 2) AS p2_reply_count`);
cols.push(`(SELECT last_reply_at FROM posts WHERE id = 2) AS p2_last_reply_at`);
cols.push(`(SELECT status FROM replies WHERE body_md = ${q(AUTO_MARK)} LIMIT 1) AS auto_status`);
cols.push(`(SELECT approved_at FROM replies WHERE body_md = ${q(AUTO_MARK)} LIMIT 1) AS auto_approved_at`);
cols.push(`(SELECT id FROM replies WHERE body_md = ${q(AUTO_MARK)} LIMIT 1) AS auto_id`);
cols.push(`(SELECT created_at FROM replies WHERE body_md = ${q(AUTO_MARK)} LIMIT 1) AS auto_created_at`);
cols.push(`(SELECT reply_count FROM posts WHERE id = 3) AS p3_reply_count`);
cols.push(`(SELECT last_reply_at FROM posts WHERE id = 3) AS p3_last_reply_at`);
cols.push(`(SELECT actor || '/' || reason FROM mod_log WHERE action = 'auto_approve' AND target_type = 'reply' AND target_id = (SELECT id FROM replies WHERE body_md = ${q(AUTO_MARK)}) LIMIT 1) AS auto_actor`);
cols.push(`(SELECT COUNT(*) FROM replies WHERE body_md = ${q(REPLY_MARK)}) AS reply_rows`);
cols.push(`(SELECT COUNT(*) FROM replies WHERE body_md = ${q(LOG_REPLY_MARK)}) AS log_reply_rows`);
cols.push(`(SELECT post_id FROM replies WHERE body_md = ${q(REPLY_MARK)} LIMIT 1) AS reply_post_id`);
cols.push(`(SELECT status FROM replies WHERE body_md = ${q(REPLY_MARK)} LIMIT 1) AS reply_status`);
const row = d1(`SELECT ${cols.join(',\n')}`)[0] ?? {};

for (const [name, n] of Object.entries(S)) {
  const got = Number(row[`c_${name}`] ?? -1);
  const want = EXPECT.get(n) ?? 0;
  check(`${name} 落库 ${want} 行`, got === want, `实得 ${got}`);
}

check('标题里换行/连续空白/零宽字符全压平', row.clean_title === '标题 带 换行 和 空白', JSON.stringify(row.clean_title));
check('正文原样入库（写入层不预转义）', String(row.xss_body).includes('<script>alert(1)</script>'), JSON.stringify(row.xss_body).slice(0, 60));
check('正文连续空行压到三个以内', !/\n{4}/.test(String(row.xss_body)), JSON.stringify(String(row.xss_body).slice(-24)));
check('干净新帖自动 approved', row.happy_status === 'approved', String(row.happy_status));
check('干净新帖写了 approved_at', !!row.happy_approved_at, String(row.happy_approved_at));
check('主题自动放行记 auto_approve', row.happy_auto_actor === 'system/clean_topic', String(row.happy_auto_actor));
check('全匿名自动分配武侠别名', row.happy_author === aliasFor(happyVid), `${row.happy_author} vs ${aliasFor(happyVid)}`);
check('论坛帖 slug 存 NULL', row.happy_slug === null, String(row.happy_slug));
check('全匿名不再写 nick_hash', row.happy_nick_hash === null, String(row.happy_nick_hash));
check('落库 author_hash = 新发 cookie 的哈希', row.happy_author_hash === happyAuthorHash, String(row.happy_author_hash));
check('合法 cookie 复用同一 author_hash', row.reuse_author_hash === (await authorHashOf(VID_FRESH)), String(row.reuse_author_hash));
check('伪造 cookie 没被认成 VID_SEED', row.forged_author_hash !== (await authorHashOf(VID_SEED)), String(row.forged_author_hash));
check('回帖只落 1 行 pending', Number(row.reply_rows) === 1 && row.reply_status === 'pending', `${row.reply_rows}/${row.reply_status}`);
check('回帖挂在正确的帖子下', Number(row.reply_post_id) === 2, String(row.reply_post_id));
check('待审回复不动 reply_count', Number(row.p2_reply_count) === 1, String(row.p2_reply_count));
check('待审回复不动 last_reply_at', row.p2_last_reply_at === '2026-12-04T00:30:00.000Z', String(row.p2_last_reply_at));
check('带链接的回复仍进待审（不自动放行）', row.reply_status === 'pending', String(row.reply_status));
check('自动放行回复落 approved', row.auto_status === 'approved', String(row.auto_status));
check('自动放行回复写了 approved_at', !!row.auto_approved_at, String(row.auto_approved_at));
check('自动放行把楼上计数结算为 1', Number(row.p3_reply_count) === 1, String(row.p3_reply_count));
check('last_reply_at 等于自动放行那条的时间', row.p3_last_reply_at === row.auto_created_at, `${row.p3_last_reply_at} vs ${row.auto_created_at}`);
check('mod_log 记 auto_approve / system', row.auto_actor === 'system/clean_reply', String(row.auto_actor));
check('log 帖也能收到待审回复', Number(row.log_reply_rows) === 1, String(row.log_reply_rows));

// ---------------------------------------------------------------- 回帖自动放行的前台结果
console.log('\n回帖自动放行');
{
  const tea = await get('/b/tea');
  check('自动放行主题出现在板块页', tea.body.includes('写入验收默认标题'), '');
  const p3 = await get('/post/3');
  check('自动放行回复出现在前台', p3.body.includes(AUTO_MARK), (p3.body.match(/自动放行[\s\S]{0,20}/) ?? [''])[0]);
  check('帖子页回复数为 1', p3.body.includes('1 回复'), (p3.body.match(/\d+ 回复/) ?? [''])[0]);
  const live = await get('/post/3?done=live');
  check('done=live 提示已发布', live.body.includes('已发布'), (live.body.match(/class="notice[^>]*>([^<]{0,20})/) ?? [''])[1]);
  const tech = await get('/b/tech');
  check('板块页把回复数显示出来', /D1 的 batch 只算一次查询[\s\S]{0,260}?1 回/.test(tech.body), (tech.body.match(/\d+ 回\b/g) ?? []).join(','));
}

// ---------------------------------------------------------------- 前台看不见 pending
console.log('\npending 内容不得出现在任何前台出口');
{
  const titles = ['写入验收 XSS 探针'];
  for (const [label, path] of [['板块页', '/b/tea'], ['主板', '/'], ['RSS', '/rss.xml'], ['sitemap', '/sitemap.xml']]) {
    const r = await get(path);
    const leaked = titles.filter((t) => r.body.includes(t));
    check(`${label} 不含任何待审标题`, leaked.length === 0, leaked.join(' / '));
  }
  const post = await get('/post/2');
  check('帖子页不含待审回复正文', !post.body.includes(REPLY_MARK));
  check('帖子页回复数仍是 1', post.body.includes('1 回复'), (post.body.match(/\d+ 回复/) ?? [''])[0]);
  const list = await get('/b/tea');
  check('板块页不含 pending 的 seed 条目', !list.body.includes('seed 占位 ' + S.queue + '-0'), '');
}

// ---------------------------------------------------------------- 表单与提示
console.log('\n表单渲染与提示码表');
{
  const tea = await get('/b/tea');
  check('板块页有发帖表单', tea.body.includes('<details class="write"') && tea.body.includes('name="title"'));
  check('表单指向 /submit 且 method=post', tea.body.includes('method="post" action="/submit"'));
  check('表单带蜜罐字段', tea.body.includes('name="_hp"'));
  check('表单带服务端签发的 _t', /name="_t" value="\d{10}"/.test(tea.body));
  check('表单带 Turnstile 站点密钥与 api.js', tea.body.includes('data-sitekey="1x00000000000000000000AA"') && tea.body.includes('challenges.cloudflare.com/turnstile/v0/api.js'));
  check('无 JS 时给出说明', tea.body.includes('<noscript>'));
  const thread = await get('/post/2');
  check('帖子页只有回帖表单，没有标题字段', thread.body.includes('name="post" value="2"') && !thread.body.includes('name="title"'));
  const done = await get('/b/tea?done=1');
  check('done=1 提示进待审队列', done.body.includes('待审队列'), (done.body.match(/class="notice[^>]*>([^<]{0,40})/) ?? [''])[1]);
  const bogus = await get('/b/tea?e=%3Cscript%3Ealert(1)%3C%2Fscript%3E');
  check('未知错误码只出兜底提示', bogus.body.includes('这条没发出去'), (bogus.body.match(/class="notice err">([^<]{0,40})/) ?? [''])[1]);
  check('错误码里的内容不会被回显', !bogus.body.includes('<script>alert'));
  const queue = await get('/b/tea?e=queue');
  check('e=queue 有对应文案', queue.body.includes('待审队列里的内容已经够多'));
  const lockedPage = await get('/b/case');
  check('只读板块页 200', lockedPage.status === 200, String(lockedPage.status));
  check('只读板块不渲染表单', !lockedPage.body.includes('<textarea') && lockedPage.body.includes('这个板块只读'));
  const logPage = await get('/log/log-format');
  check('文章页也有回帖表单', logPage.body.includes('name="post" value="1"'));
}

console.log(`\n=== 断言 ${pass} 通过 / ${fails.length} 失败 ===`);
if (fails.length) { for (const f of fails) console.log('  - ' + f); process.exitCode = 1; }
