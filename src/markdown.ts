import { Marked, type Tokens } from 'marked';
import { esc, stripC0 } from './render';

const ABSOLUTE = /^https?:\/\//i;

export interface RenderResult {
  html: string;
  /** 真正留下来的外链数，超过上限的会被降级成纯文字。 */
  links: number;
  chars: number;
}

/**
 * 用户正文的唯一入口。三条硬规则：
 *   原始 HTML → 转义成可见文字（和作品集 /log 同一个口径）
 *   图片      → 不渲染，只留替代文字
 *   链接      → 只放 https?://，最多 maxLinks 条，一律 nofollow ugc noopener
 * 每次调用新建实例：链接计数是闭包状态，做成模块级会把一次请求的额度漏给下一次。
 * marked 18 的 renderer 只接受完整实例，局部覆盖要走 use()。
 */
export function renderMarkdown(src: string, maxLinks = 2): RenderResult {
  let links = 0;
  const inst = new Marked({ gfm: true, breaks: false });
  inst.use({
    renderer: {
      html: (token: Tokens.HTML | Tokens.Tag) => esc(token.text),
      image: (token: Tokens.Image) => esc(token.text ?? ''),
      link: (token: Tokens.Link) => {
        const href = String(token.href ?? '');
        const label = esc(String(token.text ?? ''));
        if (!ABSOLUTE.test(href) || links >= maxLinks) return label;
        links += 1;
        return `<a href="${esc(href)}" rel="nofollow ugc noopener">${label}</a>`;
      },
    },
  });
  // marked 自己只处理 & < >，控制字符得在进解析器之前删掉。
  const clean = stripC0(src);
  return { html: inst.parse(clean, { async: false }), links, chars: clean.length };
}
