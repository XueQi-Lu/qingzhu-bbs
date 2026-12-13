/**
 * 入站须知：首次访问/手动重开时由 _middleware 注入的确认层。
 * 没有 JS：同意按钮是一个同源链接，/notice/accept 写 cookie 后 303 回原页。
 * cookie 只表示“看过须知”，不是身份或权限；被伪造也不影响审核。
 */
import { esc } from './render';
import { HOME_URL } from './site-config';

export const NOTICE_COOKIE = 'bbs_notice';
export const NOTICE_VALUE = 'v1';
const NOTICE_MAX_AGE = 30 * 24 * 3600;

export function noticeCookie(secure: boolean): string {
  return `${NOTICE_COOKIE}=${NOTICE_VALUE}; Path=/; Max-Age=${NOTICE_MAX_AGE}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export function noticeGateHtml(next: string): string {
  const href = esc(`/notice/accept?next=${encodeURIComponent(next || '/')}`);
  return `<div class="notice-gate" role="dialog" aria-modal="true" aria-labelledby="notice-title">
  <section class="notice-card">
    <div class="notice-bar" id="notice-title">入站须知</div>
    <div class="notice-body">
      <p>这是个人运营的全匿名终端论坛。继续前请确认：</p>
      <ul>
        <li>没有账号和昵称，系统分配武侠别名；作者可用同一浏览器收回自己的帖子。</li>
        <li>禁止违法、色情、广告、人身攻击和侵权内容；图片、链接、命中词先审，违规核实后删除。</li>
        <li>发帖有频率限制；内容由访客发布，不代表站长；不存原始 IP。</li>
      </ul>
      <p class="dim small">同意后 30 天内不再提示；页脚的「使用须知」可以重新打开。</p>
      <div class="notice-actions">
        <a class="cta solid" href="${href}" autofocus>我已阅读并同意</a>
        <a class="cta" href="${HOME_URL}">不同意，去主站</a>
      </div>
    </div>
  </section>
</div>`;
}
