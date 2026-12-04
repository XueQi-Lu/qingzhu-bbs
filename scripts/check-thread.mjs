// B4.5 线程展示与编辑专项：浏览量、楼主、回复层级/引用、作者编辑。
// 只跑本地 dev；使用独立的 8400 种子与 203.0.113.231+ 探针，跑完清场。
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { authorHash, signVisitor } from '../src/security.ts';
import { aliasFor } from '../src/alias.ts';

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
const ipOf = (n) => `203.0.113.${n}`;
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const now = () => Math.floor(Date.now() / 1000);

function d1(sql) {
  const out = execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', 'bbs', '--local', '--command', sql, '--json'], {
    encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
  });
  return (JSON.parse(out.slice(out.indexOf('[')))[0] ?? {}).results ?? [];
}
async function get(path, cookie = '') {
  const res = await fetch(BASE + path, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
  return { status: res.status, body: await res.text(), headers: res.headers };
}
function prg(res) {
  const loc = res.headers.get('location') ?? '';
  let done = '';
  let code = '';
  let path = '';
  try {
    const u = new URL(loc, BASE);
    path = u.pathname;
    done = u.searchParams.get('done') ?? '';
    code = u.searchParams.get('e') ?? (done ? 'done' : '');
  } catch { /* ignore */ }
  return { status: res.status, loc, path, done, code, cookies: res.headers.getSetCookie?.() ?? [] };
}
async function submit(fields, cookie, ip) {
  const res = await fetch(BASE + '/submit', {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': ip, ...(cookie ? { Cookie: cookie } : {}) },
    body: new URLSearchParams({ _t: String(now() - 60), 'cf-turnstile-response': TOKEN, ...fields }).toString(),
  });
  return { ...prg(res), res };
}
async function postForm(path, fields, cookie = '', origin = '') {
  const res = await fetch(BASE + path, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'CF-Connecting-IP': ipOf(240),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(origin ? { Origin: origin } : {}),
    },
    body: new URLSearchParams(fields).toString(),
  });
  return { ...prg(res), res };
}
const A = 'a'.repeat(32), B = 'b'.repeat(32), C = 'c'.repeat(32), D = 'd'.repeat(32);
const idA = await authorHash(SALT, A);
const idB = await authorHash(SALT, B);
const idC = await authorHash(SALT, C);
const idD = await authorHash(SALT, D);
const vids = { A, B, C, D };
const cookies = {};
for (const [k, v] of Object.entries(vids)) cookies[k] = 'bbs_vid=' + encodeURIComponent(await signVisitor(SALT, v));

const T = {
  seed: 'B45种子楼主帖',
  replyA: 'B45楼主自己的回复',
  replyB: 'B45引用楼主的回复',
  editPost: 'B45待编辑主题',
  editPostNew: 'B45编辑后的主题',
  editReply: 'B45待编辑回复',
  editReplyNew: 'B45编辑后的回复',
};
// 清场：固定 id 8400 + 本轮标题 + 测试访客作者哈希。
const probeAuthorHashes = [idA, idB, idC, idD].map(q).join(',');
const probeTitles = Object.values(T).map(q).join(',');
d1(`DELETE FROM posts WHERE id = 8400 OR title IN (${probeTitles}) OR author_hash IN (${probeAuthorHashes})`);
d1(`DELETE FROM replies WHERE body_md IN (${Object.values(T).map(q).join(',')}) OR author_hash IN (${probeAuthorHashes})`);
// 种子楼主：作者 A，但 IP 用占位哈希，避免把 A 的 IP 窗口算进来。
d1(`INSERT INTO posts (id, board_id, title, slug, body_md, author_name, author_hash, ip_hash, nick_hash, status, created_at, approved_at, views)
    VALUES (8400, 'xinfa', ${q(T.seed)}, NULL, 'B45 种子正文。', ${q(aliasFor(A))}, ${q(idA)}, 'seed-op', NULL, 'approved', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 0)`);

