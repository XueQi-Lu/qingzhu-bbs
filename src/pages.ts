import type { Board, Message, Thread, ThreadDetail, ThreadPage, ThreadSort } from './queries';
import { threadUrl } from './queries';
import { ASSET_VERSION, esc } from './render';
import { OWNER_NAME } from './owner-identity';
import { authorLabel } from './author';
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

function windowHtml(title: string, body: string): string {
  return `<section class="window">
  <div class="window-bar"><span class="window-dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="window-title">${esc(title)}</span></div>
  <div class="window-body">${body}</div>
</section>`;
}

function heroHtml(): string {
  return `<section class="bbs-hero">
  <div class="hero-inner">
    <h1 class="hero-title"><span>小竹峰</span> BBS</h1>
    <p class="hero-motto">九天玄刹，化为神雷；煌煌天威，以剑引之。</p>
    <p class="hero-actions"><a class="cta solid" href="/b/tea">进入静竹轩</a><a class="cta" href="/rss.xml">订阅 RSS</a></p>
  </div>
</section>`;
}

function flagsHtml(pinned: boolean, featured: boolean): string {
  return (
    (pinned ? '<span class="badge pin" title="置顶" aria-label="置顶">▲</span>' : '') +
    (featured ? '<span class="badge feature" title="精华" aria-label="精华">★</span>' : '')
  );
}

const BOARD_ICONS: Record<string, string> = {
  tea: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3v18M12 2v20M16 4v17"/><path d="M8 8l4 1M8 14l4 1M12 6l4 1M12 12l4 1M16 10l4 1M16 16l4 1"/></svg>',
  tech: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19 19 5M15 5h4v4"/><path d="M7 17l2-5 5-2 2 2-2 5-5 2-2-2Z"/></svg>',
  xinfa: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16 4 4 0 0 1 0-8 4 4 0 0 0 0-8Z"/><circle cx="12" cy="8" r=".8" fill="currentColor" stroke="none"/><circle cx="12" cy="16" r=".8" fill="currentColor" stroke="none"/></svg>',
  log: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 15A8 8 0 0 1 9 4a8 8 0 1 0 11 11Z"/></svg>',
  case: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5v-16Z"/><path d="M4 18.5A2.5 2.5 0 0 1 6.5 16H20"/></svg>',
};

function boardIcon(id: string): string {
  return `<span class="board-ico" aria-hidden="true">${BOARD_ICONS[id] ?? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M12 4v16M4 12h16"/></svg>'}</span>`;
}

function threadRow(t: Thread, index: number): string {
  const href = esc(threadUrl(t));
  return `<li class="row${t.pinned ? ' pin' : ''}">
  <span class="row-idx">${String(index + 1).padStart(2, '0')}</span>
  <a class="t" href="${href}">${flagsHtml(t.pinned, t.featured)}${esc(t.title)}</a>
  <span class="row-tags"><span class="tag">${t.reply_count} 回</span><span class="tag">${t.views} 阅</span></span>
  <span class="meta"><span class="num">#${t.id}</span> · ${authorLabel(t.author_name, t.author_role)} · ${esc(fmt(t.created_at))}</span>
</li>`;
}

export function boardIndexHtml(boards: Board[], recent: Thread[]): string {
  const rows = boards.length
    ? boards
        .map(
          (bd, i) => `<li class="row board">
  <span class="row-idx">${String(i + 1).padStart(2, '0')}</span>
  <a class="t" href="/b/${esc(bd.id)}">${boardIcon(bd.id)}${esc(bd.name)}</a>
  <span class="row-tags"><span class="tag">${bd.threads} 帖</span>${bd.locked ? '<span class="tag">只读</span>' : ''}</span>
  <span class="meta">${esc(bd.tagline)}</span>
</li>`,
        )
        .join('\n')
    : '<li class="dim">（还没有板块）</li>';

  const latest = recent.length
    ? recent.map((t, i) => threadRow(t, i)).join('\n')
    : '<li class="dim">（还没有过审的帖子）</li>';

  return `${heroHtml()}
${windowHtml('板块列表', `<ul class="list">${rows}</ul>`)}
${windowHtml('最新动态', `<ul class="list">${latest}</ul>`)}`;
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
  /** 站长会话：显示固定署名表单，跳过 Turnstile，可勾选置顶/精华。 */
  owner: boolean;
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
  long: '超长度了：标题 120 字、正文 20000 字以内。',
  rate: '同一来源发言太频繁，稍后再来。',
  queue: '你在待审队列里的内容已经够多，等放行后再发。',
  parent: '要引用的回复不在了，重新选一条。',
  owner: '站长提交没成，检查标题、正文和板块后再试。',
  edited: '已保存；重新审核放行后才会显示。',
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
  ['\n:::fold 点开看\n把要折叠的内容写在这里\n:::\n', '折叠', 'insert'],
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
  '(°∀°)',
  '(￣ω￣)',
  '(・∀・)',
  '(￣^￣)',
  '(゜-゜)',
  '(￣□￣;)',
  '(＾ω＾)',
  '(・ω・)ノ',
];

