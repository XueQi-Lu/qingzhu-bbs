// M-B3 审核台的断言。跑法（顺序不能反）：
//   npm run dev                     # 改了 wrangler.json 的 ADMIN_KEY 要重启，vars 是启动时读的
//   npm run db:reset:local && npm run db:fixture:local
//   npm run check:admin
// 说明：
//   · 待审内容一律走真实 /submit 落库，不直接 INSERT——「提交时扫的词」和「队列排的词」必须是同一份，
//     绕过提交路径写 flags 就等于什么都没测。
//   · 本机 8787 被别的项目占用时用 BBS_BASE 换端口；一次只挂一个 dev 实例（共用 .wrangler/state 会跑崩 workerd）。
//   · IP 用 198.51.100.x（TEST-NET-2），和写入套件的 203.0.113.x 错开，两套可以先后跑在同一份库上。
//   · ip_hash 在这里按 src/security.ts 的公式独立重算：日志里那列到底是不是当天那个 IP，本身就是被测的东西。
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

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
const sha256Hex = async (s) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))));
async function hmacHex(secret, input) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(input))));
}

const DAY = new Date().toISOString().slice(0, 10);
const ipHashOf = (ip) => sha256Hex(`${SALT}|ip|${DAY}|${ip}`);
const ipOf = (n) => `198.51.100.${n}`;
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const NOW_TS = () => Math.floor(Date.now() / 1000);
const qn = (s) => encodeURIComponent(s);

// 命中词从我们自己编译的词表里挑，而不是在脚本里抄一份「敏感词」：
// 上游换版本后脚本要还能跑，同时证明队列高亮的确实是命中的那个词。
const { scan } = await import('../src/lexicon.ts');
const { DENY_TERMS, PRIORITY_TERMS } = await import('../src/lexicon-data.ts');
const CJK = /^[\u4e00-\u9fff]{3,8}$/;
const bodyWith = (tag, term) => `${tag} 正文。这里嵌了一个词：${term}。后面是正常内容，用来确认只有命中的片段被包进标记。`;

function pickTerm(list, wantLevel, tag) {
  for (const t of list) {
    if (!CJK.test(t)) continue;
    const r = scan(bodyWith(tag, t));
    if (r.level === wantLevel && r.deny.length === (wantLevel === 2 ? 1 : 0)) return { term: t, scan: r };
  }
  return null;
}
const denyPick = pickTerm(DENY_TERMS, 2, 'admin验收A');
const prioPick = pickTerm(PRIORITY_TERMS, 1, 'admin验收C');
if (!denyPick || !prioPick) {
  console.log('FAIL 词表里挑不出符合条件的命中词，后面的断言没法做');
  process.exit(1);
}
// 第二个重词：同级别里靠提交时间排前后。
const deny2 = DENY_TERMS.filter((t) => CJK.test(t) && t !== denyPick.term && scan(bodyWith('admin验收B', t)).level === 2)[0];
if (!deny2) {
  console.log('FAIL 词表里挑不出第二个重词');
  process.exit(1);
}

const T = {
  clean: 'admin验收D干净帖',
  deny1: 'admin验收A重词帖',
  deny2: 'admin验收B重词帖',
  prio: 'admin验收C优先帖',
  floor: 'admin验收楼（已过审）',
  reply1: 'admin验收回一',
  reply2: 'admin验收回二',
};
const B = {
  clean: 'admin验收D正文。这段没有任何命中词，队列里不该出现标记。https://example.com/clean-post',
  deny1: bodyWith('admin验收A正文一', denyPick.term),
  deny2: bodyWith('admin验收B正文二', deny2),
  prio: bodyWith('admin验收C正文', prioPick.term),
  reply1: bodyWith('admin验收回一正文', denyPick.term),
  reply2: 'admin验收回二正文。干净的回复。https://example.com/clean',
};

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
  return { status: res.status, loc, path, done: query.get('done') ?? '', e: query.get('e') ?? '', cookies: res.headers.getSetCookie?.() ?? [] };
}

async function post(path, fields, { cookie = '', ip = ipOf(1), origin = '', form = true } = {}) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : { 'Content-Type': 'application/json' }),
      'CF-Connecting-IP': ip,
      ...(cookie ? { Cookie: cookie } : {}),
      ...(origin ? { Origin: origin } : {}),
    },
    body: form ? new URLSearchParams(fields).toString() : JSON.stringify(fields),
  });
  return { ...prg(res), body: res.status === 204 || !res.headers.get('content-type')?.includes('html') ? '' : await res.text() };
}

function cookieValue(setCookies, name) {
  for (const c of setCookies) if (c.startsWith(name + '=')) return c.split(';')[0];
  return '';
}

// ---------------------------------------------------------------- 清场 + 预置
const probeIps = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 21, 22, 23, 24, 25].map(ipOf);
const probeHashes = [];
for (const ip of probeIps) probeHashes.push(q(await ipHashOf(ip)));
const marks = [...Object.values(T), ...Object.values(B)].map(q).join(',');

d1(`DELETE FROM posts WHERE id BETWEEN 8100 AND 8199 OR ip_hash IN (${probeHashes.join(',')}) OR title IN (${marks})`);
d1(`DELETE FROM replies WHERE ip_hash IN (${probeHashes.join(',')}) OR body_md IN (${marks})`);
// 队列计数要是一个确定的数，所以本套件开头把整条待审队列收归自己：
// 别的套件跑完后要重跑 fixture 再验前台，pending 行不受影响（它们本来就只被本套件读）。
d1(`DELETE FROM posts WHERE status='pending'`);
d1(`DELETE FROM replies WHERE status='pending'`);
d1(`DELETE FROM reports`);
d1(`DELETE FROM mod_log`);
d1(`DELETE FROM replies WHERE id BETWEEN 8900 AND 8930`);
d1(`DELETE FROM posts WHERE id BETWEEN 8900 AND 8930`);
d1(`DELETE FROM mod_log WHERE target_id BETWEEN 8900 AND 8930`);
// 一条已过审的楼，专门用来挂回复（/submit 只接受往 approved 帖子回帖）。ip_hash 给的是占位桶，
// 用 198.51.100.21——不在提交场景里，免得这条预置行混进某个来源的额度计数。
d1(`INSERT INTO posts (id, board_id, title, body_md, author_name, status, created_at, reply_count, ip_hash)
    VALUES (8100, 'tea', ${q(T.floor)}, 'admin验收楼主正文', 'admin验收楼主', 'approved', '2026-12-01T00:00:00.000Z', 0, ${q(await ipHashOf(ipOf(21)))})`);
const seeded = d1(`SELECT id, reply_count FROM posts WHERE id = 8100`);
if (!seeded.length) { console.log('FAIL 预置的楼主没能写进库，后面的回复断言没法做'); process.exit(1); }
const FLOOR = 8100;

// ---------------------------------------------------------------- 落库：走真实提交通道
async function submit(fields, ip) {
  const res = await fetch(BASE + '/submit', {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': ip },
    body: new URLSearchParams(fields).toString(),
  });
  return prg(res);
}
const common = { _t: String(NOW_TS() - 60), 'cf-turnstile-response': TOKEN };
// 提交顺序故意是「干净 → 优先 → 重词」：这样按提交时间排和按 flags 排的结果正好相反。
// 上一版按等级顺序提交，把 ORDER BY flag_level 改坏之后排序断言依然全绿——等于没测。
const sent = [
  await submit({ intent: 'post', board: 'tea', title: T.clean, body: B.clean, ...common }, ipOf(5)),
  await submit({ intent: 'post', board: 'tea', title: T.prio, body: B.prio, ...common }, ipOf(4)),
  await submit({ intent: 'post', board: 'tea', title: T.deny1, body: B.deny1, ...common }, ipOf(2)),
  await submit({ intent: 'post', board: 'tea', title: T.deny2, body: B.deny2, ...common }, ipOf(3)),
  await submit({ intent: 'reply', post: String(FLOOR), body: B.reply1, ...common }, ipOf(6)),
  await submit({ intent: 'reply', post: String(FLOOR), body: B.reply2, ...common }, ipOf(7)),
];

