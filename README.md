# personal-bbs — bbs.luxueqi.cc.cd

黑白终端风的论坛。Cloudflare **Pages Functions + D1**，页面**服务端渲染**，读帖不需要 JavaScript。
和作品集 `personal-site`（www.luxueqi.cc.cd）是两个独立仓库、两个独立 Pages 项目：作品集保持「零后端、零外部请求」，写数据的复杂度全部关在这个子域里。

## 规则怎么定的

- **三层结构**：板块 → 帖子 → 回复。板块进 URL（`/b/<board>`），帖子按楼号（`/post/<123>`）。
- **署名默认可空**。留空就显示「匿名」（A岛那个路子）：昵称从来不是身份，只是签名档；能证明「这条是我发的」的只有发帖时服务端下发的那枚签名 cookie，用途限于删自己的贴。既然署名不承担防刷，就没必要强制它。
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
| Pages Functions | 按 Workers 计费；**100,000 请求/天**，**每次调用 10 ms CPU**；**静态资源请求免费且不限量** | workers/platform/pricing（2026-12-03） |
| D1 行读写 | 5,000,000 行读/天，100,000 行写/天 | 同上 |
| D1 容量 | **单库 500 MB**，账号总 5 GB，最多 10 个库 | d1/platform/limits（2026-11-30） |
| D1 单次调用查询数 | **50 次**（`db.batch()` 记作 1 次） | 同上 |
| D1 其他 | 行/字符串 ≤2 MB，SQL ≤100 KB，绑定参数 ≤100，查询超时 30 s，Time Travel 7 天 | 同上 |
| Turnstile | 服务端 `POST https://challenges.cloudflare.com/turnstile/v0/siteverify`，`secret` + `response` 必填；token ≤2048 字符、有效期 300 秒、设计为单次使用 | turnstile/get-started/server-side-validation（2026-12-01） |

由这几条直接推出的硬约束：

1. **CSS / 字体 / 图片必须放静态资源**，不能走 Functions 吐出去——静态免费且不限量，动态每次算请求。Pages 的路由顺序是「静态文件命中优先，未命中才进 Functions」，M-B0/M-B1 已实测确认。反过来也成立：**`_headers` 只作用于静态资源**，函数页的安全头得在 `src/render.ts` 里自己带。
2. **每次请求的 D1 查询次数要数得过来**：列表页 = 1 次（`batch()` 打包），帖子页 = 1 次。写路径用 `batch()` 把「插入 + 更新计数 + 记 mod_log」压成 1 次查询额度。
3. **10 ms CPU 意味着请求期不做重活**。Markdown 渲染是纯字符串处理、几十 KB 正文量级，够用；但不许在请求里做语法高亮、图片处理之类。
4. **500 MB 单库**对纯文字论坛极宽（1000 字/贴 ≈ 3 KB，理论上是十万楼量级），真正会先到的是**行读数**，所以索引不是优化项而是必需项。

## 目录

```
functions/        Pages Functions（文件即路由）；只有动态页
  _middleware.ts  HEAD → GET 再剥响应体（路由匹配早于中间件，见下面的实测）
  index.ts        主板：板块 + 最新动态
  b/[board].ts    板块列表 + ?p= 翻页
  post/[id].ts    帖子详情（按楼号）
  log/[slug].ts   从作品集搬来的长文，保住 /log/<slug> 原地址
  rss.xml.ts      最近 20 帖
  sitemap.xml.ts  板块 + 已审帖
migrations/       D1 的 SQL，按序号应用
  0001_init.sql   boards / posts / replies / reports / mod_log / settings + 7 个索引
  0002_boards.sql 茶馆 / 技术 / 日志 三个板块
src/
  render.ts       esc() + HTML 页壳 + Response 工厂 + 安全头
  pages.ts        主板 / 板块 / 帖子三种页的 HTML
  queries.ts      数据层：每个前台页一次 batch()，一律只取 approved
  markdown.ts     marked 的一次性实例：HTML 转义、图片不渲染、链接最多 2 条
  feeds.ts        RSS 2.0 与 sitemap
  security.ts     sha256、按天滚动的 IP 哈希、AUTH_SALT 缺失即拒绝写入
  env.ts          Env / Ctx / 行类型
scripts/
  import-logs.mjs        读作品集 content/posts/*.md 生成 0003_import_logs.sql
  fixtures-readonly.sql  本地验收用的演示数据（不要往远端库上跑）
  fixtures-injection.sql 注入探针数据：控制字符、实体、协议、引号、CRLF、怪 slug
  check-readonly.mjs     只读页的路线断言
  check-injection.mjs    三条输出路径（HTML / XML / 响应头）的注入断言
public/
  assets/bbs.css  黑白终端样式（作品集的同款 token）
  fonts/          VT323 / JetBrains Mono / Fusion Pixel 12px（中文像素回退）+ OFL 许可证
  404.html        静态 404
  _headers        静态资源的 CSP 与缓存策略（Functions 的响应吃不到，见实测）
wrangler.json     只为本地 dev 存在；线上绑定在 Cloudflare 后台配
```