export function toolbarHtml(): string {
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
    parentId?: number;
    quote?: string;
    quoteAuthor?: string;
    cancelHref?: string;
  },
): string {
  if (!write.open) return '<p class="closed">发言入口暂未开放：服务端还没配好验证密钥。</p>';
  if (form.locked) return '<p class="closed">这个板块只读。</p>';

  const hidden = [
    `<input type="hidden" name="intent" value="${esc(form.intent)}">`,
    `<input type="hidden" name="board" value="${esc(form.boardId)}">`,
    form.postId ? `<input type="hidden" name="post" value="${form.postId}">` : '',
    form.parentId ? `<input type="hidden" name="parent" value="${form.parentId}">` : '',
    `<input type="hidden" name="_t" value="${write.ts}">`,
  ].join('');
  const widget = write.owner
    ? ''
    : write.sitekey
      ? `<div class="turnstile-slot" data-turnstile data-sitekey="${esc(write.sitekey)}"></div>
<script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>`
      : '<p class="notice err">人机验证未配置。</p>';
  const confirmTitle = form.intent === 'post' ? '确认发布' : '确认回复';
  const confirmNote = write.owner
    ? `以 ${esc(OWNER_NAME)} 署名直接发布，不走审核。`
    : form.intent === 'post'
      ? '主题会按规则审核或自动发布；发布后仍可编辑，编辑会重新进入待审。'
      : '回复会按规则审核或自动发布；发布后仍可编辑，编辑会重新进入待审。';
  const policy = '图片/链接/命中词先审；干净内容自动发布。';
  const imageField = write.owner
    ? '<p class="dim small">站长发文暂不含图片。</p>'
    : write.mediaOpen
      ? `<label>图片（可选）<input type="file" name="image" accept="image/jpeg,image/png,image/webp,image/gif"></label>
<p class="dim small">JPEG/PNG/WebP/GIF，单张 ≤ 2 MB；JPEG/PNG 的 EXIF/GPS 会在服务端剥掉，WebP/GIF 原样存储。</p>`
      : '<p class="dim small">图片上传暂未开放（缺少 R2 绑定）。</p>';
  const ownerFlags = write.owner && form.intent === 'post'
    ? '<p class="checks"><label><input type="checkbox" name="pinned" value="1"> 置顶</label><label><input type="checkbox" name="featured" value="1"> 精华</label></p>'
    : '';
  const action = write.owner ? '/owner/submit' : '/submit';
  const encType = write.owner ? '' : ' enctype="multipart/form-data"';
  const submitLabel = write.owner ? (form.intent === 'post' ? '直接发布' : '直接回复') : form.submit;

  return `<details class="write"${form.intent === 'reply' ? ' id="reply-form"' : ''}>
<summary><span class="window-dots" aria-hidden="true"><i></i><i></i><i></i></span><span>${esc(form.summary)}</span></summary>
<form method="post" action="${action}"${encType} class="wform">
${hidden}
${form.parentId && form.quote ? `<blockquote class="reply-quote form-quote"><b>回复 #${form.parentId}${form.quoteAuthor ? ` ${esc(form.quoteAuthor)}` : ''}</b>：${esc(form.quote)}</blockquote>${form.cancelHref ? `<p class="dim small"><a href="${esc(form.cancelHref)}">取消引用</a></p>` : ''}` : ''}
<span class="hp" aria-hidden="true"><label>请勿填写此项<input type="text" name="_hp" tabindex="-1" autocomplete="off"></label></span>
${form.intent === 'post' ? '<label>标题<input type="text" name="title" maxlength="120" placeholder="一句话说清楚" required></label>' : ''}
${toolbarHtml()}
<label>正文<textarea name="body" rows="8" maxlength="20000" placeholder="支持 Markdown；链接最多两个；颜文字可直接输入或用上面的按钮" required></textarea></label>
${imageField}
${ownerFlags}
<div class="confirm" data-confirm hidden>
  <div class="confirm-card" role="dialog" aria-modal="true" aria-labelledby="confirm-title" tabindex="-1">
    <div class="confirm-bar" id="confirm-title">${confirmTitle}</div>
    <div class="confirm-body">
      <p>${confirmNote}</p>
      ${widget}
      <div class="confirm-actions">
        <button type="submit" class="btn" data-confirm-submit>确认提交</button>
        <button type="button" class="btn" data-confirm-close>返回修改</button>
      </div>
    </div>
  </div>
</div>
<noscript><p class="dim">${write.owner ? '确认弹窗和工具栏需要 JS；读帖不受影响。' : '确认弹窗和人机验证需要 JS；工具栏也需要 JS，不点也能手写 Markdown。读帖不受影响。'}</p></noscript>
<button type="button" data-confirm-open>${esc(submitLabel)}</button>
<p class="dim small">${write.owner ? `站长模式：以 ${esc(OWNER_NAME)} 署名直接发布；可勾选置顶/精华。` : `全匿名：系统按浏览器 cookie 分配一个武侠风别名，同一浏览器稳定；没有昵称输入。${esc(policy)} 不会公开 IP 与设备信息。`}</p>
</form>
<script src="/assets/compose.${ASSET_VERSION}.js" defer></script>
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

export function boardHtml(board: Board, data: ThreadPage, write: WriteCtx, sort: ThreadSort = 'new'): string {
  const rows = data.threads.length
    ? data.threads.map((t, i) => threadRow(t, i)).join('\n')
    : '<li class="dim">（这个板块还没有内容）</li>';
  const pager = pagerHtml(board.id, data.page, data.pages, sort);
  const sortTabs = `<nav class="sorttabs"><a class="${sort === 'hot' ? 'on' : ''}" href="/b/${esc(board.id)}?sort=hot">最热</a><a class="${sort === 'new' ? 'on' : ''}" href="/b/${esc(board.id)}?sort=new">最新</a></nav>`;
  const notice = board.notice
    ? windowHtml('本区公告', `<div class="notice-text">${esc(board.notice)}</div>`)
    : '';
  return `<header class="page-head">
<p class="crumb"><a href="/">主板</a> / ${esc(board.name)}</p>
<p class="hero-tags">${board.locked ? '<span class="tag">只读</span>' : ''}<span class="tag">${data.total} 帖</span></p>
<h1>${boardIcon(board.id)}${esc(board.name)}</h1>
<p class="dim">${esc(board.tagline)}</p>
</header>
${notice}
${sortTabs}
${write.notice}
${windowHtml('帖子列表', `${pager}<ul class="list">${rows}</ul>${pager}`)}
${writeFormHtml(write, {
  intent: 'post',
  boardId: board.id,
  locked: !!board.locked,
  summary: '发个新帖',
  submit: '提交到待审队列',
})}`;
}

function pagerHtml(boardId: string, pageNow: number, pages: number, sort: ThreadSort = 'new'): string {
  if (pages <= 1) return '';
  const suffix = sort === 'hot' ? '&sort=hot' : '';
  const link = (p: number, label: string, disabled = false) =>
    disabled
      ? `<span class="off">${label}</span>`
      : `<a href="/b/${esc(boardId)}?p=${p}${suffix}">${label}</a>`;
  return `<nav class="pager">${link(Math.max(1, pageNow - 1), '← 上页', pageNow <= 1)}` +
    ` <span class="now">${pageNow}/${pages}</span> ` +
    `${link(Math.min(pages, pageNow + 1), '下页 →', pageNow >= pages)}</nav>`;
}

export interface ThreadViewInput {
  thread: ThreadDetail;
  board?: Board | undefined;
  replyTo?: Message | null;
}

const quoteExcerpt = (body: string): string => {
  const one = body.replace(/\s+/g, ' ').trim();
  const chars = [...one];
  return chars.length > 140 ? `${chars.slice(0, 140).join('')}…` : one;
};

export function threadHtml({ thread, board, replyTo = null }: ThreadViewInput, write: WriteCtx): string {
  const main = renderMarkdown(thread.body_md);
  const postOwner = canDelete(thread.author_hash, write.viewerHash);
  const selfPath = threadUrl(thread);
  const byId = new Map(thread.replies.map((r) => [r.id, r]));
  const depthOf = (r: Message): number => {
    let depth = 0;
    let cur: Message | undefined = r;
    const seen = new Set<number>();
    while (cur?.parent_reply_id && depth < 3) {
      if (seen.has(cur.id)) break;
      seen.add(cur.id);
      const parent = byId.get(cur.parent_reply_id);
      if (!parent) break;
      cur = parent;
      depth += 1;
    }
    return depth;
  };
  const replies = thread.replies.map((r, i) => {
    const body = renderMarkdown(r.body_md);
    const owner = canDelete(r.author_hash, write.viewerHash);
    const isOp = thread.author_hash !== '' && r.author_hash === thread.author_hash;
    const parent = r.parent_reply_id ? byId.get(r.parent_reply_id) : undefined;
    const depth = depthOf(r);
    const report = owner ? '' : ` · ${reportLink('reply', r.id)}`;
    const quote = parent
      ? `<blockquote class="reply-quote"><a href="#r-${parent.id}">回复 #${parent.id}</a> · ${authorLabel(parent.author_name, parent.author_role)}：${esc(quoteExcerpt(parent.body_md))}</blockquote>`
      : r.parent_reply_id
        ? `<p class="reply-quote dim">回复 #${r.parent_reply_id}（不可见）</p>`
        : '';
    return `<li class="reply-item depth-${depth}${isOp ? ' is-op' : ''}" id="r-${r.id}" style="--depth:${depth}">
  <div class="head"><span class="num">${i + 1}楼</span> · ${authorLabel(r.author_name, r.author_role)}${isOp ? ' <span class="tag op">楼主</span>' : ''} · ${esc(fmt(r.created_at))}${r.edited_at ? ' · 已编辑' : ''}${parent ? ` · 回复 #${parent.id}` : ''}${report} · <a class="dim small" href="${selfPath}?reply=${r.id}#reply-form">回复</a></div>
  ${quote}
  ${owner ? `<div class="owner-actions"><a class="dim small" href="/edit?kind=reply&amp;id=${r.id}">编辑</a>${deleteForm('reply', r.id, '删除这楼')}</div>` : ''}
  <div class="md">${body.html}</div>
  ${r.image_id ? `<img class="post-img" src="/img/${r.image_id}" alt="回复图片" loading="lazy">` : ''}
</li>`;
  });

  const nav =
    thread.prevId || thread.nextId
      ? `<nav class="neighbour">${thread.prevId ? `<a href="/post/${thread.prevId}">← 上一贴 #${thread.prevId}</a>` : ''}` +
        `${thread.nextId ? ` <a href="/post/${thread.nextId}">下一贴 #${thread.nextId} →</a>` : ''}</nav>`
      : '';

  const threadFlags = `${thread.image_id ? '<span class="tag">图</span>' : ''}${flagsHtml(thread.pinned, thread.featured)}`;
  const postEdit = postOwner ? `<p class="owner-actions"><a class="dim small" href="/edit?kind=post&amp;id=${thread.id}">编辑</a></p>` : '';

  return `<header class="page-head">
<p class="crumb"><a href="/">主板</a> / <a href="/b/${esc(thread.board_id)}">${esc(board?.name ?? thread.board_id)}</a></p>
${threadFlags ? `<p class="hero-tags">${threadFlags}</p>` : ''}
<h1>${esc(thread.title)}</h1>
<p class="meta"><span class="num">#${thread.id}</span> · ${authorLabel(thread.author_name, thread.author_role)} <span class="tag op">楼主</span> · ${esc(fmt(thread.created_at))}${thread.edited_at ? ' · 已编辑' : ''} · ${thread.views} 阅 · ${thread.replies.length} 回复${postOwner ? '' : ` · ${reportLink('post', thread.id)}`}</p>
</header>
${write.notice}
${postEdit}
${postOwner ? deleteForm('post', thread.id, '删除这贴') : ''}
${windowHtml(
  '正文与回复',
  `<article class="post">
  <div class="md">${main.html}</div>
  ${thread.image_id ? `<img class="post-img" src="/img/${thread.image_id}" alt="帖子图片" loading="lazy">` : ''}
</article>
<ol class="replies">${replies.length ? replies.join('\n') : '<li class="dim">（还没有回复）</li>'}</ol>
${nav}`,
)}
${writeFormHtml(write, {
  intent: 'reply',
  boardId: thread.board_id,
  postId: thread.id,
  locked: !!board?.locked,
  summary: replyTo ? `回复 #${replyTo.id}` : '回这一贴',
  submit: '提交回复',
  ...(replyTo ? {
    parentId: replyTo.id,
    quote: quoteExcerpt(replyTo.body_md),
    quoteAuthor: replyTo.author_name,
    cancelHref: `${selfPath}#r-${replyTo.id}`,
  } : {}),
})}`;
}
