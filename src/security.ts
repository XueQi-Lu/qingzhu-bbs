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

export function clientIp(request: Request): string {
  return request.headers.get('CF-Connecting-IP') ?? request.headers.get('X-Forwarded-For') ?? 'unknown';
}
