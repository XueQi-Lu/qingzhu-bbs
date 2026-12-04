/**
 * 入站须知：首次访问/手动重开时由 _middleware 注入的确认层。
 * 没有 JS：同意按钮是一个同源链接，/notice/accept 写 cookie 后 303 回原页。
 * cookie 只表示“看过须知”，不是身份或权限；被伪造也不影响审核。
 */
import { esc } from './render';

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
      <p>这是个人运营的全匿名黑白终端论坛。继续前请确认下面几条。</p>
      <ul>
        <li><b>没有账号和昵称</b>。系统按浏览器 cookie 分配武侠别名；换浏览器就是另一个人。</li>
        <li><b>审核</b>：图片、链接、命中词先审；无图、无链接、零命中的干净主题与纯文本回复自动发布。</li>
        <li><b>节奏</b>：同一来源两次写入至少间隔 60 秒，并有每小时/每日上限；触发后请等一会儿。</li>
        <li><b>图片</b>：JPEG/PNG/WebP/GIF，单张 ≤ 2 MB；JPEG/PNG 的 EXIF/GPS 会在服务端剥掉。</li>
        <li><b>责任</b>：不存原始 IP；内容由访客匿名发布，不代表站长；违规请用帖内「举报」，核实后删除。</li>
        <li><b>删除</b>：作者可用同一浏览器收回自己的帖子；审核台只对站长开放。</li>
      </ul>
      <p class="dim small">同意后 30 天内不再提示；页脚的「使用须知」可以重新打开。</p>
      <div class="notice-actions">
        <a class="cta solid" href="${href}" autofocus>我已阅读并同意</a>
        <a class="cta" href="https://www.luxueqi.cc.cd/">不同意，去草阁</a>
      </div>
    </div>
  </section>
</div>`;
}
