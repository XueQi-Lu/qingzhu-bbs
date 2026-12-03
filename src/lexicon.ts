/**
 * 审核词库匹配器（M-B3）。词表由 scripts/import-lexicon.mjs 从上游编译进 bundle，见 lexicon-data.ts。
 *
 * 三条口径写在这里，不散到调用方：
 *   1. 命中只产生 flags，**不产生任何拒绝动作**——先审后放才是边界，政治类一律只排序（README「审核词库从哪来」）。
 *   2. 文本先过 normText（NFKC + 小写）。生成词表时用的是同一条规范化，两边不一致就会漏。
 *   3. CPU 有预算：Free 档每次调用 10 ms，所以扫描长度设上限；超限部分照常入库，只把 truncated 记进 flags。
 */
// 带 .ts 后缀：scripts/check-lexicon.mjs 用 node 的类型剥离直接导入本文件，node 不做无后缀解析。
import { DENY_TERMS, LEXICON_META, PRIORITY_TERMS } from './lexicon-data.ts';

/** 扫描的字符上限。正文允许写到 20000 字，这里只看前 8000，已覆盖标题与开头。 */
export const SCAN_LIMIT = 8000;
/** 每个桶最多留几个命中词：flags 要进数据库，一条长帖的全量命中没必要存。 */
export const TERMS_CAP = 12;

export interface ScanResult {
  deny: string[];
  priority: string[];
  level: 0 | 1 | 2;
  truncated: boolean;
}

export const lexiconMeta = LEXICON_META;
export const lexiconCounts = { deny: DENY_TERMS.length, priority: PRIORITY_TERMS.length };

export function normText(value: string): string {
  return value.normalize('NFKC').toLowerCase();
}

/** 命中词去掉 "~" 后才是能在原文里找到的字面。 */
export function termBody(term: string): string {
  return term.startsWith('~') ? term.slice(1) : term;
}

interface Node {
  next: Map<string, Node>;
  term: string | null;
}

interface Index {
  root: Node;
  /** 最深一条词的 UTF-16 长度，限定每个起点的推进步数。 */
  depth: number;
  /** 纯字母词：ASCII token 整词查表。 */
  words: Map<string, string>;
}

const DENY_SET = new Set<string>(DENY_TERMS);

/** 惰性构建：词表近 4000 条，构建一次常驻 isolate，别在每个请求里重排。 */
let cached: Index | null = null;

function build(): Index {
  if (cached) return cached;
  const root: Node = { next: new Map(), term: null };
  const words = new Map<string, string>();
  let depth = 0;
  for (const term of [...DENY_TERMS, ...PRIORITY_TERMS]) {
    if (term.startsWith('~')) {
      words.set(term.slice(1), term);
      continue;
    }
    // 按 UTF-16 code unit 建树，和扫描侧的 haystack[i] 同口径；按码点迭代会让补充平面字符两边对不上。
    let node = root;
    for (let i = 0; i < term.length; i += 1) {
      const ch = term.charAt(i);
      let child = node.next.get(ch);
      if (!child) {
        child = { next: new Map(), term: null };
        node.next.set(ch, child);
      }
      node = child;
    }
    node.term = node.term ?? term;
    depth = Math.max(depth, term.length);
  }
  cached = { root, depth, words };
  return cached;
}

function sortedInto(found: Set<string>, out: string[]): void {
  for (const term of [...found].sort()) out.push(term);
}

