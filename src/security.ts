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

/** 昵称是自己填的，换个写法就是新桶，所以只当弱额度用。 */
export async function nickHash(salt: string, nick: string, day: string): Promise<string> {
  return sha256Hex(`${salt}|nick|${day}|${nick}`);
}

export function clientIp(request: Request): string {
  return request.headers.get('CF-Connecting-IP') ?? request.headers.get('X-Forwarded-For') ?? 'unknown';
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
    if (part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return null;
}

/** 只在 https 下加 Secure：本地 http://127.0.0.1 加了浏览器根本不存，等于把这条路径测不到。 */
export function visitorCookie(signed: string, secure: boolean): string {
  return `${VISITOR_COOKIE}=${encodeURIComponent(signed)}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}
