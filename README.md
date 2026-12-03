# personal-bbs — bbs.luxueqi.cc.cd

黑白终端风的论坛。Cloudflare **Pages Functions + D1**，页面**服务端渲染**，读帖不需要 JavaScript。
和作品集 `personal-site`（www.luxueqi.cc.cd）是两个独立仓库、两个独立 Pages 项目：作品集保持「零后端、零外部请求」，写数据的复杂度全部关在这个子域里。

## 规则怎么定的

- **三层结构**：板块 → 帖子 → 回复。板块进 URL（`/b/<board>`），帖子按楼号（`/post/<123>`）。
- **身份只有一个昵称**。昵称不是身份，只是署名；能证明「这条是我发的」的只有发帖时下发的那枚签名 cookie，用途限于删自己的贴。
- **先审后放**：任何写入落库时都是 `pending`，前台查询只取 `approved`。你在 `/admin` 里点通过，内容才出现。
- **防刷四层**：Turnstile 服务端校验 + 蜜罐字段 + 表单时间戳 + 按 IP/昵称的滑动窗口限流。
- `/log` 从作品集搬进来，作为你自己的板块；作品集那边留 301。

## 选型理由

| 选择 | 为什么 |
| --- | --- |
| Pages Functions 而不是 Workers + Static Assets | Pages 已在用、接 GitHub 后 push 即发布，免费额度按 Workers 计，静态资源不占额度 |
| 服务端渲染 HTML，客户端零 JS（除 Turnstile 那段） | 论坛的内容形态就是「一屏屏文字」；SSR 让无 JS 读者、爬虫、`curl` 都能看到完整页面，也省掉一套前端状态 |
| D1 而不是 KV / DO | 列表页需要按 (板块, 状态, 时间) 翻页与计数，这是 SQL 的活；KV 做不到，DO 要自己管一致性 |
| 正文只存 Markdown，渲染在请求期 | 少一份冗余数据、改渲染器不用回填；代价是每次读要多花一点 CPU，见下面的额度约束 |
| 独立仓库、样式复制而不是抽公共包 | 只有两个消费方，一份 CSS 的重复比一层构建期依赖便宜 |

## 免费额度里会真的影响设计的几条

抓取日期 2026-12-03，来源是 Cloudflare 官方文档（页面 `dateModified` 一并记下）：

| 项目 | Free 档 | 出处 |
| --- | --- | --- |
| Pages 构建次数 | 500 次/月，同时 1 个，单次 20 分钟超时 | pages/platform/limits（2026-11-28） |
| Pages 自定义域名 | 每个项目 100 个 | 同上 |
| Pages 静态文件 | 20,000 个文件/站，单文件 ≤25 MiB | 同上 |
| `_headers` / `_redirects` | 100 条规则（每行 ≤2000 字符）/ 2000 静态 + 100 动态 | 同上 |
| Pages Functions | 按 Workers 计费；**100,000 请求/天**，**每次调用 10 ms CPU**；**静态资源请求免费且不限量** | workers/platform/pricing（2026-12-01） |
| D1 行读写 | 5,000,000 行读/天，100,000 行写/天 | 同上 |
| D1 容量 | **单库 500 MB**，账号总 5 GB，最多 10 个库 | d1/platform/limits（2026-11-30） |
| D1 单次调用查询数 | **50 次**（`db.batch()` 记作 1 次） | 同上 |
| D1 其他 | 行/字符串 ≤2 MB，SQL ≤100 KB，绑定参数 ≤100，查询超时 30 s，Time Travel 7 天 | 同上 |
| Turnstile | 服务端 `POST https://challenges.cloudflare.com/turnstile/v0/siteverify`，`secret` + `response` 必填；token ≤2048 字符、有效期 300 秒、设计为单次使用 | turnstile/get-started/server-side-validation（2026-12-01） |

由这几条直接推出的硬约束：

