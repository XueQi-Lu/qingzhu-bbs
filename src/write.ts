/**
 * M-B2 写入通道：发帖与回帖的唯一入口。
 *
 * 口径（都是本地实测过的行为，见 README 的 M-B2 记录）：
 *   1. 带图、带链接、命中词的主题/回复落 `pending`；无图、无链接、零命中的干净主题与
 *      纯文本回复自动 `approved`。前台始终只读 approved。
 *   2. 校验全在服务端：Turnstile 由这里向 siteverify 验，不信浏览器任何一句话。
 *   3. 超限退回而不是静默截断——把作者写的话剪掉再存进库，等于替他说谎。
 *   4. 一次提交恰好两次 D1 查询：一条 SELECT 把板块状态和所有额度桶一起读完，再加一次 INSERT。
 *      Free 档单次调用 50 次查询、每天 10 万次写，余量很大但不该白扔。
 *   5. 待审回复不动 posts.reply_count / last_reply_at，放行时才结算——否则没过审的内容会先把帖子顶到列表前面。
 */
import type { Env } from './env';
import { isProduction, runtimeMode, secureCookies, writesEnabled, type RuntimeMode } from './config';
import type { WriteCtx } from './pages';
import { noticeHtml } from './pages';
import { html, page, redirect, stripC0, tooLarge, unsupportedType, unavailable } from './render';
import { flagsJson, scan, scanSubmission } from './lexicon';
import { MEDIA_LIMITS, putImage, sniffImage, type ImageKind, type StoredImage } from './media';
import {
  authorHash,
  clientIp,
  ipHash,
  newVisitorId,
  readCookie,
  requireSalt,
  signVisitor,
  visitorCookie,
  VISITOR_COOKIE,
  verifyVisitor,
} from './security';
import { getOwnerSession } from './admin-session';
import { aliasFor } from './alias';
import { SITE_HOST } from './site-config';

export const LIMITS = {
  titleMax: 120,
  bodyMax: 20000,
  /**
   * 表单体量上限要按最坏情况算：urlencoded 会把每个中文字符展成 %XX%XX%XX 九个 ASCII 字节，
   * 20000 字正文就是 ~180KB。卡在 64KB 的话「正文 20000 字」这条限制中文永远够不着，
   * 用户只会看到一个莫名其妙的 413。留 256KB，让字符数成为真正的限制。
   */
  formBytesMax: 256 * 1024,
  /** 表单时间戳：打开就交的一律是脚本。 */
  minAgeSeconds: 3,
  maxAgeSeconds: 6 * 3600,
  /** 同一来源两次写入的最小间隔。 */
  minIntervalSeconds: 60,
  ipHour: 6,
  ipDay: 12,
  /** 先审后放的压力在队列里，所以单独给一条 pending 上限。 */
  ipPendingDay: 8,
  visitorDay: 10,
} as const;

const VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

const TOKEN_MAX = 2048;

const ZW = /[\u200B-\u200D\uFEFF]/g;
const BOARD = /^[a-z0-9_-]{1,24}$/;
const ID = /^\d{1,9}$/;
const LINK = /https?:\/\//i;

/** 单行字段：控制字符、零宽字符全清，换行和连续空白压成一个空格。 */
export function cleanOneLine(value: string): string {
  return stripC0(value).replace(ZW, '').replace(/\s+/g, ' ').trim();
}

