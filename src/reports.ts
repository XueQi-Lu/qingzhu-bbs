/**
 * 举报入口（M-B3.5）。
 *
 * 口径：
 *   1. 只报前台可见的内容：目标必须是 approved，且回复所在的帖子也是 approved；
 *      对 pending / deleted / 不存在的目标一律 404，不给「还没过审」这种可探测的提示。
 *   2. 与发帖不同，举报**不走 Turnstile**：举报是低风险动作，卡人机验证只会让人放弃；
 *      防刷靠「同目标一天一次 + 每来源每日上限」，最坏也只是把 reports 表填满，不会公开任何东西。
 *   3. 只认 urlencoded、32 KB 上限；理由走固定枚举，补充说明与联系方式都清洗后落库。
 *   4. 一次提交两次 D1 查询：一条 SELECT 同时验目标、查重、查当日额度，再加一次 INSERT。
 */
import type { Env } from './env';
import { readUrlEncoded } from './forms';
import { fmt } from './pages';
import { esc, html, notFound, page, redirect, tooLarge, unsupportedType, unavailable } from './render';
import { clientIp, ipHash, requireSalt } from './security';
import { cleanBody, cleanOneLine } from './write';

type Row = Record<string, unknown>;
const s = (row: Row, key: string): string => String(row[key] ?? '');
const n = (row: Row, key: string): number => Number(row[key] ?? 0);
const len = (value: string): number => [...value].length;

export const REPORT_REASONS = [
  ['spam', '广告 / 刷屏'],
  ['abuse', '人身攻击 / 骚扰'],
  ['nsfw', '色情'],
  ['illegal', '违法违规'],
  ['privacy', '侵犯隐私 / 侵权'],
  ['other', '其他'],
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number][0];
const REASON_CODES: ReadonlySet<string> = new Set(REPORT_REASONS.map(([code]) => code));

export function reasonLabel(code: string): string {
  return REPORT_REASONS.find(([c]) => c === code)?.[1] ?? code;
}

export const REPORT_LIMITS = {
  detailMax: 500,
  contactMax: 120,
  formBytesMax: 32 * 1024,
  minAgeSeconds: 3,
  maxAgeSeconds: 6 * 3600,
  perDay: 10,
} as const;

const ID = /^\d{1,9}$/;
const isKind = (value: string): value is 'post' | 'reply' => value === 'post' || value === 'reply';

export interface ReportTarget {
  kind: 'post' | 'reply';
  id: number;
  post_id: number;
  board_id: string;
  title: string;
  body_md: string;
  author_name: string;
  created_at: string;
  slug: string;
}

function toTarget(kind: 'post' | 'reply', row: Row): ReportTarget {
  return {
    kind,
    id: n(row, 'id'),
    post_id: n(row, 'post_id'),
    board_id: s(row, 'board_id'),
    title: s(row, 'title'),
    body_md: s(row, 'body_md'),
    author_name: s(row, 'author_name'),
    created_at: s(row, 'created_at'),
    slug: s(row, 'slug'),
  };
}

/** 帖子 / 回复都只在前台可见时才能被举报。 */
export async function loadReportTarget(db: Env['BBS_DB'], kind: 'post' | 'reply', id: number): Promise<ReportTarget | null> {
  if (kind === 'post') {
    const row = await db
      .prepare(
        `SELECT id, id AS post_id, board_id, title, body_md, author_name, created_at, COALESCE(slug, '') AS slug
           FROM posts WHERE id = ?1 AND status = 'approved'`,
      )
      .bind(id)
      .first<Row>();
    return row ? toTarget('post', row) : null;
  }
  const row = await db
    .prepare(
      `SELECT r.id, p.id AS post_id, p.board_id, p.title, r.body_md, r.author_name, r.created_at,
              COALESCE(p.slug, '') AS slug
         FROM replies r JOIN posts p ON p.id = r.post_id
        WHERE r.id = ?1 AND r.status = 'approved' AND p.status = 'approved'`,
    )
    .bind(id)
    .first<Row>();
  return row ? toTarget('reply', row) : null;
}

