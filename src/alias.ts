/**
 * 全匿名的武侠风别名（M-B3.8）。
 *
 * 昵称框已经取消：显示名由签名访客 cookie 的 id 决定，同一浏览器稳定、换 cookie 就换人。
 * 别名只是展示用的签名档，不是身份；作者删除仍靠 author_hash。
 */
const FIRST = [
  '青衫', '玄衣', '白衣', '孤舟', '寒江', '听雨', '无名', '扶剑',
  '踏雪', '揽月', '空山', '落霞', '长亭', '夜行', '松风', '竹影',
  '疏影', '横笛', '负笈', '归鹤', '拂袖', '枕石', '问津', '衔杯',
];

const SECOND = [
  '客', '生', '子', '君', '郎', '翁', '隐', '士',
  '侠', '行者', '散人', '书生', '剑客', '刀客', '居士', '钓叟',
  '樵夫', '闲人', '故人', '游侠', '山人', '野客', '道人', '墨客',
];

export function aliasFor(visitorId: string): string {
  let h = 2166136261;
  for (let i = 0; i < visitorId.length; i += 1) {
    h ^= visitorId.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  const first = FIRST[h % FIRST.length]!;
  const second = SECOND[Math.floor(h / FIRST.length) % SECOND.length]!;
  return `${first}${second}`;
}