/** 正文：统一换行、去行尾空白、最多三个连续空行。 */
export function cleanBody(value: string): string {
  return stripC0(value)
    .replace(/\r\n?/g, '\n')
    .replace(ZW, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();
}

const len = (value: string): number => [...value].length;

/** 页面侧只需要知道「表单要不要渲染、用哪个站点密钥、这次是回到哪条提示、这条是不是你发的」。 */
export async function buildWriteCtx(env: Env, request: Request): Promise<WriteCtx> {
  const gate = writesEnabled(env);
  // 删帖归属与「写入是否开放」解耦：Turnstile 没配时前台不能发言，但作者仍该能收回自己的帖子。
  let viewerHash = '';
  if (env.AUTH_SALT) {
    const vid = await verifyVisitor(env.AUTH_SALT, readCookie(request.headers.get('Cookie'), VISITOR_COOKIE));
    if (vid) viewerHash = await authorHash(env.AUTH_SALT, vid);
  }
  const ownerSession = await getOwnerSession(env, request);
  const owner = !!ownerSession;
  return {
    open: gate.open || owner,
    owner,
    sitekey: gate.open && !owner ? (env.TURNSTILE_SITEKEY ?? '') : '',
    ts: Math.floor(Date.now() / 1000),
    notice: noticeHtml(new URL(request.url).searchParams),
    viewerHash,
    mediaOpen: !!env.BBS_MEDIA,
  };
}

/** 带站长或访客作者身份的页面不能进共享缓存；页面会因 cookie 改变表单与编辑入口。 */
export function personalizationHeaders(write: WriteCtx): Record<string, string> {
  return write.owner || write.viewerHash
    ? { 'Cache-Control': 'private, no-store', Vary: 'Cookie' }
    : {};
}

async function verifyTurnstile(env: Env, token: string, ip: string, mode: RuntimeMode): Promise<boolean> {
  // 空 token 直接判负：测试密钥对任意非空 token 都返回 success（本地实测），
  // 少了这一句，本地永远测不出「没做人机验证」这条路。
  if (!token || token.length > TOKEN_MAX) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(VERIFY_URL, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token, remoteip: ip }),
    });
    if (!res.ok) return false;
    const json = (await res.json()) as { success?: boolean; hostname?: string };
    if (json.success !== true) return false;
    // 本地测试密钥的成功响应固定 hostname=example.com；生产必须是本站域名，
    // 缺失或不符都按失败处理，别让一张别处签发的 token 混进来。
    if (mode === 'production') return json.hostname === SITE_HOST;
    if (json.hostname && json.hostname !== 'example.com' && json.hostname !== SITE_HOST) return false;
    return true;
  } catch {
    return false; // 网络异常/超时一律按未通过处理，宁可让真人重试一次
  } finally {
    clearTimeout(timer);
  }
}

interface Counters {
  board_exists: number;
  board_open: number;
  target_status: string;
  target_slug: string;
  target_board_open: number;
  ip_hour: number;
  ip_day: number;
  ip_pending: number;
  visitor_day: number;
  ip_last: string;
  visitor_last: string;
  parent_ok: number;
}

const COUNTER_SQL = `SELECT
  (SELECT COUNT(*) FROM boards WHERE id = ?1)                                    AS board_exists,
  (SELECT COUNT(*) FROM boards WHERE id = ?1 AND locked = 0)                     AS board_open,
  COALESCE((SELECT status FROM posts WHERE id = ?2), '')                          AS target_status,
  COALESCE((SELECT slug  FROM posts WHERE id = ?2), '')                           AS target_slug,
  -- 回帖只认帖子自己所在的板块是否只读，不认表单里声明的 board：那玩意是攻击者可写的。
  (SELECT COUNT(*) FROM boards b
     WHERE b.id = (SELECT board_id FROM posts WHERE id = ?2) AND b.locked = 0)    AS target_board_open,
  (SELECT COUNT(*) FROM posts   WHERE ip_hash = ?3 AND created_at >= ?4)
  + (SELECT COUNT(*) FROM replies WHERE ip_hash = ?3 AND created_at >= ?4)        AS ip_hour,
  (SELECT COUNT(*) FROM posts   WHERE ip_hash = ?3)
  + (SELECT COUNT(*) FROM replies WHERE ip_hash = ?3)                             AS ip_day,
  (SELECT COUNT(*) FROM posts   WHERE ip_hash = ?3 AND status = 'pending')
  + (SELECT COUNT(*) FROM replies WHERE ip_hash = ?3 AND status = 'pending')      AS ip_pending,
  (SELECT COUNT(*) FROM posts   WHERE author_hash = ?5 AND created_at >= ?6)
  + (SELECT COUNT(*) FROM replies WHERE author_hash = ?5 AND created_at >= ?6)    AS visitor_day,
  COALESCE((SELECT MAX(created_at) FROM (SELECT created_at FROM posts   WHERE ip_hash = ?3
                                         UNION ALL SELECT created_at FROM replies WHERE ip_hash = ?3)), '') AS ip_last,
  COALESCE((SELECT MAX(created_at) FROM (SELECT created_at FROM posts   WHERE author_hash = ?5
                                         UNION ALL SELECT created_at FROM replies WHERE author_hash = ?5)), '') AS visitor_last,
  (SELECT COUNT(*) FROM replies WHERE id = ?7 AND post_id = ?2 AND status = 'approved') AS parent_ok`;

