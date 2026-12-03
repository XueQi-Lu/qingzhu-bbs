// 把上游中文敏感词库裁成我们自己的三桶字表，产物入仓库（Functions 要在 bundle 里直接读，不联网）。
// 跑法：node scripts/import-lexicon.mjs        # 需要 gh CLI（本机 node fetch 不走代理，gh 走）
//       node scripts/import-lexicon.mjs --check # 只比对产物是否漂移，CI/上线前用
//
// 上游钉在固定 commit：换版本要改 UPSTREAM.sha，改完重跑并把 README 的数字一起更新。
// 分桶原则（2026-12-04 与陛下确认）：
//   deny     = 色情 / 暴恐 / 涉枪涉爆——这些在个人站上没有正当出现场景
//   priority = 政治 / 反动 / 民生 / 贪腐 / 疫情 / 广告 / 其他——**只排序不判负**，
//              因为先审后放已经兜住风险，命中只代表「我先看一眼」，不代表「这条不能发」
//   allow    = 我们自己维护的减除表：上游把「网络」「兼职」「车库」「发票」这种日常词也塞了进来，
//              不减的话技术贴会被打穿
// 噪声规则是硬性的：单字（假阳性没边）、带空格/通配/冒号括号的（那是复合模式，不是词），一律丢并计数。
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const UPSTREAM = {
  repo: 'konsheng/Sensitive-lexicon',
  ref: 'main',
  sha: '68a595fb24d31bd9f882c081b4252443a69ac57b',
  retrieved: '2026-12-04',
  license: 'MIT',
};

/** file → bucket。没列进来的表（零时 / 网易 / 非法网址 / GFW / 微信输入法）故意不吃：假阳性与体积都不划算。 */
const SOURCES = [
  { path: 'Vocabulary/色情类型.txt', bucket: 'deny' },
  { path: 'Vocabulary/色情词库.txt', bucket: 'deny' },
  { path: 'Vocabulary/暴恐词库.txt', bucket: 'deny' },
  { path: 'Vocabulary/涉枪涉爆.txt', bucket: 'deny' },
  { path: 'Vocabulary/政治类型.txt', bucket: 'priority' },
  { path: 'Vocabulary/反动词库.txt', bucket: 'priority' },
  { path: 'Vocabulary/民生词库.txt', bucket: 'priority' },
  { path: 'Vocabulary/贪腐词库.txt', bucket: 'priority' },
  { path: 'Vocabulary/COVID-19词库.txt', bucket: 'priority' },
  { path: 'Vocabulary/新思想启蒙.txt', bucket: 'priority' },
  { path: 'Vocabulary/广告类型.txt', bucket: 'priority' },
  { path: 'Vocabulary/其他词库.txt', bucket: 'priority' },
  { path: 'Vocabulary/补充词库.txt', bucket: 'priority' },
];

const ROOT = process.cwd();
const OUT_DIR = join(ROOT, 'lexicon');
const CACHE = process.env.LEXICON_CACHE ?? '/tmp/lexicon-cache';
/**
 * 噪声：带空白、通配符、标点、引号或下划线的不是一条词，是爬虫留下的短语或模式。
 * 撇号和下划线看着无害，实测上游真有 df'd、key_text 两条：这种串进整词表后 ASCII 分词切不出来，
 * 等于一条永远不会命中的死词，所以宁可挡掉并在表里计一笔。中文词里带「：」「（）」的也走这里。
 */