// ---------------------------------------------------------------- 浏览量 + 楼主
console.log('\n浏览量 / 楼主');
const v0 = d1('SELECT views FROM posts WHERE id = 8400')[0]?.views ?? -1;
const g1 = await get('/post/8400');
const g2 = await get('/post/8400');
const v1 = d1('SELECT views FROM posts WHERE id = 8400')[0]?.views ?? -1;
check('两次公开访问 +2 浏览', Number(v1) === Number(v0) + 2, `${v0} → ${v1}`);
check('帖子页显示浏览数', g2.body.includes(`${v1} 阅`), `${v1}`);
const board = await get('/b/xinfa?sort=hot');
check('板块列表显示浏览数', board.body.includes(`${v1} 阅`), `${v1}`);
check('帖子页有楼主标记', g2.body.includes('<span class="tag op">楼主</span>'));

const aReply = await submit({ intent: 'reply', post: '8400', body: T.replyA }, cookies.A, ipOf(231));
check('楼主回复自动发布', aReply.done === 'live', `${aReply.status} ${aReply.code}`);
const aReplyId = d1(`SELECT id FROM replies WHERE body_md = ${q(T.replyA)} LIMIT 1`)[0]?.id;
check('楼主回复落库', Number(aReplyId) > 0, String(aReplyId));
const withOp = await get('/post/8400');
check('楼主回复也带楼主标记', (withOp.body.match(/class="tag op"/g) ?? []).length >= 2, String((withOp.body.match(/class="tag op"/g) ?? []).length));

// ---------------------------------------------------------------- 引用 / 层级
console.log('\n引用与层级');
const bReply = await submit({ intent: 'reply', post: '8400', parent: String(aReplyId), body: T.replyB }, cookies.B, ipOf(232));
check('回复某楼自动发布', bReply.done === 'live', `${bReply.status} ${bReply.code}`);
const bReplyId = d1(`SELECT id FROM replies WHERE body_md = ${q(T.replyB)} LIMIT 1`)[0]?.id;
check('parent_reply_id 正确落库', Number(d1(`SELECT parent_reply_id FROM replies WHERE id = ${bReplyId}`)[0]?.parent_reply_id) === Number(aReplyId), '');
const quoted = await get('/post/8400');
check('回复里渲染引用块', quoted.body.includes('class="reply-quote"') && quoted.body.includes(`回复 #${aReplyId}`));
check('引用回复有层级缩进', quoted.body.includes('class="reply-item depth-1'));
const replyForm = await get(`/post/8400?reply=${aReplyId}`);
check('引用表单带 parent 与预览', replyForm.body.includes(`name="parent" value="${aReplyId}"`) && replyForm.body.includes('form-quote'));
const badParent = await submit({ intent: 'reply', post: '8400', parent: '999999', body: 'B45坏引用' }, cookies.B, ipOf(232));
check('不存在/不可见的 parent 被拒', badParent.code === 'parent', `${badParent.code} ${badParent.loc}`);

// ---------------------------------------------------------------- 编辑（主题）
console.log('\n作者编辑主题');
const cPost = await submit({ intent: 'post', board: 'tea', title: T.editPost, body: 'B45 编辑前正文。' }, cookies.C, ipOf(233));
check('待编辑主题自动发布', cPost.done === 'live', `${cPost.status} ${cPost.code}`);
const cPostId = d1(`SELECT id FROM posts WHERE title = ${q(T.editPost)} LIMIT 1`)[0]?.id;
check('待编辑主题落库', Number(cPostId) > 0, String(cPostId));
const editAnon = await get(`/edit?kind=post&id=${cPostId}`, '');
check('未带 cookie 不能编辑', editAnon.status === 403, String(editAnon.status));
const editOther = await get(`/edit?kind=post&id=${cPostId}`, cookies.B);
check('别人的 cookie 不能编辑', editOther.status === 403, String(editOther.status));
const editForm = await get(`/edit?kind=post&id=${cPostId}`, cookies.C);
check('作者能打开编辑表单', editForm.status === 200 && editForm.body.includes('name="title"'), String(editForm.status));
const cEdit = await postForm('/edit', { kind: 'post', id: String(cPostId), title: T.editPostNew, body: 'B45 编辑后正文。' }, cookies.C);
check('保存编辑 303 回板块', cEdit.status === 303 && cEdit.path === '/b/tea' && cEdit.done === 'edited', `${cEdit.status} ${cEdit.loc}`);
check('编辑后回到 pending', d1(`SELECT status FROM posts WHERE id = ${cPostId}`)[0]?.status === 'pending');
check('编辑时间已记录', !!d1(`SELECT edited_at FROM posts WHERE id = ${cPostId}`)[0]?.edited_at);
check('编辑后的主题前台 404', (await get(`/post/${cPostId}`)).status === 404);
check('板块页不显示编辑中的主题', !(await get('/b/tea')).body.includes(T.editPostNew));