1. **CSS / 字体 / 图片必须放静态资源**，不能走 Functions 吐出去——静态免费且不限量，动态每次算请求。Pages 的路由顺序是「静态文件命中优先，未命中才进 Functions」，这条在 M-B1 会实测确认。
2. **每次请求的 D1 查询次数要数得过来**：列表页 = 1 次（`batch()` 打包），帖子页 = 1 次。写路径用 `batch()` 把「插入 + 更新计数 + 记 mod_log」压成 1 次查询额度。
3. **10 ms CPU 意味着请求期不做重活**。Markdown 渲染是纯字符串处理、几十 KB 正文量级，够用；但不许在请求里做语法高亮、图片处理之类。
4. **500 MB 单库**对纯文字论坛极宽（1000 字/贴 ≈ 3 KB，理论上是十万楼量级），真正会先到的是**行读数**，所以索引不是优化项而是必需项。

## 目录

```
functions/        Pages Functions（文件即路由）；只有动态页
  probe.ts        M-B0 地基探针：POST 写一条 pending，GET 读回来。M-B2 有真实发帖端点后删掉
migrations/       D1 的 SQL，按序号应用
  0001_init.sql   boards / posts / replies / reports / mod_log / settings + 索引
src/
  render.ts       esc() + HTML 页壳 + Response 工厂
  security.ts     sha256、按天滚动的 IP 哈希、AUTH_SALT 缺失即拒绝写入
  env.ts          Env / 行类型
public/
  assets/bbs.css  黑白终端样式（作品集的同款 token）
  fonts/          VT323 / JetBrains Mono / Fusion Pixel 12px（中文像素回退）+ OFL 许可证
  _headers        CSP 与静态资源缓存策略
wrangler.json     只为本地 dev 存在；线上绑定在 Cloudflare 后台配
```

## 本地跑起来

```bash
npm install
npm run dev                          # http://127.0.0.1:8787，绑定来自 wrangler.json
npm run db:apply:local               # 应用 migrations/0001_init.sql 到本地 D1
```

`--local` 的 D1 落在 `.wrangler/state`，第一次执行建库、不需要 `wrangler d1 create`（上面这条是实测跑通的顺序）。
发帖要验中文就用 node 发请求，不要用 curl：

```bash
node -e "fetch('http://127.0.0.1:8787/probe',{method:'POST',body:new URLSearchParams({title:'地基探针 中文',body:'正文',author_name:'雪琪'})}).then(async r=>console.log(r.status,(await r.text()).match(/#\d+/)[0]))"
```

## M-B0 实测记录（2026-12-03，本地）

工具链版本：`wrangler 4.170.0` / `workerd 1.20261129.1` / `typescript 5.9.3`（`npm ls` 的真实输出）。
npm 拦下了 `esbuild` 与 `workerd` 的 postinstall（allow-scripts 提示），但 `wrangler pages dev` 照常起来了，没有受影响。

