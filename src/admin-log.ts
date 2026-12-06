import type { Env } from './env';
import { adminEnabled } from './config';
import { getAdminSession } from './admin-session';
import { adminNav } from './admin-nav';
import { adminHtml, esc, page } from './render';
import { fmt } from './pages';

const ACTION_LABEL: Record<string, string> = {
  approve: '通过',
  reject: '驳回',
  delete: '删除',
  edit: '编辑',
  auto_approve: '自动放行',
  owner_publish: '站长发布',
  owner_reply: '站长回复',
  anonymous_publish: '匿名暖场发布',
  owner_edit: '站长内容编辑',
  owner_delete: '站长内容删除',
  pin: '置顶',
  unpin: '取消置顶',
  feature: '加精',
  unfeature: '取消精华',
  notice: '公告',
  login: '登录',
  login_fail: '登录失败',
  logout: '退出',
  identity_enable: '开启站长身份',
  identity_disable: '关闭站长身份',
  report_handle: '举报已处理',
  report_dismiss: '举报忽略',
};

type Row = Record<string, unknown>;

const LOG_PAGE_SIZE = 10;

function pagerHtml(pageNow: number, pages: number): string {
  if (pages <= 1) return '';
  const links: string[] = [];
  for (let p = Math.max(1, pageNow - 3); p <= Math.min(pages, pageNow + 3); p += 1) {
    links.push(p === pageNow ? `<span class="now">${p}</span>` : `<a href="/admin/log?page=${p}">${p}</a>`);
  }
  return `<p class="pager">${links.join(' ')}</p>`;
}

export async function handleAdminLog(env: Env, request: Request): Promise<Response> {
  if (!adminEnabled(env).open) {
    return adminHtml(page({ title: '503', path: '/admin/log', noindex: true, body: '<h1>503</h1><p class="dim">审核台暂未开放。</p>' }), 503);
  }
  if (!(await getAdminSession(env, request))) {
    return adminHtml(page({ title: '401', path: '/admin/log', noindex: true, body: '<h1>401</h1><p class="dim">需要审核台会话。</p>' }), 401);
  }
  if (request.method !== 'GET') {
    return adminHtml(page({ title: '405', path: '/admin/log', noindex: true, body: '<h1>405</h1><p class="dim">日志页只接受 GET。</p>' }), 405, { Allow: 'GET' });
  }

  const countRow = await env.BBS_DB.prepare('SELECT COUNT(*) AS n FROM mod_log').first<Row>();
  const total = Number(countRow?.n ?? 0);
  const pages = Math.max(1, Math.ceil(total / LOG_PAGE_SIZE));
  const pageNow = Math.min(Math.max(1, Math.trunc(Number(new URL(request.url).searchParams.get('page')) || 1)), pages);
  const rows = await env.BBS_DB.prepare(
    `SELECT id, action, target_type, target_id, actor, actor_name, reason, created_at, ip_hash
       FROM mod_log ORDER BY id DESC LIMIT ?1 OFFSET ?2`,
  ).bind(LOG_PAGE_SIZE, (pageNow - 1) * LOG_PAGE_SIZE).all<Row>();
  const items = rows.results.map((r) => {
    const action = String(r.action ?? '');
    const label = ACTION_LABEL[action] ?? action;
    const target = r.target_type === 'session' ? '会话' : r.target_type === 'board' ? '板块' : r.target_type === 'site' ? '全站公告' : r.target_type === 'report' ? '举报' : r.target_type === 'reply' ? '回复' : '主题';
    return `<li class="row">
  <span class="t">${esc(label)} ${esc(target)} #${esc(r.target_id ?? 0)}${r.reason ? ` <span class="dim small">（${esc(r.reason)}）</span>` : ''}</span>
  <span class="meta">${r.actor_name ? `${esc(r.actor_name)} · ` : ''}${esc(r.actor ?? '')} · <time datetime="${esc(r.created_at ?? '')}">${esc(fmt(String(r.created_at ?? '')))}</time>${r.ip_hash ? ` · <code>${esc(String(r.ip_hash).slice(0, 16))}…</code>` : ''}</span>
</li>`;
  }).join('\n');

  const body = `<h1>管理日志</h1>
${adminNav('log')}
<p class="dim small">第 ${pageNow} / ${pages} 页，共 ${total} 条；每页 ${LOG_PAGE_SIZE} 条。IP 只显示哈希前 16 位，不存原始 IP。</p>
${items ? `<ul class="list adminlog">${items}</ul>` : '<p class="dim">（还没有日志）</p>'}
${pagerHtml(pageNow, pages)}
<p><a href="/admin">← 回审核台</a></p>`;
  return adminHtml(page({ title: '管理日志 · 审核台', path: '/admin/log', noindex: true, body }));
}