console.log('\n管理员重新放行后显示已编辑');
const login = await postForm('/admin/login', { key: ADMIN_KEY }, '', BASE);
check('审核台登录', login.status === 303, String(login.status));
const admin = (login.cookies.find((c) => c.startsWith('bbs_admin=')) ?? '').split(';')[0];
const approvePost = await postForm('/admin', { kind: 'post', id: String(cPostId), action: 'approve' }, admin, BASE);
check('放行编辑后的主题', approvePost.done === 'approve', approvePost.loc);
const cPub = await get(`/post/${cPostId}`);
check('编辑后的标题公开', cPub.body.includes(T.editPostNew));
check('公开页标出已编辑', cPub.body.includes('已编辑'));
check('旧标题不再公开', !cPub.body.includes(T.editPost));

// ---------------------------------------------------------------- 编辑（回复）
console.log('\n作者编辑回复');
const dReply = await submit({ intent: 'reply', post: String(cPostId), body: T.editReply }, cookies.D, ipOf(234));
check('待编辑回复自动发布', dReply.done === 'live', `${dReply.status} ${dReply.code}`);
const dReplyId = d1(`SELECT id FROM replies WHERE body_md = ${q(T.editReply)} LIMIT 1`)[0]?.id;
const editReplyOther = await get(`/edit?kind=reply&id=${dReplyId}`, cookies.C);
check('别人的 cookie 不能编辑回复', editReplyOther.status === 403, String(editReplyOther.status));
const dEdit = await postForm('/edit', { kind: 'reply', id: String(dReplyId), body: T.editReplyNew }, cookies.D);
check('保存回复编辑 303 回帖子', dEdit.status === 303 && dEdit.path === `/post/${cPostId}` && dEdit.done === 'edited', `${dEdit.status} ${dEdit.loc}`);
check('回复编辑后 pending', d1(`SELECT status FROM replies WHERE id = ${dReplyId}`)[0]?.status === 'pending');
check('编辑中的回复前台不出现', !(await get(`/post/${cPostId}`)).body.includes(T.editReplyNew));
const approveReply = await postForm('/admin', { kind: 'reply', id: String(dReplyId), action: 'approve' }, admin, BASE);
check('放行编辑后的回复', approveReply.done === 'approve', approveReply.loc);
const dPub = await get(`/post/${cPostId}`);
check('编辑后的回复公开', dPub.body.includes(T.editReplyNew));
check('回复标出已编辑', dPub.body.includes('已编辑'));

// ---------------------------------------------------------------- 清场
d1(`DELETE FROM posts WHERE id = 8400 OR title IN (${probeTitles}) OR author_hash IN (${probeAuthorHashes}) OR id = ${cPostId}`);
d1(`DELETE FROM replies WHERE body_md IN (${Object.values(T).map(q).join(',')}) OR author_hash IN (${probeAuthorHashes})`);
console.log(`\n=== 断言 ${pass} 通过 / ${fails.length} 失败 ===`);
if (fails.length) { for (const f of fails) console.log('  - ' + f); process.exitCode = 1; }
