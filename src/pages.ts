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

export function boardHtml(board: Board, data: ThreadPage): string {
  const rows = data.threads.length
    ? data.threads.map(threadRow).join('\n')
    : '<li class="dim">（这个板块还没有内容）</li>';
  const pager = pagerHtml(board.id, data.page, data.pages);
  return `<h1>${esc(board.name)}</h1>
<p class="dim">${esc(board.tagline)}${board.locked ? ' · 只读板块' : ''} · 共 ${data.total} 帖</p>
${pager}
<ul class="list">${rows}</ul>
${pager}
<p class="closed">发帖与回帖在 M-B2 接入：需要过 Turnstile 人机验证，内容先进待审队列，你在后台点通过才出现在这里。</p>`;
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

export function threadHtml({ thread, board }: ThreadViewInput): string {
  const main = renderMarkdown(thread.body_md);
  const replies = thread.replies.map(
    (r, i) => {
      const body = renderMarkdown(r.body_md);
      return `<li class="reply-item">
  <div class="head"><span class="num">${i + 1}楼</span> · ${esc(r.author_name)} · ${esc(fmt(r.created_at))}</div>
  <div class="md">${body.html}</div>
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
<p class="meta"><span class="num">#${thread.id}</span> · ${esc(thread.author_name)} · ${esc(fmt(thread.created_at))} · ${thread.replies.length} 回复</p>
<article class="post">
  <div class="md">${main.html}</div>
</article>
<ol class="replies">${replies.length ? replies.join('\n') : '<li class="dim">（还没有回复）</li>'}</ol>
${nav}
<p class="closed">回帖在 M-B2 开放：Turnstile 验证 + 待审队列。</p>`;
}
