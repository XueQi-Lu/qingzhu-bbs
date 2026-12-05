import { isOwnerRole } from './owner-identity';
import { esc } from './render';

/** 公开作者标识：角色来自数据库，不根据名字猜。 */
export function authorLabel(name: string, role: string): string {
  return isOwnerRole(role) ? `${esc(name)} <span class="tag role-owner">天琊剑主</span>` : esc(name);
}

export function authorRoleName(role: string): string {
  return isOwnerRole(role) ? '天琊剑主' : '访客';
}

export function authorRoleTag(role: string): string {
  return isOwnerRole(role) ? '<span class="tag role-owner">天琊剑主</span>' : '<span class="tag">访客</span>';
}