/**
 * POST /submit 的全部逻辑。返回 Response，路由只负责转交。
 * 反馈一律走固定错误码 + 303 回原页（PRG），不把用户输入回显进 URL 或页面。
 */
export async function handleSubmit(env: Env, request: Request): Promise<Response> {
  const gate = writesEnabled(env);
  if (!gate.open) return unavailable('/submit', gate.reason);

  const type = request.headers.get('Content-Type') ?? '';
  const lower = type.toLowerCase();
  const isUrlencoded = lower.startsWith('application/x-www-form-urlencoded');
  const isMultipart = lower.startsWith('multipart/form-data');
  if (!isUrlencoded && !isMultipart) return unsupportedType('/submit');

  const raw = await request.arrayBuffer();
  if (raw.byteLength > (isMultipart ? MEDIA_LIMITS.multipartBytes : LIMITS.formBytesMax)) {
    return tooLarge('/submit');
  }

  let form: URLSearchParams;
  let imageFile: File | null = null;
  if (isUrlencoded) {
    form = new URLSearchParams(new TextDecoder('utf-8').decode(raw));
  } else {
    let data: FormData;
    try {
      data = await new Response(raw, { headers: { 'Content-Type': type } }).formData();
    } catch {
      return unsupportedType('/submit');
    }
    form = new URLSearchParams();
    data.forEach((value, key) => {
      if (typeof value === 'string') form.append(key, value);
    });
    const file = data.get('image');
    if (file instanceof File && file.size > 0) imageFile = file;
  }

  const intent = form.get('intent');
  const boardId = form.get('board') ?? '';
  const targetId = form.get('post') ?? '';
  const parentRaw = form.get('parent') ?? '';
  const parentId = intent === 'reply' && ID.test(parentRaw) ? Number(parentRaw) : 0;
  const back =
    intent === 'reply' && ID.test(targetId)
      ? `/post/${targetId}`
      : intent === 'post' && BOARD.test(boardId)
        ? `/b/${boardId}`
        : '';
  if (!back) return notFoundSubmit();

  // 蜜罐：填了就当成功，一行都不落库。告诉脚本「被识破」只会教它改写法。
  if ((form.get('_hp') ?? '') !== '') return redirect(`${back}?done=1`);

  const ts = Number(form.get('_t') ?? '0');
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(ts) || ts <= 0 || now - ts < LIMITS.minAgeSeconds) return redirect(`${back}?e=fast`);
  if (now - ts > LIMITS.maxAgeSeconds) return redirect(`${back}?e=stale`);

  const mode = runtimeMode(env);
  const ip = clientIp(request, isProduction(env));
  if (!(await verifyTurnstile(env, form.get('cf-turnstile-response') ?? '', ip, mode))) {
    return redirect(`${back}?e=turnstile`);
  }

  // 回帖表单根本没有 title 字段（帖子页只给 body），所以标题只在新帖时必填。
  // 这里原来无条件 `!title`，真实表单的回帖全被打回 e=empty——测试因为默认带了标题，没测出来。
  const title = intent === 'post' ? cleanOneLine(form.get('title') ?? '') : '';
  const bodyRaw = form.get('body') ?? '';
  const body = cleanBody(bodyRaw);
  if (!body || (intent === 'post' && !title)) return redirect(`${back}?e=empty`);
  if (len(title) > LIMITS.titleMax) return redirect(`${back}?e=long`);
  if (len(body) > LIMITS.bodyMax) return redirect(`${back}?e=long`);

  const salt = requireSalt(env);
  const day = new Date().toISOString().slice(0, 10);
  const ipH = await ipHash(salt, ip, day);

  // 访客 cookie：签名过才算同一个人；没有或伪造过就发个新的，这次按新访客计。
  const signed = readCookie(request.headers.get('Cookie'), VISITOR_COOKIE);
  const validVid = await verifyVisitor(salt, signed);
  const newVid = validVid ? null : newVisitorId();
  const vid = validVid ?? newVid!;
  const aHash = await authorHash(salt, vid);
  // 全匿名：显示名由访客 cookie 决定，同一浏览器稳定；换 cookie 就是另一个人。
  const shownNick = aliasFor(vid);

  const nowIso = new Date().toISOString();
  const row = await env.BBS_DB.prepare(COUNTER_SQL)
    .bind(
      boardId,
      intent === 'reply' ? Number(targetId) : 0,
      ipH,
      new Date(Date.now() - 3600_000).toISOString(),
      aHash,
      `${day}T00:00:00.000Z`,
      parentId,
    )
    .first<Record<string, unknown>>();
  const c = (row ?? {}) as unknown as Counters;

  if (intent === 'post') {
    if (!c.board_exists) return notFoundSubmit();
    if (!c.board_open) return redirect(`${back}?e=locked`);
  } else {
    // 待审/被拒/已删的帖子在前台本来就不存在，所以一律 404，不给「还没过审」这种提示。
    if (c.target_status !== 'approved') return notFoundSubmit();
    if (!c.target_board_open) return redirect(`${back}?e=locked`);
    if (parentId && !c.parent_ok) return redirect(`${back}?e=parent`);
  }

  // 取两个来源里更新的那条：IP 桶和访客桶谁先卡住算谁。created_at 定长 ISO，字典序即时间序。
  const lastIso = c.ip_last > c.visitor_last ? c.ip_last : c.visitor_last;
  if (lastIso && (Date.now() - Date.parse(lastIso)) / 1000 < LIMITS.minIntervalSeconds) {
    return redirect(`${back}?e=rate`);
  }
  if (c.ip_hour >= LIMITS.ipHour || c.ip_day >= LIMITS.ipDay || c.visitor_day >= LIMITS.visitorDay) {
    return redirect(`${back}?e=rate`);
  }
  if (c.ip_pending >= LIMITS.ipPendingDay) return redirect(`${back}?e=queue`);

  // 词库在这里扫最后一次就完事：命中随这条 INSERT 一起落库，所以每次提交仍然只有两条 D1 查询
  // （一条读额度、一条写）。放在额度判断之后，被挡掉的提交不白花这点 CPU。
  // 命中不改变任何返回值——过不过审由人看，见 README「审核词库从哪来」。
  const hit = intent === 'post' ? scanSubmission(title, body) : scan(body);
  const flags = flagsJson(hit);
  const flagLevel = hit.level;

  // 图片在额度/文本都过关之后才读；限流挡掉的提交不花图片 CPU，也不占 R2。
  let image: { kind: ImageKind; bytes: Uint8Array } | null = null;
  if (imageFile) {
    if (!env.BBS_MEDIA) return redirect(`${back}?e=media`);
    if (imageFile.size > MEDIA_LIMITS.imageBytes) return redirect(`${back}?e=img`);
    const bytes = new Uint8Array(await imageFile.arrayBuffer());
    const kind = sniffImage(bytes);
    if (!kind) return redirect(`${back}?e=img`);
    image = { kind, bytes };
  }

  // 干净主题与干净回复都自动放行：无图、无链接、词表零命中。
  // 「带链接」按 http(s):// 粗判，标题和正文都看；宁可让链接内容多过一道人工。
  const autoApprove = !image && hit.level === 0 && !LINK.test(title) && !LINK.test(body);
  const status = autoApprove ? 'approved' : 'pending';
  const approvedAt = autoApprove ? nowIso : null;

  let stored: StoredImage | null = null;
  if (image) {
    try {
      stored = await putImage(env.BBS_MEDIA!, image.bytes, image.kind);
    } catch (err) {
      console.warn(`media put failed: ${String(err)}`);
      return redirect(`${back}?e=media`);
    }
  }

  const postSql = `INSERT INTO posts (board_id, title, slug, body_md, author_name, author_hash, author_role, ip_hash, nick_hash, status, created_at, approved_at, flags, flag_level)
                   VALUES (?1, ?2, NULL, ?3, ?4, ?5, 'visitor', ?6, ?7, ?8, ?9, ?10, ?11, ?12)`;
  const replySql = `INSERT INTO replies (post_id, parent_reply_id, body_md, author_name, author_hash, author_role, ip_hash, nick_hash, status, created_at, approved_at, flags, flag_level)
                    VALUES (?1, ?2, ?3, ?4, ?5, 'visitor', ?6, ?7, ?8, ?9, ?10, ?11, ?12)`;
  const attachSql = `INSERT INTO attachments (target_type, target_id, r2_key, mime, bytes, created_at)
                     VALUES (?1, last_insert_rowid(), ?2, ?3, ?4, ?5)`;

  try {
    if (intent === 'post') {
      const stmts = [
        env.BBS_DB.prepare(postSql).bind(
          boardId, title, body, shownNick, aHash, ipH, null, status, nowIso, approvedAt, flags, flagLevel,
        ),
      ];
      if (stored) {
        stmts.push(env.BBS_DB.prepare(attachSql).bind('post', stored.key, stored.mime, stored.bytes, nowIso));
      }
      if (autoApprove) {
        stmts.push(
          env.BBS_DB
            .prepare(
              `INSERT INTO mod_log (action, target_type, target_id, actor, reason, created_at, ip_hash)
               VALUES ('auto_approve', 'post', last_insert_rowid(), 'system', 'clean_topic', ?1, ?2)`,
            )
            .bind(nowIso, ipH),
        );
      }
      await env.BBS_DB.batch(stmts);
    } else {
      const stmts = [
        env.BBS_DB
          .prepare(replySql)
          .bind(Number(targetId), parentId || null, body, shownNick, aHash, ipH, null, status, nowIso, approvedAt, flags, flagLevel),
      ];
      if (stored) {
        stmts.push(env.BBS_DB.prepare(attachSql).bind('reply', stored.key, stored.mime, stored.bytes, nowIso));
      }
      if (autoApprove) {
        stmts.push(
          env.BBS_DB.prepare(
            `UPDATE posts SET
                reply_count = (SELECT COUNT(*) FROM replies WHERE post_id = posts.id AND status = 'approved'),
                last_reply_at = (SELECT MAX(created_at) FROM replies WHERE post_id = posts.id AND status = 'approved')
             WHERE id = (SELECT post_id FROM replies WHERE id = last_insert_rowid())`,
          ),
        );
        stmts.push(
          env.BBS_DB
            .prepare(
              `INSERT INTO mod_log (action, target_type, target_id, actor, reason, created_at, ip_hash)
               VALUES ('auto_approve', 'reply', last_insert_rowid(), 'system', 'clean_reply', ?1, ?2)`,
            )
            .bind(nowIso, ipH),
        );
      }
      await env.BBS_DB.batch(stmts);
    }
  } catch (err) {
    // 图片已经进 R2 但 D1 没写成：尽力删掉，避免孤儿对象。删失败只记日志。
    if (stored && env.BBS_MEDIA) {
      try {
        await env.BBS_MEDIA.delete(stored.key);
      } catch (cleanupErr) {
        console.warn(`media orphan: ${String(cleanupErr)}`);
      }
    }
    throw err;
  }

  const targetUrl = intent === 'post' ? `/b/${boardId}` : c.target_slug ? `/log/${c.target_slug}` : `/post/${targetId}`;
  const headers: Record<string, string> = {};
  if (newVid) headers['Set-Cookie'] = visitorCookie(await signVisitor(salt, newVid), secureCookies(env, request));
  return redirect(`${targetUrl}?done=${autoApprove ? 'live' : '1'}`, headers);
}

function notFoundSubmit(): Response {
  return html(
    page({
      title: '404 · 没这个去处',
      path: '/submit',
      body: `<h1>404</h1>
<p class="dim">要发言的板块或帖子不存在，或者还没过审。</p>
<p><a href="/">← 回主板</a></p>`,
    }),
    404,
  );
}
