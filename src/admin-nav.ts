export type AdminNavKey = 'queue' | 'content' | 'write' | 'log';

const ITEMS: Record<AdminNavKey, string> = {
  queue: '待审核',
  content: '内容管理',
  write: '站长发帖',
  log: '管理日志',
};

const HREF: Record<AdminNavKey, string> = {
  queue: '/admin',
  content: '/admin/content',
  write: '/admin/write',
  log: '/admin/log',
};

export function adminNav(active: AdminNavKey): string {
  const links = (Object.keys(ITEMS) as AdminNavKey[])
    .map((key) => `<a href="${HREF[key]}"${key === active ? ' class="on"' : ''}>${ITEMS[key]}</a>`)
    .join('');
  return `<nav class="adminnav" aria-label="管理导航">${links}<a href="/admin#identity">身份模式</a></nav>`;
}