const NOISE = /[ \t　*?：:，,、（）()。.;；|\/\\'’_\-]/u;

function ghApi(path) {
  // 直接把带中文的路径交给 gh：实测 GitHub Contents API 收 UTF-8 路径没问题，
  // 自己 encodeURIComponent 反而会把已编码的 %2F 二次转义成 %252F。
  const out = execFileSync('gh', ['api', `repos/${UPSTREAM.repo}/contents/${path}?ref=${UPSTREAM.sha}`, '--jq', '.content'], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  return Buffer.from(out.replace(/\s+/g, ''), 'base64').toString('utf8');
}

/** 抓取带缓存：同一 sha 反复调试不必再打 API。 */
function fetchFile(path) {
  const key = join(CACHE, path.replace(/[\/\\]/g, '__'));
  if (existsSync(key)) return readFileSync(key, 'utf8');
  const text = ghApi(path);
  mkdirSync(join(key, '..'), { recursive: true });
  writeFileSync(key, text, 'utf8');
  return text;
}

/** M-B3 的匹配器必须用同一条规范化，否则「存的时候小写、扫的时候大写」就漏了。 */
function normTerm(raw) {
  const s = raw.normalize('NFKC').trim();
  return /[a-z]/i.test(s) ? s.toLowerCase() : s;
}

function classify(text, name) {
  const rows = text.split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
  const kept = [];
  const dropped = { single: 0, noise: 0, digits: 0, asciiShort: 0, dup: 0 };
  const seen = new Set();
  for (const raw of rows) {
    const t = normTerm(raw);
    if ([...t].length < 2) { dropped.single += 1; continue; }
    if (NOISE.test(t)) { dropped.noise += 1; continue; }
    if (/^[0-9]+$/.test(t)) { dropped.digits += 1; continue; }
    const hasCjk = /[\u4e00-\u9fff]/.test(t);
    // 非中文条目多是拼音缩写：≤3 个字符（www / js / sm / av）做子串匹配等于把英文全打穿，直接丢；
    // 够长且纯 ASCII 的加 "~" 前缀 = 必须按词边界匹配，M-B3 的匹配器认这个标记。
    let term = t;
    if (!hasCjk) {
      if ([...t].length <= 3) { dropped.asciiShort += 1; continue; }
      // 整词匹配靠 ASCII 分词（[a-z0-9]+）实现：西里尔、混排这类加 "~" 就永远切不出来，
      // 变成一条静默死词。所以只有纯 ASCII 字母数字才允许带标记，其余留在子串桶里。
      if (/^[a-z0-9]+$/.test(t)) term = '~' + t;
    }
    if (seen.has(term)) { dropped.dup += 1; continue; }
    seen.add(term);
    kept.push(term);
  }
  return { name, read: rows.length, kept, dropped };
}

const buckets = { deny: new Map(), priority: new Map() };
const placed = new Map();
const perFile = [];
for (const src of SOURCES) {
  const r = classify(fetchFile(src.path), src.path.split('/').pop());
  perFile.push({ ...r, bucket: src.bucket });
  for (const t of r.kept) {
    // deny 一旦定了就不被 priority 覆盖；反过来（先 priority 后 deny）按更重的桶算。
    if (placed.get(t) === 'deny') continue;
    placed.set(t, src.bucket);
  }
}
for (const [t, bucket] of placed) buckets[bucket].set(t, true);

// allow 表：已有条目原样保留，只把注释之外的部分参与减除。
// 手写 allow 时大概率不加 "~"，这里按同一套规则补上，否则减不掉纯字母条目。
const asBare = (t) => (t.startsWith('~') ? t.slice(1) : t);
const asTerm = (t) => (!/[\u4e00-\u9fff]/.test(t) && [...t].length >= 4 ? '~' + t : t);
const allowFile = join(OUT_DIR, 'allow.txt');
const allowRaw = existsSync(allowFile) ? readFileSync(allowFile, 'utf8') : '';
const allow = new Set(
  allowRaw
    .split(/\r?\n/)
    .map(normTerm)
    .filter((s) => s && !s.startsWith('#'))
    .map((s) => asTerm(asBare(s))),
);
for (const b of ['deny', 'priority']) for (const t of allow) buckets[b].delete(t);

const header = [
  `# ${UPSTREAM.repo} @ ${UPSTREAM.sha.slice(0, 7)} (${UPSTREAM.ref}, 抓取于 ${UPSTREAM.retrieved}) · ${UPSTREAM.license}`,
  '# 由 scripts/import-lexicon.mjs 生成，别手改；要减词写 lexicon/allow.txt 一行一词再重跑。',
  '# 匹配前文本一律过 NFKC + 小写（与 normTerm 同源）。',
  '# 每行一词，"#" 开头是注释；行首 "~" 表示这是纯字母词，匹配时要卡词边界（前后不得再接字母或数字）。',
];

mkdirSync(OUT_DIR, { recursive: true });
const CHECK = process.argv.includes('--check');
const drift = [];
/** --check 模式只比对不落盘，用来挡住「改了 allow 忘了重跑」这种漂移。 */
function emit(file, text) {
  const rel = file.slice(ROOT.length + 1);
  if (CHECK) {
    if (!existsSync(file) || readFileSync(file, 'utf8') !== text) drift.push(rel);
    return;
  }
  writeFileSync(file, text, 'utf8');
  console.log(`写出 ${rel} ${(Buffer.byteLength(text) / 1024).toFixed(1)} KB`);
}

const sorted = (name) => [...buckets[name].keys()].sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
const denyTerms = sorted('deny');
const priorityTerms = sorted('priority');

for (const [name, terms] of [
  ['deny', denyTerms],
  ['priority', priorityTerms],
]) {
  emit(join(OUT_DIR, `${name}.txt`), header.join('\n') + '\n' + terms.join('\n') + '\n');
}
if (!existsSync(allowFile)) {
  writeFileSync(allowFile, header.join('\n') + '\n', 'utf8');
}
if (!existsSync(join(OUT_DIR, 'LICENSE.upstream.txt'))) {
  writeFileSync(join(OUT_DIR, 'LICENSE.upstream.txt'), fetchFile('LICENSE'), 'utf8');
}

// Functions 没有文本模块加载器（Pages 不认 wrangler 的 module rules，至少不能指望），
// 所以词表同时编译成一份 TS 常量随 bundle 走。txt 是人看的、可 diff 的那一份，data.ts 是运行时那一份。
const dataText = `// 由 scripts/import-lexicon.mjs 生成，别手改：改词请改 lexicon/allow.txt 或脚本里的 SOURCES 再重跑。
// 上游 ${UPSTREAM.repo} @ ${UPSTREAM.sha}（${UPSTREAM.ref}，抓取于 ${UPSTREAM.retrieved}）· ${UPSTREAM.license}
// 许可原文见 lexicon/LICENSE.upstream.txt；人读版见 lexicon/{deny,priority}.txt。

export const LEXICON_META = {
  upstream: '${UPSTREAM.repo}',
  sha: '${UPSTREAM.sha}',
  retrieved: '${UPSTREAM.retrieved}',
  license: '${UPSTREAM.license}',
} as const;

/** 行首 "~" = 纯字母词，按 ASCII 整词匹配，不做子串。 */
export const DENY_TERMS: readonly string[] = ${JSON.stringify(denyTerms)};

export const PRIORITY_TERMS: readonly string[] = ${JSON.stringify(priorityTerms)};
`;
emit(join(ROOT, 'src', 'lexicon-data.ts'), dataText);

console.log('\n上游 → 分桶（丢弃数是噪声规则挡掉的，不是遗漏）');
console.log('表'.padEnd(26), '桶'.padEnd(8), '读到', '留下', '单字', '复合', '纯数字', '短字母', '重复');
for (const r of perFile) {
  console.log(
    r.name.padEnd(26), r.bucket.padEnd(8), String(r.read).padStart(5), String(r.kept.length).padStart(5),
    String(r.dropped.single).padStart(5), String(r.dropped.noise).padStart(5), String(r.dropped.digits).padStart(6),
    String(r.dropped.asciiShort).padStart(6), String(r.dropped.dup).padStart(5),
  );
}
console.log(`\ndeny ${buckets.deny.size} 条 / priority ${buckets.priority.size} 条 / allow 生效 ${allow.size} 条`);

// ---------------------------------------------------------------- 自查：词库会不会打穿我们自己的内容
const corpus = [];
function walk(dir) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) { if (!/node_modules|\.wrangler|\.git/.test(p)) walk(p); }
    // lexicon-data.ts 就是词表本身，扫它等于自己命中自己，只会把真正的误伤盖掉。
    else if (/\.(md|ts|sql|html)$/.test(e) && e !== 'lexicon-data.ts') corpus.push(p);
  }
}
for (const d of ['src', 'functions', 'scripts', 'migrations', 'public']) if (existsSync(join(ROOT, d))) walk(join(ROOT, d));
if (existsSync(join(ROOT, 'README.md'))) corpus.push(join(ROOT, 'README.md'));

