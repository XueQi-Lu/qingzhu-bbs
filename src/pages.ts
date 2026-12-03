import type { Board, Thread, ThreadDetail, ThreadPage } from './queries';
import { threadUrl } from './queries';
import { esc } from './render';
import { renderMarkdown } from './markdown';

/** 服务器在边缘、读者在各地，所以时间一律显式标 UTC+8，不给「本地时间」这种含混说法。 */
const CN = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export function fmt(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : CN.format(date);
}

function threadRow(t: Thread): string {
  const href = esc(threadUrl(t));
  return `<li class="row${t.pinned ? ' pin' : ''}">
  <a class="t" href="${href}">${t.pinned ? '[顶] ' : ''}${esc(t.title)}</a>
  <span class="meta"><span class="num">#${t.id}</span> · ${esc(t.author_name)} · ${esc(fmt(t.created_at))}</span>
  <span class="reply">${t.reply_count} 回</span>
</li>`;
}

export function boardIndexHtml(boards: Board[], recent: Thread[]): string {
  const rows = boards.length
    ? boards
        .map(
          (bd) => `<li class="row board">
  <a class="t" href="/b/${esc(bd.id)}">${esc(bd.name)}</a>
  <span class="meta">${esc(bd.tagline)}${bd.locked ? ' · 只读' : ''}</span>
  <span class="reply">${bd.threads} 帖</span>
</li>`,
        )
        .join('\n')
    : '<li class="dim">（还没有板块）</li>';

  const latest = recent.length
    ? recent.map(threadRow).join('\n')
    : '<li class="dim">（还没有过审的帖子）</li>';

  return `<h1>主板</h1>
<ul class="list">${rows}</ul>
<h2>最新动态</h2>
<ul class="list">${latest}</ul>`;
}

export interface WriteCtx {
  /** 写入端点是否可用（缺密钥或还是占位值时为 false，表单整块不渲染）。 */
  open: boolean;
  sitekey: string;
  /** 页面渲染时刻，服务端签发；提交时用来判断「是不是一打开就交」。 */
  ts: number;
  /** noticeHtml() 的结果，URL 里的错误码只映射成我们自己的话。 */
  notice: string;
  /** 当前访客的 author_hash（来自签名 cookie）；没有合法 cookie 时是空串。只用于判断归属。 */
  viewerHash: string;
  /** R2 绑定在不在：不在时文字帖照常，图片入口整块不渲染。 */
  mediaOpen: boolean;
}

const NOTICES: Record<string, string> = {
  done: '收到了，这条先进待审队列；放行后就出现在这里。',
  live: '已发布。',
  deleted: '已删除。',
  img: '图片太大或格式不支持：JPEG/PNG/WebP/GIF，单张 ≤ 2 MB。',
  media: '图片上传暂未开放。',
  fast: '提交得太快，等几秒钟再发一次。',
  stale: '这个表单开太久了，刷新页面重新填。',
  turnstile: '人机验证没通过，刷新页面再试一次。',
  empty: '标题和正文都得写。',
  long: '超长度了：标题 120 字、昵称 24 字、正文 20000 字以内。',
  rate: '同一来源发言太频繁，稍后再来。',
  queue: '你在待审队列里的内容已经够多，等放行后再发。',
  daily: '这个昵称今天发得有点多，明天再来。',
  locked: '这个板块只读，不接受新内容。',
};

const NOTICES_FALLBACK = '这条没发出去，刷新页面再试一次。';

/**
 * 回显只认我们自己的固定码表：?e= 后面塞什么都只会得到那句兜底提示，
 * 用户可控文本一律不进 HTML——这是 PRG 唯一敢把 query 带进页面的地方。
 */
export function noticeHtml(query: URLSearchParams): string {
  const done = query.get('done') ?? '';
  if (done === '1') return noticeBlock(NOTICES['done'] ?? NOTICES_FALLBACK, false);
  if (done === 'live') return noticeBlock(NOTICES['live'] ?? NOTICES_FALLBACK, false);
  if (done === 'deleted') return noticeBlock(NOTICES['deleted'] ?? NOTICES_FALLBACK, false);
  const code = query.get('e') ?? '';
  if (!code) return '';
  return noticeBlock(Object.hasOwn(NOTICES, code) ? (NOTICES[code] ?? NOTICES_FALLBACK) : NOTICES_FALLBACK, true);
}

function noticeBlock(text: string, err: boolean): string {
  return `<p class="notice${err ? ' err' : ''}">${esc(text)}</p>`;
}