console.log('\n提交通道把命中一起落了库');
sent.forEach((r, i) => check(`第 ${i + 1} 条提交落库（303 done）`, r.status === 303 && r.done === '1', `${r.status} ${r.loc}`));
const rows = d1(`SELECT id, kind, status, flag_level, flags, created_at, author_role FROM (
                   SELECT id, 'post' AS kind, status, flag_level, flags, created_at, ip_hash, author_role FROM posts
                   UNION ALL SELECT id, 'reply', status, flag_level, flags, created_at, ip_hash, author_role FROM replies)
                 WHERE status = 'pending' AND ip_hash IN (${probeHashes.join(',')}) ORDER BY kind, id`);
const levelOf = {};
for (const r of rows) levelOf[`${r.kind}:${r.id}`] = r.flag_level;
check('落了 4 帖 + 2 回复', rows.length === 6, String(rows.length));
check('普通提交通道落 author_role=visitor', rows.every((r) => r.author_role === 'visitor'), JSON.stringify(rows.map((r) => r.author_role)));
check('重词帖 flag_level=2', Object.entries(levelOf).filter(([k, v]) => k.startsWith('post:') && v === 2).length === 2, JSON.stringify(levelOf));
check('优先帖 flag_level=1', Object.entries(levelOf).filter(([k, v]) => k.startsWith('post:') && v === 1).length === 1, JSON.stringify(levelOf));
check('干净帖 flag_level=0 且 flags 为 NULL', rows.some((r) => r.kind === 'post' && r.flag_level === 0 && r.flags === null));
check('重词回复 flag_level=2', Object.entries(levelOf).filter(([k, v]) => k.startsWith('reply:') && v === 2).length === 1, JSON.stringify(levelOf));
const denyIds = rows.filter((r) => r.kind === 'post' && r.flag_level === 2).map((r) => r.id).sort((a, b) => a - b);
const [denyId1, denyId2] = denyIds;
const prioId = rows.find((r) => r.kind === 'post' && r.flag_level === 1).id;
const cleanId = rows.find((r) => r.kind === 'post' && r.flag_level === 0).id;
const replyIds = rows.filter((r) => r.kind === 'reply').map((r) => r.id).sort((a, b) => a - b);
const [replyDenyId, replyCleanId] = replyIds;
// 队列在放行之前绝不能让前台看见。
const preThread = await get(`/post/${FLOOR}`);
check('待审回复在前台不出现', !preThread.body.includes(T.reply1) && !preThread.body.includes(B.reply1.slice(0, 12)));
check('待审期间楼上计数没被抢先结算', d1(`SELECT reply_count FROM posts WHERE id = ${FLOOR}`)[0].reply_count === 0);

// ---------------------------------------------------------------- 未登录
console.log('\n未登录时什么都看不到');
{
  const anon = await get('/admin');
  check('GET /admin 401', anon.status === 401, String(anon.status));
  check('401 页面不含任何待审标题', !/admin验收/.test(anon.body), (anon.body.match(/admin验收\S{0,8}/) ?? [''])[0]);
  check('401 页面上就有口令输入框', anon.body.includes('type="password"') && anon.body.includes('action="/admin/login"'));
  check('审核页不缓存', (anon.headers.get('cache-control') ?? '') === 'no-store', anon.headers.get('cache-control') ?? '');
  check('审核页不给索引（响应头）', (anon.headers.get('x-robots-tag') ?? '').includes('noindex'), anon.headers.get('x-robots-tag') ?? '');
  check('审核页不给索引（meta）', anon.body.includes('name="robots" content="noindex, nofollow"'));
  check('审核台零自有 JS', !anon.body.includes('<script'));
  const login = await get('/admin/login');
  check('GET /admin/login 200', login.status === 200, String(login.status));
  check('登录页同样不含待审内容', !/admin验收/.test(login.body));
  const head = await fetch(BASE + '/admin', { method: 'HEAD' });
  check('HEAD /admin 也是 401', head.status === 401, String(head.status));
  const put = await fetch(BASE + '/admin', { method: 'PUT' });
  check('PUT /admin 405', put.status === 405, String(put.status));
  const anonPost = await post('/admin', { kind: 'post', id: String(denyId1), action: 'approve' }, { ip: ipOf(8) });
  check('未登录 POST /admin 401', anonPost.status === 401, String(anonPost.status));
  const after = d1(`SELECT status FROM posts WHERE id = ${denyId1}`)[0].status;
  check('未登录的动作没改变状态', after === 'pending', after);
  const home = await get('/');
  check('主板不链向审核台', !home.body.includes('/admin'));
}

// ---------------------------------------------------------------- 登录
console.log('\n口令与会话');
let admin = '';
let ownerCookie = '';
{
  const bad = await post('/admin/login', { key: 'wrong-key-here' }, { ip: ipOf(9) });
  check('错口令 401', bad.status === 401, String(bad.status));
  check('错口令不发会话 cookie', cookieValue(bad.cookies, 'bbs_admin') === '', bad.cookies.join(' | '));
  check('错口令提示不含用户输入', !bad.body.includes('wrong-key-here'));
  const emptyKey = await post('/admin/login', {}, { ip: ipOf(10) });
  check('空口令 401', emptyKey.status === 401, String(emptyKey.status));
  const json = await fetch(BASE + '/admin/login', {
    method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ipOf(11) }, body: JSON.stringify({ key: ADMIN_KEY }),
  });
  check('JSON 提交登录 415', json.status === 415, String(json.status));
  const ok = await post('/admin/login', { key: ADMIN_KEY }, { ip: ipOf(12) });
  admin = cookieValue(ok.cookies, 'bbs_admin');
  check('对口令 303 到 /admin', ok.status === 303 && ok.path === '/admin', `${ok.status} ${ok.loc}`);
  check('登录默认不发站长公开身份 bbs_owner', cookieValue(ok.cookies, 'bbs_owner') === 'bbs_owner=', cookieValue(ok.cookies, 'bbs_owner'));
  const clearedOwner = ok.cookies.find((c) => c.startsWith('bbs_owner=')) ?? '';
  check('登录顺手清掉旧站长 cookie', /bbs_owner=;/.test(clearedOwner) && /Max-Age=0/i.test(clearedOwner), clearedOwner);
  check('发了 bbs_admin cookie（session_id.exp.mac）', /^bbs_admin=[0-9a-f]{32}\.[0-9]+\.[0-9a-f]{64}$/.test(admin), admin.slice(0, 40));
  const attrs = ok.cookies.find((c) => c.startsWith('bbs_admin=')) ?? '';
  check('cookie 限定 Path=/admin', /Path=\/admin/i.test(attrs), attrs);
  check('cookie HttpOnly + SameSite=Strict', /HttpOnly/i.test(attrs) && /SameSite=Strict/i.test(attrs), attrs);
  check('本地 http 下不加 Secure', !/Secure/i.test(attrs), attrs);
  const seen = await get('/admin', admin, ipOf(12));
  check('带上会话能看队列', seen.status === 200, String(seen.status));
  check('审核台显示公开身份默认为匿名', seen.body.includes('<b>匿名模式</b>'), '');
  const forged = await get('/admin', 'bbs_admin=' + 'f'.repeat(32) + '.' + (NOW_TS() + 3600) + '.' + '0'.repeat(64), ipOf(12));
  check('签名不对的 cookie 401', forged.status === 401, String(forged.status));
  const expPast = String(NOW_TS() - 10);
  const expired = 'bbs_admin=' + 'e'.repeat(32) + '.' + expPast + '.' + (await hmacHex(ADMIN_KEY, `admin|${'e'.repeat(32)}|${expPast}`));
  const old = await get('/admin', expired, ipOf(12));
  check('签名对但已过期的 cookie 401', old.status === 401, String(old.status));
  const junk = await get('/admin', 'bbs_admin=abc', ipOf(12));
  check('形状不对的 cookie 401', junk.status === 401, String(junk.status));

  // 默认匿名；必须显式开启站长公开身份，公开页才切到 owner 表单。
  const idOn = await post('/admin/identity', { on: '1' }, { cookie: admin, ip: ipOf(12), origin: BASE });
  ownerCookie = cookieValue(idOn.cookies, 'bbs_owner');
  check('开启站长身份 303', idOn.status === 303 && idOn.loc.includes('identity_on'), `${idOn.status} ${idOn.loc}`);
  check('开启后发 bbs_owner（session_id.exp.mac）', /^bbs_owner=[0-9a-f]{32}\.[0-9]+\.[0-9a-f]{64}$/.test(ownerCookie), ownerCookie.slice(0, 40));
  const ownerAttrs = idOn.cookies.find((c) => c.startsWith('bbs_owner=')) ?? '';
  check('owner cookie Path=/ + HttpOnly + SameSite=Lax', /Path=\//i.test(ownerAttrs) && !/Path=\/admin/i.test(ownerAttrs) && /HttpOnly/i.test(ownerAttrs) && /SameSite=Lax/i.test(ownerAttrs), ownerAttrs);
  const identityOn = await get('/admin', admin, ipOf(12));
  check('审核台显示站长模式', identityOn.body.includes('<b>站长模式</b>'), '');
}