/** M-B3 的匹配语义在这里先跑一遍：带 "~" 的纯字母词卡词边界，其余按子串。 */
function termHits(text, t) {
  if (!t.startsWith('~')) return text.includes(t);
  const body = asBare(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${body}([^a-z0-9]|$)`).test(text);
}

const hits = [];
const docHits = [];
/** 只有站点会真的扫到的东西算误伤；README 必然要点桶名和举例，那些命中是文档，不是内容被打穿。 */
const code = corpus.filter((f) => !f.endsWith('README.md'));
const docs = corpus.filter((f) => f.endsWith('README.md'));
for (const f of code) {
  const text = normTerm(readFileSync(f, 'utf8'));
  for (const t of buckets.deny.keys()) if (termHits(text, t)) hits.push([t, 'deny', f]);
  for (const t of buckets.priority.keys()) if (termHits(text, t)) hits.push([t, 'priority', f]);
}
for (const f of docs) {
  const text = normTerm(readFileSync(f, 'utf8'));
  for (const t of buckets.deny.keys()) if (termHits(text, t)) docHits.push(t);
  for (const t of buckets.priority.keys()) if (termHits(text, t)) docHits.push(t);
}
const uniqTerms = [...new Map(hits.map((h) => [h[0], h])).values()];
const rel = (p) => (p.startsWith(ROOT) ? p.slice(ROOT.length + 1) : p);
console.log(`\n自查：${code.length} 个代码/内容文件里命中 ${uniqTerms.length} 个词（deny ${uniqTerms.filter((h) => h[1] === 'deny').length}）`);
for (const [t, bucket, f] of uniqTerms.slice(0, 25)) console.log(`  ${bucket.padEnd(8)} ${JSON.stringify(t)}  ← ${rel(f)}`);
if (uniqTerms.length > 25) console.log(`  …还有 ${uniqTerms.length - 25} 条`);
if (docHits.length) console.log(`README 提及（不计误伤）：${[...new Set(docHits)].map((t) => t.replace(/^~/, '')).join('、')}`);
if (CHECK && uniqTerms.length) {
  console.log('\n--check：词表打穿了站点自己的内容/代码，这些命中要人工确认或进 allow.txt');
  process.exitCode = 1;
}
console.log(uniqTerms.length ? '\n确认这些是不是误伤，误伤的写进 lexicon/allow.txt 一行一词再重跑。' : '\n自查通过：站点自己的内容和代码里没有一条词表命中。');

if (CHECK) {
  if (drift.length) {
    console.log(`\n--check：产物与词表漂移 → ${drift.join('、')}；跑 npm run lexicon:import 重新生成`);
    process.exitCode = 1;
  } else {
    console.log('\n--check：deny/priority/lexicon-data 三份产物都与词表一致');
  }
}