/** 扫一段文本。level：2 = 撞 deny，1 = 只撞 priority，0 = 干净。 */
export function scan(text: string): ScanResult {
  const denyHits = new Set<string>();
  const priorityHits = new Set<string>();
  const truncated = text.length > SCAN_LIMIT;
  const haystack = normText(truncated ? text.slice(0, SCAN_LIMIT) : text);
  if (haystack) {
    const { root, depth, words } = build();
    for (const m of haystack.matchAll(/[a-z0-9]+/g)) {
      const term = words.get(m[0]);
      if (term) (DENY_SET.has(term) ? denyHits : priorityHits).add(term);
    }
    for (let i = 0; i < haystack.length; i += 1) {
      let node: Node = root;
      const stop = Math.min(haystack.length, i + depth);
      for (let j = i; j < stop; j += 1) {
        // charAt 而非下标：noUncheckedIndexedAccess 下 haystack[j] 是 string | undefined。
        const child: Node | undefined = node.next.get(haystack.charAt(j));
        if (!child) break;
        node = child;
        if (node.term) (DENY_SET.has(node.term) ? denyHits : priorityHits).add(node.term);
      }
    }
  }
  const deny: string[] = [];
  const priority: string[] = [];
  sortedInto(denyHits, deny);
  sortedInto(priorityHits, priority);
  return {
    deny: deny.slice(0, TERMS_CAP),
    priority: priority.slice(0, TERMS_CAP),
    level: deny.length ? 2 : priority.length ? 1 : 0,
    truncated,
  };
}

/** 标题 + 正文一起扫：审核台只需要知道这一条撞了什么，不必区分命中来自哪半。 */
export function scanSubmission(title: string, body: string): ScanResult {
  return scan(`${title}\n${body}`);
}

/**
 * 命中词在**原始字符串**里的区间，给审核台打 <mark> 用。
 * 命中是在 NFKC + 小写之后算的，两边长度可能不等（全角「１」归一成「1」），
 * 所以建一张 norm→source 的下标表再折回原文，而不是拿 indexOf 直接在原文里找。
 * 只看扫描窗口内那段，和 scan 的口径保持一致。
 */
export function locate(text: string, terms: string[]): [number, number][] {
  const source = text.length > SCAN_LIMIT ? text.slice(0, SCAN_LIMIT) : text;
  const needles = [...new Set(terms.map(termBody).filter(Boolean))]
    .map((raw) => ({ norm: normText(raw), width: raw.length }))
    .filter((t) => t.norm.length > 0)
    .sort((x, y) => y.norm.length - x.norm.length);
  if (!needles.length || !source) return [];
  const map: number[] = [];
  let norm = '';
  for (let i = 0; i < source.length; i += 1) {
    const before = norm.length;
    norm += normText(source.charAt(i));
    for (let k = before; k < norm.length; k += 1) map.push(i);
  }
  const spans: [number, number][] = [];
  for (const needle of needles) {
    let at = norm.indexOf(needle.norm);
    while (at >= 0) {
      const from = map[at] ?? 0;
      const to = (map[at + needle.norm.length - 1] ?? from) + 1;
      spans.push([from, Math.min(to, source.length)]);
      at = norm.indexOf(needle.norm, at + needle.norm.length);
    }
  }
  // 重叠区间先合并：两条词命中同一段时不该套两层 mark。排序时长的排前面，短的嵌不进来。
  spans.sort((x, y) => x[0] - y[0] || y[1] - x[1]);
  const merged: [number, number][] = [];
  for (const [from, to] of spans) {
    const last = merged[merged.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else merged.push([from, to]);
  }
  return merged;
}

/** flags 列的形状：只存命中的桶，干净就是 NULL。 */
export function flagsJson(r: ScanResult): string | null {
  if (!r.level) return null;
  const parts: string[] = [];
  if (r.deny.length) parts.push(`"d":${JSON.stringify(r.deny)}`);
  if (r.priority.length) parts.push(`"p":${JSON.stringify(r.priority)}`);
  if (r.truncated) parts.push('"x":1');
  return `{${parts.join(',')}}`;
}

export interface Flags {
  deny: string[];
  priority: string[];
  level: 0 | 1 | 2;
  truncated: boolean;
}

/** 库里这份 JSON 是我们自己写的，但解析仍按不可信输入处理：形状不对就当没命中。 */
export function parseFlags(raw: string | null | undefined): Flags {
  const empty: Flags = { deny: [], priority: [], level: 0, truncated: false };
  if (!raw) return empty;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return empty;
  }
  if (!json || typeof json !== 'object') return empty;
  const o = json as Record<string, unknown>;
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const deny = list(o.d);
  const priority = list(o.p);
  return { deny, priority, level: deny.length ? 2 : priority.length ? 1 : 0, truncated: o.x === 1 };
}