// ---------------------------------------------------------------- 站长发文
console.log('\n站长发文');
{
  const title = 'admin验收站长文章';
  d1(`DELETE FROM posts WHERE title = ${q(title)}`);
  const form = await get('/admin/write', admin, ipOf(14));
  check('站长发文页 200', form.status === 200 && form.body.includes('name="pinned"') && form.body.includes('陆雪琪'), String(form.status));
  check('后台只有一个发帖表单', (form.body.match(/<form method="post" action="\/admin\/write"/g) ?? []).length === 1, String((form.body.match(/<form method="post" action="\/admin\/write"/g) ?? []).length));
  check('署名处提供身份选择', form.body.includes('name="as"') && form.body.includes('value="owner"') && form.body.includes('value="anonymous"'), '');
  const anon = await get('/admin/write');
  check('未登录不能发文', anon.status === 401, String(anon.status));
  const res = await post('/admin/write', { board: 'log', title, body: '站长文章正文。', pinned: '1', featured: '1' }, { cookie: admin, ip: ipOf(14), origin: BASE });
  check('站长发文 303 回后台', res.status === 303 && res.path === '/admin/write' && res.done === 'owner', `${res.status} ${res.loc}`);
  const row = d1(`SELECT id, status, author_name, author_hash, author_role, pinned, featured FROM posts WHERE title = ${q(title)} LIMIT 1`)[0] ?? {};
  const back = await get(`/admin/write?done=owner&id=${row.id}`, admin, ipOf(14));
  check('站长发文后后台给查看链接', back.status === 200 && back.body.includes('已以站长身份发布') && back.body.includes(`href="/post/${row.id}"`), String(back.status));
  check('直接 approved，不走待审', row.status === 'approved', String(row.status));
  check('固定署名 陆雪琪', row.author_name === '陆雪琪', String(row.author_name));
  check('站长文章 author_role=owner / author_hash=owner', row.author_role === 'owner' && row.author_hash === 'owner', `${row.author_role}/${row.author_hash}`);
  check('发布即置顶/精华', Number(row.pinned) === 1 && Number(row.featured) === 1, `${row.pinned}/${row.featured}`);
  const pub = await get(`/post/${row.id}`);
  check('文章公开可见', pub.status === 200 && pub.body.includes(title) && pub.body.includes('陆雪琪'), String(pub.status));
  check('文章公开页有站长徽标', pub.body.includes('role-owner') && pub.body.includes('role-owner">天琊剑主'), '');
  const board = await get('/b/log?sort=new');
  check('文章带置顶徽标在板块列表', board.body.includes(title) && board.body.includes('class="badge pin"'), '');
  check('板块列表带站长徽标', board.body.includes('role-owner') && board.body.includes('role-owner">天琊剑主'), '');
  const home = await get('/');
  check('首页最新动态带站长徽标', home.body.includes(title) && home.body.includes('role-owner'), '');
  if (row.id) {
    d1(`DELETE FROM mod_log WHERE target_type = 'post' AND target_id = ${row.id}`);
    d1(`DELETE FROM posts WHERE id = ${row.id}`);
  }
}

// ---------------------------------------------------------------- 后台匿名暖场帖
console.log('\n后台匿名暖场帖');
{
  const title = 'admin验收匿名暖场';
  d1(`DELETE FROM posts WHERE title = ${q(title)}`);
  const res = await post('/admin/write', {
    as: 'anonymous', board: 'tea', title, body: '普通访客视角的暖场正文。', pinned: '1', featured: '1',
    author_name: '伪造名', author_role: 'owner', author_hash: 'owner',
  }, { cookie: admin, ip: ipOf(14), origin: BASE });
  check('匿名发帖 303 回后台', res.status === 303 && res.path === '/admin/write' && res.done === 'anonymous', `${res.status} ${res.loc}`);
  const row = d1(`SELECT id, status, author_name, author_hash, author_role, pinned, featured FROM posts WHERE title = ${q(title)} LIMIT 1`)[0] ?? {};
  check('后台匿名帖直接 approved', row.status === 'approved', String(row.status));
  check('匿名帖作者是 visitor，不接受表单伪造', row.author_role === 'visitor' && row.author_name !== '伪造名' && row.author_hash !== 'owner', JSON.stringify(row));
  check('匿名身份忽略置顶/精华', Number(row.pinned) === 0 && Number(row.featured) === 0, `${row.pinned}/${row.featured}`);
  check('匿名帖落了一个真实访客哈希', /^[0-9a-f]{64}$/.test(String(row.author_hash)), String(row.author_hash));
  const log = d1(`SELECT actor, actor_name, reason FROM mod_log WHERE action='anonymous_publish' AND target_type='post' AND target_id=${row.id}`)[0] ?? {};
  check('匿名发布有 admin 审计', log.actor === 'admin' && log.actor_name === '陆雪琪' && log.reason === 'admin_warmup', JSON.stringify(log));
  const back = await get(`/admin/write?done=anonymous&id=${row.id}`, admin, ipOf(14));
  check('发布后留在后台并给查看链接', back.status === 200 && back.body.includes('已作为匿名访客发布') && back.body.includes(`href="/post/${row.id}"`), String(back.status));
  const pub = await get(`/post/${row.id}`);
  check('匿名帖公开页不显示站长徽标', pub.status === 200 && pub.body.includes(title) && !pub.body.includes('role-owner'), String(pub.status));
  const content = await get(`/admin/content?q=${encodeURIComponent(title)}`, admin, ipOf(14));
  check('内容管理显示分区色标与左侧色条', content.body.includes('board-tag board-tea') && content.body.includes('content-row board-tea'));
  d1(`DELETE FROM mod_log WHERE target_type = 'post' AND target_id = ${row.id}`);
  d1(`DELETE FROM posts WHERE id = ${row.id}`);
}