export function targetHref(target: { kind: 'post' | 'reply'; id: number; post_id: number; slug: string }): string {
  if (target.slug) return `/log/${encodeURIComponent(target.slug)}`;
  return target.kind === 'post' ? `/post/${target.id}` : `/post/${target.post_id}`;
}

export function reportsEnabled(env: Env): { open: boolean; reason: string } {
  return env.AUTH_SALT ? { open: true, reason: '' } : { open: false, reason: '缺少 AUTH_SALT' };
}

const NOTICES: Record<string, string> = {
  bad: '举报理由不对，刷新页面重新选。',
  long: '补充说明或联系方式太长了。',
  rate: '同一来源今天提交的举报有点多，明天再来。',
  fast: '提交得太快，等几秒钟再试一次。',
  stale: '这个页面开太久了，刷新页面重新提交。',
};

function noticeBlock(text: string, err: boolean): string {
  return `<p class="notice${err ? ' err' : ''}">${esc(text)}</p>`;
}

function noticeFrom(query: URLSearchParams): string {
  if (query.get('done') === '1') return noticeBlock('收到了，站主会尽快看。', false);
  const code = query.get('e') ?? '';
  if (!code) return '';
  return noticeBlock(Object.hasOwn(NOTICES, code) ? (NOTICES[code] ?? '这条举报没交出去，刷新页面再试一次。') : '这条举报没交出去，刷新页面再试一次。', true);
}

