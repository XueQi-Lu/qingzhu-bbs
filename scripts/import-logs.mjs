#!/usr/bin/env node
/**
 * 把作品集的静态博客文章搬进 bbs 的 posts 表。
 * 用法：node scripts/import-logs.mjs [源目录] [输出 sql]
 *
 * 只搬 status: published —— draft 是存稿，不该因为搬家就出现在线上。
 * slug 原样带过来，配合 functions/log/[slug].ts，老地址 /log/<slug> 在新站是同一个形状，
 * 作品集那边只需要一条通配 301。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parse as parseYaml } from 'yaml';

const SRC = process.argv[2] ?? '../personal-site/content/posts';
// 导入产物不是 Wrangler 迁移：放到 migrations-local/，否则 d1 migrations list 会把它当成待应用项。
const OUT = process.argv[3] ?? './migrations-local/0004_import_logs.sql';
const FRONTMATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/;

const quote = (value) => `'${String(value).replace(/'/g, "''")}'`;

if (!existsSync(SRC)) {
  console.error(`找不到源目录：${SRC}`);
  process.exit(1);
}

const files = readdirSync(SRC).filter((f) => f.endsWith('.md')).sort();
const rows = [];
const skipped = [];

for (const file of files) {
  const raw = readFileSync(join(SRC, file), 'utf8');
  const match = FRONTMATTER.exec(raw);
  if (!match) {
    skipped.push([file, '没有 frontmatter']);
    continue;
  }
  const fields = parseYaml(match[1]) ?? {};
  const body = raw.slice(match[0].length).replace(/^\r?\n/, '');
  const status = String(fields.status ?? 'draft');
  if (status !== 'published') {
    skipped.push([file, `status=${status}`]);
    continue;
  }
  const slug = String(fields.slug ?? basename(file, '.md').replace(/^\d{4}-\d{2}-\d{2}-/, ''));
  const date = String(fields.date ?? '').slice(0, 10);
  if (!slug || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    skipped.push([file, '缺 slug 或 date 不是 YYYY-MM-DD']);
    continue;
  }
  rows.push({
    slug,
    title: String(fields.title ?? slug),
    body,
    date,
    summary: String(fields.summary ?? ''),
  });
}

const header = `-- 0004_import_logs.sql
-- 由 scripts/import-logs.mjs 从 ${SRC} 生成（${new Date().toISOString().slice(0, 10)}）。
-- 源文件仍在 personal-site 的 git 历史里，这里是副本，不是唯一出处。
`;

const statements = rows.map((r) => {
  // 正文原样搬，summary 不拼进去——搬家不该改内容。
  // ip_hash 用常量 'import'：限流查询在 M-B2 里会排除它，否则今天日期的导入会占掉额度。
  return `INSERT INTO posts (board_id, title, slug, body_md, author_name, author_hash, ip_hash, status, created_at, approved_at)
VALUES ('log', ${quote(r.title)}, ${quote(r.slug)}, ${quote(r.body)}, 'Lu Xueqi', NULL, 'import', 'approved', ${quote(`${r.date}T12:00:00.000Z`)}, ${quote(`${r.date}T12:00:00.000Z`)})
ON CONFLICT (slug) DO NOTHING;`;
});

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${header}\n${statements.join('\n\n')}\n`, 'utf8');

console.log(`扫描 ${files.length} 个文件 → 导入 ${rows.length} 篇 → 写入 ${OUT}`);
for (const [file, why] of skipped) console.log(`  跳过 ${file}：${why}`);