/** 文本命令按钮：值都是固定的 Markdown 片段，compose.js 只做插入，不执行任何内容。 */
const MD_TOOLS: ReadonlyArray<readonly [string, string, 'wrap' | 'prefix' | 'insert']> = [
  ['**', '粗体', 'wrap'],
  ['*', '斜体', 'wrap'],
  ['~~', '删除线', 'wrap'],
  ['`', '代码', 'wrap'],
  ['> ', '引用', 'prefix'],
  ['- ', '列表', 'prefix'],
  ['[文字](https://)', '链接', 'insert'],
];

const KAOMOJI = [
  '(´･ω･`)',
  '(・ω・)',
  '(￣▽￣)',
  '(＾▽＾)',
  '(´∀｀)',
  '(；ω；)',
  '(￣ー￣)',
  '(・_・;)',
];

function toolbarHtml(): string {
  const md = MD_TOOLS.map(
    ([value, label, mode]) => `<button type="button" class="tool" data-${mode}="${esc(value)}">${esc(label)}</button>`,
  ).join('');
  const kao = KAOMOJI.map((k) => `<button type="button" class="tool" data-insert="${esc(k)}">${esc(k)}</button>`).join('');
  return `<div class="mdtool" role="group" aria-label="Markdown 命令">${md}</div>
<div class="kaotool" role="group" aria-label="颜文字">${kao}</div>`;
}

/** 发帖 / 回帖表单。蜜罐字段填了就当成功（服务端丢弃），所以这里给它一个像样的名字。 */
function writeFormHtml(
  write: WriteCtx,
  form: {
    intent: 'post' | 'reply';
    boardId: string;
    postId?: number;
    locked: boolean;
    summary: string;
    submit: string;
  },
): string {
  if (!write.open) return '<p class="closed">发言入口暂未开放：服务端还没配好验证密钥。</p>';
  if (form.locked) return '<p class="closed">这个板块只读。</p>';

  const hidden = [
    `<input type="hidden" name="intent" value="${esc(form.intent)}">`,
    `<input type="hidden" name="board" value="${esc(form.boardId)}">`,
    form.postId ? `<input type="hidden" name="post" value="${form.postId}">` : '',
    `<input type="hidden" name="_t" value="${write.ts}">`,
  ].join('');
  const widget = write.sitekey
    ? `<div class="cf-turnstile" data-sitekey="${esc(write.sitekey)}" data-theme="dark" data-appearance="always"></div>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>`
    : '<p class="notice err">人机验证未配置。</p>';
  const policy =
    form.intent === 'post'
      ? '主题帖一律先审；带图片的回复也先审。'
      : '无图、无链接、无命中词的纯文本/颜文字回复会直接发布；其余进待审。';
  const imageField = write.mediaOpen
    ? `<label>图片（可选）<input type="file" name="image" accept="image/jpeg,image/png,image/webp,image/gif"></label>
<p class="dim small">JPEG/PNG/WebP/GIF，单张 ≤ 2 MB；JPEG/PNG 的 EXIF/GPS 会在服务端剥掉，WebP/GIF 原样存储。</p>`
    : '<p class="dim small">图片上传暂未开放（缺少 R2 绑定）。</p>';

  return `<details class="write">
<summary>${esc(form.summary)}</summary>
<form method="post" action="/submit" enctype="multipart/form-data" class="wform">
${hidden}
<span class="hp" aria-hidden="true"><label>请勿填写此项<input type="text" name="_hp" tabindex="-1" autocomplete="off"></label></span>
${form.intent === 'post' ? '<label>标题<input type="text" name="title" maxlength="120" placeholder="一句话说清楚" required></label>' : ''}
<label>昵称<input type="text" name="nick" maxlength="24" placeholder="留空即匿名"></label>
${toolbarHtml()}
<label>正文<textarea name="body" rows="8" maxlength="20000" placeholder="支持 Markdown；链接最多两个；颜文字可直接输入或用上面的按钮" required></textarea></label>
${imageField}
${widget}
<noscript><p class="dim">人机验证要跑 JS；工具栏也需要 JS，不点也能手写 Markdown。读帖不受影响。</p></noscript>
<button type="submit">${esc(form.submit)}</button>
<p class="dim small">${esc(policy)} 不会公开 IP 与设备信息。</p>
</form>
<script src="/assets/compose.js" defer></script>
</details>`;
}

/** 只有「签名 cookie 解出来的哈希」和「落库的作者哈希」都非空且相等，才把删除入口给出去。 */
function canDelete(authorHash: string, viewerHash: string): boolean {
  return viewerHash !== '' && authorHash !== '' && authorHash === viewerHash;
}

