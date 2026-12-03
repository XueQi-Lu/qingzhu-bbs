export interface Env {
  BBS_DB: D1Database;
  TURNSTILE_SITEKEY: string;
  TURNSTILE_SECRET: string;
  /** 签名楼主 cookie 与哈希 IP 用的盐。缺失时写入端点必须拒绝服务，不能退化成固定盐。 */
  AUTH_SALT?: string;
  /** 审核台入口口令。 */
  ADMIN_KEY?: string;
}

export interface PostRow {
  id: number;
  board_id: string;
  title: string;
  author_name: string;
  status: string;
  created_at: string;
  body_md?: string;
}
