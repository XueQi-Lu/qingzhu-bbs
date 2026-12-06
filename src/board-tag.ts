/**
 * 后台分区色标。只负责把板块 id 映射到固定样式类，
 * 名字仍来自数据库；未知板块统一落到灰色，避免后台出现无标识的分区。
 */
import { esc } from './render';

const CLASSES: Record<string, string> = {
  tea: 'board-tea',
  tech: 'board-tech',
  xinfa: 'board-xinfa',
  log: 'board-log',
  case: 'board-case',
};

export function boardClass(id: string): string {
  return CLASSES[id] ?? 'board-other';
}

export function boardTag(id: string, name: string): string {
  return `<span class="board-tag ${boardClass(id)}">${esc(name)}</span>`;
}
