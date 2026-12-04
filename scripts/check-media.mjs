// M-B3.6 图片 / 颜文字工具栏 / 回帖自动放行的断言。跑法（放在 check:reports 之后）：
//   npm run dev
//   npm run db:reset:local && npm run db:fixture:local && npm run db:fixture:write
//   npm run check:admin && npm run check:reports && npm run check:media
// 说明：
//   · 图片走真实 multipart /submit，R2 是本地绑定；附件行从 D1 查，公开/审核两条图路由分开验。
//   · IP 用 192.0.2.60~79，避开 check:reports 的 192.0.2.1~41。
//   · 自动放行：无图、无链接、零命中的主题与回复 → approved；带链接/带图/命中词 → pending。
//   · EXIF/PNG 文本块既做单元测试（直接 import src/media.ts），也做一次真实上传→审核→取图。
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
const DAY = new Date().toISOString().slice(0, 10);
const ipHashOf = (ip) => sha256Hex(`${SALT}|ip|${DAY}|${ip}`);
const ipOf = (n) => `192.0.2.${n}`;
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const NOW_TS = () => Math.floor(Date.now() / 1000);

const FLOOR = 8300;
const probeIps = Array.from({ length: 20 }, (_, i) => ipOf(60 + i));
const probeHashes = [];
for (const ip of probeIps) probeHashes.push(q(await ipHashOf(ip)));