## 本地跑起来

```bash
npm install
npm run db:reset:local               # 清 .wrangler/state、建表、灌三个板块
npm run db:fixture:local             # 演示数据（含 XSS / 图片 / javascript: 探针），只给本地
npm run dev                          # http://127.0.0.1:8787，绑定来自 wrangler.json
npm run check:local                  # 只读页断言，需要 dev 已在跑
npm run db:fixture:injection         # 追加注入探针
npm run check:injection              # HTML / XML / 响应头三条输出路径的注入断言
```

`--local` 的 D1 落在 `.wrangler/state`，第一次执行建库、不需要 `wrangler d1 create`（上面这条是实测跑通的顺序）。
`db:reset:local` 里用了 `rm -rf`，得在 Git Bash 这类 POSIX shell 下跑；cmd 里改成手动删 `.wrangler` 再依次执行那三条。
起 dev 前确认端口只有一个监听：`netstat -ano | grep 8787.*LISTENING`，两个 workerd 同时绑会把请求挂成超时而不是报错。

M-B2 之后要手工发一条帖验中文，用 node 不要用 curl（原因见 M-B0 记录）：

```bash
node -e "fetch('http://127.0.0.1:8787/<M-B2 的发帖端点>',{method:'POST',body:new URLSearchParams({title:'地基探针 中文',body:'正文',author_name:'雪琪'})}).then(async r=>console.log(r.status,(await r.text()).match(/#\d+/)[0]))"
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
- **修掉的两处**：① Pages Functions **按方法注册**，只写 `onRequestGet` 时 `HEAD /probe` 实测 404，当时补了 `onRequestHead`（M-B1 里这条结论被推翻，见下面的 HEAD 实测）；② `_headers` 的 `/assets/*` 与 `/*` 都写了 `nosniff`，响应里出现 `nosniff, nosniff`，已去掉重复。
- **外键**：`PRAGMA foreign_keys;` 在**本地** D1 返回 `1`。这是 miniflare/wrangler 的 SQLite，**不代表线上 D1 的行为**，M-B4 上线后要复核一次；所以 schema 里不写 `REFERENCES`，引用完整性一律由端点保证。
- **一次进程教训**：端口 8787 上同时有两个 `workerd` 监听时，请求会挂到超时（`http=000`）而不是报错。起 dev 前先确认 `netstat -ano | grep 8787.*LISTENING` 只有一行。

## M-B1 实测记录（2026-12-04，本地）

- **断言**：`npm run check:local` → **77 通过 / 0 失败**。覆盖主板、三个板块、`/post/1–4`、`/log/log-format`、RSS、sitemap、静态 404、六条路由的 HEAD、只读页的 405、响应头、以及「无 JS 也能读」。
- **跑出来的三条真实缺陷**：
  1. **`_headers` 只管静态资源**。函数页的 `content-security-policy` 是空的——`nosniff` 之所以在，是因为 `render.ts` 手写过这一条。→ 整套安全头搬进 `src/render.ts` 的 `SECURITY_HEADERS`，`html()` / `xml()` 都带；`_headers` 继续管静态。修后函数页、feed、405 都有 CSP，静态 CSS 与静态 404 各自吃到 `_headers` 的那份。
  2. **HEAD 全线 404**。中间件里 `next(new Request(url, {method:'GET'}))` 救不回来：路由匹配发生在中间件**之前**、按原始方法挑处理器，只导出 `onRequestGet` 的页面根本没有 HEAD 处理器。用一个临时 `onRequest` 探针确认——通用 `onRequest` + 这段中间件 → `HEAD` 200、`x-seen-method: GET`、响应体为空。→ 六个页面路由改用通用 `onRequest`，非 GET 一律 405 + `Allow: GET, HEAD`。M-B0 那条「已补 `onRequestHead`」的结论作废。
  3. **`posts.slug` 的 UNIQUE 撞车**：论坛帖写 `''` 时第二条就 `UNIQUE constraint failed: posts.slug`，必须是 NULL。已写进 `0001_init.sql` 的列注释，M-B2 的插入路径照此。
- **待审不可见**：`/post/4`（pending）→ 404，主板、板块页、RSS、sitemap 都不出现它；帖子 2 里那条 pending 回复同样不出现。
- **转义与链接**：`<script>alert(1)</script>`、`<img src=x onerror=alert(1)>`、`![图](…)` 全部变成可见文字；`javascript:` 链接没有生成 href；唯一的 https 链接带 `rel="nofollow ugc noopener"`。
- **canonical 形状**：带 slug 的帖子 `/post/1` 的 canonical 指向 `/log/log-format`，论坛帖用 `/post/<id>`；sitemap 里两者与之一致。
- **SQL 字面量不解释 `\n`**：`'一行\n两行'` 会把反斜杠 n 真存进库。演示数据要多行，就得在引号里直接换行。
- **`/log` 迁移现状**：`node scripts/import-logs.mjs` 的真实输出是「扫描 1 个文件 → 导入 0 篇 → 跳过 `2026-12-03-log-format.md`：status=draft」。**作品集现在没有已发布文章可搬**，所以 `0003_import_logs.sql` 不提交；M-B4 前那篇若还是 draft，`/log/*` 的 301 只能先指向板块页。
- **实拍**：无头 Edge 158.0.4370.45 + CDP，`document.fonts.status = loaded`，1280×900 与 390×844 两档共 6 张，落在 `docs/assets/m-b1-*.png`。390 档没有横向溢出，代码块自己横滚。

## 注入面实测（2026-12-04，本地）

`npm run check:injection` → **41 通过 / 0 失败**（连同 `check:local` 的 77 条，共 118 条）。探针在 `scripts/fixtures-injection.sql`，全部故意 approved——它们要出现在输出上才有意义。

- **顶得住的**：`<script>`、`<img onerror>`、`<?php` 一律变成可见文字；`"><script>` 顶不出属性；`]]>` 被 `esc()` 拆成 `]]&gt;`。协议白名单挡住了 `javascript:`、`data:text/html;base64,…`，也挡住 **HTML 实体写法** `&#106;avascript:` 与 `&#0000106;avascript:`——marked 解完实体仍过不了 `^https?://`。回帖里 4 条链接只留前 2 条，第 3、4 条降级成文字。
- **响应头**：标题塞 `CR LF` 和 `Set-Cookie:` 之后，头值里没有 CR/LF、没有多出的 Set-Cookie、每条响应仍是 10 个头。怪 slug `../weird]]>&` 在路由正则处就 404，进 sitemap 时被 `encodeURIComponent` 成 `%2Fweird%5D%5D%3E%26`。
- **一条真缺陷**：C0 控制字符能一路走进 RSS。`esc()` 原来只管 `& < > " '`，`char(1)` 原样输出，`System.Xml` 报「无效字符」——**一条帖子就能让整份订阅废掉**。修法是在唯一出口 `esc()` 里删 C0（留 `\t\n\r`）；Markdown 侧因为 marked 自己只处理 `& < >`，所以在进解析器之前 `stripC0(src)`。修后 RSS 与 sitemap 严格解析都过。M-B2 的写入口还要再挡一层（标题里的换行与空白折叠），出口清理只是给老数据兜底。
- **一条假警报，值得记**：先前用 `[xml](Get-Content -Raw $f)` 校验，UTF-8 文件被 Windows PowerShell 5.1 按 cp936 读，中文字节吞掉后面的 `<`，报「开始标记 title 与结束标记 item 不匹配」。改用 `XmlDocument.Load()`（按 XML 声明里的 encoding 自己解码）就干净了。**和 curl 那个坑同源：这台机器上凡是过 shell 文本通道的中文都不可信，要么让 node 直接读写文件，要么显式指定解码。**

## 里程碑

| 步 | 内容 | 状态 |
| --- | --- | --- |
| M-B0 | 脚手架、本地 Functions + D1 跑通写入→读回、官方额度核实 | 完成（本地，未推） |
| M-B1 | 只读论坛：三层页面 SSR、把 `/log` 文章灌进 D1、RSS/sitemap/404 | 完成（本地，未推）。`/log` 灌数据这步没东西可搬，见上面的实测 |
| M-B1+ | 注入面扫描：HTML / XML / 响应头三条输出路径 | 完成（本地，未推）。41 条断言，修掉 C0 进 RSS 这一条 |
| M-B2 | 写入与防刷：发帖/回帖（昵称可留空即「匿名」）、Turnstile、蜜罐、三维度滑动窗口、`pending` 每日上限、楼主 cookie | 未开始 |
| M-B3 | 审核台 `/admin`：待审队列、通过/驳回/删除、敏感词、mod_log、举报 | 未开始 |
| M-B4 | 上线：Pages 项目 + 自定义域 + 密钥与 D1 绑定；作品集 301 与静态 `/log` 退役 | 未开始 |

每步本地提交，推送和部署单独确认。

## 安全基线（写代码时对照的清单）

- SQL 全部 `prepare().bind()`，没有字符串拼接。
- 进 HTML / XML 的一律过 `esc()`，它是唯一出口：既转义 `& < > " '`，也删掉 C0 控制字符（`char(1)` 进 RSS 会让整份订阅解析失败，实测过）。Markdown 渲染沿用作品集里那个「`html` token 直接转义」的覆盖，用户写的原始 HTML 只会变成可见文字。
- **校验只在服务端**。前端任何检查都能被 `curl` 绕过，只能算体验，不算边界；页面本来零 JS，也没有 `innerHTML` 这类注入落点。
- 链接最多 2 条，`rel="nofollow ugc noopener"`；只放 `^https?://`（HTML 实体写法在 marked 解完实体后照样被挡）；不许图片、不许 iframe（CSP 也拦着）。
- CSP `default-src 'none'`，只放开 challenges.cloudflare.com 的脚本与框架；`form-action 'self'`。静态侧写在 `_headers`，函数侧写在 `src/render.ts`，两份保持一致（`_headers` 管不到 Functions）。
- 写入端点校验同源 `Origin`/`Sec-Fetch-Site`，Turnstile 缺失即 400，不降级放行。
- 不存原始 IP、不存明文楼主凭据，两者都是加盐 sha256，IP 哈希按天滚动。
- `AUTH_SALT` 没配就拒绝写入，而不是退化成固定盐。
- **不做浏览器指纹**。它要发帖页跑采集脚本（放弃零 JS），是「标识」而不是「锁定」（脚本农场随机化即废，抗指纹浏览器让正常访客彼此雷同），而且设备标识放在自己域名下的公开站上还得额外写隐私说明。防重复冲击靠 Turnstile + 按 IP 哈希 / 昵称 / 服务端签名 cookie 三个维度的滑动窗口，外加 `pending` 每 IP 每日上限——因为先审后放决定了冲击波灌不满站点、只会灌满待审队列和 D1 的 10 万行写/天。
- UA、`sec-ch-ua`、`Accept-Language` 这类**服务端本来就看得到的头**可以哈希成一个软权重，只用来调低限流阈值，不用于识别身份；不为此加一行 JS。

## 已知代价 / 没定的事

- `fusion-pixel-12px-mono-zh_hans.woff2` 是 **689 KB**（实测文件大小）。VT323 和 JetBrains Mono 都没有中文字形，中文只能靠它；子集化（按常用字裁）值得做，但会牺牲生僻字，先按原样上线。
- 先审后放的直接后果是「你没看到 = 论坛是空的」。是否给自己的昵称开自动过审，M-B3 里作为开关实现，默认全审。
- 挂在你个人域名下的公开可写站，页脚免责声明 + 举报入口是必需项，不是装饰。