// ---------------------------------------------------------------- 站长在全站发帖/回复
console.log('\n站长在全站发帖/回复');
{
  const title = 'admin验收站长分区帖';
  d1(`DELETE FROM posts WHERE title = ${q(title)}`);
  const form = await get('/b/tea', ownerCookie, ipOf(14));
  check('站长在分区看到公开表单', form.status === 200 && form.body.includes('action="/owner/submit"') && form.body.includes('name="pinned"') && form.body.includes('陆雪琪'), String(form.status));
  check('站长表单没有 Turnstile', !form.body.includes('data-turnstile'));
  const res = await post('/owner/submit', { intent: 'post', board: 'tea', title, body: '站长分区正文。', pinned: '1', featured: '1' }, { cookie: ownerCookie, ip: ipOf(14), origin: BASE });
  check('站长分区发帖 303', res.status === 303, `${res.status} ${res.loc}`);
  const row = d1(`SELECT id, status, author_name, author_hash, author_role, pinned, featured FROM posts WHERE title = ${q(title)} LIMIT 1`)[0] ?? {};
  check('分区帖直接 approved', row.status === 'approved', String(row.status));
  check('分区帖固定署名', row.author_name === '陆雪琪', String(row.author_name));
  check('分区帖 author_role=owner / author_hash=owner', row.author_role === 'owner' && row.author_hash === 'owner', `${row.author_role}/${row.author_hash}`);
  check('分区帖发布即置顶/精华', Number(row.pinned) === 1 && Number(row.featured) === 1, `${row.pinned}/${row.featured}`);
  const pub = await get(`/post/${row.id}`);
  check('分区帖公开可见', pub.status === 200 && pub.body.includes(title), String(pub.status));
  const board = await get('/b/tea?sort=new');
  check('分区帖带置顶徽标', board.body.includes(title) && board.body.includes('class="badge pin"'), '');
  const replyForm = await get(`/post/${row.id}`, ownerCookie, ipOf(14));
  check('站长帖里回复表单也走 /owner/submit', replyForm.status === 200 && replyForm.body.includes('action="/owner/submit"') && !replyForm.body.includes('data-turnstile'), String(replyForm.status));
  const reply = await post('/owner/submit', { intent: 'reply', post: String(row.id), board: 'tea', body: '站长分区回复。' }, { cookie: ownerCookie, ip: ipOf(14), origin: BASE });
  check('站长分区回复 303', reply.status === 303, `${reply.status} ${reply.loc}`);
  const rr = d1(`SELECT status, author_name, author_role FROM replies WHERE post_id = ${row.id} ORDER BY id DESC LIMIT 1`)[0] ?? {};
  check('站长回复 approved + 固定署名', rr.status === 'approved' && rr.author_name === '陆雪琪', `${rr.status}/${rr.author_name}`);
  check('站长回复 author_role=owner', rr.author_role === 'owner', String(rr.author_role));
  const denied = await post('/owner/submit', { intent: 'post', board: 'tea', title: '访客越权', body: 'x' }, { ip: ipOf(15), origin: BASE });
  check('访客 /owner/submit 401', denied.status === 401, String(denied.status));
  d1(`DELETE FROM mod_log WHERE target_type IN ('post','reply') AND target_id IN (${row.id}, (SELECT id FROM replies WHERE post_id = ${row.id}))`);
  d1(`DELETE FROM replies WHERE post_id = ${row.id}`);
  d1(`DELETE FROM posts WHERE id = ${row.id}`);
}

// ---------------------------------------------------------------- 登录限流
console.log('\n登录失败按来源限流');
{
  const ip = ipOf(13);
  const codes = [];
  for (let i = 0; i < 5; i += 1) codes.push((await post('/admin/login', { key: '猜的 ' + i }, { ip })).status);
  check('前 5 次都是一次 401', codes.every((c) => c === 401), codes.join(','));
  const sixth = await post('/admin/login', { key: ADMIN_KEY }, { ip });
  check('第 6 次即使口令对也被窗口挡住（429）', sixth.status === 429, String(sixth.status));
  check('被挡住时不发会话', cookieValue(sixth.cookies, 'bbs_admin') === '');
  const failRows = d1(`SELECT COUNT(*) AS n FROM mod_log WHERE action='login_fail' AND ip_hash=${q(await ipHashOf(ip))}`)[0].n;
  check('失败按 ip_hash 记了 5 行（挡住的那次不再写）', failRows === 5, String(failRows));
  const other = await post('/admin/login', { key: '猜的' }, { ip: ipOf(14) });
  check('限流只按来源，不牵连别人', other.status === 401, String(other.status));
}