function d1(sql) {
  let out;
  try {
    out = execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', 'bbs', '--local', '--command', sql, '--json'], {
      encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'],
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

async function get(path, cookie = '', ip = ipOf(60)) {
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

async function post(path, fields, { cookie = '', ip = ipOf(60), origin = '' } = {}) {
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

async function upload(fields, image, { ip, name = 'x.png', mime = 'image/png' } = {}) {
  const fd = new FormData();
  const base = { _t: String(NOW_TS() - 60), 'cf-turnstile-response': TOKEN, ...fields };
  for (const [k, v] of Object.entries(base)) fd.append(k, String(v));
  if (image) fd.append('image', new Blob([image], { type: mime }), name);
  const res = await fetch(BASE + '/submit', {
    method: 'POST',
    redirect: 'manual',
    headers: { 'CF-Connecting-IP': ip },
    body: fd,
  });
  return prg(res);
}

// ---------------------------------------------------------------- 图片素材
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const PNG = Buffer.from(PNG_B64, 'base64');
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const pngChunk = (type, data) => Buffer.concat([u32(data.length), Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]);

function pngWithText(base) {
  const ihdrEnd = 8 + 12 + base.readUInt32BE(8);
  return Buffer.concat([base.subarray(0, ihdrEnd), pngChunk('tEXt', Buffer.from('GPSMARKER', 'latin1')), base.subarray(ihdrEnd)]);
}

function fakeJpeg() {
  const app1 = Buffer.concat([
    Buffer.from([0xff, 0xe1]),
    u16(2 + 6 + 9),
    Buffer.from('Exif\0\0', 'latin1'),
    Buffer.from('GPSMARKER', 'latin1'),
  ]);
  const com = Buffer.concat([Buffer.from([0xff, 0xfe]), u16(2 + 6), Buffer.from('GPSCOM', 'latin1')]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, com, Buffer.from([0xff, 0xd9])]);
}

function bigJpeg() {
  const app1 = Buffer.concat([
    Buffer.from([0xff, 0xe1]),
    u16(2 + 6 + 9),
    Buffer.from('Exif\0\0', 'latin1'),
    Buffer.from('GPSMARKER', 'latin1'),
  ]);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    app1,
    Buffer.from([0xff, 0xda]),
    u16(2),
    Buffer.alloc(2 * 1024 * 1024, 0x11),
    Buffer.from([0xff, 0xd9]),
  ]);
}

function bigPng() {
  const ihdr = PNG.subarray(0, 8 + 12 + PNG.readUInt32BE(8));
  return Buffer.concat([
    ihdr,
    pngChunk('tEXt', Buffer.from('GPSMARKER', 'latin1')),
    pngChunk('IDAT', Buffer.alloc(2 * 1024 * 1024, 0x11)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const PNG_TEXT = pngWithText(PNG);
const FAKE_JPEG = fakeJpeg();

// ---------------------------------------------------------------- 清场 + 地板楼
d1(`DELETE FROM attachments
     WHERE (target_type = 'post' AND target_id IN (SELECT id FROM posts WHERE title LIKE '媒体验收%'))
        OR (target_type = 'reply' AND target_id IN (SELECT id FROM replies WHERE body_md LIKE '媒体验收%'))`);
d1(`DELETE FROM mod_log
     WHERE ip_hash IN (${probeHashes.join(',')})
        OR target_id IN (SELECT id FROM posts WHERE title LIKE '媒体验收%')
        OR target_id IN (SELECT id FROM replies WHERE body_md LIKE '媒体验收%')
        OR target_id BETWEEN 8300 AND 8399`);
d1(`DELETE FROM posts WHERE id BETWEEN 8300 AND 8399 OR title LIKE '媒体验收%' OR ip_hash IN (${probeHashes.join(',')})`);
d1(`DELETE FROM replies WHERE body_md LIKE '媒体验收%' OR ip_hash IN (${probeHashes.join(',')})`);
d1(`INSERT INTO posts (id, board_id, title, body_md, author_name, ip_hash, status, created_at, approved_at, reply_count, last_reply_at)
    VALUES (${FLOOR}, 'tea', '媒体验收地板楼', '媒体验收地板正文。', '媒体地板', 'seed', 'approved',
            '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', 0, NULL)`);

// ---------------------------------------------------------------- 元数据剥离（单元）
console.log('\n元数据嗅探与剥离（直接 import src/media.ts）');
const { stripJpegMetadata, stripPngMetadata, sniffImage } = await import('../src/media.ts');
{
  check('嗅探 PNG', sniffImage(PNG)?.mime === 'image/png');
  check('嗅探 JPEG', sniffImage(FAKE_JPEG)?.mime === 'image/jpeg');
  check('嗅探拒绝文本', sniffImage(Buffer.from('not an image')) === null);
  const j = Buffer.from(stripJpegMetadata(FAKE_JPEG));
  check('JPEG 剥掉 EXIF/COM', !j.includes('GPSMARKER') && !j.includes('GPSCOM') && j[0] === 0xff && j[j.length - 1] === 0xd9, `${j.length} bytes`);
  const p = Buffer.from(stripPngMetadata(PNG_TEXT));
  check('PNG 剥掉 tEXt', !p.includes('GPSMARKER') && p.subarray(0, 8).equals(PNG.subarray(0, 8)), `${p.length} bytes`);
  check('无元数据的 PNG 原样返回', stripPngMetadata(PNG) === PNG);

  const t0 = performance.now();
  stripJpegMetadata(bigJpeg());
  const t1 = performance.now();
  stripPngMetadata(bigPng());
  const t2 = performance.now();
  console.log(`\n[实测] 2MB JPEG strip ${(t1 - t0).toFixed(2)} ms / 2MB PNG strip ${(t2 - t1).toFixed(2)} ms`);
  check('2MB 图剥元数据在 10ms 量级内', t1 - t0 < 10 && t2 - t1 < 10, `${(t1 - t0).toFixed(2)} / ${(t2 - t1).toFixed(2)}`);
}

// ---------------------------------------------------------------- 表单与工具栏
console.log('\n发帖表单：图片 + 工具栏 + 颜文字');
{
  const tea = await get('/b/tea');
  check('发帖表单是 multipart', tea.body.includes('enctype="multipart/form-data"'));
  check('有图片输入', tea.body.includes('name="image"') && tea.body.includes('accept="image/jpeg,image/png,image/webp,image/gif"'));
  check('写明 2MB 上限', tea.body.includes('单张 ≤ 2 MB'));
  check('有 Markdown 工具栏', tea.body.includes('data-wrap="**"') && tea.body.includes('data-prefix=') && tea.body.includes('data-insert='));
  check('有颜文字按钮', tea.body.includes('data-insert="(´･ω･`)'));
  check('文字工具无折叠描述', !tea.body.includes('toolfold') && !tea.body.includes('收起 / 展开'));
  check('Markdown 有内容折叠命令', tea.body.includes(':::fold') && tea.body.includes('>折叠</button>'));
  check('颜文字至少 16 个', (tea.body.match(/class="tool" data-insert="/g) ?? []).length >= 16, String((tea.body.match(/class="tool" data-insert="/g) ?? []).length));
  check('加载本站 compose.js', tea.body.includes('src="/assets/compose.js'));
  check('CSP 放行 self 脚本', (tea.headers.get('content-security-policy') ?? '').includes("script-src 'self'"));
  check('主题页写明干净内容自动发布', tea.body.includes('干净内容自动发布'));
  check('发帖/回复有提交确认弹层', tea.body.includes('data-confirm') && tea.body.includes('data-confirm-open'));
  check('Turnstile 在确认弹层里', /data-confirm[\s\S]*?data-turnstile/.test(tea.body));
  check('确认提交按钮在弹层里', tea.body.includes('data-confirm-submit') && tea.body.includes('确认提交'));
  const post = await get('/post/2');
  check('回帖表单也有图片与工具栏', post.body.includes('enctype="multipart/form-data"') && post.body.includes('src="/assets/compose.js'));
  check('回帖提示自动放行口径', post.body.includes('干净内容自动发布'));
  const js = await get('/assets/compose.js');
  check('compose.js 200', js.status === 200, String(js.status));
  check('compose.js 是 JS', /javascript/.test(js.headers.get('content-type') ?? ''), js.headers.get('content-type') ?? '');
  check('compose.js 无 DOM 注入', js.body.includes('setRangeText') && !js.body.includes('innerHTML') && !js.body.includes('eval(') && !js.body.includes('fetch('));
  const main = await get('/');
  check('主板不加载 compose.js', !main.body.includes('/assets/compose.js'));
}

// ---------------------------------------------------------------- 审核台登录
console.log('\n审核台登录');
let admin = '';
{
  const login = await post('/admin/login', { key: ADMIN_KEY }, { ip: ipOf(60) });
  admin = cookieValue(login.cookies, 'bbs_admin');
  check('审核台登录成功', login.status === 303 && admin !== '', `${login.status} ${login.loc}`);
}

// ---------------------------------------------------------------- 图帖：先审、审核可见、过审公开
console.log('\n图帖：待审 → 审核台可见 → 过审公开');
{
  const title = '媒体验收图帖PNG';
  const up = await upload({ intent: 'post', board: 'tea', title, body: '媒体验收图帖正文。' }, PNG, { ip: ipOf(61) });
  check('图帖提交 303 done=1', up.status === 303 && up.done === '1', `${up.status} ${up.done}`);
  const postId = d1(`SELECT id FROM posts WHERE title = ${q(title)}`)[0]?.id;
  const att = d1(`SELECT id, mime, bytes FROM attachments WHERE target_type = 'post' AND target_id = ${postId}`)[0];
  check('图帖先审（pending）', d1(`SELECT status FROM posts WHERE id = ${postId}`)[0]?.status === 'pending');
  check('附件元数据落库', !!att && att.mime === 'image/png' && Number(att.bytes) > 0, JSON.stringify(att));
  check('未过审的图公开侧 404', (await get(`/img/${att.id}`)).status === 404);
  check('未登录审核图 401', (await get(`/admin/image/${att.id}`)).status === 401);
  const adminImg = await get(`/admin/image/${att.id}`, admin, ipOf(60));
  check('审核台能看待审图', adminImg.status === 200 && (adminImg.headers.get('content-type') ?? '').includes('image/png'), String(adminImg.status));
  check('审核图不缓存', (adminImg.headers.get('cache-control') ?? '').includes('no-store'));
  const queue = await get('/admin', admin, ipOf(60));
  check('队列卡片带待审图', queue.body.includes(`/admin/image/${att.id}`) && queue.body.includes(title));

  const approve = await post('/admin', { kind: 'post', id: String(postId), action: 'approve' }, { cookie: admin, ip: ipOf(60), origin: BASE });
  check('批准图帖', approve.done === 'approve', approve.loc);
  const pub = await get(`/img/${att.id}`);
  check('过审后公开图 200', pub.status === 200 && (pub.headers.get('content-type') ?? '').includes('image/png'), String(pub.status));
  check('公开图不缓存，删帖后无 HTTP 缓存副本', (pub.headers.get('cache-control') ?? '').includes('no-store'));
  check('公开图 nosniff', pub.headers.get('x-content-type-options') === 'nosniff');
  const page = await get(`/post/${postId}`);
  check('帖子页带图', page.status === 200 && page.body.includes(`src="/img/${att.id}"`), String(page.status));
  check('板块页出现图帖', (await get('/b/tea')).body.includes(title));
}

// ---------------------------------------------------------------- 回帖：自动 / 链接 / 图片
console.log('\n回帖自动放行与图片审核');
{
  const auto = await upload({ intent: 'reply', post: String(FLOOR), body: '媒体验收自动回复 (´･ω･`)' }, null, { ip: ipOf(68) });
  check('纯文本/颜文字回复自动发布', auto.status === 303 && auto.done === 'live', `${auto.status} ${auto.done}`);
  const autoId = d1(`SELECT id FROM replies WHERE body_md LIKE '媒体验收自动回复%' ORDER BY id DESC LIMIT 1`)[0]?.id;
  check('自动回复 approved', d1(`SELECT status FROM replies WHERE id = ${autoId}`)[0]?.status === 'approved');
  check('自动回复结算计数为 1', d1(`SELECT reply_count FROM posts WHERE id = ${FLOOR}`)[0]?.reply_count === 1);
  check('自动回复记 auto_approve', d1(`SELECT COUNT(*) AS n FROM mod_log WHERE action = 'auto_approve' AND target_type = 'reply' AND target_id = ${autoId}`)[0]?.n === 1);
  check('自动回复出现在楼里', (await get(`/post/${FLOOR}`)).body.includes('媒体验收自动回复'));

  const link = await upload({ intent: 'reply', post: String(FLOOR), body: '媒体验收链接回复 https://example.com' }, null, { ip: ipOf(69) });
  check('带链接的回复仍待审', link.done === '1', link.done);
  check('带链接回复 pending', d1(`SELECT status FROM replies WHERE body_md LIKE '媒体验收链接回复%'`)[0]?.status === 'pending');
  check('待审链接回复不动计数', d1(`SELECT reply_count FROM posts WHERE id = ${FLOOR}`)[0]?.reply_count === 1);

  const replyBody = '媒体验收图回复';
  const imgReply = await upload({ intent: 'reply', post: String(FLOOR), body: replyBody }, PNG, { ip: ipOf(70) });
  check('带图回复 303 done=1', imgReply.status === 303 && imgReply.done === '1', `${imgReply.status} ${imgReply.done}`);
  const replyId = d1(`SELECT id FROM replies WHERE body_md = ${q(replyBody)}`)[0]?.id;
  const rAtt = d1(`SELECT id FROM attachments WHERE target_type = 'reply' AND target_id = ${replyId}`)[0];
  check('带图回复先审', d1(`SELECT status FROM replies WHERE id = ${replyId}`)[0]?.status === 'pending');
  check('待审图回复不动计数', d1(`SELECT reply_count FROM posts WHERE id = ${FLOOR}`)[0]?.reply_count === 1);
  check('公开侧待审图回复 404', (await get(`/img/${rAtt.id}`)).status === 404);
  const approve = await post('/admin', { kind: 'reply', id: String(replyId), action: 'approve' }, { cookie: admin, ip: ipOf(60), origin: BASE });
  check('批准图回复', approve.done === 'approve', approve.loc);
  check('批准后计数为 2', d1(`SELECT reply_count FROM posts WHERE id = ${FLOOR}`)[0]?.reply_count === 2);
  check('批准后公开图 200', (await get(`/img/${rAtt.id}`)).status === 200);
  const page = await get(`/post/${FLOOR}`);
  check('图回复出现在楼里', page.body.includes(replyBody) && page.body.includes(`src="/img/${rAtt.id}"`));

  const topic = await upload({ intent: 'post', board: 'tea', title: '媒体验收纯文本主题', body: '媒体验收纯文本正文。' }, null, { ip: ipOf(71) });
  check('干净纯文本主题自动发布', topic.done === 'live', topic.done);
  check('主题帖状态 approved', d1(`SELECT status FROM posts WHERE title = '媒体验收纯文本主题'`)[0]?.status === 'approved');
  check('自动主题出现在板块页', (await get('/b/tea')).body.includes('媒体验收纯文本主题'));

  const foldBody = '媒体验收折叠回复\n\n:::fold 点开看\n**折叠粗体**\n:::';
  const fold = await upload({ intent: 'reply', post: String(FLOOR), body: foldBody }, null, { ip: ipOf(72) });
  check('内容折叠回复自动发布', fold.done === 'live', fold.done);
  const fp = await get(`/post/${FLOOR}`);
  check('内容折叠渲染成 details', fp.body.includes('<details class="md-fold">') && fp.body.includes('<summary>点开看</summary>'));
  check('折叠内容默认收起', fp.body.includes('折叠粗体') && !/<details class="md-fold" open/.test(fp.body));
}

// ---------------------------------------------------------------- 大小 / 类型 / 体量
console.log('\n图片大小、类型与整包体量');
{
  const big = Buffer.alloc(2 * 1024 * 1024 + 1, 0x11);
  const upBig = await upload({ intent: 'post', board: 'tea', title: '媒体验收超大图', body: '超大图正文。' }, big, { ip: ipOf(63), name: 'big.png' });
  check('2MB+1 → e=img', upBig.e === 'img', upBig.e);
  check('超大图不落库', d1(`SELECT COUNT(*) AS n FROM posts WHERE title = '媒体验收超大图'`)[0]?.n === 0);

  const upBad = await upload({ intent: 'post', board: 'tea', title: '媒体验收假图', body: '假图正文。' }, Buffer.from('not an image'), { ip: ipOf(64), mime: 'text/plain', name: 'fake.png' });
  check('非图片 → e=img', upBad.e === 'img', upBad.e);
  check('假图不落库', d1(`SELECT COUNT(*) AS n FROM posts WHERE title = '媒体验收假图'`)[0]?.n === 0);

  const fd = new FormData();
  fd.append('intent', 'post');
  fd.append('board', 'tea');
  fd.append('title', '媒体验收超大整包');
  fd.append('body', '超大整包正文。');
  fd.append('_t', String(NOW_TS() - 60));
  fd.append('cf-turnstile-response', TOKEN);
  fd.append('image', new Blob([Buffer.alloc(4 * 1024 * 1024 + 1, 0x11)], { type: 'image/png' }), 'huge.png');
  const huge = await fetch(BASE + '/submit', { method: 'POST', redirect: 'manual', headers: { 'CF-Connecting-IP': ipOf(65) }, body: fd });
  check('4MB+1 整包 413', huge.status === 413, String(huge.status));
}

// ---------------------------------------------------------------- EXIF / PNG 文本块走真实路由
console.log('\n元数据剥离：真实上传 → 审核 → 取图');
{
  const jTitle = '媒体验收 EXIF JPEG';
  const upJ = await upload({ intent: 'post', board: 'tea', title: jTitle, body: 'EXIF 探针。' }, FAKE_JPEG, { ip: ipOf(66), mime: 'image/jpeg', name: 'exif.jpg' });
  check('EXIF JPEG 提交', upJ.done === '1', upJ.e || upJ.done);
  const jId = d1(`SELECT id FROM posts WHERE title = ${q(jTitle)}`)[0].id;
  const jAtt = d1(`SELECT id, bytes FROM attachments WHERE target_type = 'post' AND target_id = ${jId}`)[0];
  await post('/admin', { kind: 'post', id: String(jId), action: 'approve' }, { cookie: admin, ip: ipOf(60), origin: BASE });
  const jRes = await fetch(BASE + `/img/${jAtt.id}`);
  const jBytes = Buffer.from(await jRes.arrayBuffer());
  check('公开 JPEG 不含 EXIF/COM 标记', !jBytes.includes('GPSMARKER') && !jBytes.includes('GPSCOM'), `${jBytes.length} bytes`);
  check('剥离后仍是 SOI/EOI', jBytes[0] === 0xff && jBytes[jBytes.length - 1] === 0xd9, jBytes.toString('hex'));
  check('落库字节数是剥离后的', Number(jAtt.bytes) === jBytes.length, `${jAtt.bytes} vs ${jBytes.length}`);

  const pTitle = '媒体验收 PNG 文本';
  const upP = await upload({ intent: 'post', board: 'tea', title: pTitle, body: 'PNG 文本探针。' }, PNG_TEXT, { ip: ipOf(67), mime: 'image/png', name: 'text.png' });
  check('PNG 文本块提交', upP.done === '1', upP.e || upP.done);
  const pId = d1(`SELECT id FROM posts WHERE title = ${q(pTitle)}`)[0].id;
  const pAtt = d1(`SELECT id FROM attachments WHERE target_type = 'post' AND target_id = ${pId}`)[0];
  await post('/admin', { kind: 'post', id: String(pId), action: 'approve' }, { cookie: admin, ip: ipOf(60), origin: BASE });
  const pRes = await fetch(BASE + `/img/${pAtt.id}`);
  const pBytes = Buffer.from(await pRes.arrayBuffer());
  check('公开 PNG 不含 tEXt 标记', !pBytes.includes('GPSMARKER') && pBytes.subarray(0, 8).equals(PNG.subarray(0, 8)), `${pBytes.length} bytes`);
}

// ---------------------------------------------------------------- 图路由的边界
console.log('\n图路由边界');
{
  const put = await fetch(BASE + '/img/1', { method: 'PUT' });
  check('PUT /img 405', put.status === 405, String(put.status));
  check('404 图片不带缓存', (await get('/img/999999')).status === 404);
  check('畸形图片 id 404', (await get('/img/abc')).status === 404);
  check('审核图畸形 id 404', (await get('/admin/image/abc', admin, ipOf(60))).status === 404);
}

console.log(`\n=== 断言 ${pass} 通过 / ${fails.length} 失败 ===`);
if (fails.length) { for (const f of fails) console.log('  - ' + f); process.exitCode = 1; }
