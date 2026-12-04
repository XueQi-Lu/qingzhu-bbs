export type AdminNavKey = 'queue' | 'content' | 'notice' | 'write' | 'log';

const ITEMS: Record<AdminNavKey, string> = {
  queue: '待审核',
  content: '内容管理',
  notice: '公告',
  write: '站长发帖',
  log: '管理日志',
};

const HREF: Record<AdminNavKey, string> = {
  queue: '/admin',
  content: '/admin/content',
  notice: '/admin/notice',
  write: '/admin/write',
  log: '/admin/log',
};

export function adminNav(active: AdminNavKey): string {
  const links = (Object.keys(ITEMS) as AdminNavKey[])
    .map((key) => `<a href="${HREF[key]}"${key === active ? ' class="on"' : ''}>${ITEMS[key]}</a>`)
    .join('');
  return `<nav class="adminnav" aria-label="管理导航">${links}</nav>`;
}