function reportPage(target: ReportTarget, ts: number, notice: string): Response {
  const href = targetHref(target);
  const excerpt = target.body_md.length > 360 ? `${target.body_md.slice(0, 360)}…` : target.body_md;
  const radios = REPORT_REASONS.map(
    ([code, label]) => `<label class="radio"><input type="radio" name="reason" value="${esc(code)}" required> ${esc(label)}</label>`,
  ).join('');
  // 正文按转义原文展示，不渲染 Markdown：举报人看到的得是「他实际提交的东西」。
  const body = `<p class="crumb"><a href="/">主板</a> / <a href="/b/${esc(target.board_id)}">${esc(target.board_id)}</a> / <a href="${esc(href)}">回原帖</a></p>
<h1>举报</h1>
${notice}
<p class="meta">目标：${target.kind === 'reply' ? `回复 #${target.id}` : `帖 #${target.id}`} · ${esc(target.title)} · ${esc(target.author_name)} · ${esc(fmt(target.created_at))}</p>
<div class="qbody">${esc(excerpt)}</div>
<form method="post" action="/report" class="wform">
<input type="hidden" name="kind" value="${esc(target.kind)}">
<input type="hidden" name="id" value="${target.id}">
<input type="hidden" name="_t" value="${ts}">
<span class="hp" aria-hidden="true"><label>请勿填写此项<input type="text" name="_hp" tabindex="-1" autocomplete="off"></label></span>
<fieldset class="reasons"><legend>理由</legend>${radios}</fieldset>
<label>补充说明（可留空）<textarea name="detail" rows="4" maxlength="${REPORT_LIMITS.detailMax}" placeholder="具体是哪一段、为什么"></textarea></label>
<label>联系方式（可留空，不会公开）<input type="text" name="contact" maxlength="${REPORT_LIMITS.contactMax}" autocomplete="off"></label>
<button class="btn" type="submit">提交举报</button>
<p class="dim small">举报不会公开你的 IP；同一目标一天只收一次，重复提交按已收到处理。</p>
</form>
<p><a href="${esc(href)}">← 回原帖</a></p>`;
  return html(page({ title: '举报 · 小竹峰 BBS', path: '/report', noindex: true, body }), 200, {
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
  });
}

export function reportMethodNotAllowed(): Response {
  return html(
    page({
      title: '405 · 举报入口',
      path: '/report',
      noindex: true,
      body: `<h1>405</h1>
<p class="dim">举报页只接受 GET（看表单）和 POST（提交）。</p>
<p><a href="/">← 回主板</a></p>`,
    }),
    405,
    { Allow: 'GET, HEAD, POST' },
  );
}

export async function handleReport(env: Env, request: Request): Promise<Response> {
  const gate = reportsEnabled(env);
  if (!gate.open) return unavailable('/report', gate.reason);

  if (request.method === 'GET') {
    const url = new URL(request.url);
    const kind = url.searchParams.get('kind') ?? '';
    const rawId = url.searchParams.get('id') ?? '';
    if (!isKind(kind) || !ID.test(rawId)) return notFound('/report');
    const target = await loadReportTarget(env.BBS_DB, kind, Number(rawId));
    if (!target) return notFound('/report');
    return reportPage(target, Math.floor(Date.now() / 1000), noticeFrom(url.searchParams));
  }

  const read = await readUrlEncoded(request, REPORT_LIMITS.formBytesMax);
  if ('error' in read) return read.error === 'type' ? unsupportedType('/report') : tooLarge('/report');
  const form = read.form;
  const kind = form.get('kind') ?? '';
  const rawId = form.get('id') ?? '';
  if (!isKind(kind) || !ID.test(rawId)) return notFound('/report');
  const back = `/report?kind=${kind}&id=${rawId}`;

  // 蜜罐填了就当收到，一行都不落——和写入口同一个口径，不教脚本改写法。
  if ((form.get('_hp') ?? '') !== '') return redirect(`${back}&done=1`);

  const ts = Number(form.get('_t') ?? '0');
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(ts) || ts <= 0 || now - ts < REPORT_LIMITS.minAgeSeconds) return redirect(`${back}&e=fast`);
  if (now - ts > REPORT_LIMITS.maxAgeSeconds) return redirect(`${back}&e=stale`);

  const reason = form.get('reason') ?? '';
  if (!REASON_CODES.has(reason)) return redirect(`${back}&e=bad`);
  const detail = cleanBody(form.get('detail') ?? '');
  const contact = cleanOneLine(form.get('contact') ?? '');
  if (len(detail) > REPORT_LIMITS.detailMax || len(contact) > REPORT_LIMITS.contactMax) return redirect(`${back}&e=long`);

  const salt = requireSalt(env);
  const day = new Date().toISOString().slice(0, 10);
  const dayStart = `${day}T00:00:00.000Z`;
  const ipH = await ipHash(salt, clientIp(request), day);
  const id = Number(rawId);
  const row = await env.BBS_DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM posts WHERE id = ?1 AND status = 'approved') AS post_ok,
       (SELECT COUNT(*) FROM replies r JOIN posts p ON p.id = r.post_id
         WHERE r.id = ?1 AND r.status = 'approved' AND p.status = 'approved') AS reply_ok,
       (SELECT COUNT(*) FROM reports WHERE ip_hash = ?2 AND created_at >= ?3) AS day_count,
       (SELECT COUNT(*) FROM reports WHERE ip_hash = ?2 AND target_type = ?4 AND target_id = ?1 AND created_at >= ?3) AS dup`,
  )
    .bind(id, ipH, dayStart, kind)
    .first<Row>();
  const counters = row ?? {};
  if (!(kind === 'post' ? n(counters, 'post_ok') : n(counters, 'reply_ok'))) return notFound('/report');
  // 同一目标当天重复提交按已收到处理：不泄露第一次的理由，也不给队列添噪声。
  if (n(counters, 'dup') > 0) return redirect(`${back}&done=1`);
  if (n(counters, 'day_count') >= REPORT_LIMITS.perDay) return redirect(`${back}&e=rate`);

  await env.BBS_DB.prepare(
    `INSERT INTO reports (target_type, target_id, reason, detail, contact, ip_hash, status, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'open', ?7)`,
  )
    .bind(kind, id, reason, detail, contact, ipH, new Date().toISOString())
    .run();
  return redirect(`${back}&done=1`);
}
