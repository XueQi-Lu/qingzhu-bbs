/** 只存哈希、不存原文：IP 与楼主凭据都过这里。 */
export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function requireSalt(env: { AUTH_SALT?: string }): string {
  const salt = env.AUTH_SALT;
  if (!salt) throw new Error('AUTH_SALT 未配置，拒绝写入（不能退化成固定盐）');
  return salt;
}

/** 按天滚动，避免长期留存可关联的 IP 指纹。 */
export async function ipHash(salt: string, ip: string, day: string): Promise<string> {
  return sha256Hex(`${salt}|ip|${day}|${ip}`);
}

/**
 * Cloudflare 生产只认平台写入的 CF-Connecting-IP。X-Forwarded-For 是客户端可伪造的，
 * 只在本地 dev 兜底；生产缺失 CF 头时归到同一个 unknown 桶，不拿 XFF 当身份。
 */
export function clientIp(request: Request, production: boolean): string {
  const cf = request.headers.get('CF-Connecting-IP')?.trim();
  if (cf) return cf;
  if (!production) {
    const xff = request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim();
    if (xff) return xff;
  }
  return 'unknown';
}

function hostOf(raw: string): string | null {
  try {
    return new URL(raw).host || null;
  } catch {
    return null;
  }
}

/**
 * 跨站管理请求：SameSite=Strict / CSP form-action 已挡一层，这里再看浏览器声明的源。
 * 缺失 Origin 与 Referer 的请求放行（命令行和老浏览器不带；浏览器跨站 POST 一定带 Origin）。
 * 畸形值（含 Origin: null）一律拒绝，不能让 new URL() 抛成 500。
 */
export function sameOrigin(request: Request): boolean {
  const host = new URL(request.url).host;
  const origin = request.headers.get('Origin');
  if (origin !== null) {
    const h = hostOf(origin);
    if (!h || h !== host) return false;
  }
  const referer = request.headers.get('Referer');
  if (referer !== null) {
    const h = hostOf(referer);
    if (!h || h !== host) return false;
  }
  return true;
}

/** 签名口令：审核台会话也用它（密钥不同，见 admin.ts 的注释）。 */
export async function hmacHex(secret: string, input: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(input));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** 定长比较：长度相同、逐字符比时间会漏出差异，成本又几乎为零。访客 cookie 和审核台 cookie 都走这里。 */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const VISITOR_COOKIE = 'bbs_vid';
export const ADMIN_COOKIE = 'bbs_admin';

/** 访客凭据：`随机 id.HMAC(salt, id)`。签名过的才认，防的是随手伪造一个 cookie 绕过自己的额度。 */
export function newVisitorId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function signVisitor(salt: string, id: string): Promise<string> {
  return `${id}.${await hmacHex(salt, id)}`;
}

export async function verifyVisitor(salt: string, raw: string | null): Promise<string | null> {
  if (!raw) return null;
  const at = raw.lastIndexOf('.');
  if (at <= 0) return null;
  const id = raw.slice(0, at);
  const mac = raw.slice(at + 1);
  if (!/^[0-9a-f]{32}$/.test(id) || !/^[0-9a-f]{64}$/.test(mac)) return null;
  // 定长比较，见 constantTimeEqual。
  const expected = await hmacHex(salt, id);
  return constantTimeEqual(mac, expected) ? id : null;
}

/** 楼主身份哈希：不按天滚，M-B3 要靠它让作者删自己的帖。 */
export async function authorHash(salt: string, visitorId: string): Promise<string> {
  return sha256Hex(`${salt}|vid|${visitorId}`);
}

export function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        // 畸形百分号编码只意味着“这枚 cookie 认不出来”，不能把整页打成 500。
        return null;
      }
    }
  }
  return null;
}

/** 只在 https 下加 Secure：本地 http://127.0.0.1 加了浏览器根本不存，等于把这条路径测不到。 */
export function visitorCookie(signed: string, secure: boolean): string {
  return `${VISITOR_COOKIE}=${encodeURIComponent(signed)}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

/** 审核台会话：Path=/admin 让前台和 /submit 根本收不到；生产强制 Secure。 */
export function adminCookie(signed: string, secure: boolean, maxAgeSeconds: number): string {
  return `${ADMIN_COOKIE}=${encodeURIComponent(signed)}; Path=/admin; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

export function adminCookieClear(secure: boolean): string {
  return `${ADMIN_COOKIE}=; Path=/admin; Max-Age=0; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

export const OWNER_COOKIE = 'bbs_owner';

/** 站长公开发文身份：Path=/，只授权「以站长署名发帖/回复」，不是后台会话。 */
export function ownerCookie(signed: string, secure: boolean, maxAgeSeconds: number): string {
  return `${OWNER_COOKIE}=${encodeURIComponent(signed)}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export function ownerCookieClear(secure: boolean): string {
  return `${OWNER_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

export async function verifyOwner(secret: string, raw: string | null): Promise<boolean> {
  if (!secret || !raw) return false;
  const at = raw.lastIndexOf('.');
  if (at <= 0) return false;
  const exp = raw.slice(0, at);
  const mac = raw.slice(at + 1);
  if (!/^\d{1,20}$/.test(exp) || !/^[0-9a-f]{64}$/.test(mac)) return false;
  if (Number(exp) * 1000 <= Date.now()) return false;
  return constantTimeEqual(mac, await hmacHex(secret, `owner|${exp}`));
}
