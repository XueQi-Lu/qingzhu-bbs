// M-B3 词库匹配器的断言：纯逻辑，不起 dev 实例，直接 import src/lexicon.ts（node 24 剥类型）。
//   npm run check:lexicon
// 断言里不硬编任何一个敏感词——样本词从生成出来的词表现场挑，词表换了（改 allow.txt、上游更新）断言照样成立。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DENY_TERMS, PRIORITY_TERMS } from '../src/lexicon-data.ts';
import { SCAN_LIMIT, TERMS_CAP, flagsJson, lexiconCounts, lexiconMeta, normText, parseFlags, scan, scanSubmission, termBody } from '../src/lexicon.ts';

let pass = 0;
const fails = [];
function check(name, ok, detail = '') {
  if (ok) { pass += 1; console.log(`  ok   ${name}`); }
  else { fails.push(`${name}${detail ? ' — ' + detail : ''}`); console.log(`  FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}

const zh = (a, b) => a.localeCompare(b, 'zh-Hans-CN');
const isWord = (t) => t.startsWith('~');
const hasCJK = (t) => /[㐀-鿿぀-ヿ一-鿿]/.test(t);

// ---------------------------------------------------------------- 词表本身
console.log('\n[词表完整性]');
check('deny 无重复', new Set(DENY_TERMS).size === DENY_TERMS.length);
check('priority 无重复', new Set(PRIORITY_TERMS).size === PRIORITY_TERMS.length);
check('两桶不相交（deny 优先，一条词不会既排序又判负）', DENY_TERMS.filter((t) => PRIORITY_TERMS.includes(t)).length === 0);
check('每条都非空且不含空白/控制字符', [...DENY_TERMS, ...PRIORITY_TERMS].every((t) => t.length > 0 && !/[\s\x00-\x1f]/.test(t)));
check('产物按 zh 排序（diff 才稳定）', DENY_TERMS.every((t, i) => i === 0 || zh(DENY_TERMS[i - 1], t) <= 0) && PRIORITY_TERMS.every((t, i) => i === 0 || zh(PRIORITY_TERMS[i - 1], t) <= 0));
check('"~" 词的词身全是 ≥4 位 ASCII 字母数字', [...DENY_TERMS, ...PRIORITY_TERMS].filter(isWord).every((t) => /^[a-z0-9]{4,}$/.test(t.slice(1))), String([...DENY_TERMS, ...PRIORITY_TERMS].filter(isWord).filter((t) => !/^[a-z0-9]{4,}$/.test(t.slice(1))).length));
check('"~" 只出现在行首', [...DENY_TERMS, ...PRIORITY_TERMS].filter((t) => t.slice(1).includes('~')).length === 0);
check('元数据钉住上游 SHA', /^[0-9a-f]{40}$/.test(lexiconMeta.sha) && lexiconMeta.upstream === 'konsheng/Sensitive-lexicon');
check('元数据带抓取日期与许可', /^\d{4}-\d{2}-\d{2}$/.test(lexiconMeta.retrieved) && lexiconMeta.license === 'MIT');
check('lexiconCounts 与数组长度一致', lexiconCounts.deny === DENY_TERMS.length && lexiconCounts.priority === PRIORITY_TERMS.length);
const allowList = readFileSync(fileURLToPath(new URL('../lexicon/allow.txt', import.meta.url)), 'utf8')
  .split('\n').map((l) => normText(l.trim())).filter((l) => l && !l.startsWith('#'));
check(`allow.txt 的 ${allowList.length} 条确实被减掉了`, allowList.every((t) => !DENY_TERMS.includes(t) && !DENY_TERMS.includes(`~${t}`) && !PRIORITY_TERMS.includes(t) && !PRIORITY_TERMS.includes(`~${t}`)));

// 样本词：中文挑最短和最长各一条（最短最容易误伤，最长考验 trie 推进），字母词只挑纯字母的，
// 这样「数字算不算词边界」那条断言才有意义（词身带数字时 `wa1` 本身就是一个整词）。
const pick = (list, kind) =>
  list
    .filter((t) => (kind === 'word' ? isWord(t) && /^[a-z]+$/.test(t.slice(1)) : !isWord(t) && hasCJK(t)))
    .slice()
    .sort((x, y) => (kind === 'long' ? y.length - x.length : x.length - y.length) || zh(x, y));
const denyShort = pick(DENY_TERMS, 'short')[0];
const denyLong = pick(DENY_TERMS, 'long')[0];
const priShort = pick(PRIORITY_TERMS, 'short')[0];
const denyWord = pick(DENY_TERMS, 'word')[0];
const priWord = pick(PRIORITY_TERMS, 'word')[0];
console.log(`  样本：deny 中文 ${JSON.stringify(denyShort)}/${JSON.stringify(denyLong)}，priority 中文 ${JSON.stringify(priShort)}，字母 ${JSON.stringify(denyWord)}/${JSON.stringify(priWord)}`);
check('四类样本词都挑到了', [denyShort, denyLong, priShort, denyWord, priWord].every(Boolean));

// ---------------------------------------------------------------- 规范化
console.log('\n[规范化]');
check('大写归小写', normText('ABCdef') === 'abcdef');
check('全角拉丁归半角（NFKC）', normText('ＡＢ123') === 'ab123');
check('CJK 原样保留', normText('词汇') === '词汇');
check('制表/换行不动（正文要留结构）', normText('a\tb\nc') === 'a\tb\nc');
check('termBody 只去掉行首波浪号', termBody('~abcd') === 'abcd' && termBody(denyShort) === denyShort);

// ---------------------------------------------------------------- 中文子串
console.log('\n[中文词：子串匹配]');
const a = termBody(denyShort), b = termBody(priShort);
const r1 = scan(`开头一些废话${a}结尾一些废话`);
check('包在句子里也命中（无词边界可言）', r1.deny.includes(denyShort), JSON.stringify(r1.deny));
check('deny 命中即 level 2', r1.level === 2);
check('没撞 priority 时该桶为空', r1.priority.length === 0);
const r2 = scan(`这条只提到${b}，别的都正常`);
check('priority 命中 level 1（只排序，不判负）', r2.level === 1 && r2.priority.includes(priShort), JSON.stringify(r2));
check('priority 命中不会挤进 deny', r2.deny.length === 0);
const r3 = scan(`前后夹着${termBody(denyLong)}的长帖`);
check('长词命中自己那条', r3.deny.includes(denyLong) && r3.level === 2);
const r4 = scanSubmission(`标题里有${a}`, `正文里写${b}`);
check('标题与正文合并扫，两桶都有', r4.level === 2 && r4.deny.includes(denyShort) && r4.priority.includes(priShort), JSON.stringify(r4));
check('干净文本 level 0 且无命中', (() => { const r = scan('今天把只读页的样式收了一遍，日志也补齐了。'); return r.level === 0 && !r.deny.length && !r.priority.length && !r.truncated; })());
check('空串不炸', (() => { const r = scan(''); return r.level === 0 && flagsJson(r) === null; })());
check('全角化的中文词照样命中（NFKC 后同形）', scan(`　${a}　`).deny.includes(denyShort));
check('词面被零宽字符拆开时不命中（已知缺口，不做逐字符剥离）', !scan(a.slice(0, 1) + String.fromCharCode(0x200b) + a.slice(1)).deny.includes(denyShort));
check('站点自己的导航与页脚文案不被词表打穿', scan('主板 日志 订阅 ← 回草阁 Lu Xueqi · @ailciat · 发言为访客匿名提交，先审后放。').level === 0);

// ---------------------------------------------------------------- ASCII 词边界
console.log('\n[纯字母词：卡词边界]');
const wa = termBody(denyWord), wb = termBody(priWord);
check(`"${wa}" 独立成词命中`, scan(`check ${wa} now`).deny.includes(denyWord));
check(`"${wa}" 前粘字符不命中`, !scan(`xx${wa} now`).deny.includes(denyWord));
check(`"${wa}" 后粘字符不命中`, !scan(`${wa}yy here`).deny.includes(denyWord));
check(`"${wa}" 夹在标点里命中`, scan(`(${wa}),`).deny.includes(denyWord));
check(`"${wa}" 大写命中`, scan(`see ${wa.toUpperCase()}!`).deny.includes(denyWord));
check(`"${wb}" 独立成词进 priority 而不是 deny`, scan(`see ${wb} now`).priority.includes(priWord));
check(`"${wb}" 作为别的词的一部分不命中`, !scan(`${wb}something`).priority.includes(priWord));
check('数字串也算词边界内（不放过 a1b2 式变形）', scan(`tag/${wa}1`).deny.includes(denyWord) === false);

// ---------------------------------------------------------------- 扫描预算
console.log('\n[扫描预算]');
const fill = 'x'.repeat(SCAN_LIMIT);
const over = fill + a; // 词整个落在窗口之外
const inside = a + fill; // 词在窗口开头，窗口照样被截
check('超出 SCAN_LIMIT 标 truncated', scan(over).truncated === true);
check('超出部分不扫（词在窗口外就不命中）', !scan(over).deny.includes(denyShort));
check('窗口内的词照旧命中（截的是尾部，不是整条）', scan(inside).deny.includes(denyShort) && scan(inside).truncated === true);
check('正好等于上限不算截断', scan('y'.repeat(SCAN_LIMIT)).truncated === false);
check('短文本不占预算', scan(a).truncated === false);
const manyDeny = scan([...DENY_TERMS].slice(0, TERMS_CAP + 40).join('与'));
check('命中项数封顶在 TERMS_CAP', manyDeny.deny.length === TERMS_CAP, String(manyDeny.deny.length));
const manyPri = scan([...PRIORITY_TERMS].slice(0, TERMS_CAP + 30).join('与'));
check('priority 桶同样封顶', manyPri.priority.length === TERMS_CAP, String(manyPri.priority.length));
check('cap 之后仍保留 level（截的是列表，不是判断）', manyPri.level >= 1);

// ---------------------------------------------------------------- flags 编解码
console.log('\n[flags 列编解码]');
const both = scanSubmission(`${a} 与 ${wa}`, `${b} 与 ${wb}`);
const json = flagsJson(both);
check('命中才写 JSON', typeof json === 'string' && json.startsWith('{'));
const back = parseFlags(json);
check('round-trip 后 deny 一致', JSON.stringify(back.deny) === JSON.stringify(both.deny));
check('round-trip 后 priority 一致', JSON.stringify(back.priority) === JSON.stringify(both.priority));
check('round-trip 后 level 一致', back.level === both.level && both.level === 2);
check('round-trip 后 truncated 一致', back.truncated === both.truncated);
check('flags 里带的是词面，能拿去高亮', both.deny.every((t) => scan(t).level >= 1));
check('单条 priority 的 flags 不含 d 键', flagsJson(scan(`只提到${b}`)).includes('"p"') && !flagsJson(scan(`只提到${b}`)).includes('"d"'));
check('截断标记随命中一起进 JSON', flagsJson(scan(a + fill)).includes('"x":1'));
check('只有截断、没有命中时 flags 仍是 NULL（这列记的是命中，不是长度）', flagsJson(scan(over + b)) === null);
check('坏 JSON 退化成没命中', parseFlags('{').level === 0 && parseFlags('null').level === 0 && parseFlags('[][').level === 0);
check('非字符串元素被丢掉', JSON.stringify(parseFlags('{"d":[1,"好",null,{}]}').deny) === '["好"]');
check('d 不是数组也不炸', parseFlags('{"d":"' + a + '"}').level === 0);
check('多余键忽略', parseFlags('{"d":[],"p":[],"z":9}').level === 0);
check('parseFlags 的 level 由桶推出', parseFlags('{"p":["x"]}').level === 1 && parseFlags('{"d":["x"]}').level === 2);

// ---------------------------------------------------------------- CPU 预算（实测）
console.log('\n[实测 CPU]');
// 最坏输入：把每条词的首字拼起来重复铺满窗口，每个起点都会进 trie 走几步。
const heads = [...new Set([...DENY_TERMS, ...PRIORITY_TERMS].map((t) => termBody(t)[0]).filter((c) => c && c.charCodeAt(0) > 0x2e80))].join('');
const worst = (heads || a.repeat(4)).repeat(Math.ceil(SCAN_LIMIT / (heads || a.repeat(4)).length)).slice(0, SCAN_LIMIT);
scan(worst); // 先把 trie 建掉，冷启动那一次单独计
const t0 = performance.now();
for (let i = 0; i < 50; i += 1) scan(worst);
const perWorst = (performance.now() - t0) / 50;
const t1 = performance.now();
for (let i = 0; i < 50; i += 1) scan('正常的一段中文发言，讲了今天改了哪些文件，没有任何词表命中。'.repeat(30));
const perClean = (performance.now() - t1) / 50;
const t2 = performance.now();
for (let i = 0; i < 200; i += 1) scan('短');
const perTiny = (performance.now() - t2) / 200;
console.log(`  最坏窗口（${worst.length} 字符，满 trie）：${perWorst.toFixed(2)} ms/次`);
console.log(`  8000 字符正常中文：${perClean.toFixed(2)} ms/次`);
console.log(`  一句话长度：${perTiny.toFixed(3)} ms/次`);
check('最坏输入仍远在 Free 档 10 ms CPU 之内', perWorst < 8, `${perWorst.toFixed(2)} ms`);
check('标题级短文本几乎不花钱', perTiny < 0.5, `${perTiny.toFixed(3)} ms`);

console.log(`\n=== 断言 ${pass} 通过 / ${fails.length} 失败 ===`);
if (fails.length) { for (const f of fails) console.log('  - ' + f); process.exitCode = 1; }
