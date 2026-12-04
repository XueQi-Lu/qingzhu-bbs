export const OWNER_NAME = 'Lu Xueqi';
/** 站长内容的内部身份标记；不是登录凭证，不能用于任何权限判断。 */
export const OWNER_HASH = 'owner';

export type AuthorRole = 'visitor' | 'owner';

export function isOwnerRole(role: unknown): boolean {
  return role === 'owner';
}
