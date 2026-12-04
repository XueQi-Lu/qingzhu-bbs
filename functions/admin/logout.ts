import type { Ctx } from '../../src/env';
import { handleLogout } from '../../src/admin';
import { getAdminSession } from '../../src/admin-session';
import { adminHtml, page } from '../../src/render';
import { sameOrigin } from '../../src/security';

/**
 * 退出只吃本站发起的 POST：一个 <img src="/admin/logout"> 就能把管理员踢下线，
 * 虽然不算泄密，但足够烦人，所以顺手把方法同源都验了。
 */
export const onRequest = async ({ env, request }: Ctx): Promise<Response> => {
  if (request.method !== 'POST') {
    return adminHtml(
      page({ title: '405', path: '/admin/logout', noindex: true, body: '<h1>405</h1><p class="dim">退出只接受表单 POST。</p>' }),
      405,
      { Allow: 'POST' },
    );
  }
  if (!sameOrigin(request)) {
    return adminHtml(page({ title: '403', path: '/admin/logout', noindex: true, body: '<h1>403</h1><p class="dim">这个动作不是从本站发起的。</p>' }), 403);
  }
  const session = await getAdminSession(env, request);
  if (!session) {
    return adminHtml(page({ title: '401', path: '/admin/logout', noindex: true, body: '<h1>401</h1><p class="dim">没有会话可退。</p><p><a href="/admin">← 审核台</a></p>' }), 401);
  }
  return handleLogout(env, request, session);
};
