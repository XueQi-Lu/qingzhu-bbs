import type { D1Database } from '@cloudflare/workers-types';

export const DEFAULT_SITE_NOTICE = '论坛已上线；静竹轩、武艺、心法、望月台开放发帖，藏经阁为只读精选。转帖请注明出处，标题写清楚。';

export async function getSiteNotice(db: D1Database): Promise<string> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'site_notice'").first<{ value?: string }>();
  return row?.value ?? DEFAULT_SITE_NOTICE;
}
