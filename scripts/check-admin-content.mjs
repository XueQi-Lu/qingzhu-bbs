// B5.2 内容管理专项：全量查询、筛选、分页、编辑、删除、置顶/精华与作者保持。
// 跑法：npm run dev（本地）+ npm run db:reset:local && npm run db:fixture:local，然后 npm run check:admin-content。
// 只打本地 dev，不碰远端。
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { authorHash, signVisitor } from '../src/security.ts';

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
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const n = (v) => Number(v ?? 0);
const ipOf = (x) => `198.51.100.${x}`;
const NOW = () => Math.floor(Date.now() / 1000);
const TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';

function d1(sql) {
  let out;
  try {
    out = execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', 'bbs', '--local', '--command', sql, '--json'], {
      encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch (err) {
    throw new Error('d1 调用失败：' + (String(err.stdout ?? '') + String(err.stderr ?? '')).slice(0, 400));
  }
  const start = out.search(/[\[{]/);
  const json = JSON.parse(out.slice(start));
  const first = Array.isArray(json) ? (json[0] ?? {}) : json;
  if (first.error) throw new Error('d1 报错：' + first.error.text);
  return first.results ?? [];
}

async function get(path, cookie = '') {
  const res = await fetch(BASE + path, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
  return { status: res.status, body: await res.text(), headers: res.headers, cookies: res.headers.getSetCookie?.() ?? [] };
}
async function post(path, fields, cookie = '', origin = BASE, ip = ipOf(71)) {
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
  } catch { /* 交给断言 */ }
  return { status: res.status, loc, done, e, body: await res.text(), cookies: res.headers.getSetCookie?.() ?? [] };
}
function cookieValue(cookies, name) {
  for (const c of cookies) if (c.startsWith(name + '=')) return c.split(';')[0];
  return '';
}

const P = 8500;
const RX = 8600;
const ATT = 8700;
const ATT_REPLY = 8701;
const ATT_REPORT = 8470;
const ATT_REPORT_REPLY = 8471;
const XSS = 8536;
const REPORT_ID = 8460;
const REPORT_POST = 8540;
const REPORT_REPLY = 8541;
const T = {
  prefix: 'B52内容',
  edit: 'B52内容 02 编辑前',
  editNew: 'B52内容 02 编辑后',
  ownerEdit: 'B52内容 00 站长编辑前',
  ownerEditNew: 'B52内容 00 站长编辑后',
  replyEdit: 'B52内容 回复 编辑前',
  replyEditNew: 'B52内容 回复 编辑后',
  deletePost: 'B52内容 34 待删帖',
  xss: 'B52XSS <script>alert(1)</script>',
  authorDelete: 'B56作者删帖',
  authorReply: 'B56作者删帖回复',
  reportPost: 'B56举报删帖',
  reportReply: 'B56举报删帖回复',
  noReplyTitle: 'B52内容 33',
};
const ids = Array.from({ length: 36 }, (_, i) => P + i);
const marks = [T.prefix, T.edit, T.editNew, T.ownerEdit, T.ownerEditNew, T.replyEdit, T.replyEditNew, T.deletePost, T.xss, T.authorDelete, T.authorReply, T.reportPost, T.reportReply, T.noReplyTitle].map(q).join(',');
const AUTHOR_VID = 'e'.repeat(32);
const AUTHOR_COOKIE = 'bbs_vid=' + encodeURIComponent(await signVisitor(SALT, AUTHOR_VID));
const AUTHOR_HASH = await authorHash(SALT, AUTHOR_VID);

d1(`DELETE FROM attachments WHERE id IN (${ATT},${ATT_REPLY},${ATT_REPORT},${ATT_REPORT_REPLY}) OR target_type IN ('post','reply') AND target_id BETWEEN ${P} AND ${P + 60}`);
d1(`DELETE FROM reports WHERE id = ${REPORT_ID}`);
d1(`DELETE FROM replies WHERE id BETWEEN ${RX} AND ${RX + 20} OR body_md LIKE 'B52内容%' OR body_md LIKE 'B56%'`);
d1(`DELETE FROM posts WHERE id BETWEEN ${P} AND ${P + 60} OR title LIKE 'B52内容%' OR title LIKE 'B56%' OR title = ${q(T.xss)}`);
d1(`DELETE FROM mod_log WHERE target_id BETWEEN ${P} AND ${P + 60} OR target_id BETWEEN ${RX} AND ${RX + 20} OR target_id IN (${REPORT_ID},${ATT_REPORT},${ATT_REPORT_REPLY})`);

const rows = [];
for (let i = 0; i < 36; i += 1) {
  const id = P + i;
  const board = i < 18 ? 'tea' : 'tech';
  const role = i < 2 ? 'owner' : 'visitor';
  const author = role === 'owner' ? '陆雪琪' : `B52访客${i}`;
  const hash = role === 'owner' ? 'owner' : `b52-${i}`;
  const title = i === 2 ? T.edit : i === 0 ? T.ownerEdit : `${T.prefix} ${String(i).padStart(2, '0')}`;
  const body = `${T.prefix} 正文 ${i}；用于验证全量查询和分页。`;
  const created = new Date(Date.UTC(2026, 11, 2, 0, 0, i)).toISOString();
  rows.push(`INSERT INTO posts (id, board_id, title, slug, body_md, author_name, author_hash, author_role, ip_hash, status, created_at, approved_at)
             VALUES (${id}, '${board}', ${q(title)}, NULL, ${q(body)}, ${q(author)}, ${q(hash)}, '${role}', 'b52-seed', 'approved', ${q(created)}, ${q(created)})`);
}
const post8500 = rows.find((r) => r.includes(`(${P},`));
const post8501 = rows.find((r) => r.includes(`(${P + 1},`));
const post8534 = rows.find((r) => r.includes(`(${P + 34},`));
// 8534 待删帖 + 一条回复/附件；8535 删除回复计数测试。
const extraPosts = [
  `INSERT INTO posts (id, board_id, title, slug, body_md, author_name, author_hash, author_role, ip_hash, status, created_at, approved_at, reply_count, last_reply_at)
   VALUES (${P + 34}, 'tech', ${q(T.deletePost)}, NULL, 'B52 删除帖子正文', 'B52访客34', 'b52-34', 'visitor', 'b52-seed', 'approved', '2026-12-02T00:00:34.000Z', '2026-12-02T00:00:34.000Z', 1, '2026-12-03T00:00:00.000Z')`,
  `INSERT INTO posts (id, board_id, title, slug, body_md, author_name, author_hash, author_role, ip_hash, status, created_at, approved_at, reply_count, last_reply_at)
   VALUES (${P + 35}, 'tech', '${T.prefix} 35 计数帖', NULL, 'B52 计数正文', 'B52访客35', 'b52-35', 'visitor', 'b52-seed', 'approved', '2026-12-02T00:00:35.000Z', '2026-12-02T00:00:35.000Z', 2, '2026-12-03T00:00:02.000Z')`,
  `INSERT INTO posts (id, board_id, title, slug, body_md, author_name, author_hash, author_role, ip_hash, status, created_at, approved_at)
   VALUES (${XSS}, 'tea', ${q(T.xss)}, NULL, 'B52 XSS 正文', 'B52XSS', 'b52-xss', 'visitor', 'b52-seed', 'approved', '2026-12-02T00:00:36.000Z', '2026-12-02T00:00:36.000Z')`,
];
// 去掉 8500/8501/8534/8535 的重复基础行，下面重新插入带计数的版本。
const filteredRows = rows.filter((r) => !r.includes(`(${P},`) && !r.includes(`(${P + 1},`) && !r.includes(`(${P + 34},`) && !r.includes(`(${P + 35},`));
const seedReplies = [
  `INSERT INTO replies (id, post_id, body_md, author_name, author_hash, author_role, ip_hash, status, created_at, approved_at)
   VALUES (${RX}, ${P}, ${q(T.replyEdit)}, 'B52回复者', 'b52-r0', 'visitor', 'b52-seed', 'approved', '2026-12-03T00:00:00.000Z', '2026-12-03T00:00:00.000Z')`,
  `INSERT INTO replies (id, post_id, body_md, author_name, author_hash, author_role, ip_hash, status, created_at, approved_at, parent_reply_id)
   VALUES (${RX + 1}, ${P}, 'B52内容 回复 引用', 'B52回复者二', 'b52-r1', 'owner', 'b52-seed', 'approved', '2026-12-03T00:00:01.000Z', '2026-12-03T00:00:01.000Z', ${RX})`,
  `INSERT INTO replies (id, post_id, body_md, author_name, author_hash, author_role, ip_hash, status, created_at, approved_at)
   VALUES (${RX + 2}, ${P}, 'B52内容 回复 三', '访客三', 'b52-r2', 'visitor', 'b52-seed', 'approved', '2026-12-03T00:00:02.000Z', '2026-12-03T00:00:02.000Z')`,
  `INSERT INTO replies (id, post_id, body_md, author_name, author_hash, author_role, ip_hash, status, created_at, approved_at)
   VALUES (${RX + 3}, ${P}, 'B52内容 回复 四', '访客四', 'b52-r3', 'visitor', 'b52-seed', 'approved', '2026-12-03T00:00:03.000Z', '2026-12-03T00:00:03.000Z')`,
  `INSERT INTO replies (id, post_id, body_md, author_name, author_hash, author_role, ip_hash, status, created_at, approved_at)
   VALUES (${RX + 4}, ${P}, 'B52内容 回复 五', '访客五', 'b52-r4', 'visitor', 'b52-seed', 'approved', '2026-12-03T00:00:04.000Z', '2026-12-03T00:00:04.000Z')`,
  `INSERT INTO replies (id, post_id, body_md, author_name, author_hash, author_role, ip_hash, status, created_at, approved_at)
   VALUES (${RX + 10}, ${P + 35}, 'B52内容 计数回一', '计数访客一', 'b52-r10', 'visitor', 'b52-seed', 'approved', '2026-12-03T00:00:10.000Z', '2026-12-03T00:00:10.000Z')`,
  `INSERT INTO replies (id, post_id, body_md, author_name, author_hash, author_role, ip_hash, status, created_at, approved_at)
   VALUES (${RX + 11}, ${P + 35}, 'B52内容 计数回二', '计数访客二', 'b52-r11', 'visitor', 'b52-seed', 'approved', '2026-12-03T00:00:11.000Z', '2026-12-03T00:00:11.000Z')`,
  `INSERT INTO replies (id, post_id, body_md, author_name, author_hash, author_role, ip_hash, status, created_at, approved_at)
   VALUES (${RX + 12}, ${P + 34}, 'B52内容 待删帖回', '待删回复者', 'b52-r12', 'visitor', 'b52-seed', 'approved', '2026-12-03T00:00:12.000Z', '2026-12-03T00:00:12.000Z')`,
];
const ownerPosts = [
  `INSERT INTO posts (id, board_id, title, slug, body_md, author_name, author_hash, author_role, ip_hash, status, created_at, approved_at, reply_count, last_reply_at)
   VALUES (${P}, 'tea', ${q(T.ownerEdit)}, NULL, 'B52 站长正文', '陆雪琪', 'owner', 'owner', 'b52-seed', 'approved', '2026-12-02T00:00:00.000Z', '2026-12-02T00:00:00.000Z', 5, '2026-12-03T00:00:04.000Z')`,
  `INSERT INTO posts (id, board_id, title, slug, body_md, author_name, author_hash, author_role, ip_hash, status, created_at, approved_at)
   VALUES (${P + 1}, 'tea', '${T.prefix} 01', NULL, 'B52 第二站长正文', '陆雪琪', 'owner', 'owner', 'b52-seed', 'approved', '2026-12-02T00:00:01.000Z', '2026-12-02T00:00:01.000Z')`,
];
d1([...filteredRows, ...ownerPosts, ...extraPosts, ...seedReplies].join(';\n'));
d1(`INSERT INTO attachments (id, target_type, target_id, r2_key, mime, bytes, created_at)
    VALUES (${ATT}, 'post', ${P + 34}, 'b52/missing.jpg', 'image/jpeg', 10, '2026-12-02T00:00:34.000Z'),
           (${ATT_REPLY}, 'reply', ${RX + 12}, 'b52/missing-reply.jpg', 'image/jpeg', 10, '2026-12-03T00:00:12.000Z')`);
d1(`INSERT INTO posts (id, board_id, title, slug, body_md, author_name, author_hash, author_role, ip_hash, status, created_at, approved_at, reply_count, last_reply_at)
    VALUES (${REPORT_POST}, 'tea', ${q(T.reportPost)}, NULL, 'B56 举报删帖正文', 'B56举报作者', 'b56-report', 'visitor', 'b56-seed', 'approved', '2026-12-02T00:00:40.000Z', '2026-12-02T00:00:40.000Z', 1, '2026-12-03T00:00:20.000Z')`);
d1(`INSERT INTO replies (id, post_id, body_md, author_name, author_hash, author_role, ip_hash, status, created_at, approved_at)
    VALUES (${REPORT_REPLY}, ${REPORT_POST}, ${q(T.reportReply)}, 'B56举报回复者', 'b56-report-reply', 'visitor', 'b56-seed', 'approved', '2026-12-03T00:00:20.000Z', '2026-12-03T00:00:20.000Z')`);
d1(`INSERT INTO attachments (id, target_type, target_id, r2_key, mime, bytes, created_at)
    VALUES (${ATT_REPORT}, 'post', ${REPORT_POST}, 'b56/missing.jpg', 'image/jpeg', 10, '2026-12-02T00:00:40.000Z'),
           (${ATT_REPORT_REPLY}, 'reply', ${REPORT_REPLY}, 'b56/missing-reply.jpg', 'image/jpeg', 10, '2026-12-03T00:00:20.000Z')`);
d1(`INSERT INTO reports (id, target_type, target_id, reason, contact, status, created_at, detail, ip_hash)
    VALUES (${REPORT_ID}, 'post', ${REPORT_POST}, 'spam', '', 'open', '2026-12-04T00:00:00.000Z', 'B56 举报测试', 'b56-report-ip')`);

const login = await post('/admin/login', { key: ADMIN_KEY }, '', '');
const admin = cookieValue(login.cookies, 'bbs_admin');
if (!admin) { console.log('FAIL 登录没拿到 bbs_admin'); process.exit(1); }
const back = '?q=' + encodeURIComponent(T.prefix);

console.log('\n未登录与导航');
{
  const anon = await get('/admin/content');
  check('未登录 /admin/content 401', anon.status === 401, String(anon.status));
  const page = await get('/admin/content' + back, admin);
  check('登录后内容管理 200', page.status === 200, String(page.status));
  check('页面有管理导航', page.body.includes('管理导航') && page.body.includes('内容管理'), '');
  check('页面 no-store', (page.headers.get('cache-control') ?? '') === 'no-store', page.headers.get('cache-control') ?? '');
  check('页面零自有 JS', !page.body.includes('<script'));
}

console.log('\n全量查询、分页与筛选');
{
  const p1 = await get('/admin/content' + back, admin);
  const p2 = await get('/admin/content' + back + '&page=2', admin);
  check('全量命中 44 条（36 帖 + 8 回复）', p1.body.includes('已发布 44 条'), (p1.body.match(/已发布 \d+ 条/) ?? [''])[0]);
  check('第一页 30 条', (p1.body.match(/class="content-row\b/g) ?? []).length === 30, String((p1.body.match(/class="content-row\b/g) ?? []).length));
  check('第二页 14 条', (p2.body.match(/class="content-row\b/g) ?? []).length === 14, String((p2.body.match(/class="content-row\b/g) ?? []).length));
  check('第二页不是第一页的重复', p1.body !== p2.body);
  const owner = await get('/admin/content' + back + '&role=owner', admin);
  check('站长身份筛选 3 条（2 帖 + 1 回复）', owner.body.includes('已发布 3 条') && owner.body.includes('role-owner">天琊剑主'), (owner.body.match(/已发布 \d+ 条/) ?? [''])[0]);
  const tea = await get('/admin/content' + back + '&board=tea', admin);
  check('板块筛选 tea 23 条（含 8500 的 5 条回复）', tea.body.includes('已发布 23 条'), (tea.body.match(/已发布 \d+ 条/) ?? [''])[0]);
  check('内容列表按板块着色（标签 + 左侧色条）', tea.body.includes('board-tag board-tea') && tea.body.includes('content-row board-tea'), '');
  const replies = await get('/admin/content' + back + '&kind=reply', admin);
  check('回复筛选 8 条', replies.body.includes('已发布 8 条'), (replies.body.match(/已发布 \d+ 条/) ?? [''])[0]);
  check('回复显示所在帖与引用', replies.body.includes('楼 #8500') && replies.body.includes('引用 #8600'), '');
  const day = await get('/admin/content' + back + '&from=2026-12-02&to=2026-12-02', admin);
  check('日期筛选 36 条', day.body.includes('已发布 36 条'), (day.body.match(/已发布 \d+ 条/) ?? [''])[0]);
  const xss = await get('/admin/content?q=script', admin);
  check('关键词搜索能命中 XSS 样式内容', xss.body.includes('B52XSS'), '');
  check('内容管理转义原始 HTML', xss.body.includes('&lt;script&gt;alert(1)') && !xss.body.includes('<script>alert(1)'));
  const junk = await get('/admin/content?kind=' + encodeURIComponent("reply' UNION SELECT * FROM mod_log--") + '&role=root&board=../etc&page=1e9abc', admin);
  check('畸形筛选不 500、不越权', junk.status === 200 && !junk.body.includes('mod_log'), String(junk.status));
}

console.log('\n编辑：作者信息不被改写');
{
  const form = await get(`/admin/content?edit=post&id=${P + 2}&q=${encodeURIComponent(T.prefix)}`, admin);
  check('编辑表单 200 且回显标题', form.status === 200 && form.body.includes(T.edit), String(form.status));
  const res = await post('/admin/content' + back, { op: 'edit', kind: 'post', id: String(P + 2), title: T.editNew, body: 'B52 编辑后正文。' }, admin);
  check('编辑帖子 303 done=edited', res.status === 303 && res.done === 'edited', `${res.status} ${res.loc}`);
  const row = d1(`SELECT title, body_md, status, author_name, author_hash, author_role, edited_at FROM posts WHERE id = ${P + 2}`)[0] ?? {};
  check('标题正文已保存', row.title === T.editNew && row.body_md === 'B52 编辑后正文。', `${row.title}/${row.body_md}`);
  check('编辑后仍是 approved', row.status === 'approved', String(row.status));
  check('作者姓名/哈希/角色未变', row.author_name === 'B52访客2' && row.author_hash === 'b52-2' && row.author_role === 'visitor', `${row.author_name}/${row.author_hash}/${row.author_role}`);
  check('edited_at 已记录', !!row.edited_at, String(row.edited_at));
  const log = d1(`SELECT action, actor, actor_name, reason FROM mod_log WHERE target_type='post' AND target_id=${P + 2} ORDER BY id DESC LIMIT 1`)[0] ?? {};
  check('访客帖子编辑日志为 edit/admin', log.action === 'edit' && log.actor === 'admin', `${log.action}/${log.actor}`);
  check('编辑日志带 actor_name', log.actor_name === '陆雪琪', String(log.actor_name));

  const owner = await post('/admin/content' + back, { op: 'edit', kind: 'post', id: String(P), title: T.ownerEditNew, body: 'B52 站长编辑后正文。' }, admin);
  check('站长帖子编辑 303', owner.status === 303 && owner.done === 'edited', `${owner.status}`);
  const orow = d1(`SELECT title, author_name, author_hash, author_role FROM posts WHERE id = ${P}`)[0] ?? {};
  check('站长帖子作者仍是 owner', orow.title === T.ownerEditNew && orow.author_name === '陆雪琪' && orow.author_hash === 'owner' && orow.author_role === 'owner', JSON.stringify(orow));
  const olog = d1(`SELECT action, actor_name FROM mod_log WHERE target_type='post' AND target_id=${P} ORDER BY id DESC LIMIT 1`)[0] ?? {};
  check('站长内容编辑日志为 owner_edit', olog.action === 'owner_edit', String(olog.action));
  check('站长内容编辑日志带 actor_name', olog.actor_name === '陆雪琪', String(olog.actor_name));

  const reply = await post('/admin/content' + back, { op: 'edit', kind: 'reply', id: String(RX), body: T.replyEditNew }, admin);
  check('编辑回复 303', reply.status === 303 && reply.done === 'edited', `${reply.status}`);
  const rrow = d1(`SELECT body_md, status, author_name, author_role FROM replies WHERE id = ${RX}`)[0] ?? {};
  check('回复正文保存且仍 approved', rrow.body_md === T.replyEditNew && rrow.status === 'approved', `${rrow.body_md}/${rrow.status}`);
  check('回复作者未变', rrow.author_name === 'B52回复者' && rrow.author_role === 'visitor', `${rrow.author_name}/${rrow.author_role}`);
}

console.log('\n置顶 / 精华');
{
  const pin = await post('/admin/content' + back, { op: 'pin', kind: 'post', id: String(P + 2) }, admin);
  check('置顶 303', pin.status === 303 && pin.done === 'flag', `${pin.status} ${pin.loc}`);
  check('pinned=1', n(d1(`SELECT pinned FROM posts WHERE id=${P + 2}`)[0]?.pinned) === 1);
  const unpin = await post('/admin/content' + back, { op: 'pin', kind: 'post', id: String(P + 2) }, admin);
  check('取消置顶', unpin.done === 'flag' && n(d1(`SELECT pinned FROM posts WHERE id=${P + 2}`)[0]?.pinned) === 0);
  const feat = await post('/admin/content' + back, { op: 'feature', kind: 'post', id: String(P + 2) }, admin);
  check('加精', feat.done === 'flag' && n(d1(`SELECT featured FROM posts WHERE id=${P + 2}`)[0]?.featured) === 1);
  const unfeat = await post('/admin/content' + back, { op: 'feature', kind: 'post', id: String(P + 2) }, admin);
  check('取消精华', unfeat.done === 'flag' && n(d1(`SELECT featured FROM posts WHERE id=${P + 2}`)[0]?.featured) === 0);
  const logs = d1(`SELECT action, actor_name FROM mod_log WHERE target_id=${P + 2} AND action IN ('pin','unpin','feature','unfeature') ORDER BY id`);
  check('四次标记动作都有日志', logs.length === 4, JSON.stringify(logs));
  check('标记日志都带 actor_name', logs.every((r) => r.actor_name === '陆雪琪'), JSON.stringify(logs));
}

console.log('\n删除：计数、可见性与附件');
{
  const d = await post('/admin/content' + back, { op: 'delete', kind: 'reply', id: String(RX + 10) }, admin);
  check('删除回复 303', d.status === 303 && d.done === 'deleted', `${d.status}`);
  const rr = d1(`SELECT status FROM replies WHERE id=${RX + 10}`)[0] ?? {};
  check('回复状态 deleted', rr.status === 'deleted', String(rr.status));
  const postRow = d1(`SELECT reply_count, last_reply_at FROM posts WHERE id=${P + 35}`)[0] ?? {};
  const remain = d1(`SELECT created_at FROM replies WHERE id=${RX + 11}`)[0] ?? {};
  check('删除后 reply_count=1', n(postRow.reply_count) === 1, String(postRow.reply_count));
  check('删除后 last_reply_at 指向剩余回复', postRow.last_reply_at === remain.created_at, `${postRow.last_reply_at} vs ${remain.created_at}`);

  const pd = await post('/admin/content' + back, { op: 'delete', kind: 'post', id: String(P + 34) }, admin);
  check('删除主题 303', pd.status === 303 && pd.done === 'deleted', `${pd.status}`);
  const prow = d1(`SELECT status, reply_count FROM posts WHERE id=${P + 34}`)[0] ?? {};
  check('主题 deleted 且计数归零', prow.status === 'deleted' && n(prow.reply_count) === 0, `${prow.status}/${prow.reply_count}`);
  check('主题回复一并 deleted', d1(`SELECT status FROM replies WHERE id=${RX + 12}`)[0]?.status === 'deleted');
  check('已删除主题公开 404', (await get(`/post/${P + 34}`)).status === 404);
  check('已删除主题附件 404', (await get(`/img/${ATT}`)).status === 404);
  check('已删除主题的回复附件也 404', (await get(`/img/${ATT_REPLY}`)).status === 404);
  const afterDelete = await get('/admin/content' + back, admin);
  check('内容列表不再显示已删除主题', !afterDelete.body.includes(T.deletePost));
  check('内容列表不再显示其历史回复', !afterDelete.body.includes('B52内容 待删帖回'));

  // 没有回复的帖子也必须返回明确的“已删除”，而不是把第一条回复更新的 0 变化当成结果。
  const noReply = await post('/admin/content' + back, { op: 'delete', kind: 'post', id: String(P + 33) }, admin);
  check('无回复主题删除 303 done=deleted', noReply.status === 303 && noReply.done === 'deleted', `${noReply.status} ${noReply.loc}`);
  check('无回复主题状态 deleted', d1(`SELECT status FROM posts WHERE id=${P + 33}`)[0]?.status === 'deleted');
  check('无回复主题从内容列表消失', !(await get('/admin/content' + back, admin)).body.includes(T.noReplyTitle));
  check('正常编辑过的主题仍在 approved', d1(`SELECT status FROM posts WHERE id=${P + 2}`)[0]?.status === 'approved');
}

console.log('\n作者 / 举报删除父帖');
{
  const common = { _t: String(NOW() - 60), 'cf-turnstile-response': TOKEN };
  const authorPost = await post('/submit', { intent: 'post', board: 'tea', title: T.authorDelete, body: 'B56 作者正文。', ...common }, AUTHOR_COOKIE, BASE, ipOf(80));
  check('作者发帖 303', authorPost.status === 303, `${authorPost.status} ${authorPost.loc}`);
  const authorId = d1(`SELECT id, author_hash FROM posts WHERE title=${q(T.authorDelete)} LIMIT 1`)[0] ?? {};
  check('作者帖落库', n(authorId.id) > 0, JSON.stringify(authorId));
  const authorReply = await post('/submit', { intent: 'reply', post: String(authorId.id), body: T.authorReply, ...common }, '', BASE, ipOf(81));
  check('作者帖有回复 303', authorReply.status === 303, `${authorReply.status} ${authorReply.loc}`);
  const replyId = d1(`SELECT id FROM replies WHERE post_id=${n(authorId.id)} ORDER BY id DESC LIMIT 1`)[0]?.id;
  check('作者帖回复落库', n(replyId) > 0, String(replyId));
  check('作者帖 author_hash 与 cookie 一致', authorId.author_hash === AUTHOR_HASH, `${authorId.author_hash} vs ${AUTHOR_HASH}`);
  const ownPage = await get(`/post/${n(authorId.id)}`, AUTHOR_COOKIE);
  check('作者页面 private/no-store', /private/.test(ownPage.headers.get('cache-control') ?? '') && /no-store/.test(ownPage.headers.get('cache-control') ?? ''), ownPage.headers.get('cache-control') ?? '');
  const before = await get('/admin/content?q=' + encodeURIComponent(T.authorDelete), admin);
  check('作者删除前内容列表含帖和回复', before.body.includes('已发布 2 条'), (before.body.match(/已发布 \d+ 条/) ?? [''])[0]);

  const authorDelete = await post('/delete', { kind: 'post', id: String(authorId.id) }, AUTHOR_COOKIE, BASE, ipOf(82));
  check('作者删父帖 303', authorDelete.status === 303, `${authorDelete.status} ${authorDelete.loc}`);
  const afterPost = d1(`SELECT status, reply_count, last_reply_at FROM posts WHERE id=${n(authorId.id)}`)[0] ?? {};
  check('作者删父帖后帖子 deleted', afterPost.status === 'deleted', String(afterPost.status));
  check('作者删父帖后计数清零', n(afterPost.reply_count) === 0 && afterPost.last_reply_at === null, JSON.stringify(afterPost));
  check('作者删父帖后回复也 deleted', d1(`SELECT status FROM replies WHERE id=${n(replyId)}`)[0]?.status === 'deleted');
  const after = await get('/admin/content?q=' + encodeURIComponent(T.authorDelete), admin);
  check('作者删父帖后回复不出现', after.body.includes('已发布 0 条') && !after.body.includes(T.authorReply), (after.body.match(/已发布 \d+ 条/) ?? [''])[0]);
  check('作者删父帖后帖子公开 404', (await get(`/post/${n(authorId.id)}`)).status === 404);

  // 举报处理删除父帖：同样要软删所属回复并隐藏附件。
  const reportBefore = await get('/admin/content?q=' + encodeURIComponent(T.reportPost), admin);
  check('举报删除前内容列表含帖和回复', reportBefore.body.includes('已发布 2 条'), (reportBefore.body.match(/已发布 \d+ 条/) ?? [''])[0]);
  const reportDelete = await post('/admin', { id: String(REPORT_ID), action: 'delete_target' }, admin, BASE, ipOf(83));
  check('举报删除目标 303', reportDelete.status === 303, `${reportDelete.status} ${reportDelete.loc}`);
  check('举报删除后帖子 deleted', d1(`SELECT status FROM posts WHERE id=${REPORT_POST}`)[0]?.status === 'deleted');
  check('举报删除后回复 deleted', d1(`SELECT status FROM replies WHERE id=${REPORT_REPLY}`)[0]?.status === 'deleted');
  check('举报已结案', d1(`SELECT status FROM reports WHERE id=${REPORT_ID}`)[0]?.status === 'handled');
  const reportAfter = await get('/admin/content?q=' + encodeURIComponent(T.reportPost), admin);
  check('举报删除后回复不出现', reportAfter.body.includes('已发布 0 条') && !reportAfter.body.includes(T.reportReply), (reportAfter.body.match(/已发布 \d+ 条/) ?? [''])[0]);
  check('举报删除后帖子公开 404', (await get(`/post/${REPORT_POST}`)).status === 404);
  check('举报删除后帖子附件 404', (await get(`/img/${ATT_REPORT}`)).status === 404);
  check('举报删除后回复附件 404', (await get(`/img/${ATT_REPORT_REPLY}`)).status === 404);
}

console.log('\n权限与日志');
{
  const anon = await post('/admin/content', { op: 'delete', kind: 'post', id: String(P + 2) }, '');
  check('未登录动作 401', anon.status === 401, String(anon.status));
  const cross = await post('/admin/content', { op: 'delete', kind: 'post', id: String(P + 2) }, admin, 'https://evil.example');
  check('跨源动作 403', cross.status === 403, String(cross.status));
  check('跨源没改状态', d1(`SELECT status FROM posts WHERE id=${P + 2}`)[0]?.status === 'approved');
  const logs = d1(`SELECT actor, actor_name, reason, ip_hash FROM mod_log WHERE target_id IN (${P},${P + 2},${P + 34},${RX},${RX + 10},${P + 35}) AND actor='admin'`);
  check('管理员动作都有 ip_hash', logs.length > 0 && logs.every((r) => typeof r.ip_hash === 'string' && r.ip_hash.length === 64), JSON.stringify(logs.slice(0, 2)));
  check('管理员动作都有 actor_name', logs.every((r) => r.actor_name === '陆雪琪'), JSON.stringify(logs.slice(0, 2)));
}

// 清场（保留 fixture 只读数据）
d1(`DELETE FROM attachments WHERE id IN (${ATT},${ATT_REPLY},${ATT_REPORT},${ATT_REPORT_REPLY})`);
d1(`DELETE FROM reports WHERE id = ${REPORT_ID}`);
d1(`DELETE FROM replies WHERE id BETWEEN ${RX} AND ${RX + 20} OR body_md LIKE 'B52内容%' OR body_md LIKE 'B56%'`);
d1(`DELETE FROM posts WHERE id BETWEEN ${P} AND ${P + 60} OR title LIKE 'B52内容%' OR title LIKE 'B56%' OR title = ${q(T.xss)}`);
d1(`DELETE FROM mod_log WHERE target_id BETWEEN ${P} AND ${P + 60} OR target_id BETWEEN ${RX} AND ${RX + 20} OR target_id IN (${REPORT_ID},${ATT_REPORT},${ATT_REPORT_REPLY})`);

console.log(`\n=== 断言 ${pass} 通过 / ${fails.length} 失败 ===`);
if (fails.length) { for (const f of fails) console.log('  - ' + f); process.exitCode = 1; }