function reportLink(kind: 'post' | 'reply', id: number): string {
  return `<a class="dim small" href="/report?kind=${kind}&amp;id=${id}">举报</a>`;
}

function deleteForm(kind: 'post' | 'reply', id: number, label: string): string {
  return `<details class="del"><summary>${esc(label)}</summary>
<form method="post" action="/delete" class="delbar">
<input type="hidden" name="kind" value="${kind}">
<input type="hidden" name="id" value="${id}">
<button class="btn" type="submit">确认删除</button>
</form>
<p class="dim small">删除后这一条不再显示，操作不可撤销。</p>
</details>`;
}

export function boardHtml(board: Board, data: ThreadPage, write: WriteCtx): string {
  const rows = data.threads.length
    ? data.threads.map(threadRow).join('\n')
    : '<li class="dim">（这个板块还没有内容）</li>';
  const pager = pagerHtml(board.id, data.page, data.pages);
  return `<h1>${esc(board.name)}</h1>
<p class="dim">${esc(board.tagline)}${board.locked ? ' · 只读板块' : ''} · 共 ${data.total} 帖</p>
${write.notice}
${pager}
<ul class="list">${rows}</ul>
${pager}
${writeFormHtml(write, {
  intent: 'post',
  boardId: board.id,
  locked: !!board.locked,
  summary: '发个新帖',
  submit: '提交到待审队列',
})}`;
}

function pagerHtml(boardId: string, pageNow: number, pages: number): string {
  if (pages <= 1) return '';
  const link = (p: number, label: string, disabled = false) =>
    disabled
      ? `<span class="off">${label}</span>`
      : `<a href="/b/${esc(boardId)}?p=${p}">${label}</a>`;
  return `<nav class="pager">${link(Math.max(1, pageNow - 1), '← 上页', pageNow <= 1)}` +
    ` <span class="now">${pageNow}/${pages}</span> ` +
    `${link(Math.min(pages, pageNow + 1), '下页 →', pageNow >= pages)}</nav>`;
}

export interface ThreadViewInput {
  thread: ThreadDetail;
  board?: Board | undefined;
}

export function threadHtml({ thread, board }: ThreadViewInput, write: WriteCtx): string {
  const main = renderMarkdown(thread.body_md);
  const postOwner = canDelete(thread.author_hash, write.viewerHash);
  const replies = thread.replies.map(
    (r, i) => {
      const body = renderMarkdown(r.body_md);
      const owner = canDelete(r.author_hash, write.viewerHash);
      const report = owner ? '' : ` · ${reportLink('reply', r.id)}`;
      return `<li class="reply-item">
  <div class="head"><span class="num">${i + 1}楼</span> · ${esc(r.author_name)} · ${esc(fmt(r.created_at))}${report}</div>
  ${owner ? deleteForm('reply', r.id, '删除这楼') : ''}
  <div class="md">${body.html}</div>
  ${r.image_id ? `<img class="post-img" src="/img/${r.image_id}" alt="回复图片" loading="lazy">` : ''}
</li>`;
    },
  );

  const nav =
    thread.prevId || thread.nextId
      ? `<nav class="neighbour">${thread.prevId ? `<a href="/post/${thread.prevId}">← 上一贴 #${thread.prevId}</a>` : ''}` +
        `${thread.nextId ? ` <a href="/post/${thread.nextId}">下一贴 #${thread.nextId} →</a>` : ''}</nav>`
      : '';

  return `<p class="crumb"><a href="/">主板</a> / <a href="/b/${esc(thread.board_id)}">${esc(board?.name ?? thread.board_id)}</a></p>
<h1>${esc(thread.title)}</h1>
<p class="meta"><span class="num">#${thread.id}</span> · ${esc(thread.author_name)} · ${esc(fmt(thread.created_at))} · ${thread.replies.length} 回复${postOwner ? '' : ` · ${reportLink('post', thread.id)}`}</p>
${write.notice}
${postOwner ? deleteForm('post', thread.id, '删除这贴') : ''}
<article class="post">
  <div class="md">${main.html}</div>
  ${thread.image_id ? `<img class="post-img" src="/img/${thread.image_id}" alt="帖子图片" loading="lazy">` : ''}
</article>
<ol class="replies">${replies.length ? replies.join('\n') : '<li class="dim">（还没有回复）</li>'}</ol>
${nav}
${writeFormHtml(write, {
  intent: 'reply',
  boardId: thread.board_id,
  postId: thread.id,
  locked: !!board?.locked,
  summary: '回这一贴',
  submit: '提交回复',
})}`;
}
