export interface Env {
  BBS_DB: D1Database;
  /** 用户上传的图片存这里；没绑定时文字帖仍可用，图片上传入口关闭。 */
  BBS_MEDIA?: R2Bucket;
  TURNSTILE_SITEKEY: string;
  TURNSTILE_SECRET: string;
  /** 签名楼主 cookie 与哈希 IP 用的盐。缺失时写入端点必须拒绝服务，不能退化成固定盐。 */
  AUTH_SALT?: string;
  /** 审核台入口口令。 */
  ADMIN_KEY?: string;
  /** local / production；缺失或未知时敏感入口一律关闭，读帖不受影响。 */
  BBS_ENV?: string;
}

/** Pages Functions 的 context 形状，自己声明而不依赖全局 PagesFunction 类型（M-B0 实测 tsc 过得去）。 */
export interface Ctx {
  request: Request;
  env: Env;
  next: () => Promise<Response>;
  waitUntil: (p: Promise<unknown>) => void;
  params: Record<string, string>;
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
