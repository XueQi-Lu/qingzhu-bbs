import type { Env, PostRow } from '../src/env';
import { esc, html, page } from '../src/render';
import { clientIp, ipHash, requireSalt } from '../src/security';

/**
 * 自己声明 Pages Functions 的 context 形状，而不是依赖全局 PagesFunction 类型：
 * @cloudflare/workers-types 是否随 "types" 暴露 pages 定义，这一步在 M-B0 里实测，
 * 不靠它也能过 tsc。
 */
interface Ctx {
  request: Request;
  env: Env;
  next: () => Promise<Response>;
  waitUntil: (p: Promise<unknown>) => void;
}

export const onRequestGet = async (context: Ctx): Promise<Response> => {
  const rows = await context.env.BBS_DB.prepare(
    'SELECT id, board_id, title, author_name, status, created_at FROM posts ORDER BY id DESC LIMIT 5',
  ).all<PostRow>();

  const listed = rows.results.length
    ? rows.results
        .map(
          (r) =>
            `<li><span class="num">#${r.id}</span> <span class="st-${esc(r.status)}">${esc(r.status)}</span>` +
            ` [${esc(r.board_id)}] ${esc(r.title)} — ${esc(r.author_name)} <time>${esc(r.created_at)}</time></li>`,
        )
        .join('\n')
    : '<li class="dim">（posts 表还是空的）</li>';

  return html(
    page({
      title: 'M-B0 地基探针',
      path: '/probe',
      body: `<h1>M-B0 · D1 地基探针</h1>
<p>下面这些行来自 D1 的 <code>posts</code> 表，按 id 倒序取 5 条。</p>
<p>写入：<code>curl -d 'title=hi' -d 'body=there' -d 'author_name=qoder' ${esc(context.request.url)}</code></p>
<ul class="probe">${listed}</ul>`,
    }),
  );
};

export const onRequestPost = async (context: Ctx): Promise<Response> => {
  const form = await context.request.formData();
  const text = (key: string) => String(form.get(key) ?? '').trim();
  const board = text('board_id') || 'tea';
  const title = text('title') || 'untitled';
  const body = text('body') || 'empty';
  const author = text('author_name') || 'anon';

  if (title.length > 120 || body.length > 20_000) {
    return html(page({ title: '过长', path: '/probe', body: '<p>title ≤ 120，body ≤ 20000。</p>' }), 400);
  }

  const salt = requireSalt(context.env);
  const created = new Date().toISOString();
  const hashed = await ipHash(salt, clientIp(context.request), created.slice(0, 10));

  const [insert] = await context.env.BBS_DB.batch([
    context.env.BBS_DB.prepare(
      `INSERT INTO posts (board_id, title, body_md, author_name, ip_hash, status, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, 'pending', ?6)`,
    ).bind(board, title, body, author, hashed, created),
  ]);

  return html(
    page({
      title: '已写入',
      path: '/probe',
      body: `<h1>写入成功</h1>
<p>新楼号 <span class="num">#${insert?.meta.last_row_id ?? '?'}</span>，<span class="st-pending">pending</span>——
真实前台在 M-B1 之后只查 <code>approved</code>，所以这条现在不该出现在列表里。</p>`,
    }),
    201,
  );
};

// Pages Functions 是按方法注册的：只写 onRequestGet 时 HEAD 会 404（本地实测），
// 监控与 `curl -I` 就会以为页面挂了。M-B1 的路由层统一处理这件事。
export const onRequestHead = async (context: Ctx): Promise<Response> => {
  const res = await onRequestGet(context);
  return new Response(null, { status: res.status, statusText: res.statusText, headers: res.headers });
};