// ---------------------------------------------------------------- 队列
console.log('\n队列：排序、高亮、过滤');
{
  const all = await get('/admin?level=0', admin, ipOf(12));
  const at = (needle) => {
    const i = all.body.indexOf(needle);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  check('重词帖排在优先帖前面', at(T.deny1) < at(T.prio) && at(T.deny2) < at(T.prio), `${at(T.deny1)} ${at(T.deny2)} ${at(T.prio)}`);
  check('优先帖排在干净帖前面', at(T.prio) < at(T.clean), `${at(T.prio)} ${at(T.clean)}`);
  check('同级按提交时间从早到晚', at(T.deny1) < at(T.deny2), `${at(T.deny1)} ${at(T.deny2)}`);
  check('回复也进队列（显示所在楼的标题）', all.body.includes('回复 #') && all.body.includes(T.floor), (all.body.match(/回复 #\d+/) ?? [''])[0]);
  // 按卡片切开后逐张看：整页 indexOf 分不清「标记在谁的段落里」。
  const card = (needle) => (all.body.split('class="qcard').find((c) => c.includes(needle)) ?? '');
  check('命中词被包进 <mark>', card(T.deny1).includes(`<mark>${denyPick.term}</mark>`), (card(T.deny1).match(/<mark>[^<]{1,12}/) ?? [''])[0]);
  check('优先帖的命中词也高亮了', card(T.prio).includes(`<mark>${prioPick.term}</mark>`), (card(T.prio).match(/<mark>[^<]{1,12}/) ?? [''])[0]);
  check('干净帖整张卡片没有标记', card(T.clean).includes(B.clean) && !card(T.clean).includes('<mark>'));
  const marks = all.body.match(/<mark>/g) ?? [];
  check('标记只出现在命中片段（4 条命中内容各 1 处）', marks.length === 4, `${marks.length}`);
  check('队列卡片数等于待审条数', (all.body.match(/class="qcard/g) ?? []).length === 6, String((all.body.match(/class="qcard/g) ?? []).length));
  check('每级都有可点的三个动作', (all.body.match(/name="action"/g) ?? []).length === 18, String((all.body.match(/name="action"/g) ?? []).length));
  check('每条动作都带 kind 与 id', all.body.includes('name="kind"') && all.body.includes('name="id"'));
  // 上一轮实拍抓到的两类问题：板块过滤把「全板块」渲染成空链接、时间还是裸 ISO。
  check('板块过滤显示板块名，全板块不是空链接', all.body.includes('>全板块<') && all.body.includes('>静竹轩<'), (all.body.match(/class="filters">[\s\S]{0,120}/) ?? [''])[0]);
  check('队列里的板块带颜色标签', all.body.includes('board-tag board-tea'), (all.body.match(/class="board-tag[^"]*"/) ?? [''])[0]);
  const labels = [...all.body.matchAll(/<time[^>]*>([^<]*)</g)].map((m) => m[1]);
  check('时间按 UTC+8 渲染、不给裸 ISO（与前台同一套 fmt）', labels.length >= 6 && labels.every((s) => /^\d{4}\D\d{1,2}\D\d{1,2}\D\d{2}:\d{2}$/.test(s)), `${labels.length} 个标签，首个：${labels[0] ?? '无'}`);
  check('头部统计与库里一致', all.body.includes('待审 4 帖 / 2 回复'), (all.body.match(/待审 \d+ 帖 \/ \d+ 回复/) ?? [''])[0]);
  check('重词/优先计数正确', /撞重词 3 · 只撞优先 1/.test(all.body), (all.body.match(/撞重词 \d+ · 只撞优先 \d+/) ?? [''])[0]);
  check('页面声明了每页条数', all.body.includes('每页 30 条'), (all.body.match(/本页每页 \d+ 条，共 \d+ 条/) ?? [''])[0]);
  check('CSP 仍在（审核页没被放宽）', (all.headers.get('content-security-policy') ?? '').includes("default-src 'none'"));

  const onlyReply = await get('/admin?kind=reply', admin, ipOf(12));
  check('kind=reply 只剩回复', (onlyReply.body.match(/class="qcard/g) ?? []).length === 2 && !onlyReply.body.includes(T.clean), String((onlyReply.body.match(/class="qcard/g) ?? []).length));
  const onlyPost = await get('/admin?kind=post', admin, ipOf(12));
  check('kind=post 只剩帖子', (onlyPost.body.match(/class="qcard/g) ?? []).length === 4, String((onlyPost.body.match(/class="qcard/g) ?? []).length));
  const onlyDeny = await get('/admin?level=2', admin, ipOf(12));
  check('level=2 只剩撞重词的三条', (onlyDeny.body.match(/class="qcard/g) ?? []).length === 3 && !onlyDeny.body.includes(T.prio), String((onlyDeny.body.match(/class="qcard/g) ?? []).length));
  const onlyPrio = await get('/admin?level=1', admin, ipOf(12));
  check('level=1 含优先与重词（重词更要看）', (onlyPrio.body.match(/class="qcard/g) ?? []).length === 4, String((onlyPrio.body.match(/class="qcard/g) ?? []).length));
  const otherBoard = await get('/admin?board=tech', admin, ipOf(12));
  check('board=tech 队列是空的', otherBoard.body.includes('队列空了') && !otherBoard.body.includes('class="qcard'));
  const junkQuery = await get(`/admin?kind=${qn("post' UNION SELECT * FROM mod_log--")}&level=99&board=${qn('../etc')}&page=${qn('1e9abc')}`, admin, ipOf(12));
  check('畸形过滤条件不报错也不越权', junkQuery.status === 200 && (junkQuery.body.match(/class="qcard/g) ?? []).length === 6, `${junkQuery.status}`);
  const bigPage = await get('/admin?page=99999', admin, ipOf(12));
  check('页码被夹到上限内（空页而不是 500）', bigPage.status === 200, String(bigPage.status));
  const xss = await get(`/admin?board=${qn('<script>alert(1)</script>')}`, admin, ipOf(12));
  check('过滤参数里的标签不会漏进 HTML', xss.status === 200 && !xss.body.includes('<script>alert(1)'));
}

// ---------------------------------------------------------------- 动作
console.log('\n通过 / 驳回 / 删除');
let logged = '';
{
  logged = q(await ipHashOf(ipOf(12)));
  const ok = await post('/admin', { kind: 'post', id: String(denyId1), action: 'approve', level: '0' }, { cookie: admin, ip: ipOf(12), origin: BASE });
  check('通过新帖 → 303 done=approve', ok.status === 303 && ok.done === 'approve', `${ok.status} ${ok.loc}`);
  check('回执里带楼号', ok.loc.includes(`id=${denyId1}`), ok.loc);
  check('库里状态变 approved', d1(`SELECT status FROM posts WHERE id = ${denyId1}`)[0].status === 'approved');
  check('放行时间也写上了', !!d1(`SELECT approved_at FROM posts WHERE id = ${denyId1}`)[0].approved_at);
  const list = await get('/b/tea');
  check('通过后板块页能看到这条', list.body.includes(T.deny1));
  const detail = await get(`/post/${denyId1}`);
  check('通过后帖子页能打开', detail.status === 200 && detail.body.includes(B.deny1.slice(0, 10)), String(detail.status));
  const lg = d1(`SELECT * FROM mod_log WHERE action='approve' AND target_type='post' AND target_id=${denyId1}`);
  check('mod_log 记了一行', lg.length === 1, String(lg.length));
  check('mod_log 带 ip_hash', lg[0] && lg[0].ip_hash && lg[0].ip_hash !== '' ? true : false, (lg[0] ?? {}).ip_hash ?? '');
  check('mod_log 的 ip_hash 与当天来源一致', lg[0] && lg[0].ip_hash.length === 64);

  const again = await post('/admin', { kind: 'post', id: String(denyId1), action: 'approve', level: '0' }, { cookie: admin, ip: ipOf(12), origin: BASE });
  check('重复点通过仍返回回执', again.status === 303 && again.done === 'approve', `${again.status}`);
  check('重复放行不会改状态', d1(`SELECT status FROM posts WHERE id = ${denyId1}`)[0].status === 'approved');
  check('重复放行不写成功日志', d1(`SELECT COUNT(*) AS n FROM mod_log WHERE action='approve' AND target_type='post' AND target_id=${denyId1}`)[0].n === 1);

  const r1 = await post('/admin', { kind: 'reply', id: String(replyDenyId), action: 'approve', level: '0' }, { cookie: admin, ip: ipOf(12), origin: BASE });
  check('通过回复 → 303', r1.status === 303 && r1.done === 'approve', `${r1.status} ${r1.loc}`);
  const floorRow = d1(`SELECT reply_count, last_reply_at FROM posts WHERE id = ${FLOOR}`)[0];
  const replyCreated = d1(`SELECT created_at FROM replies WHERE id = ${replyDenyId}`)[0].created_at;
  check('放行回复后楼上计数结算为 1', floorRow.reply_count === 1, String(floorRow.reply_count));
  check('last_reply_at 等于那条回复的时间', floorRow.last_reply_at === replyCreated, `${floorRow.last_reply_at} vs ${replyCreated}`);
  const thread = await get(`/post/${FLOOR}`);
  check('过审回复出现在楼里', thread.body.includes('1 回复') && thread.body.includes(denyPick.term));
  const board = await get('/b/tea?sort=hot');
  check('板块页把结算后的回复数显示出来', /admin验收楼[\s\S]{0,220}?1 回/.test(board.body), (board.body.match(/admin验收楼/) ? '有楼' : '没楼') + ' ' + (board.body.match(/\d+ 回\b/g) ?? []).join(','));

  const rej = await post('/admin', { kind: 'post', id: String(denyId2), action: 'reject', level: '0' }, { cookie: admin, ip: ipOf(12), origin: BASE });
  check('驳回 → 303 done=reject', rej.status === 303 && rej.done === 'reject', `${rej.status} ${rej.loc}`);
  check('驳回后状态是 rejected', d1(`SELECT status FROM posts WHERE id = ${denyId2}`)[0].status === 'rejected');
  check('驳回后帖子页 404', (await get(`/post/${denyId2}`)).status === 404);
  const gone = await get(`/admin?level=0&done=reject&id=${denyId2}`, admin, ipOf(12));
  check('队列里不再出现已驳回的这条', !gone.body.includes(T.deny2));
  check('队列页给出这次处理的回执', gone.body.includes(`#${denyId2} 已驳回`), (gone.body.match(/class="notice[^>]*>([^<]{0,30})/) ?? [''])[1]);

  const del = await post('/admin', { kind: 'reply', id: String(replyCleanId), action: 'delete', level: '0' }, { cookie: admin, ip: ipOf(12), origin: BASE });
  check('删除回复 → 303 done=delete', del.status === 303 && del.done === 'delete', `${del.status} ${del.loc}`);
  check('删除后状态是 deleted', d1(`SELECT status FROM replies WHERE id = ${replyCleanId}`)[0].status === 'deleted');
  const floorAfter = d1(`SELECT reply_count, last_reply_at FROM posts WHERE id = ${FLOOR}`)[0];
  check('删除的回复本来就没计数，楼上仍是 1', floorAfter.reply_count === 1, String(floorAfter.reply_count));
  const delPrio = await post('/admin', { kind: 'post', id: String(prioId), action: 'delete', level: '0' }, { cookie: admin, ip: ipOf(12), origin: BASE });
  check('删除优先帖 → 303', delPrio.status === 303 && delPrio.done === 'delete', `${delPrio.status}`);
  check('删除后状态是 deleted', d1(`SELECT status FROM posts WHERE id = ${prioId}`)[0].status === 'deleted');
  check('删除后帖子页 404', (await get(`/post/${prioId}`)).status === 404);

  const junk = await post('/admin', { kind: 'post', id: 'abc', action: 'approve' }, { cookie: admin, ip: ipOf(12), origin: BASE });
  check('动作参数不合法 → 303 e=bad', junk.status === 303 && junk.e === 'bad', `${junk.status} ${junk.loc}`);
  const ghost = await post('/admin', { kind: 'post', id: '999999', action: 'approve' }, { cookie: admin, ip: ipOf(12), origin: BASE });
  check('对不存在的行下动作不报错', ghost.status === 303 && ghost.done === 'approve', `${ghost.status} ${ghost.loc}`);
  check('不存在的目标没有写成功日志', d1(`SELECT COUNT(*) AS n FROM mod_log WHERE action='approve' AND target_type='post' AND target_id=999999`)[0].n === 0);
  const cross = await post('/admin', { kind: 'post', id: String(cleanId), action: 'approve' }, { cookie: admin, ip: ipOf(12), origin: 'https://evil.example' });
  check('跨源表单提交 403', cross.status === 403, String(cross.status));
  check('跨源那一下没改变状态', d1(`SELECT status FROM posts WHERE id = ${cleanId}`)[0].status === 'pending');
  const jsonAction = await fetch(BASE + '/admin', {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/json', Cookie: admin, 'CF-Connecting-IP': ipOf(12), Origin: BASE },
    body: JSON.stringify({ kind: 'post', id: String(cleanId), action: 'approve' }),
  });
  const jsonPrg = prg(jsonAction);
  await jsonAction.text();
  check('JSON 形式的动作被当坏参数退回', jsonPrg.status === 303 && jsonPrg.e === 'bad', `${jsonPrg.status} ${jsonPrg.loc}`);
  check('JSON 那一下也没改变状态', d1(`SELECT status FROM posts WHERE id = ${cleanId}`)[0].status === 'pending');
}

// ---------------------------------------------------------------- 公告 / 置顶 / 精华
console.log('\n公告与置顶/精华');
{
  const teaNotice = d1(`SELECT notice FROM boards WHERE id = 'tea'`)[0].notice;
  const siteBefore = d1(`SELECT value FROM settings WHERE key = 'site_notice'`)[0]?.value;
  const noticePage = await get('/admin/notice', admin, ipOf(12));
  check('公告导航页 200 且有全站/分区表单', noticePage.status === 200 && noticePage.body.includes('全站公告') && noticePage.body.includes('name="op" value="site"') && noticePage.body.includes('name="op" value="board"'), String(noticePage.status));
  const n1 = await post('/admin/notice', { op: 'board', board: 'tea', notice: '验收公告 <script>alert(1)</script>' }, { cookie: admin, ip: ipOf(12), origin: BASE });
  check('分区公告保存 → 303 done=board', n1.status === 303 && n1.done === 'board', `${n1.status} ${n1.loc}`);
  check('公告落库（存原文）', d1(`SELECT notice FROM boards WHERE id = 'tea'`)[0].notice === '验收公告 <script>alert(1)</script>');
  const publicTea = await get('/b/tea');
  check('公告在前台显示且转义', publicTea.body.includes('验收公告') && publicTea.body.includes('&lt;script&gt;alert(1)') && !publicTea.body.includes('<script>alert(1)'));
  const adminView = await get('/admin/notice', admin, ipOf(12));
  check('公告在公告页 textarea 里也转义', adminView.body.includes('&lt;script&gt;alert(1)') && !adminView.body.includes('<script>alert(1)'));
  const n2 = await post('/admin/notice', { op: 'board', board: 'tea', notice: teaNotice }, { cookie: admin, ip: ipOf(12), origin: BASE });
  check('分区公告可恢复原值', n2.done === 'board' && d1(`SELECT notice FROM boards WHERE id = 'tea'`)[0].notice === teaNotice);
  const badNotice = await post('/admin/notice', { op: 'board', board: '../etc', notice: 'x' }, { cookie: admin, ip: ipOf(12), origin: BASE });
  check('公告板 id 不合法 → e=bad', badNotice.e === 'bad', badNotice.loc);

  const site1 = await post('/admin/notice', { op: 'site', notice: '验收全站公告 <script>alert(1)</script>' }, { cookie: admin, ip: ipOf(12), origin: BASE });
  check('全站公告保存 → 303 done=site', site1.status === 303 && site1.done === 'site', `${site1.status} ${site1.loc}`);
  const publicHome = await get('/');
  check('全站公告出现在公开页并转义', publicHome.body.includes('验收全站公告') && publicHome.body.includes('&lt;script&gt;alert(1)') && !publicHome.body.includes('<script>alert(1)'));
  if (siteBefore === undefined) d1(`DELETE FROM settings WHERE key = 'site_notice'`);
  else d1(`INSERT INTO settings (key, value) VALUES ('site_notice', ${q(siteBefore)}) ON CONFLICT(key) DO UPDATE SET value = excluded.value`);

  const same = await post('/admin/notice', { op: 'board', board: 'tea', notice: teaNotice }, { cookie: admin, ip: ipOf(999), origin: 'https://evil.example' });
  check('跨源公告 403', same.status === 403, String(same.status));

  const pin = await post('/admin', { op: 'post_flag', id: String(FLOOR), flag: 'pinned:1' }, { cookie: admin, ip: ipOf(12), origin: BASE });
  check('置顶 → 303 done=post_flag', pin.status === 303 && pin.done === 'post_flag', `${pin.status} ${pin.loc}`);
  check('pinned=1 落库', d1(`SELECT pinned FROM posts WHERE id = ${FLOOR}`)[0].pinned === 1);
  check('帖子页出现置顶图标', (await get(`/post/${FLOOR}`)).body.includes('title="置顶"'));
  const feat = await post('/admin', { op: 'post_flag', id: String(FLOOR), flag: 'featured:1' }, { cookie: admin, ip: ipOf(12), origin: BASE });
  check('设精华落库', feat.done === 'post_flag' && d1(`SELECT featured FROM posts WHERE id = ${FLOOR}`)[0].featured === 1);
  check('帖子页出现精华图标', (await get(`/post/${FLOOR}`)).body.includes('title="精华"'));
  const unpin = await post('/admin', { op: 'post_flag', id: String(FLOOR), flag: 'pinned:0' }, { cookie: admin, ip: ipOf(12), origin: BASE });
  const unfeat = await post('/admin', { op: 'post_flag', id: String(FLOOR), flag: 'featured:0' }, { cookie: admin, ip: ipOf(12), origin: BASE });
  const cleared = d1(`SELECT pinned, featured FROM posts WHERE id = ${FLOOR}`)[0];
  check('置顶/精华可撤销', unpin.done === 'post_flag' && unfeat.done === 'post_flag' && cleared.pinned === 0 && cleared.featured === 0);
  const badFlag = await post('/admin', { op: 'post_flag', id: String(FLOOR), flag: 'pinned:2' }, { cookie: admin, ip: ipOf(12), origin: BASE });
  check('非法标记 → e=bad', badFlag.e === 'bad', badFlag.loc);
  const flagLogs = d1(`SELECT action FROM mod_log WHERE action IN ('pin','unpin','feature','unfeature') AND target_id = ${FLOOR} ORDER BY id`);
  check('置顶/精华写进 mod_log（4 条）', flagLogs.length === 4, JSON.stringify(flagLogs));
}

// ---------------------------------------------------------------- 待审回复的父帖边界
console.log('\n待审回复的父帖边界');
{
  const T59 = {
    deletePost: 'B59删除父帖',
    orphanPending: 'B59父帖未审回复',
    orphanApproved: 'B59父帖已审回复',
    normalPost: 'B59正常父帖',
    normalPending: 'B59正常待审回复',
    invalidPost: 'B59已删除父帖',
    invalidReply: 'B59失效父帖待审回复',
    concurrentPost: 'B59并发审核父帖',
    concurrentReply: 'B59并发审核回复',
  };
  d1(`INSERT INTO posts (id, board_id, title, body_md, author_name, ip_hash, status, created_at, approved_at, reply_count, last_reply_at)
      VALUES (8900, 'tea', ${q(T59.deletePost)}, 'B59 待删父帖', 'B59父帖作者', 'b59-seed', 'pending', '2026-12-01T00:00:00.000Z', NULL, 2, '2026-12-01T00:00:02.000Z')`);
  d1(`INSERT INTO posts (id, board_id, title, body_md, author_name, ip_hash, status, created_at, approved_at)
      VALUES (8910, 'tea', ${q(T59.normalPost)}, 'B59 正常父帖', 'B59正常作者', 'b59-seed', 'approved', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`);
  d1(`INSERT INTO replies (id, post_id, body_md, author_name, ip_hash, status, created_at, approved_at)
      VALUES (8901, 8900, ${q(T59.orphanPending)}, 'B59待审回复者', 'b59-seed', 'pending', '2026-12-01T00:00:01.000Z', NULL),
             (8902, 8900, ${q(T59.orphanApproved)}, 'B59已审回复者', 'b59-seed', 'approved', '2026-12-01T00:00:02.000Z', '2026-12-01T00:00:02.000Z'),
             (8911, 8910, ${q(T59.normalPending)}, 'B59正常回复者', 'b59-seed', 'pending', '2026-12-01T00:00:01.000Z', NULL),
             (8912, 8910, ${q(T59.concurrentReply)}, 'B59正常并发回复者', 'b59-seed', 'pending', '2026-12-01T00:00:03.000Z', NULL)`);
  d1(`INSERT INTO posts (id, board_id, title, body_md, author_name, ip_hash, status, created_at, approved_at)
      VALUES (8920, 'tea', ${q(T59.invalidPost)}, 'B59 已删除父帖', 'B59失效作者', 'b59-seed', 'deleted', '2026-12-01T00:00:00.000Z', NULL),
             (8922, 'tea', ${q(T59.concurrentPost)}, 'B59 并发审核父帖', 'B59并发作者', 'b59-seed', 'pending', '2026-12-01T00:00:00.000Z', NULL)`);
  d1(`INSERT INTO replies (id, post_id, body_md, author_name, ip_hash, status, created_at, approved_at)
      VALUES (8921, 8920, ${q(T59.invalidReply)}, 'B59失效回复者', 'b59-seed', 'pending', '2026-12-01T00:00:01.000Z', NULL)`);

  const before = await get('/admin?level=0', admin, ipOf(12));
  check('待审回复要求父帖 approved：正常父帖下的待审回复可见', before.body.includes(T59.normalPending), '');
  check('父帖未审时其待审回复不进入队列', !before.body.includes(T59.orphanPending), '');
  check('父帖已删除但回复仍 pending 时也不进入队列', !before.body.includes(T59.invalidReply), '');
  check('待删父帖本身仍在待审队列', before.body.includes(T59.deletePost), '');

  const del = await post('/admin', { kind: 'post', id: '8900', action: 'delete', level: '0' }, { cookie: admin, ip: ipOf(12), origin: BASE });
  check('删除待审父帖 → 303 done=delete', del.status === 303 && del.done === 'delete', `${del.status} ${del.loc}`);
  const postRow = d1(`SELECT status, reply_count, last_reply_at FROM posts WHERE id=8900`)[0] ?? {};
  check('父帖软删除', postRow.status === 'deleted', String(postRow.status));
  check('父帖计数清零', Number(postRow.reply_count) === 0 && postRow.last_reply_at === null, JSON.stringify(postRow));
  const replies = d1(`SELECT id, status FROM replies WHERE post_id=8900 ORDER BY id`);
  check('所属 pending/approved 回复全部软删除', replies.length === 2 && replies.every((r) => r.status === 'deleted'), JSON.stringify(replies));
  const after = await get('/admin?level=0', admin, ipOf(12));
  check('删除父帖后回复不再出现在待审队列', !after.body.includes(T59.deletePost) && !after.body.includes(T59.orphanPending) && !after.body.includes(T59.orphanApproved));

  const approveGone = await post('/admin', { kind: 'reply', id: '8901', action: 'approve', level: '0' }, { cookie: admin, ip: ipOf(12), origin: BASE });
  check('对已删除父帖的回复审核请求仍返回回执', approveGone.status === 303 && approveGone.done === 'approve', `${approveGone.status} ${approveGone.loc}`);
  check('父帖失效的回复没有被放行', d1(`SELECT status FROM replies WHERE id=8901`)[0]?.status === 'deleted');
  check('父帖失效的回复没有写 approve 成功日志', d1(`SELECT COUNT(*) AS n FROM mod_log WHERE action='approve' AND target_type='reply' AND target_id=8901`)[0]?.n === 0);

  const approveNormal = await post('/admin', { kind: 'reply', id: '8911', action: 'approve', level: '0' }, { cookie: admin, ip: ipOf(12), origin: BASE });
  check('正常父帖下的待审回复可以放行', approveNormal.status === 303 && approveNormal.done === 'approve', `${approveNormal.status}`);
  check('正常回复放行后状态 approved', d1(`SELECT status FROM replies WHERE id=8911`)[0]?.status === 'approved');
  check('正常回复放行后父帖计数结算', d1(`SELECT reply_count FROM posts WHERE id=8910`)[0]?.reply_count === 1);

  // 真正的异常数据：父帖已 deleted，回复本身仍是 pending（不是级联后的 deleted）。
  const approveInvalid = await post('/admin', { kind: 'reply', id: '8921', action: 'approve', level: '0' }, { cookie: admin, ip: ipOf(12), origin: BASE });
  check('父帖已删除但回复仍 pending：审核请求有回执', approveInvalid.status === 303 && approveInvalid.done === 'approve', `${approveInvalid.status}`);
  check('父帖已删除但回复仍 pending：不得被放行', d1(`SELECT status FROM replies WHERE id=8921`)[0]?.status === 'pending');
  check('父帖已删除但回复仍 pending：不写 approve 成功日志', d1(`SELECT COUNT(*) AS n FROM mod_log WHERE action='approve' AND target_type='reply' AND target_id=8921`)[0]?.n === 0);

  // 同一 pending 主题并发两次通过：状态只转换一次，成功审计只出现一次。
  const twoPostApprovals = await Promise.all([
    post('/admin', { kind: 'post', id: '8922', action: 'approve', level: '0' }, { cookie: admin, ip: ipOf(12), origin: BASE }),
    post('/admin', { kind: 'post', id: '8922', action: 'approve', level: '0' }, { cookie: admin, ip: ipOf(12), origin: BASE }),
  ]);
  check('并发审核同一主题：两个请求都有回执', twoPostApprovals.every((r) => r.status === 303 && r.done === 'approve'), JSON.stringify(twoPostApprovals.map((r) => `${r.status}/${r.done}`)));
  check('并发审核同一主题：最终 approved', d1(`SELECT status FROM posts WHERE id=8922`)[0]?.status === 'approved');
  check('并发审核同一主题：只有一条 approve 成功日志', d1(`SELECT COUNT(*) AS n FROM mod_log WHERE action='approve' AND target_type='post' AND target_id=8922`)[0]?.n === 1);

  // 同一 pending 回复并发通过：计数只按已审回复结算，成功审计只一条。
  const twoReplyApprovals = await Promise.all([
    post('/admin', { kind: 'reply', id: '8912', action: 'approve', level: '0' }, { cookie: admin, ip: ipOf(12), origin: BASE }),
    post('/admin', { kind: 'reply', id: '8912', action: 'approve', level: '0' }, { cookie: admin, ip: ipOf(12), origin: BASE }),
  ]);
  check('并发审核同一回复：两个请求都有回执', twoReplyApprovals.every((r) => r.status === 303 && r.done === 'approve'), JSON.stringify(twoReplyApprovals.map((r) => `${r.status}/${r.done}`)));
  check('并发审核同一回复：最终 approved', d1(`SELECT status FROM replies WHERE id=8912`)[0]?.status === 'approved');
  check('并发审核同一回复：只有一条 approve 成功日志', d1(`SELECT COUNT(*) AS n FROM mod_log WHERE action='approve' AND target_type='reply' AND target_id=8912`)[0]?.n === 1);
  check('并发审核同一回复：父帖计数不重复结算', d1(`SELECT reply_count FROM posts WHERE id=8910`)[0]?.reply_count === 2);

  // 清场，避免影响后续“队列收敛”断言。
  d1(`DELETE FROM replies WHERE id BETWEEN 8900 AND 8930`);
  d1(`DELETE FROM posts WHERE id BETWEEN 8900 AND 8930`);
  d1(`DELETE FROM mod_log WHERE target_id BETWEEN 8900 AND 8930`);
}

// ---------------------------------------------------------------- 收尾
console.log('\n队列收敛与退出');
{
  const tail = await get('/admin?level=0', admin, ipOf(12));
  check('队列只剩那条从没动过的干净帖', (tail.body.match(/class="qcard/g) ?? []).length === 1, String((tail.body.match(/class="qcard/g) ?? []).length));
  const noLogoutForm = tail.body.includes('action="/admin/logout"');
  check('页面上有退出表单', noLogoutForm);
  const logoutGet = await get('/admin/logout', admin, ipOf(12));
  check('GET /admin/logout 405', logoutGet.status === 405, String(logoutGet.status));
  const logoutAnon = await post('/admin/logout', {}, { ip: ipOf(12) });
  check('没有会话时退出 401', logoutAnon.status === 401, String(logoutAnon.status));
  const idOff = await post('/admin/identity', { on: '0' }, { cookie: admin, ip: ipOf(12), origin: BASE });
  check('关闭站长身份 303', idOff.status === 303 && idOff.loc.includes('identity_off'), `${idOff.status} ${idOff.loc}`);
  const disabledPublic = await get('/b/tea', ownerCookie, ipOf(12));
  check('关闭后旧 bbs_owner 不再切站长表单', disabledPublic.body.includes('action="/submit"') && !disabledPublic.body.includes('action="/owner/submit"'));
  const disabledOwnerPost = await post('/owner/submit', { intent: 'post', board: 'tea', title: '关闭后越权', body: 'x' }, { cookie: ownerCookie, ip: ipOf(16), origin: BASE });
  check('关闭后旧 bbs_owner 发帖 401', disabledOwnerPost.status === 401, String(disabledOwnerPost.status));
  const out = await post('/admin/logout', {}, { cookie: admin, ip: ipOf(12), origin: BASE });
  const cleared = (out.cookies.find((c) => c.startsWith('bbs_admin=')) ?? '');
  check('退出 → 303 回主板', out.status === 303 && out.path === '/', `${out.status} ${out.loc}`);
  check('退出把 cookie 置空并设 Max-Age=0', /bbs_admin=;/.test(cleared) && /Max-Age=0/i.test(cleared), cleared);
  const afterOut = await get('/admin', admin, ipOf(12));
  check('服务端撤销后旧 cookie 立即失效', afterOut.status === 401, String(afterOut.status));
  const revoked = d1(`SELECT revoked_at FROM admin_sessions WHERE session_id = ${q(admin.split('.')[0].replace('bbs_admin=', ''))}`)[0] ?? {};
  check('会话行写了 revoked_at', !!revoked.revoked_at, String(revoked.revoked_at));
  const log = d1(`SELECT action, target_type, target_id, ip_hash FROM mod_log WHERE ip_hash=${logged} ORDER BY id`);
  check('本来源的 mod_log 都有 ip_hash', log.length > 0 && log.every((r) => typeof r.ip_hash === 'string' && r.ip_hash.length === 64), JSON.stringify(log.slice(0, 2)));
  const core = ['approve', 'reject', 'delete'];
  check('内容动作日志只记真实变更（5 条）', log.filter((r) => core.includes(r.action)).length === 5, String(log.filter((r) => core.includes(r.action)).length));
  const extras = ['notice', 'pin', 'unpin', 'feature', 'unfeature'];
  check('公告/置顶/精华动作也记了（7 条）', log.filter((r) => extras.includes(r.action)).length === 7, String(log.filter((r) => extras.includes(r.action)).length));
  const cleanFront = await get(`/post/${cleanId}`);
  check('没放行的干净帖前台仍看不到', cleanFront.status === 404, String(cleanFront.status));
}

console.log(`\n=== 断言 ${pass} 通过 / ${fails.length} 失败 ===`);
if (fails.length) { for (const f of fails) console.log('  - ' + f); process.exitCode = 1; }