- **schema**：`migrations/0001_init.sql` 一次应用建成 6 张表 + 7 个索引，`sqlite_master` 回读确认。
- **写入→读回**：`POST /probe` 连发 3 条各返 201 且楼号递增（`#4 / #5 / #6`），`GET /probe` 按 id 倒序读回，中文标题逐字符一致（`"第三个 神雷 化为"` 等）。库里最终 6 行：`#1 #2` 来自 curl、`#3–#6` 来自 node。
- **转义**：`<script>alert(1)</script> & "引号"` 落库后在页面上变成 `&lt;script&gt;… &amp; &quot;…`，原文没有泄漏成可执行标签。
- **curl 的坑（不是应用的坑）**：Git Bash 里 `curl --data-urlencode '中文'` 发出去的是 **cp936 字节**，percent 解码后成了 `ػ̽`——`#2` 那行就是故意留着的反例。同样内容用 node 的 `URLSearchParams`（真 UTF-8）发就完好。**验中文一律用 node，别用 curl。**
- **执行计划**：限流用的窗口计数走 `SEARCH posts USING COVERING INDEX posts_ip_window (ip_hash=? AND created_at>?)`；板块列表走 `posts_board_list`，`EXPLAIN QUERY PLAN` 里**没有 TEMP B-TABLE**，说明 `ORDER BY created_at DESC` 由索引直接满足。这是行读数不被浪费的关键证据。
- **路由与响应头**：`/assets/bbs.css` → 200 `max-age=300`、`/fonts/vt323-latin.woff2` → 200 `max-age=31536000, immutable`，两者都吃到 `_headers` 的 CSP；`GET /probe` → 200 `text/html` + `max-age=0, must-revalidate`；`/nope` → 404（还没有自定义 404 页，M-B1 补）。
- **修掉的两处**：① Pages Functions **按方法注册**，只写 `onRequestGet` 时 `HEAD /probe` 实测 404，已补 `onRequestHead`；② `_headers` 的 `/assets/*` 与 `/*` 都写了 `nosniff`，响应里出现 `nosniff, nosniff`，已去掉重复。
- **外键**：`PRAGMA foreign_keys;` 在**本地** D1 返回 `1`。这是 miniflare/wrangler 的 SQLite，**不代表线上 D1 的行为**，M-B4 上线后要复核一次；所以 schema 里不写 `REFERENCES`，引用完整性一律由端点保证。
- **一次进程教训**：端口 8787 上同时有两个 `workerd` 监听时，请求会挂到超时（`http=000`）而不是报错。起 dev 前先确认 `netstat -ano | grep 8787.*LISTENING` 只有一行。

## 里程碑

| 步 | 内容 | 状态 |
| --- | --- | --- |
| M-B0 | 脚手架、本地 Functions + D1 跑通写入→读回、官方额度核实 | 完成（本地，未推） |
| M-B1 | 只读论坛：三层页面 SSR、把 `/log` 文章灌进 D1、RSS/sitemap/404 | 未开始 |
| M-B2 | 写入与防刷：发帖/回帖、Turnstile、蜜罐、限流、楼主 cookie | 未开始 |
| M-B3 | 审核台 `/admin`：待审队列、通过/驳回/删除、敏感词、mod_log、举报 | 未开始 |
| M-B4 | 上线：Pages 项目 + 自定义域 + 密钥与 D1 绑定；作品集 301 与静态 `/log` 退役 | 未开始 |

每步本地提交，推送和部署单独确认。

## 安全基线（写代码时对照的清单）

- SQL 全部 `prepare().bind()`，没有字符串拼接。
- 进 HTML 的一律过 `esc()`；Markdown 渲染沿用作品集里那个「`html` token 直接转义」的覆盖，用户写的原始 HTML 只会变成可见文字。
- 链接最多 2 条，`rel="nofollow ugc noopener"`；不许图片、不许 iframe（CSP 也拦着）。
- CSP `default-src 'none'`，只放开 challenges.cloudflare.com 的脚本与框架；`form-action 'self'`。
- 写入端点校验同源 `Origin`/`Sec-Fetch-Site`，Turnstile 缺失即 400，不降级放行。
- 不存原始 IP、不存明文楼主凭据，两者都是加盐 sha256，IP 哈希按天滚动。
- `AUTH_SALT` 没配就拒绝写入，而不是退化成固定盐。

## 已知代价 / 没定的事

- `fusion-pixel-12px-mono-zh_hans.woff2` 是 **689 KB**（实测文件大小）。VT323 和 JetBrains Mono 都没有中文字形，中文只能靠它；子集化（按常用字裁）值得做，但会牺牲生僻字，先按原样上线。
- 先审后放的直接后果是「你没看到 = 论坛是空的」。是否给自己的昵称开自动过审，M-B3 里作为开关实现，默认全审。
- 挂在你个人域名下的公开可写站，页脚免责声明 + 举报入口是必需项，不是装饰。
