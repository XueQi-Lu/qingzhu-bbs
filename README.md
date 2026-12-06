# 小竹峰 BBS（personal-bbs）— bbs.304307.xyz

黑白终端风的论坛。Cloudflare **Pages Functions + D1**，页面**服务端渲染**，读帖不需要 JavaScript。
和作品集 `personal-site`（www.304307.xyz）是两个独立仓库、两个独立 Pages 项目：作品集保持「零后端、零外部请求」，写数据的复杂度全部关在这个子域里。

> **生产状态（2026-12-04 只读对账）**：代码基线 `main` `7282cb7`（本次文档提交前）；Cloudflare Pages production `1994c83e`（source 同 `7282cb7`，Active/canonical）；线上资源 `bbs.20261204-b4.14.css`、`compose.20261204-b4.14.js`、favicon `b4.14`；生产 D1 `d1_migrations` 10 条（`0001–0010`，`No migrations to apply!`）；现有 1 帖 1 回复；`/admin` 401。证据见 [B4.15 生产对账](docs/reports/B4.15-production-reconciliation.md)。M-B4 为部分完成：BBS 已上线，作品集 `/log` 301 未完成（`www.304307.xyz/log/log-format` 当前 404）。
>
> **B5 分支状态（2026-12-05）**：B5.1–B5.9 已推送至 `b5-admin-identity`，PR #1 目标 `main`；**PR 未合并**。Cloudflare Pages PR 预览已部署成功，**Production Pages 未部署新版本**。新增 `0011`/`0012` 只在本地 D1 应用，生产仍是 10 条（`0001–0010`），两条生产迁移仍待应用。线上代码与资源仍以上方 B4.16 状态为准。

## 规则怎么定的

- **三层结构**：板块 → 帖子 → 回复。板块进 URL（`/b/<board>`），帖子按楼号（`/post/<123>`）。上一贴/下一贴只在本板块内，不跨区。
- **分区**：每块板块有「最热 / 最新」两种排序（`?sort=hot|new`，默认最新）；置顶在两种排序里都排最前，精华只做标记。板块是静竹轩（ID `tea`）、武艺（ID `tech`）、心法、望月台（ID `log`）、藏经阁（ID `case`，只读）；ID 与 URL 不随显示名变。顶部导航只留「← 回草阁」。
- **公告**：每块板块一段纯文本公告，显示在板块页顶部；管理员在 `/admin` 编辑，留空即撤下。
- **置顶/精华**：帖子有 `pinned` / `featured` 两个标记；管理员在审核台切换，公开列表和帖子页显示 ▲ / ★ 徽标。
- **全匿名，系统分配别名**。没有昵称输入：显示名由发帖时服务端下发的那枚签名 cookie（`bbs_vid`）决定，系统从中分配一个武侠风别名（如「横笛行者」「空山刀客」），同一浏览器稳定、换 cookie 就换人。别名只是签名档，不是身份；能证明「这条是我发的」的仍只有那枚 cookie，用途限于删自己的贴。
- **先审后放，干净内容自动发布**：图片、链接与词表命中一律 `pending`；无图、无链接、零命中的干净主题与纯文本/颜文字回复直接 `approved`。前台查询只取 `approved`。
- **图片**：每条帖子/回复 1 张，JPEG/PNG/WebP/GIF，单张 ≤2 MB；服务端 magic 嗅探、JPEG/PNG 剥 EXIF/GPS、R2 存字节、D1 存附件；未过审的图公开侧一律 404。
- **发帖工具栏**：8 个 Markdown 命令（含内容折叠 `:::fold`）+ 16 个颜文字，常显在正文上方；由本站静态 `compose.js` 在光标处插入；这是页面唯一的自有 JS，读帖仍然不需要 JS。内容折叠渲染成原生 `<details>`，不额外交互脚本。
- **审核走三桶字库**：`deny`（色情/暴恐/涉枪涉爆）、`priority`（政治/反动/民生/贪腐/疫情/广告/其他）、`allow`（我们自己的减除表）。**命中只排队、不等于判完**，政治类一律不因词表判负；词库细节见下面的「审核词库从哪来」。
- **防刷**：Turnstile 服务端校验 + 蜜罐字段 + 表单时间戳（太新/太旧都拒）+ IP 哈希 / 签名 cookie 两维度滑动窗口 + `pending` 每 IP 每日上限。窗口不设计数器表，一律从 posts/replies 的行现算。
- **举报入口**：帖子与回复旁各有一个「举报」，只报已过审的内容；同来源同目标当天只收一次，每来源每日 10 条上限。举报不进前台，只进 `/admin` 的待处理列表。
- **作者删自己的帖**：凭发帖时服务端下发的那枚签名 cookie（`bbs_vid`），能收回自己的 pending/approved 帖子或回复；删回复会把楼上的计数重算。换设备或清 cookie 就删不了——没有做每帖删除密码。
- **页脚免责**：公开页脚居中写明「个人站点、访客内容不代表站长、发现违规点举报、核实后删除」；审核台不显示这句。
- `/log` 从作品集搬进来，现在叫望月台；作品集那边留 301。

## 选型理由

| 选择 | 为什么 |
| --- | --- |
| Pages Functions 而不是 Workers + Static Assets | Pages 已在用、接 GitHub 后 push 即发布，免费额度按 Workers 计，静态资源不占额度 |
| 服务端渲染 HTML，页面零自有 JS（例外：发帖工具栏 `/assets/compose.js`；Turnstile 是外部校验脚本） | 论坛的内容形态就是「一屏屏文字」；SSR 让无 JS 读者、爬虫、`curl` 都能看到完整页面，也省掉一套前端状态。零**自有** JS 的唯一例外是那张发帖工具栏：静态、同源、不联网，只对 textarea 做插入；读帖仍然不需要 JS。表单里那段 `challenges.cloudflare.com/turnstile/v0/api.js` 是外部校验脚本 |
| D1 而不是 KV / DO | 列表页需要按 (板块, 状态, 时间) 翻页与计数，这是 SQL 的活；KV 做不到，DO 要自己管一致性 |
| R2 而不是 D1 / Pages 静态 | 用户图片是二进制、可达 2 MB；D1 行上限 2 MB 且按行计费。R2 免费 10 GB、出站免费。图片要按 `posts/replies.status` 做门禁，所以走 Functions 读，而不是公开静态目录 |
| 正文只存 Markdown，渲染在请求期 | 少一份冗余数据、改渲染器不用回填；代价是每次读要多花一点 CPU，见下面的额度约束 |
| 独立仓库、样式复制而不是抽公共包 | 只有两个消费方，一份 CSS 的重复比一层构建期依赖便宜 |

## 免费额度里会真的影响设计的几条

抓取日期 2026-12-03（R2 行 2026-12-04），来源是 Cloudflare 官方文档（页面 `dateModified` 一并记下）：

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
| R2 | **10 GB-month 存储 / 1,000,000 Class A 写 / 10,000,000 Class B 读 / 月**；出站免费；`DeleteObject` 免费 | r2/pricing（dateModified 2026-10-30） |

由这几条直接推出的硬约束：

1. **站点自己的 CSS / 字体 / 图片必须放静态资源**，不能走 Functions 吐出去——静态免费且不限量，动态每次算请求。Pages 的路由顺序是「静态文件命中优先，未命中才进 Functions」，M-B0/M-B1 已实测确认。反过来也成立：**`_headers` 只作用于静态资源**，函数页的安全头得在 `src/render.ts` 里自己带。**用户上传的图片是内容，不是站点资源**：它走 R2 + `/img` 门禁，每张图一次 Functions 请求 + 一次 R2 Class B，不在这条静态不限量里。
2. **每次请求的 D1 查询次数要数得过来**：列表页 = 1 次（`batch()` 打包），帖子页 = 1 次。写路径用 `batch()` 把「插入 + 附件 + 自动放行结算 + mod_log」压成 1 次查询额度。
3. **10 ms CPU 意味着请求期不做重活**。Markdown 渲染是纯字符串处理、几十 KB 正文量级，够用；图片只做一遍线性剥元数据（2 MB 本机实测 0.9–1.8 ms，见 M-B3.6），不做缩放/转码/语法高亮。multipart 解析与线上 workerd 的 CPU 没有单独计，Free 档上线后要复核。
4. **500 MB 单库**对纯文字论坛极宽（1000 字/贴 ≈ 3 KB，理论上是十万楼量级），真正会先到的是**行读数**，所以索引不是优化项而是必需项。2 MB × 5000 张图 ≈ R2 免费 10 GB 的上限；D1 只存附件元数据。

## 目录

```
functions/        Pages Functions（文件即路由）；只有动态页
  _middleware.ts  HEAD → GET 再剥响应体（路由匹配早于中间件，见下面的实测）
  index.ts        主板：板块 + 最新动态
  b/[board].ts    板块列表 + ?p= 翻页
  post/[id].ts    帖子详情（按楼号）
  log/[slug].ts   从作品集搬来的长文，保住 /log/<slug> 原地址
  submit.ts       唯一的写入口：发帖与回帖都走它（intent 区分），接受 urlencoded / multipart（带图）
  report.ts       举报页：GET 看表单、POST 落库；只认 urlencoded
  delete.ts       作者删自己的帖：只认 POST，身份是签名访客 cookie
  img/[id].ts     公开图片：只在目标 approved 时吐字节，no-store 不缓存
  admin/index.ts  审核台首页（待审队列 + 待处理举报 + 动作处理），只导出通用 onRequest：GET 看、POST 下动作
  admin/image/[id].ts  审核台看图：只认 /admin 会话，no-store
  admin/login.ts  口令页与登录 POST（限流、发会话都在这）
  admin/logout.ts 只认同源 POST，动作就是把会话 cookie 置空
  rss.xml.ts      最近 20 帖
  sitemap.xml.ts  板块 + 已审帖
migrations/       D1 的 SQL，按序号应用
  0001_init.sql   boards / posts / replies / reports / mod_log / settings + 12 个索引
  0002_boards.sql 初始板块（0007 统一改显示名并加心法/藏经阁）
  0003_flags.sql  posts/replies 的 flags + flag_level、mod_log.ip_hash、两条待审队列索引
  0004_reports.sql  reports 补 detail / ip_hash + 去重与每日上限索引
  0005_attachments.sql  attachments（target_type/target_id/r2_key/mime/bytes）+ 每目标唯一索引
  0006_board_notice_flags.sql  boards.notice / posts.featured + 热榜/最新索引
  0007_boards_rebrand.sql  显示名改静竹轩/武艺/望月台、新增心法与藏经阁、日志 ord 顺延
  0008_auto_topic_notice.sql  干净主题自动放行后的板块公告文案
  0009_short_board_notices.sql  板块定位与公告重写，政策移入入站须知
  0010_thread_features.sql  浏览量 / 编辑标记 / 回复层级
src/
  render.ts       esc() + HTML 页壳（含页脚免责）+ Response 工厂 + 安全头（含 303/400/403/405/413/415/503）+ adminHtml() 的 no-store
  pages.ts        主板 / 板块 / 帖子三种页的 HTML + 写入表单、错误码文案、举报/删帖入口、工具栏/颜文字/内容折叠命令
  write.ts        写入管线：门禁 → 体量 → 蜜罐 → 时间戳 → Turnstile → 清洗 → 两维度窗口 → 扫词 → 图片 → 落库/自动放行
  alias.ts        武侠别名：由签名访客 id 确定性派生，同一浏览器稳定
  media.ts        图片：magic 嗅探、2 MB 限制、JPEG/PNG 元数据剥离、R2 put
  reports.ts      举报：目标读取、理由枚举、去重与每日上限、落库
  deletion.ts     删帖：验签名 cookie、软删、回复结算、mod_log
  forms.ts        只收 urlencoded 的小工具（举报 / 删帖共用）
  lexicon.ts      匹配器：NFKC+小写规范化、trie 子串、`~` 词边界、SCAN_LIMIT=8000、TERMS_CAP=12
  lexicon-data.ts 编译进 bundle 的词表（deny 1119 / priority 2517 + 上游 commit 元信息），由生成脚本产出
  moderation.ts   审核台数据层：待审队列（含附件）、待处理举报、统计、动作（状态迁移 + 楼上结算 + mod_log）、登录失败窗口、公告/置顶/精华
  admin.ts        审核台本身：会话签发与校验、限流、队列与举报卡片渲染（含待审图）、公告编辑、已过审帖置顶/精华、命中高亮
  queries.ts      数据层：每个前台页一次 batch()，一律只取 approved；帖子/回复 LEFT JOIN 附件、板块 notice、最热/最新排序
  markdown.ts     marked 的一次性实例：HTML 转义、图片不渲染、链接最多 2 条、`:::fold` → 原生 details
  feeds.ts        RSS 2.0 与 sitemap
  security.ts     sha256、按天滚动的 IP 哈希、HMAC 签名、constantTimeEqual、AUTH_SALT 缺失即拒绝写入
  env.ts          Env / Ctx / 行类型（BBS_DB / BBS_MEDIA）
scripts/
  import-logs.mjs           读作品集 content/posts/*.md 生成 migrations-local/0004_import_logs.sql（不是 Wrangler 迁移）
  import-lexicon.mjs        钉死上游 commit，把敏感词表裁成 lexicon/ 的三桶字表；--check 查产物漂移
  fixtures-readonly.sql     本地验收用的演示数据（不要往远端库上跑）
  fixtures-injection.sql    注入探针数据：控制字符、实体、协议、引号、CRLF、怪 slug
  fixtures-write.sql        只读板块 + 一条归档帖，用来证明回帖锁看的是板块而不是表单字段
  check-readonly.mjs        只读页的路线断言
  check-injection.mjs       三条输出路径（HTML / XML / 响应头）的注入断言
  check-write.mjs           写入与限流断言（含回帖自动放行、链接/图片仍待审、全匿名别名）
  check-write-negative.mjs  两台负例实例：always-fail 密钥判负 / 密钥没配时入口关闭
  check-lexicon.mjs         匹配器断言（直接 import src/lexicon.ts）+ 扫描 CPU 实测
  check-admin.mjs           审核台断言：未登录不泄漏、口令、会话、限流、队列排序高亮、三动作、退出
  check-reports.mjs         举报 / 作者删帖 / 页脚免责：125 条断言（页面真表单、去重上限、归属、结算）
  check-media.mjs           图片 / EXIF 剥离 / 图路由 / 工具栏 / 内容折叠 / 回帖自动放行：76 条断言
public/
  assets/bbs.css  黑白终端样式（作品集的同款 token）+ 审核台队列卡片 + 举报/删帖 + 工具栏/图片
  assets/compose.js 发帖工具栏：本站唯一自有 JS，静态、不联网、只做 setRangeText
  fonts/          VT323 / JetBrains Mono / Fusion Pixel 12px（中文像素回退）+ OFL 许可证
  404.html        静态 404
  _headers        静态资源的 CSP 与缓存策略（Functions 的响应吃不到，见实测）
lexicon/          审核词库（M-B3 用），由 import-lexicon.mjs 生成
  deny.txt        1119 条：色情 / 暴恐 / 涉枪涉爆
  priority.txt    2517 条：政治 / 反动 / 民生 / 贪腐 / 疫情 / 广告 / 其他——只排序，不判负
  allow.txt       我们自己的减除表 3 条（手写，生成时不覆盖）
  LICENSE.upstream.txt  上游 MIT 原文，随产物一起留着
wrangler.json     Pages 生产绑定：D1 正式库 bbs、R2 bbs-media；本地 dev 用 --local 在同一份配置下模拟，不碰远端
```

## 本地跑起来

```bash
npm install
cp .dev.vars.example .dev.vars       # 本地密钥只在 .dev.vars；它已被 Git 忽略
npm run db:reset:local               # 清 .wrangler/state、对本地 bbs 模拟库建 0001–0010 表
npm run db:fixture:local             # 演示数据（含 XSS / 图片 / javascript: 探针），只给本地
npm run dev                          # http://127.0.0.1:8787，D1 + R2 绑定来自 wrangler.json
npm run check:local                  # 只读页断言，需要 dev 已在跑
npm run check:security               # 环境门禁 / Cookie / IP / 同源 / 畸形输入
npm run db:fixture:injection         # 追加注入探针
npm run check:injection              # HTML / XML / 响应头三条输出路径的注入断言
npm run db:fixture:write             # 藏经阁（只读板块）的归档帖，回帖锁的负例
npm run check:write                  # 写入与限流断言，会自己播种 43 行再收口
npm run check:lexicon                # 匹配器断言 + 扫描 CPU 实测（不碰 HTTP，node 直接 import）
npm run lexicon:check                # 产物漂移检查：三份 lexicon/*.txt 与 src/lexicon-data.ts 是否还一致
npm run check:admin                  # 审核台断言，会自己播种待审行、处理完再收口
npm run check:admin-content          # 全站内容管理：筛选/分页/编辑/删除/置顶/加精
npm run check:admin-identity         # 0011 回填 / 默认匿名 / 身份开关 / 会话撤销 / 审计
npm run check:reports                # 举报 / 删帖 / 免责断言；自己播种并登录审核台
npm run check:media                  # 图片 / EXIF 剥离 / 图路由 / 工具栏 / 回帖自动放行
npm run check:thread                 # 浏览量 / 楼主 / 引用层级 / 作者编辑
```

`--local` 的 D1 和 R2 都落在 `.wrangler/state`，第一次执行建库、不需要 `wrangler d1 create`（上面这条是实测跑通的顺序）。生产上要先 `wrangler r2 bucket create bbs-media`，再在 Pages 项目里把 `BBS_MEDIA` 绑到这个桶；完整清单见 [docs/PRODUCTION-SECURITY.md](docs/PRODUCTION-SECURITY.md)。
本地敏感配置只在 `.dev.vars`（`BBS_ENV=local` + 本地盐/口令 + Turnstile 测试密钥），模板是 `.dev.vars.example`；`wrangler.json` 不再保存任何密钥。
`db:reset:local` 里用了 `rm -rf`，得在 Git Bash 这类 POSIX shell 下跑；cmd 里改成手动删 `.wrangler` 再依次执行那七条。
**一台 `--persist-to` 只能跑一台 dev**：多台共用 `.wrangler/state` 会把 workerd 跑崩（本地实测连刷 `Workers runtime crashed unexpectedly`，请求全超时），负例套件的脚本头里写了这个约束和跑法。
起 dev 前确认端口只有一个监听：`netstat -ano | grep 8787.*LISTENING`，两个 workerd 同时绑会把请求挂成超时而不是报错。8787/8788 被别的项目占过时，用 `BBS_BASE=http://127.0.0.1:8793 npm run check:local` 换端口，check 脚本都吃这个变量（本轮实测跑在 8793）。
审核台的本地口令在 `.dev.vars`（模板值 `local-only-admin-key-not-a-real-secret`），**线上必须用 Cloudflare Secrets 配强随机 `ADMIN_KEY`**（本机不代配、也不经对话）。`BBS_ENV` 缺失或不是精确的 `local`/`production`、密钥缺失/占位/本地默认值/Turnstile 测试密钥、生产密钥太短时，发帖和后台都会安全关闭，读帖不受影响；原因只写服务端日志。
三套 fixture 的 `id` 都写死了（只读 1–4、注入 5–8、写入负例 900，`check-write.mjs` 自己播种 7000+）：靠自增分区间的话，跑的先后顺序一变，两边就都错得莫名其妙——注入套件曾经因此全线 404。

手工发一条帖验中文（curl 会把中文发成 cp936，原因见 M-B0 记录）：

```bash
node -e "
const b=new URLSearchParams({intent:'post',board:'tea',title:'地基探针 中文',body:'正文',nick:'雪琪',_t:String(Math.floor(Date.now()/1000)-60),'cf-turnstile-response':'XXXX.DUMMY.TOKEN.XXXX'});
fetch('http://127.0.0.1:8787/submit',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded','CF-Connecting-IP':'203.0.113.9'},body:b.toString(),redirect:'manual'}).then(async r=>console.log(r.status,r.headers.get('location')))"
```

`.dev.vars` 里放的是官方的 **always-pass 测试密钥**（`1x…AA` / `1x…AA`），所以上面这条假 token 也能过——本地只用来验通路与落库。实测输出：`303 /b/tea?done=1` 并下发 `bbs_vid` cookie，库里落的是 `status=pending`、`nick_hash` 非空的一行，板块页搜不到它（验完已删掉这行）。

## B4.16 站长全站发帖/回复（2026-12-04，已上线）

- **站长公开身份**：登录审核台时额外发 `bbs_owner`（Path=/、HttpOnly、SameSite=Lax、8 小时；生产 Secure，HMAC 用 ADMIN_KEY）。它只授权「以 Lu Xueqi 在公开页发帖/回复」（后续已改名陆雪琪），**不授予审核台权限**；`bbs_admin` 仍然只在 `/admin` 下发送。退出或轮换 ADMIN_KEY 会让它失效。**B5.3 已改为登录默认匿名，`bbs_owner` 只在手动开启站长身份后下发；本节保留 B4.16 当时行为。**
- **公开页站长表单**：`buildWriteCtx` 验证 `bbs_owner` 后，任意开放板块/帖子出现站长版表单，固定署名、无 Turnstile、直接 approved；主题可勾置顶/精华，回复支持引用/层级。表单提交到 `/owner/submit`，访客仍走原 `/submit` + Turnstile + 匿名别名。
- **边界**：只读板块（藏经阁）仍不可发；回复目标必须 approved 且板块开放；访客的 `bbs_owner` 不存在时 `/owner/submit` 返回 401；写 `mod_log(owner_publish/owner_reply)`。
- **回归**：`check:admin` **153 / 0**（登录双 cookie、站长分区发帖/回复、置顶/精华、无 Turnstile、访客越权拒绝等 14 条）；`check:local` 104、`security` 57、`injection` 43、`write` 135、`reports` 125、`media` 79、`thread` 36；`lexicon` 61 未重跑。合计 **793**；`tsc` 干净。
- **状态**：代码已合并（`main 7282cb7`），随 Pages `1994c83e` 上线；本阶段无新增迁移。

## B5 管理员身份与完整内容管理（2026-12-05，分支）

### B5.1 身份模型

- **数据库**：`0011_admin_identity.sql` 给 `posts`/`replies` 加 `author_role`，默认 `visitor`，只允许 `visitor|owner`。
- **历史回填**：只认 `mod_log` 的 `owner_publish`/`owner_reply`；对应的帖/回复改为 `owner`，并统一到 `OWNER_NAME`/`OWNER_HASH`。同名但没有日志的内容保持 `visitor`，不按名字猜。
- **统一写入**：`src/owner-write.ts` 是后台发帖与 `/owner/submit` 的唯一 SQL 入口；站长路径写 `author_role='owner'`，后台匿名暖场写 `author_role='visitor'`，内容与日志尽量同批。`OWNER_HASH` 只是内容标记，不做登录或权限判断。
- **展示**：`src/author.ts` 依据数据库 `author_role` 输出 `陆雪琪 天琊剑主`；首页最新、板块列表、帖子楼主、回复楼层和引用都覆盖。`楼主` 徽标仍独立保留。
- **兼容**：普通访客仍走 `bbs_vid`、武侠别名和自动审核；访客插入显式写 `author_role='visitor'`，表单里的角色字段一律忽略。

### B5.2 内容管理

- **`/admin/content`**：全站已发布帖子/回复的独立管理页，不再受审核台「最近 12 条」限制；支持主题/回复、板块、身份、日期、关键词筛选和分页。
- **帖子动作**：编辑标题/正文、删除、置顶/取消、加精/取消；编辑保持 `approved`，不进入普通审核队列，编辑后重新清洗并扫描词表。
- **回复动作**：编辑/删除，查看所在帖子、作者、楼层与引用关系；删除回复重算 `reply_count`/`last_reply_at`，删除帖子会一并软删其回复，附件路由因目标不再 approved 返回 404。
- **作者保持**：管理动作只改内容/状态/标记，不改原作者的 `author_name`、`author_hash`、`author_role`。

### B5.3 公开身份与服务端会话

- **`0012_admin_sessions.sql`**：新增 `admin_sessions(session_id, created_at, expires_at, revoked_at, owner_mode, ip_hash)`；`bbs_admin`/`bbs_owner` 都只带 `session_id.exp.mac`，有效性以服务端行为准。
- **登录默认匿名**：登录只发 `bbs_admin`，不再自动发 `bbs_owner`；后台权限立即可用，公开页仍是普通匿名表单。
- **身份开关**：`/admin` 的「公开身份」区域开启/关闭站长模式；开启写 `owner_mode=1` 并下发 `bbs_owner`，关闭写 `0` 并清 cookie。`bbs_owner` 必须同时满足签名、未过期会话、`owner_mode=1`。
- **撤销**：退出、关闭身份、会话过期或 `ADMIN_KEY` 轮换后，旧 cookie 即使被复制也不能继续使用；`bbs_admin` 仍限定 `Path=/admin`，`bbs_owner` 为 `Path=/`，均 HttpOnly、SameSite，生产 Secure。
- **缓存边界**：站长或访客作者身份会改变公开页表单/编辑入口，这类页面返回 `private, no-store` + `Vary: Cookie`；匿名只读页仍保持 `must-revalidate`。

### B5.4/B5.5 审计与后台导航

- **审计**：`mod_log` 增加 `actor_name`；审核/公告/置顶/加精/编辑/删除/站长发布/登录/退出/身份开关都带操作者、目标、时间、`ip_hash` 和原因。站长内容编辑/删除记 `owner_edit`/`owner_delete`。
- **导航**：`待审核 / 内容管理 / 发帖 / 公告 / 管理日志`；`/admin/write` 同时提供站长署名与匿名暖场两种栏位，发布后留在后台；内容列表和队列按板块显示色标。`/admin/log` 只读显示最近 100 条。后台仍是 SSR、原生表单、零自有 JS、`no-store`、`noindex`。

### B5.6 删除一致性

- `/admin/content` 的回复查询同时要求 `replies.status='approved'` 与父帖 `posts.status='approved'`，删除父帖后历史回复不再出现在后台已发布列表。
- 作者 `/delete`、举报 `delete_target`、后台内容删除三条路径都会软删父帖的所属回复并清零 `reply_count`/`last_reply_at`；不物理删除历史内容。
- `deleteContentPost()` 的返回值改为反映帖子本身的更新结果，而不是第一条回复更新；无回复帖子删除也返回明确成功。
- 新增作者删除、举报删除、后台删除、无回复删除及帖子/回复附件 404 断言；`check:admin-content` 现 **82 / 0**。

### B5.7 个性化缓存隔离

- 站长/访客作者身份会改变公开页表单与编辑入口；这类页面返回 `Cache-Control: private, no-store` 和 `Vary: Cookie`，匿名只读页仍为 `public, max-age=0, must-revalidate`。

### B5.8 缓存验收补齐

- `check:admin-identity` 增加三类真实 HTTP 响应头断言：
  - 有效 `bbs_owner` 的站长页面；
  - 用实际 `/submit` 得到的有效 `bbs_vid` 请求作者页面；
  - 不带身份 cookie 的匿名页面。
- 身份专项本地 D1 结果 **65 / 0**。
- PR #1 的 Cloudflare Pages 预览环境已部署成功；这是预览环境，不是 Production。

### B5.9 待审回复一致性

- 待审回复查询要求父帖 `approved`，父帖删除/未审时回复不进入审核队列。
- 审核台删除主题时同批软删除所属 `pending`/`approved` 回复，`reply_count=0`、`last_reply_at=NULL`。
- 父帖失效的回复不能通过审核放行；审核动作只在目标真实更新时写成功日志。
- 同一 pending 主题/回复并发审核只产生一次状态转换和一条成功审计；回复计数不重复结算。
- 新增专项测试后 `check:admin` 本地 D1 为 **196 / 0**。

**测试口径**：本轮实际执行 `check:admin` **196 / 0** 和 `tsc`；B5.8 实际执行 `check:admin-identity` **65 / 0**；`check:admin-content` **82 / 0**、`check:reports` 125 / 0 等为之前本地结果，未在 B5.9 重跑。`check:injection` 43、`check:lexicon` 61 未重跑。以上均为本地 D1，不是生产实测。

**状态**：B5.1–B5.9 已推送至 `b5-admin-identity`，PR #1 目标 `main`，**PR 未合并**。Cloudflare Pages PR 预览已部署成功；**Production Pages 未部署新版本**。生产 D1 仍是 `0001–0010`，`0011`/`0012` 仍待应用。完整报告见 [B5 管理员身份与内容管理](docs/reports/B5-admin-identity.md)。

### B5.10 后台发帖与分区色标

- `/admin/write` 发布后不再跳前台，改为 `?done=owner|anonymous&id=…` 留在后台，并给出「查看帖子」链接。
- 同一个发帖表单在「署名」处选择站长 / 匿名身份：匿名以随机武侠别名直接发布，`author_role='visitor'`，写 `anonymous_publish` 审计；公开页与普通匿名帖一致。
- 待审队列、已过审列表、内容管理都显示板块色标；内容列表另加左侧色条；首页「最新动态」每行带分区徽记；站长徽记改为红底白字并收紧左右内边距。静态资源版本升到 `b5.24`。
- **回归**：`check:admin` **211 / 0**、`check:admin-identity` **66 / 0**、`check:admin-content` **83 / 0**、`check:local` **105 / 0**；`tsc` 干净。均为本地 D1，不是生产实测。

## B4.15 站长发文与发布即置顶（2026-12-04，已上线）

- **不引入访客账号**：站长继续用 `/admin` 的 `ADMIN_KEY` 会话；后台新增「写文章（望月台）」入口 `/admin/write`。
- **固定署名**：文章以当时的 `OWNER_NAME = Lu Xueqi` 落库（现为陆雪琪），`author_hash = NULL`，不再经过匿名别名；正文 Markdown 仍走公开页的转义/链接规则。**B5.1 已按 `mod_log` 证据把历史站长文章统一回填为 `author_hash='owner'`、`author_role='owner'`。**
- **直接发布**：文章 `status='approved'`，不走先审；表单里的「置顶 / 精华」勾选直接写 `posts.pinned/featured`，编辑后台不用再补点。
- **审计**：写 `mod_log(action='owner_publish', actor='admin')`；文章落在望月台（无 slug，地址是 `/post/<id>`）。
- **回归**：`check:admin` **139 / 0**（新增站长发文 8 条：未登录 401、固定署名、直接 approved、置顶/精华、公开可见、板块置顶徽标等）；`check:local` 104、`security` 57、`injection` 43、`write` 135、`reports` 125、`media` 79、`thread` 36；`lexicon` 61 未重跑。合计 **779**；`tsc` 干净。
- **状态**：代码已合并/已部署（随 B4.16）；生产 D1 无新增迁移。

## B4.14 静态资源改成带版本的文件名（2026-12-04，已上线）

- **根因**：除了 canonical 被回滚到 B4.9（已提升回 B4.13），线上 CSS/JS 的缓存规则按**路径**命中、忽略 query——`bbs.css?v=b4.13` 仍拿到旧 B4.9 内容，于是新 HTML 配旧 CSS/JS，出现巨大图标、01 覆盖顶底、确认脚本不生效。
- **修正**：CSS/JS/favicon 改成带版本的文件名（`bbs.20261204-b4.14.css`、`compose.20261204-b4.14.js`、`favicon.20261204-b4.14.*`），HTML 直接换路径，不再依赖 query 绕过；旧文件保留给旧页面。以后改 CSS/JS 要同步复制并 bump 文件名。
- **回归**：`check:local` **104 / 0**、`check:security` 57 / 0、`check:injection` 43 / 0、`check:media` 79 / 0、`check:write` 135 / 0、`check:admin` 131 / 0、`check:reports` 125 / 0、`check:thread` 36 / 0；`check:lexicon` 61 未重跑。合计 **771**；`tsc` 干净。
- **状态**：已合并/已部署；`b4.14` 仍是当前线上资源版本。

## B4.13 板块小图标（2026-12-04，已上线）

- 五个板块各一个同风格线框 SVG：静竹轩（竹）、武艺（剑）、心法（阴阳）、望月台（月）、藏经阁（书）；首页板块列表和板块页标题都用同一套，图标随行 hover 变白。
- 纯内联 SVG，不新增图片请求/脚本；`ASSET_VERSION` 到 `20261204-b4.13`。
- **回归**：`check:local` **104 / 0**（新增五个图标 1 条、板块页标题图标 1 条）、`check:security` 57 / 0；其余沿用 B4.12 的 769，合计 **771**；`tsc` 干净。
- **截图**：[首页板块图标](docs/assets/m-b4-13-home-866.png)、[板块页标题图标](docs/assets/m-b4-13-board-866.png)。
- **状态**：已合并/已部署（随 B4.16 Pages `1994c83e`）。

## B4.12 发帖/回复确认弹层（2026-12-04，已上线）

- **提交前确认**：表单的「提交」改成打开确认层；确认层里才出现 Turnstile，点「确认提交」后才真正 submit。发帖和回复共用同一个表单组件。
- **Turnstile 懒渲染**：slot 不再用 `cf-turnstile` 自动渲染，改由 `compose.js` 在弹层打开时调用 `turnstile.render()`；token 仍在原 form 内提交。
- **交互**：Esc、点遮罩、返回修改都会关闭；打开前先 `reportValidity()`。确认层没有引入新的内联脚本，仍是 `compose.js` 这一份自有 JS，并带 `?v=` 版本。
- **回归**：`check:media` **79 / 0**（新增确认层/Turnstile 位置 3 条）、`check:local` 102 / 0、`check:security` 57 / 0、`check:injection` 43 / 0、`check:write` 135 / 0、`check:admin` 131 / 0、`check:reports` 125 / 0、`check:thread` 36 / 0；`check:lexicon` 61 未重跑。合计 **769**；`tsc` 干净。
- **浏览器实测**：无头 Edge 点提交后弹层出现，Turnstile 测试 widget 渲染并生成 token；截图：[确认弹层](docs/assets/m-b4-12-confirm-866.png)。
- **状态**：已合并/已部署（随 B4.16 Pages `1994c83e`）。

## B4.11 01 只铺内容区，顶底纯黑，页脚贴底（2026-12-04，已上线）

- **去掉的是顶栏斜纹**：删掉 `.top::before` 的 `repeating-linear-gradient`，logo 背后不再有斜杠。
- **01 回内容区**：恢复 `binaryChars(40000)` 的 `page-binary`，但作为 fixed 底层；`.top`、`.site-notice`、`.foot` 用纯黑背景 + `z-index: 2` 盖住，只有 `main`（`z-index: 1`）透出 01。顶栏、公告条、底栏都是纯黑。
- **页脚贴底**：`body` 改成 `min-height: 100vh` 的纵向 flex，`main { flex: 1 }`，空板块页的页脚也落在视口底部。
- **保留 B4.10**：跑马灯仍移除；全站公告仍是论坛状态公告，不复述须知。
- **回归**：`check:local` 102 / 0、`check:security` 57 / 0；`tsc` 干净；总数沿用 766。
- **截图**：[首页（01 只在内容区）](docs/assets/m-b4-11-home-866.png)、[页脚贴底](docs/assets/m-b4-11-footer-866.png)。
- **状态**：已合并/已部署（随 B4.16 Pages `1994c83e`）。

## B4.10 去流动条与图案，改全站公告（2026-12-04，已上线）

- **视觉**：删掉跑马灯和 `page-binary` 01 层；body / 顶栏 / 底栏统一纯黑，不再有图案或渐隐底纹。B4.7 的连续 0/1 侧栏底纹一并移除（`src/binary.ts` 删除）。
- **全站公告**：不再复述入站须知，改成论坛状态公告：`论坛已上线；静竹轩、武艺、心法、望月台开放发帖，藏经阁为只读精选。转帖请注明出处，标题写清楚。` 规则仍在首次进入的须知弹层和页脚链接里。
- **缓存**：`ASSET_VERSION` 到 `20261204-b4.10`，CSS/图标 URL 同步换版本。
- **回归**：`check:local` **102 / 0**（跑马灯断言改为“没有流动条”，公告断言改查新文案）、`check:security` 57 / 0；其余套件沿用 B4.9 的 766 基线；`tsc` 干净。
- **截图**：[纯黑首页 + 新公告](docs/assets/m-b4-10-home-866.png)、[纯黑页脚](docs/assets/m-b4-10-footer-866.png)。
- **状态**：已合并/已部署（随 B4.16 Pages `1994c83e`）。

## B4.9 浏览器图标（2026-12-04，已上线）

- 黑底白框「竹」的 32×32 favicon，SVG 主图标 + PNG 兜底；页面 `<head>` 和静态 404 都声明，URL 带 `ASSET_VERSION`（随 B4.9 到 `20261204-b4.9`），避免图标也被旧缓存钉住。
- `check:local` **102 / 0**（新增页面声明、SVG、PNG 三条）、`check:security` 57 / 0；合计 **766**。
- 与 B4.8 缓修复一起推送。

## B4.8 静态资源缓存修正（2026-12-04，已上线）

- **现象**：B4.7 上线后，新 HTML 带了 `page-binary` / `notice-gate` / `site-notice`，但线上 `bbs.css` 实际是 `Cache-Control: public, max-age=14400`，浏览器/边缘仍拿旧 CSS，于是 01 变成顶部一整行、须知掉到页脚下方。
- **修正**：CSS 链接加 `?v=ASSET_VERSION`（当前 `20261204-b4.8`），404 静态页同步；以后改 CSS 必须 bump。CSS 文件本身没有变差，只是不再被旧 URL 缓存命中。
- **断言**：`check:local` **99 / 0**（新增 CSS 版本号 1 条）、`check:security` 57 / 0；合计 763。
- **上线**：与 B4.9 favicon 一起推送；新页面直接取带版本的 CSS。

## B4.7 底纹按 personal-site 重做（2026-12-04，已上线）

- **对照仓库**：`../personal-site/src/binary.ts` 用 32 位哈希逐位生成连续 0/1，注释明确写了不能用 `(row*31 + col*17 + row*col) % 3` 这类线性式——会在 `row % 3 === 1` 出现整行纯 0 的带子。样式是 11px / 行高 1.45 / 4.5% 白 / `break-all` / `pre-wrap`。
- **修正**：B4.6 的 SVG 平铺网格删掉；BBS 新增同源 `src/binary.ts`，每页渲染 `binaryChars(40000)` 的连续流，`position: fixed` 铺满视口，内容层 `z-index: 1`。不再是规则网格，也不再是只在 hero 里的一段。
- **范围**：公开页有；`/admin` 不铺。静态 404 仍是普通页，没有这层。
- **回归**：`check:local` 98 / 0、`check:security` 57 / 0；视觉改动，写入/后台套件沿用 B4.6 的 762 总数。
- **截图**：[首页](docs/assets/m-b4-7-home-866.png)、[页脚](docs/assets/m-b4-7-footer-866.png)。
- **状态**：已上线（合并进 B4.16；生产 D1 已应用 `0009`/`0010`）。

## B4.6 全站公告 / 板块定位 / 页脚（2026-12-04，已上线）

- **首页**：删掉 hero 下的「黑白终端 · 匿名 · 不存原始 IP」小字；保留标题、题记与两个入口。
- **全站公告条**：在跑马灯下加一条 `全站公告`：发言前读入站须知、图片/链接/命中词先审、禁广告/人身攻击/侵权；`/admin` 不显示。
- **板块定位**：`0009` 同时更新 tagline 与公告——静竹轩「杂谈闲聊」、武艺「开发技术分享」、心法「个人心得与困惑交流」、望月台「站主个人文章区」、藏经阁「收藏精选：只读归档」。政策不再重复写在板块公告里。
- **页脚**：改成论坛常见结构——`使用须知 · RSS · 回草阁` 链接行、`© 2026 小竹峰 BBS · 个人站点` 与免责声明、`不存原始 IP · 无广告 · 匿名发言 · Powered by Cloudflare Pages`；仍然居中。审核台显示「审核台 · 仅站长使用」。
- **回归**：`check:local` **98 / 0**（新增全站公告 1 条）、`check:security` 57、`check:injection` 43、`check:write` 135、`check:admin` 131、`check:reports` 125、`check:media` 76（单独跑；串跑时 Node 工具链退出）、`check:thread` 36；`check:lexicon` 61 未重跑。合计 **762**；`tsc` 干净。
- **截图**：[首页（公告 + 板块定位）](docs/assets/m-b4-6-home-866.png)、[页脚](docs/assets/m-b4-6-footer-866.png)。
- **状态**：已上线（随 B4.16；生产 D1 已应用 `0009`/`0010`）。

## B4.5 楼层、浏览量与编辑（2026-12-04，已上线）

- **楼主**：帖子头用「楼主」tag 标出；回复里与楼主 `author_hash` 相同的楼层也带白底反色「楼主」，回复项加白色上边框。
- **层级与引用**：`0010` 给 replies 加 `parent_reply_id`；回复区按父链缩进，最多三档；引用块显示父楼作者 + 140 字纯文本。每楼「回复」链接带 `?reply=<id>#reply-form`，表单写 `parent` 并预览；父楼不在或未过审返回 `e=parent`。
- **浏览量**：`posts.views` 在每次已过审帖子页 GET 时 +1（不按访客去重）；帖子页和板块列表显示 `N 阅`。
- **编辑**：新增 `/edit`，只认签名访客 cookie 的 `author_hash`；支持帖子标题/正文和回复正文，图片不变。保存后一律回到 `pending`、写 `edited_at` 和 `mod_log(edit)`，前台标「已编辑」；驳回/删除的内容不可编辑。这是防止用编辑绕过审核的安全默认。
- **迁移**：`0010_thread_features.sql`；生产 `d1_migrations` 已应用 `0010`（字段 `posts.views`/`edited_at`、`replies.edited_at`/`parent_reply_id` 已核对）。
- **回归**：新增 `check:thread` **36 / 0**；`check:local` 97、`check:security` 57、`check:injection` 43、`check:write` 135、`check:admin` 131、`check:reports` 125、`check:media` 76；`check:lexicon` 61 未重跑。合计 **761**；`tsc` 干净。
- **截图**：[楼主 / 引用 / 层级 / 浏览数](docs/assets/m-b4-5-thread-866.png)（866×1100）。

## B4.4 界面：全页 01 底纹 + 入站须知弹层（2026-12-04，已上线）

- **底纹铺满**：去掉只在 hero 里、且向下渐隐的二进制层，改成 body 的 180×160 `01` SVG 平铺背景；全站所有页面共用，不再由首页单独渲染大段二进制文本。
- **入站须知**：未同意时，`functions/_middleware.ts` 给公开 HTML 注入一个弹层；只留三条短规则（匿名别名与作者删除、禁止内容与先审、频率与免责），图片大小/元数据等细节留在表单提示。零自有 JS，同意是一个 `/notice/accept` 链接，写 30 天 `bbs_notice` cookie 后 303 回原页；`?notice=1` 可从页脚重新打开，`next` 拒绝 `//` 与反斜杠外跳。`/admin` 不注入。
- **文案收敛**：跑马灯只留题记；发帖表单只留一句「图片/链接/命中词先审；干净内容自动发布。」板块公告由 `0009` 缩成各区定位（B4.6 又把 hero 小字删掉并重做页脚）。
- **回归**：`check:local` 97 / 0、`check:security` **57 / 0**（新增弹层/确认 cookie/外跳拦截 7 条）、`check:injection` 43 / 0、`check:write` 135 / 0、`check:admin` 131 / 0、`check:reports` 125 / 0、`check:media` 76 / 0；`tsc` 干净；`check:lexicon` 61 未重跑。合计 **725**。
- **截图**：[入站须知](docs/assets/m-b4-4-notice-866.png)、[同意后首页](docs/assets/m-b4-4-home-866.png)（866×900，干净 fixture）。
- **状态**：已上线（随 B4.16；生产 D1 已应用 `0009`/`0010`）。

## B4.3 干净主题也自动放行（2026-12-04，已上线）

- **口径**：`src/write.ts` 的自动放行从「只回帖」扩到「主题 + 回复」。条件仍是：无图片、标题与正文都不含 `http(s)://`、词表零命中。图片、链接、命中词仍 `pending`。
- **审计**：自动主题写 `approved_at`，同一次 batch 写 `mod_log(action=auto_approve, target_type=post, reason=clean_topic)`；回帖仍是 `clean_reply`。
- **文案**：`0008_auto_topic_notice.sql` 更新公告；已推 `3159c82`，生产 D1 已应用 0008。B4.4 又把公告收缩为 0009。
- **回归**：`check:write` **135 / 0**（新增主题 approved/approved_at/mod_log 与前台可见）、`check:media` 76 / 0、`check:admin` 131 / 0、`check:reports` 125 / 0、`check:local` 97 / 0、`check:security` 50 / 0；`check:injection` 43 与 `check:lexicon` 61 本轮未重跑（未改对应模块）。合计 718（含未重跑两项）。
- **界面**：政策文案已同步；视觉调整在 B4.4。

## B4.2 部署：Pages 构建绑定与生产资源（2026-12-04，已上线）

- **Pages 构建读 `wrangler.json`**：首次 Git 构建报 `D1 binding 'BBS_DB' references database '0000…'`，因为仓库里只有本地占位 UUID。已把 `wrangler.json` 改成生产绑定（D1 `bbs`、R2 `bbs-media`），本地命令一律带 `--local`，不碰远端。
- **D1 / R2 已建**：D1 `bbs` 在 APAC（原 WNAM 空库已删），`bbs-media` R2 桶已建；只用 7 份已跟踪迁移建库，`d1_migrations` 7 条，`posts/replies=0`。本地 `0004_import_logs.sql` 未上生产，望月台暂空。
- **本地配置不另开文件**：`wrangler pages dev` 不支持 `--config` 自定义路径，因此本地与生产共用一份 `wrangler.json`，靠 `--local` 隔离；本地库名改为 `bbs`，测试库已重置。
- **迁移脚本**：`db:migrate:remote` 改为直接失败的保护命令，生产只走 `d1_migrations` 账本。
- **回归**：`tsc` 干净；`check:security` 50 / 0；`check:local` 97 / 0。
- **线上冒烟（2026-12-04）**：`b275e44` 构建 Active；`bbs.304307.xyz` 首页/板块 200，发帖表单和正式 Turnstile 出现；缺 token 的提交 303 到 `?e=turnstile` 且不落库；`/admin` 401、登录页 200；`/img/1` 404；CSP 等安全头在。Secrets、Turnstile 和自定义域已生效。
- **后续**：B4.3–B4.16 均已合并/部署，生产迁移已由当时的 7 条追加到 `0001–0010`，线上资源为 `b4.14`。

## B4.1 生产安全审计与部署基线（2026-12-04，已上线）

- **密钥隔离**：`wrangler.json` 不再保存任何密钥；本地只读 `.dev.vars`（模板 `.dev.vars.example`，已 Git 忽略），生产走 Cloudflare Secrets。新增 `BBS_ENV=local|production`，缺失/拼错/未知时发帖、举报、删帖、后台全部关闭，读帖照常。
- **统一门禁**：新增 `src/config.ts`。生产拒绝本地默认值、占位值、Turnstile `1x/2x/3x` 测试密钥、短密钥和 `ADMIN_KEY === AUTH_SALT`；发帖与后台独立判断，失败只回固定 503，原因只进日志。
- **身份/后台加固**：生产只信 `CF-Connecting-IP`，XFF 仅本地兜底；畸形 cookie 不再 500；畸形/`null` Origin 与 Referer 返回 403；生产 Cookie 强制 `Secure`；审核图同时要求后台门禁与会话。
- **媒体**：公开图从 `max-age=300` 改为 `no-store`，删帖/驳回后不再有 HTTP 缓存副本；审核图仍 `no-store`。
- **文档**：新增 [docs/PRODUCTION-SECURITY.md](docs/PRODUCTION-SECURITY.md)（本地/生产配置、Turnstile、D1/R2、关闭与恢复、密钥轮换、备份恢复、缓存、状态码、上线清单、迁移账本现状）和 [B4.1 审计报告](docs/reports/B4.1-security-audit.md)。
- **断言**：新增 `check:security` **50 / 0**；`check:local` 97、`check:injection` 43（新增折叠注入 2 条）、`check:write` 132、`check:admin` 131、`check:reports` 125、`check:media` 76，合计 **715 条**（含未重跑的 `check:lexicon` 61 / 0）；`tsc` 干净。
- **生产门禁实测（本地 dev 注入变量，不是 Cloudflare 线上）**：`production` + 本地/测试密钥 → 读 200、无表单、`/submit` 503、`/admin` 503、审核图 503；换成合成合法配置 → 表单出现、`/submit` 走到 Turnstile 判负、`/admin` 401、登录 Cookie 带 `Secure; HttpOnly; SameSite=Strict; Path=/admin`；轮换伪造 XFF 错口令 6 次仍是第 6 次 429（没有新桶）。
- **后续核对**：B4.15 已确认 Pages/域名/绑定/Secrets/正式 Turnstile 与生产迁移 `0001–0010`；管理员真实登录、D1 备份可读性与 Access/WAF 仍未验证。

## M-B3.12 改名：小竹峰 BBS、静竹轩/望月台/藏经阁、页脚免责（2026-12-04，本地）

- **论坛名**：`神雷 BBS` → `小竹峰 BBS`，改在品牌块、hero、`<title>`、RSS channel、报告页、静态 404 与 README；hero 里的「九天玄刹，化为神雷」是题记，保留。
- **板块显示名**：茶馆 → 静竹轩、日志 → 望月台、归档区 → 藏经阁；`0007` 统一改名，ID（`tea` / `log` / `case`）与 `/b/...` URL 不动。藏经阁从「本地写入 fixture」升为正式只读板块（ord 9，locked=1），公告「旧帖只读归档，不接受新帖与新回复」。
- **fixture / 断言**：只读 fixture 的四条「茶馆*」标题同步改成「静竹轩*」，写入 fixture 的只读板块改藏经阁；`check-local` 首页期望五块板块，`check-admin` 的过滤器名同步。
- **页脚免责**：整段页脚居中，免责文案改为「本站为个人站点，内容由访客匿名发布，不代表站长立场。发现违规内容，请点帖子或回复旁的「举报」，核实后会删除。」，宽度收到 44rem；`check-local` 的页脚断言改查这段免责。
- **实测（866×900）**：首页五块板块（4/2/0/2/1 帖）、静竹轩列表、藏经阁只读页与页脚、心法空列表与页脚。截图：[home-866](docs/assets/m-b3-12-home-866.png)、[jingzhu-866](docs/assets/m-b3-12-jingzhu-866.png)、[cangjing-866](docs/assets/m-b3-12-cangjing-866.png)、[xinfa-866](docs/assets/m-b3-12-xinfa-866.png)。
- **断言**：`check:local` 97 / 0、`check:injection` 41、`check:write` 132、`check:lexicon` 61、`check:admin` 131、`check:reports` 125、`check:media` 76，合计 **663 条**；`tsc` 干净。
- **已知**：URL 与 ID 仍是 `tea` / `tech` / `log` / `case`；`/log/log-format` 的 slug 不变；旧里程碑记录里的「茶馆/技术/归档区」保留为当时的名字。

## M-B3.11 板块调整：武艺、心法、导航精简（2026-12-04，本地）

- **技术 → 武艺**：`0007` 只改 `tech` 的显示名 / tagline / notice，ID 和 `/b/tech` 的 URL 不动；fixture 里「技术第二贴」同步改成「武艺第二贴」。
- **心法**：新增 `xinfa`（ord 3），排在武艺下面，日志 ord 顺延到 4；tagline「内功、心性、长线积累」，公告独立；新板块空列表显示「这个板块还没有内容」。
- **顶部导航精简**：去掉 `主板 / 日志 / 订阅`，只留「← 回草阁」；回主板走品牌块，订阅走首页「订阅 RSS」，日志走首页的板块列表。
- **0007 可重复执行**（UPDATE + INSERT ... ON CONFLICT）；`db:reset:local` 现在跑 0001–0007。
- **断言**：`check:local` **97 / 0**、`check:injection` 41、`check:write` 132、`check:lexicon` 61、`check:admin` 131、`check:reports` 125、`check:media` 76，合计 **663 条**；`tsc` 干净；词库 42 文件 0 命中。
- **实测（866×900）**：首页板块顺序茶馆 / 武艺 / 心法 / 日志（本地 fixture 另有归档区），导航只剩回草阁；心法页公告与空列表；武艺页公告与两帖（D1、武艺第二贴）。截图：[home-866](docs/assets/m-b3-11-home-866.png)、[xinfa-866](docs/assets/m-b3-11-xinfa-866.png)、[wuyi-866](docs/assets/m-b3-11-wuyi-866.png)。
- **踩坑**：本机上一次的 workerd 还占着 `.wrangler/state/v3/r2` 的 sqlite-shm/wal，`db:reset:local` 的 `rm -rf` 报 `Device or resource busy`、迁移没跑；按 PID 杀掉残留 workerd 后清掉 `.wrangler` 再重置。不是站点问题，是本地进程没退干净。
- **已知**：`/b/tech` 的 ID 保持不改；心法目前没有初始帖；订阅 / 日志入口移到首页对应位置。

## M-B3.10 副标题收口（2026-12-04，本地）

- **去掉装饰性副标题**：`SECTOR 01 / ONLINE`（导航）、`BBS_01 / ONLINE`（hero）、`BOARD` / `THREAD` 类型标签、`SECTORS / 04`、窗口右上角的 `01/02/00` 索引全部移除。页头只保留计数、只读、图、置顶/精华这些有信息量的标签；hero 的审核口径并入说明行。
- **说明类窗口标题**：`板块列表`、`最新动态`、`本区公告`、`帖子列表`、`正文与回复`；不再把板块名重复进窗口标题。
- **断言**：仍 **658 条**（`check:local` 92 / `check:injection` 41 / `check:write` 132 / `check:lexicon` 61 / `check:admin` 131 / `check:reports` 125 / `check:media` 76）；`tsc` 干净；词库 42 文件 0 命中。`check:local` 的公告断言改为「本区公告」，条数不变。
- **实拍**：首页、866 宽热榜页、技术区帖子三张；`▲` / `★` 徽标与「下一贴 #13」保留。截图：[home-866](docs/assets/m-b3-10-home-866.png)、[board-866](docs/assets/m-b3-10-board-866.png)、[tech-866](docs/assets/m-b3-10-tech-866.png)。

## M-B3.9 分区：排序 / 公告 / 置顶与精华（2026-12-04，本地）

- **排序**：板块页 `/b/<board>?sort=hot|new`，默认 `new`；热榜 `pinned DESC, reply_count DESC, created_at DESC`，最新 `pinned DESC, created_at DESC`；分页保留 sort。两个 order 字符串都由代码按 `hot|new` 选，用户输入不进 SQL。
- **上一贴/下一贴只在本区**：`loadThread` 的邻居子查询加 `board_id = (SELECT board_id FROM posts WHERE id = ?1)`；技术区 `/post/3` 的下一贴是 `#13`，不是茶馆的 `#5`。
- **公告栏**：`boards.notice`（0006），每块板块一段纯文本，显示在板块页顶部的「本区公告」窗口；审核台 4 个 textarea + 保存（`op=notice`），1000 字上限、`stripC0`、前台 `esc()` + `pre-wrap`，留空即撤下。
- **置顶/精华**：`posts.featured`（0006）。审核台「已过审帖」列表（最近 12 条）可切换置顶/精华，只改 `status='approved'`；公开列表和帖子页显示 **▲**（置顶）/ **★**（精华）徽标；两种排序里置顶都排最前，精华只做标记。动作写 `mod_log`（pin/unpin/feature/unfeature）。
- **断言**：`check:local` **92 / 0**、`check:injection` **41 / 0**、`check:write` **132 / 0**、`check:lexicon` **61 / 0**、`check:admin` **131 / 0**、`check:reports` **125 / 0**、`check:media` **76 / 0**，合计 **658 条**。`tsc` 干净；`lexicon:check` 42 个文件 0 命中。
- **实测（866×900）**：热榜页公告、最热/最新切换、置顶 ▲ 在 #11、精华 ★ 在 #9；技术区 `/post/3` 的下一贴 `#13` 留在数据区内。截图：[m-b3-9-board-866.png](docs/assets/m-b3-9-board-866.png)、[m-b3-9-tech-866.png](docs/assets/m-b3-9-tech-866.png)。
- **审核台实测**：公告存原文、前台和 textarea 都转义、可恢复；置顶/精华落库、帖子页出现徽标、可撤销；公告 2 条 + 标记 4 条 mod_log。审核台视图从 4 次 D1 变成 **5 次**（queue / stats / reports / approved / recent），仍远低于 50。
- **真问题**：`check-admin` 原先按默认「最新」取板块页，旧地板楼被挤到第 2 页，改成取 `?sort=hot` 核对回复数；`▲` 在 Fusion Pixel 下是实心三角（不是方框），保留；`★` 渲染正常。
- **已知**：热榜只按回复数，没有浏览量；公告只支持纯文本；置顶/精华只对已过审帖生效；审核台管理列表只取最近 12 条。

## M-B3.8 修正：内容折叠、匿名别名与窗口边界（2026-12-04，本地）

- **上一轮把「折叠」理解错了**：用户要的是 Markdown 命令里的**帖子内容折叠**，不是把文字工具收起来。这轮移除 `toolfold`/「收起 / 展开」那一行，文字工具常显；Markdown 命令加第 8 个「折叠」，插入 `:::fold 标题 ... :::`，由 [src/markdown.ts](src/markdown.ts) 的 marked 扩展渲染成**原生 `<details class="md-fold">`**，内部内容照常走同一套转义/链接额度（仍是全站最多 2 条），不新增 JS。
- **取消昵称**：表单里的昵称框删除；显示名由签名访客 cookie 派生一个武侠风别名（24×24 组合，[src/alias.ts](src/alias.ts)），同一浏览器稳定、换 cookie 换人。`nick_hash` 不再写入，昵称桶限流移除；作者删除仍靠 `author_hash`。旧数据不回填。
- **二进制铺满**：BINARY 从 18×72 扩到 40×260，字段 `inset:0` 并加向下的 mask 渐隐；866 宽 hero 里 0/1 底纹铺满整块，不再是一块硬边矩形。
- **下一贴不出窗口**：`.neighbour` 改为 `flex-wrap` + 链接 `max-width:100%`；866 宽实测「下一贴 #8301 →」右边界在窗口内 19.6px（`nextInside=true`）。
- **断言**：`check:local` **83 / 0**、`check:injection` **41 / 0**、`check:write` **132 / 0**、`check:lexicon` **61 / 0**、`check:admin` **115 / 0**、`check:reports` **125 / 0**、`check:media` **76 / 0**，合计 **633 条**。`tsc` 干净；`lexicon:check` 41 个文件 0 命中。`check:write` 从 136 降到 132 是移除了昵称桶/长昵称四条断言；`check:media` 从 72 升到 76 是加了内容折叠与工具栏语义。
- **浏览器实测（866×900）**：昵称框不存在；Markdown 行有「折叠」；`toolHint=false`；16 个颜文字；`nextInside=true`；8300 楼的三条回复显示别名「横笛行者 / 夜行樵夫 / 空山刀客」，`[+] 点开看` 默认收起。截图：[m-b3-8-home-866.png](docs/assets/m-b3-8-home-866.png)、[m-b3-8-form-866.png](docs/assets/m-b3-8-form-866.png)、[m-b3-8-fold-866.png](docs/assets/m-b3-8-fold-866.png)。
- **跑出来的真问题**：① 跨套件顺序：`check:reports` 会删 8210–8299 的回复，如果在 `check:media` 之后跑，会把图床/折叠测试的回复清掉；README 的顺序把 media 放最后，check:media 的清场也补了按 probe IP 删（手动验证折叠时留下的一条回复曾把 8300 计数顶到 4 条失败）。② dev 后台任务 1 小时超时、无头 Edge 截完图后 network service 崩溃（127）：都是本机工具链，不是站点；截图取最后一次成功渲染。
- **这轮没动的**：跑马灯和 hero 右侧留白仍按上一轮的方向待定；别名可能重复（只影响显示）；内容折叠的标题是纯文本、不支持嵌套。

## M-B3.7 美术与工具栏收口（2026-12-04，本地）

- **参考只用本地 `../personal-site`**（www 那个仓库）：白底品牌块、`/` 分隔的导航 + SECTOR 状态、顶部跑马灯、首页 hero 的二进制底纹、2px 白框窗口 + 白底三点标题条、行号 + 像素标签、页头、白色发帖标题条。没有按外网页面定稿。
- **工具栏**：7 个 Markdown + 16 个颜文字；「文字工具」本身是 `<details>` 折叠命令（默认展开，点一下收起），零 JS；`compose.js` 仍只做光标插入。
- **断言**：`check:local` **83 / 0**、`check:injection` **41 / 0**、`check:write` **136 / 0**、`check:lexicon` **61 / 0**、`check:admin` **115 / 0**、`check:reports` **125 / 0**、`check:media` **72 / 0**，合计 **633 条**。`npx tsc --noEmit` 干净。`npm run lexicon:check` 40 个文件 0 命中（README 提及 adult、porn、炸药、出售炸药、疫情、代理）。
- **浏览器实测（无头 Edge）**：首页 h1「神雷 BBS」、2 个 `window-bar`、`ticker` 都在；文字工具折叠 `true → false → true`；`.kaotool` 16 个按钮；粗体插入 `****`、光标停在 2，颜文字插成 `**(´･ω･`)**`；图片帖 `/img/3` 的 `naturalWidth=1`。截图：[m-b3-7-home.png](docs/assets/m-b3-7-home.png)、[m-b3-7-thread.png](docs/assets/m-b3-7-thread.png)（1280×900）。
- **实拍抓到的真缺陷**：第一版白标题条里「回这一贴」被旧规则 `.write[open] > summary { color: var(--paper) }` 染成白字白底；折叠标记又把 CSS 的 `\u2013` 原样写成 `[u2013]`。改成显式 `color: var(--void)` 和字面 `[–]` 后复拍正常。无头 Edge 在这台机器上截完图会偶发 network service 崩溃并以 127 退出，不是站点问题；截图以最后一次成功渲染为准。
- **已知**：视觉全部是 CSS/HTML，没有新增 JS；跑马灯和二进制底纹是静态文本；管理员队列保持工具风格，不套公开页的白标题条；截图里含验收数据（茶馆 47 帖等）。

## M-B3.6 实测记录（2026-12-04，本地）

工具链：`wrangler 4.170.0` / `workerd 1.20261129.1` / `typescript 5.9.3`，dev 跑在 **8787**；本地绑定含 `env.BBS_DB` 与 `env.BBS_MEDIA (R2 Bucket, local)`。

- **断言**：`check:local` **80 / 0**、`check:injection` **41 / 0**、`check:write` **136 / 0**、`check:lexicon` **61 / 0**、`check:admin` **115 / 0**、`check:reports` **125 / 0**、`check:media` **70 / 0**，合计 **628 条**。`npx tsc --noEmit` 干净。`npm run lexicon:check` 输出「40 个代码/内容文件里命中 0 个词」；README 提及（不计误伤）：adult、porn、炸药、出售炸药、疫情、代理。
- **反向验证**：把三处故意改坏——去掉「图片/链接不自动放行」、`sanitizeImage` 直接返回原字节、公开图路由不看 `visible`——`check:media` 得到 **59 通过 / 11 失败**，`check:write` 得到 **132 / 4**，红的正好是「带链接回复仍待审」「带图回复先审」「未过审图公开 404」「公开 JPEG/PNG 不含元数据标记」「待审回复不动计数」等。改回后同一轮 **70 / 0** 与 **136 / 0**。
- **图片写路径**：`/submit` 同时接受 urlencoded 与 multipart；multipart 整包上限 **4 MB**，单图 **≤2 MB**，接受 JPEG/PNG/WebP/GIF，**SVG 一律拒**。字节先 magic 嗅探（不信浏览器的 Content-Type），JPEG 剥 APP1/APP2/APP13/COM、PNG 剥 tEXt/zTXt/iTXt/eXIf，WebP/GIF 先原样；然后 `R2.put(随机 UUID.扩展名)`，D1 只写 `attachments` 元数据。一次带图提交 = **1 次 SELECT + 1 次 batch**（帖子/回复 + 附件，`last_insert_rowid()` 串起来）；R2 put 在 D1 之前，D1 失败会尽力删对象。
- **2 MB 剥离实测（本机 Node）**：JPEG **0.9–1.2 ms**、PNG **1.2–1.8 ms**（多轮）。这只测了 `strip*` 本身；multipart 解析和 workerd 线上 CPU 没有单独计，Free 档 10 ms 仍需上线后复核。2 MB × 5000 张 ≈ R2 免费 10 GB。
- **图片读路径**：`/img/<id>` 只在目标 `approved` 时吐字节（回复还要求楼上 approved），公开图 `Cache-Control: no-store`（B4.1 从 5 分钟改为不缓存）、`nosniff`；未过审/已删/不存在一律 404，不解释原因。`/admin/image/<id>` 只认 `/admin` 会话，待审、已删都能看，`no-store`。图走 Functions 而不是静态目录：一张图一次请求 + 一次 R2 Class B。
- **回帖自动放行**：只对 `intent=reply` 且**无图、无 `http(s)://` 链接、词表零命中**的纯文本/颜文字生效；直接写 `approved` + `approved_at`，同一次 batch 里结算 `reply_count/last_reply_at`，并写 `mod_log(action=auto_approve, actor=system, reason=clean_reply)`。主题帖、带图、带链接、命中词全部 `pending`。自动放行回执是 `?done=live`（「已发布」），待审仍是 `?done=1`。
- **发帖工具栏**：`compose.js` 是本项目唯一的自有 JS——静态、同源、无网络请求，只对 `textarea[name=body]` 做 `setRangeText`。7 个 Markdown 命令（粗体/斜体/删除线/代码/引用/列表/链接）+ 8 个颜文字；CSP 的 `script-src` 增加 `'self'`，断言只对 Turnstile 和 `/assets/compose.js` 开洞。无 JS 时工具栏不工作，但手写 Markdown 和读帖不受影响。
- **浏览器实测（无头 Edge + CDP，1280×900）**：`compose.js` 加载成功；点「粗体」textarea 变成 `****`、光标停在 2；同一光标再点链接模板得到 `**[文字](https://)**`；`/post/8301` 的 `.post-img` `complete=true`、`naturalWidth=1`（测试用的是 1×1 PNG），图路由真实返回。截图落在 `docs/assets/m-b3-6-compose.png`（工具栏 + 颜文字 + 插入结果）与 `docs/assets/m-b3-6-image.png`（图帖渲染）。
- **规则变化**：页脚从「先审后放」改成「主题与图片先审，干净纯文本回复自动放行」；主题帖仍全审，图片仍全审，干净回复是唯一的自动口子。`check:local` 的页脚断言同步改口径，条数不变。
- **已知缺口（都写进「已知代价」）**：驳回/删除后的 R2 对象不立即 GC；WebP/GIF 元数据先原样；干净回复仍可能是词典抓不到的垃圾，靠举报/作者删帖/管理员删；每帖只有 1 张图、没有缩略图和尺寸；2 MB/10 ms 的线上 CPU 余量未在生产 workerd 上单独测。（公开图缓存已在 B4.1 改为 `no-store`。）

## M-B3.5 实测记录（2026-12-04，本地）

工具链：`wrangler 4.170.0` / `workerd 1.20261129.1` / `typescript 5.9.3`，dev 跑在 **8787**。

- **断言**：`check:local` **80 / 0**、`check:injection` **41 / 0**、`check:write` **122 / 0**、`check:lexicon` **61 / 0**、`check:admin` **115 / 0**、`check:reports` **125 / 0**，合计 **544 条**。`npx tsc --noEmit` 干净。`npm run lexicon:check` 输出「36 个代码/内容文件里命中 0 个词」；README 提及（不计误伤）：adult、porn、炸药、出售炸药、疫情、代理；三份词表产物仍与上游钉死的版本一致。
- **反向验证（先证明断言会失败）**：把三处故意改坏——举报列表 `ORDER BY created_at` 改成 `DESC`、删回复时去掉楼上 `reply_count` 结算、删帖的 SELECT/UPDATE 去掉 `author_hash` 条件——`check:reports` 得到 **121 通过 / 4 失败**，红的正好是「举报按提交时间从早到晚」「楼上计数结算为 0」「删别人的帖 403」「别人的帖状态没变」。改回后同一套件 **125 / 0**。这是 M-B3 那条「一条永远为真的断言比没有断言更坏」的继续。
- **举报的写路径**：`POST /report` 一次 **1 次 SELECT + 1 次 INSERT**。那条 SELECT 同时验「目标是不是 approved（回复还要楼上 approved）」「同来源同目标当天有没有报过」「今天这个来源报了几条」；重复提交返回 `done=1` 不落库，第 11 条返回 `e=rate`。表单 32 KB、理由固定枚举（`spam / abuse / nsfw / illegal / privacy / other`）、补充说明 500 字、联系方式 120 字；时间戳 3 秒～6 小时。**举报不走 Turnstile**：它是低风险动作，人机验证只会让人放弃；防刷靠去重 + 每来源每日 10 条，最坏只灌满 `reports` 表，不公开任何东西。
- **目标只认已过审**：pending / deleted / 不存在的目标一律 404，不解释「还没过审」；回复举报会显示楼上标题与回复原文（转义后的原文，不渲染 Markdown）。举报页 `Cache-Control: no-store` + `X-Robots-Tag: noindex`，零自有 JS。
- **审核台的举报列表**：一次 `/admin` 视图 **4 次 D1 调用**（待审队列 batch、统计 batch、举报列表、最近处理），Free 档每次调用 50 次的上限用掉 4 次。举报按 `created_at ASC, id ASC`（先来先看），最多显示 20 条；卡片带目标状态（已过审 / 待审 / 已删除 / 已驳回）、理由、补充说明、联系方式与转义后的正文片段。三个动作：`report_handle`（已处理）、`report_dismiss`（忽略）、`delete_target`（删除内容并结案）。`delete_target` 只删 pending/approved，删回复会结算楼上，然后写两行 `mod_log`（`delete` actor=admin reason=from_report、`report_handle`）；目标已经 deleted/rejected 时只结案，不重复写删除日志，卡片也不再给这个按钮。
- **作者删帖**：`POST /delete` 一次 **1 次 SELECT + 1 次 batch**。只认 urlencoded、8 KB；身份是 `bbs_vid`（HMAC 签名，服务端只存 `author_hash`）。pending/approved 可删，删回复重算楼上，deleted 幂等返回成功，rejected 403；没有 cookie / 伪造签名 / 别人的内容一律 403。`mod_log` 记 `actor='author'`、`reason='self'`，不记原始 IP。CSRF 靠 `SameSite=Lax`：跨站 POST 带不上这枚 cookie。
- **页脚免责**：主板、板块、帖子、`/log`、举报页都带「个人站点、访客内容不代表站长、发现违规点帖子或回复旁的举报」；`/admin` 不显示。帖子/回复旁按归属分流：不是作者给「举报」，作者本人给「删除」。
- **跑出来的一个真误伤（词库自查）**：第一版理由码用了 `porn`，`lexicon:check` 在 `src/reports.ts` 命中 `~porn`；改成 `adult` 又命中 `~adult`。最后用 `nsfw`（上游词表里没有），展示仍是「色情」，**allow.txt 不动**——不为了让自查数字好看而放过真实内容里的相关英文词。
- **已知缺口（都写进「已知代价」）**：删帖身份绑 cookie，换设备/清 cookie 就删不了；待审帖作者能用 `/delete` 收回，但前台看不到它，页面上没有入口；举报只按 IP 哈希限流，没有绑定访客 cookie；举报列表只显示最近 20 条，没有分页/批量；举报不进词库扫描（理由是枚举，说明是审核员看的原文）。

## M-B3 实测记录（2026-12-04，本地）

工具链同上（`wrangler 4.170.0` / `workerd 1.20261129.1` / `typescript 5.9.3`），dev 跑在 **8793**。

- **断言**：`check:local` **80 / 0**、`check:injection` **41 / 0**、`check:write` **122 / 0**、`check:lexicon` **61 / 0**、`check:admin` **115 / 0**，合计 **419 条**。`npx tsc --noEmit` 干净。词表漂移检查 `npm run lexicon:check` 输出「deny/priority/lexicon-data 三份产物都与词表一致」+「自查通过：站点自己的内容和代码里没有一条词表命中」，另外列出 README 里提到但**不计误伤**的四条：炸药、出售炸药、疫情、代理。
- **扫描只在提交时跑一次，命中随那条 INSERT 落库**：`src/write.ts` 在额度判断之后调 `scanSubmission(title, body)`，把 `flags`（`{"d":[…],"p":[…],"x":1}`）和 `flag_level`（0/1/2）跟其他列一起写。所以写路径**仍然是 2 次 D1 调用**，没有为了扫词多开一次读；没命中时 `flags` 存 NULL 而不是 `'{}'`，因为这列记的是命中、不是长度。被限流挡掉的提交不白花这点 CPU。
- **扫描 CPU（`check:lexicon` 自己打印的实测）**：最坏窗口（8000 字符、命中铺满）**0.61 ms/次**，8000 字符正常中文 **0.04 ms/次**，一句话长度 **0.000 ms/次**——离 Free 档 10 ms 还有一整个数量级。已知的规范化缺口也断言了：全角化照样命中（NFKC 后同形），零宽字符把词面拆开则**不命中**（不做逐字符剥离，记为已知缺口）。
- **排序断言差点是假的（本轮最值钱的教训）**：`check-admin` 第一版按「重词 → 优先 → 干净」的顺序提交，于是「按提交时间排」和「按 flags 排」得到同一个序列——把 `ORDER BY flag_level DESC` 改坏之后，三条排序断言**依然全绿**。改成按逆序提交（干净先、重词最后）之后，同一处破坏立刻炸出 2 条失败。**一条永远为真的断言比没有断言更坏**：它把「这块没测」伪装成「这块过了」。
- **跑出来的四条真缺陷**：
  1. **回帖被 `e=empty` 全数打回**：`handleSubmit` 无条件要求标题，而帖子页的回帖表单**根本没有 title 字段**。真实表单发不出去，测试却因为默认带了标题而全绿——**测的是接口的形状，不是页面的形状**。改成按 `intent` 分流（`check-write` 因此从 114 涨到 122 条，现在走的是页面真字段）。
  2. **审核台把时间渲染成裸 ISO**：卡片和「最近处理」直接吐 `2026-12-03T18:29:00.317Z`。站里一律是 UTC+8（`src/pages.ts` 的 `fmt()`），前台已经这么显示，后台却另来一套 → 改用同一个 `fmt()` 并保留 `datetime` 属性。这条是**实拍**发现的，DOM 断言当时全绿；补了两条回归断言（板块名 + 时间形状）。
  3. **「全板块」渲染成空链接**：`names.get(id) ?? id ?? '全板块'` 在 `id === ''` 时取到空串——空串不是 nullish，兜底永远走不到。写成 `id === '' ? '全板块' : (names.get(id) ?? id)`。同类问题：板块过滤器原来显示 `tea` 而不是「茶馆」，审核人看的是名字不是主键。
  4. **`check-admin` 首版 102 通过 / 11 失败**，三条是脚本自己的错：取 row id 的查询漏了 `status='pending'`，把播种的已过审地板帖当成待审目标（于是「跨源那一下没改变状态」也假失败）；只读 fixture 的 pending 行没扫掉，卡片数变成 8；回执断言忘了带 `done=`。
- **`/admin` 的边界（都写在 `src/admin.ts` 头部注释里，不散到路由文件）**：唯一的秘密是 `ADMIN_KEY`；会话 cookie 是 `过期时刻.HMAC(ADMIN_KEY,'admin|'+过期时刻)`，**不含口令也不含 AUTH_SALT**，8 小时过期、`Path=/admin`（对 `/submit` 和前台路径一律不发），改口令即让所有已发 cookie 失效。口令比的是 sha256 摘要 + `constantTimeEqual`，不是原文。未登录给 **401** 而不是 200 的登录页，且页面上**一个待审字节都没有**——队列标题本身就是别人还没公开的话。限流 5 次失败 / 15 分钟按 `ip_hash` 计，**被挡住的那次不再写 `mod_log`**，否则脚本能把这张表灌满；限流只按来源，不牵连别的 IP。CSRF 三样：`SameSite=Strict`、CSP `form-action 'self'`、有 `Origin`/`Referer` 时比 host（没有就放行，否则老浏览器和命令行自测都被锁门外）。
- **审核台不渲染 Markdown**：正文以 `esc()` 之后的原文呈现（`white-space: pre-wrap`）。审核人要看的是作者到底提交了什么；渲染过的话，一段能骗过前台的 HTML 在后台会先咬审核人一口。命中词按切片包 `<mark>`，标记不会被原文里的尖括号带跑。命中**只排序、只高亮**，队列里没有「按词表拒绝」这个按钮。
- **D1 次数数得过来**：一次队列视图 = 3 次调用（队列 `batch()` 打包列表+COUNT、统计 `batch()`、最近处理），一次动作 = 1 次 `batch()`（状态迁移 + 回复所在楼的 `reply_count`/`last_reply_at` 结算 + `mod_log` 一行）。Free 档每次调用 50 次的额度用掉 3 次。
- **老数据不回填**：M-B2 期间提交的 pending 行没有扫过，`flag_level` 留在 0，队列尾部。重扫一遍等于把「别人语境的词表」追加判定到已经人工看过的位置上——人工看过就是看过，这条写进 `0003_flags.sql` 的注释。
- **`0003_flags.sql` 只能跑一次**：SQLite 没有 `ADD COLUMN IF NOT EXISTS`，重跑报 `duplicate column name`。故意不写幂等版本——幂等分支会把「跑没跑过」这件事藏起来。本地重来直接删 `.wrangler/state`。而 `rm -rf .wrangler` 在 dev 还在跑时报 `Device or resource busy`（cache/d1/kv/r2/observability 那几个 sqlite 被 workerd 占着）并且会把 server 弄死；正确顺序是先杀进程树（`Get-CimInstance Win32_Process -Filter "Name='workerd.exe'"` 看父 PID）再删。
- **`0004_reports.sql` 同样只能跑一次**：两条 `ALTER TABLE reports ADD COLUMN`。已有的本地库要么 `db:reset:local`，要么单独执行这一个文件；不要在 0003 已应用的库上重跑整串 `db:migrate:local`。`0005_attachments.sql` 是 `CREATE ... IF NOT EXISTS`，可以重复执行；`0006_board_notice_flags.sql` 是两条 `ADD COLUMN`，同样只能跑一次；`0007_boards_rebrand.sql` 是 UPDATE + INSERT ... ON CONFLICT，可以重复执行。
- **实拍**：in-app Browser 走通「口令进 → 队列（重词卡片排在最前、命中词高亮、chip 写着撞了几个词、每条三个动作）→ 处理一条 → 前台出现它 → 退出」。截图没有落盘（`docs/assets/` 里只有 M-B1 那 6 张），所以这一条只是过程记录，不是产物。
- **M-B3 没做的**：自动过审开关仍未做。举报入口、作者删自己的帖、页脚免责声明已在 M-B3.5 补上。

## M-B2 实测记录（2026-12-04，本地）

- **断言**：`check:local` **80 通过 / 0 失败**、`check:injection` **41 / 0**、`check:write` **114 / 0**，负例两台 **8 / 0**（always-fail 密钥）与 **7 / 0**（密钥未配置），合计 **250 条**。`npx tsc --noEmit` 干净。
- **Turnstile 测试密钥的坑（关键）**：官方 always-pass 密钥 `1x0000000000000000000000000000000AA` 实测对**任意非空 token 都返回 `success:true`**，垃圾串一样过；成功响应里 `hostname` 恒为 `example.com`。所以 ① 空 token 与超 2048 字符的 token 必须在发请求之前就在代码里判负，② 拒绝分支只能靠第二台实例（`-b TURNSTILE_SECRET=2x…AA`，官方 always-fail）证明，本机主实例永远走不到。域名白名单因此写成 `example.com | SITE_HOST`，否则线上自测会把好流量全拒掉。
- **一次提交两次 D1 查询**：额度用一条带标量子查询的 `SELECT` 一次取回（小时/日/待审/昵称/访客/上一条时间/板块状态），加一次 `INSERT` 的 `.run()`。`batch()` 在这里不省额度——标量子查询已经把 7 个数压成 1 次调用。
- **`formBytesMax` 为什么是 256 KB**：urlencoded 把一个 CJK 字符展成 9 字节（实测 20001 个中文字 ≈ 180 KB）。字节上限若贴着字符上限设，`body 20000 字` 这条永远撞不到，报出来的会是 413 而不是 `?e=long`。现在 19000 字中文正文（约 170 KB 编码后）正常入库，320 KB 才 413。
- **跑出来的四条真缺陷**：
  1. **蜜罐逻辑反了**：`form.get('_hp') !== ''` 在字段缺失时为真（`null !== ''`），会把所有正常提交当成机器人丢掉。改成 `(form.get('_hp') ?? '') !== ''`。
  2. **回帖能绕开只读板块**：锁只看表单里的 `board`，而那玩意攻击者可写。改成按帖子自己所在的板块判定（`target_board_open` 子查询 keyed off `posts.board_id`），归档区那条 id 900 的负例现在稳定返回 `?e=locked`。
  3. **匿名帖共用一个昵称桶**：留空昵称时哈希的是常量「匿名」，于是全站匿名发帖互相顶额度，第 7 个匿名访客就被第 1 个挡了。现在匿名帖 `nick_hash` 存 NULL，昵称桶只在真的署名时生效。
  4. **最小间隔取错基准**：`ip_last || visitor_last` 取的是「存在」而不是「较新」，换个 cookie 就能绕过 60 秒。改成按字典序取更大者（`created_at` 统一是 `YYYY-MM-DDTHH:mm:ss.SSSZ`，字典序等于时间序）。
- **Turnstile 脚本没引 = 假绿**：只读套件一开始「没有 script」全过，其实是因为表单根本没引 `api.js`，控件永远渲染不出来。补上脚本标签后，断言口径改成「零自有 JS」：内联 script 必须为 0，外部 script 只允许 `challenges.cloudflare.com/turnstile/v0/api.js`（M-B3.6 起再加一个本站例外 `/assets/compose.js`）。**「断言通过」不等于「功能存在」**，这类负向断言尤其要人工看一眼页面。
- **窗口是行不是计数器**：小时桶 6 / 日桶 12 / 待审桶 8 / 昵称桶 6 / 访客桶 10 / 最小间隔 60 秒，每个场景一个 TEST-NET IP（`203.0.113.x`），播种 43 行一条 `INSERT` 搞定，收口用一条 `SELECT`。脚本可反复跑：先按 id 段与 ip_hash 扫掉上一次痕迹。
- **待审不可见仍然成立**：写进去的 pending 帖子/回复在板块页、主板、RSS、sitemap、帖子页五处出口都不出现；pending 回复不顶 `reply_count` 也不动 `last_reply_at`。
- **PRG 不回显**：`?e=` 只认固定码表，塞任意串只会拿到那句兜底提示；错误页里不含配置细节（未配置时 503 的 body 不提 `AUTH_SALT` / `PLACEHOLDER`，原因只 `console.warn`）。
- **UI 未实拍**：M-B2 只跑了 DOM 层断言（表单字段、蜜罐、`_t`、站点密钥与 `api.js`、`noscript` 说明），没有截图形化后的 Turnstile 控件——那需要真实站点密钥与浏览器交互，留到 M-B4 上线后手工过一遍。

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
- **`/log` 迁移现状**：`node scripts/import-logs.mjs` 的真实输出是「扫描 1 个文件 → 导入 0 篇 → 跳过 `2026-12-03-log-format.md`：status=draft」。**作品集现在没有已发布文章可搬**，所以导入产物 `migrations-local/0004_import_logs.sql` 不入库；它也不能放回 `migrations/`，否则 Wrangler 会把它当成待应用迁移。M-B4 前那篇若还是 draft，`/log/*` 的 301 只能先指向板块页。
- **实拍**：无头 Edge 158.0.4370.45 + CDP，`document.fonts.status = loaded`，1280×900 与 390×844 两档共 6 张，落在 `docs/assets/m-b1-*.png`。390 档没有横向溢出，代码块自己横滚。

## 注入面实测（2026-12-04，本地）

`npm run check:injection` → **41 通过 / 0 失败**（当时连同 `check:local` 的 77 条共 118 条；M-B2 里 `check:local` 涨到 80 条，见下面）。探针在 `scripts/fixtures-injection.sql`，全部故意 approved——它们要出现在输出上才有意义。

- **顶得住的**：`<script>`、`<img onerror>`、`<?php` 一律变成可见文字；`"><script>` 顶不出属性；`]]>` 被 `esc()` 拆成 `]]&gt;`。协议白名单挡住了 `javascript:`、`data:text/html;base64,…`，也挡住 **HTML 实体写法** `&#106;avascript:` 与 `&#0000106;avascript:`——marked 解完实体仍过不了 `^https?://`。回帖里 4 条链接只留前 2 条，第 3、4 条降级成文字。
- **响应头**：标题塞 `CR LF` 和 `Set-Cookie:` 之后，头值里没有 CR/LF、没有多出的 Set-Cookie、每条响应仍是 10 个头。怪 slug `../weird]]>&` 在路由正则处就 404，进 sitemap 时被 `encodeURIComponent` 成 `%2Fweird%5D%5D%3E%26`。
- **一条真缺陷**：C0 控制字符能一路走进 RSS。`esc()` 原来只管 `& < > " '`，`char(1)` 原样输出，`System.Xml` 报「无效字符」——**一条帖子就能让整份订阅废掉**。修法是在唯一出口 `esc()` 里删 C0（留 `\t\n\r`）；Markdown 侧因为 marked 自己只处理 `& < >`，所以在进解析器之前 `stripC0(src)`。修后 RSS 与 sitemap 严格解析都过。M-B2 的写入口还要再挡一层（标题里的换行与空白折叠），出口清理只是给老数据兜底。
- **一条假警报，值得记**：先前用 `[xml](Get-Content -Raw $f)` 校验，UTF-8 文件被 Windows PowerShell 5.1 按 cp936 读，中文字节吞掉后面的 `<`，报「开始标记 title 与结束标记 item 不匹配」。改用 `XmlDocument.Load()`（按 XML 声明里的 encoding 自己解码）就干净了。**和 curl 那个坑同源：这台机器上凡是过 shell 文本通道的中文都不可信，要么让 node 直接读写文件，要么显式指定解码。**

## 审核词库从哪来（2026-12-04，本地实测）

上游是 [konsheng/Sensitive-lexicon](https://github.com/konsheng/Sensitive-lexicon)，**MIT**，钉在 commit `68a595f`（`main`，提交时间 2026-11-07T08:04:32Z，抓取于 2026-12-04；4425 star，仓库 578 KB）。格式就是 UTF-8 一行一词，README 自己建议 DFA / Trie 匹配。产物由 `node scripts/import-lexicon.mjs` 生成（要 `gh` CLI：本机 node 的 fetch 不走代理，gh 走），上游 MIT 原文留在 `lexicon/LICENSE.upstream.txt`。

- **只吃 13 张分类小表**（并集去重 3775 条），落定 **deny 1119 / priority 2517 / allow 3**。大表一律不吃，理由都是实测的：零时-Tencent 去重 41789 条里有 **465 个单字**、1069 条带空格或通配，还有「边防」这种常用词；网易前端 7746 条里 43 个单字；非法网址 14594 条全是域名 URL——链接规则已经管这块；GFW补充 6171 条。**微信输入法内置词库 26.11.7** 去重 13363 条、简繁成对、是最新的一手，但与我们这 13 表只重合 **86 条**，以后要扩覆盖就从它补，不要拿零时补。
- **分桶**：deny = 色情 / 暴恐 / 涉枪涉爆（个人站上没有正当出现场景）；priority = 政治 / 反动 / 民生 / 贪腐 / 疫情 / 广告 / 其他。**政治类一律不判负**——先审后放已经兜住风险，命中只代表「我先看一眼」，不代表「这条不能发」；这条线不该由一张别人的词表替站点决定。
- **噪声规则**（每一项挡掉多少，脚本会打成表格）：单字丢、含空格/通配/冒号/括号/斜杠的复合模式丢（如 `出售炸药 电话`）、纯数字丢、跨表重复丢、同表重复丢。
- **拼音缩写必须卡词边界**（这条最费手）：第一版按纯子串匹配，自查本仓库 24 个源文件就命中 12 个词——`www`、`js`、`sm`、`av`、`bt`、`rfa`、`ma`、`ly` 全是拼音首字母式条目，加上「网络」「复制」「限量」。改法是：纯字母且 ≤3 个字符的条目一律丢（光「其他词库」就丢 18 条），≥4 个字符的加 `~` 前缀，**匹配器要按词边界处理带 `~` 的词**。补完规则、再用 `allow.txt` 摘掉那三个中文误伤之后，同一轮自查 **命中 0 个词**。
- **体积**（`ls -l` 的真实字节数）：`lexicon/deny.txt` 14 860、`lexicon/priority.txt` 27 842、`lexicon/allow.txt` 402；编译进 bundle 的 `src/lexicon-data.ts` 49 873。跟着 Functions 代码走，不占 D1 额度、不在请求里联网。10 ms CPU 预算下，词表在 isolate 里编成 trie 一次并缓存，扫描长度设上限（`SCAN_LIMIT = 8000`），超限部分照常入库、只在 flags 里记一个 `x:1`。实测最坏输入 **0.61 ms/次**，见下面的 M-B3 记录。
- 上游的 `Organized/`「整理版」目录现在是空的（`政治类型.txt` 只有 1 字节，README 写「即将迎来重大更新」）；`ThirdPartyCompatibleFormats/TrChat/SensitiveLexicon.json` 是 `{lastUpdateDate:"2025-07-25", words:[…]}` 的扁平表、没分类，都不采用。
- **M-B3.5 的自查误伤**：举报理由码第一版写 `porn`，命中 `~porn`；改 `adult` 又命中 `~adult`。最后用 `nsfw`（上游没有），展示仍是「色情」，`allow.txt` 保持 3 条不动。理由码是内部枚举，不该为了自查数字去牺牲真实内容的匹配。
- **还没做的**：简繁互通（上游个别表自带繁体对，我们不做转换）、`法1轮2功` 这类字符插入混淆（靠匹配器的规范化，M-B3 定口径）、以及 `allow.txt` 的长期维护——词表是别人的语境，站是我的语境，误伤只会随内容增多而冒出来，所以自查脚本要定期重跑，命中数不是 0 就是提示。

## 里程碑

> 表中 M-B0–M-B3.11 的「未推」是当时记录；这些代码现已全部合并进 `main 7282cb7` 并由 B4.16 生产部署。B4.4–B4.16 的当前状态以上方生产状态和对应小节为准。

| 步 | 内容 | 状态 |
| --- | --- | --- |
| M-B0 | 脚手架、本地 Functions + D1 跑通写入→读回、官方额度核实 | 完成（本地，未推） |
| M-B1 | 只读论坛：三层页面 SSR、把 `/log` 文章灌进 D1、RSS/sitemap/404 | 完成（本地，未推）。`/log` 灌数据这步没东西可搬，见上面的实测 |
| M-B1+ | 注入面扫描：HTML / XML / 响应头三条输出路径 | 完成（本地，未推）。41 条断言，修掉 C0 进 RSS 这一条 |
| M-B2 | 写入与防刷：发帖/回帖（昵称可留空即「匿名」）、Turnstile、蜜罐、三维度滑动窗口、`pending` 每日上限、楼主 cookie | 完成（本地，未推）。114 条写入断言 + 15 条负例，修掉蜜罐反向、只读板块绕过、匿名共用昵称桶、最小间隔取错基准四条 |
| M-B3 | 审核台 `/admin`：待审队列按 flags 排序 + 命中高亮、通过/驳回/删除写进 mod_log、提交时扫词落 flags | 完成（本地，未推）。词库 deny 1119 / priority 2517 / allow 3，匹配器 61 条 + 审核台 115 条断言；写路径仍 2 次 D1，最坏扫描 0.61 ms。举报/删帖/免责在 M-B3.5 补上；自动过审仍未做 |
| M-B3.5 | 举报入口 + 作者删帖 + 页脚免责：只报已过审内容、同目标/每日上限、审核台三动作、签名 cookie 删自己的帖 | 完成（本地，未推）。125 条断言；反向验证 4 条预期失败；举报/删帖各 2 次 D1，审核台 4 次 |
| M-B3.6 | 图片（R2 + 先审 + 2MB + EXIF/PNG 剥离）+ 发帖工具栏/颜文字 + 干净纯文本回帖自动放行 | 完成（本地，未推）。70 条 media 断言，总 628；反向验证 11 + 4 条预期失败；2MB 剥离本机 0.9–1.8 ms，线上 10 ms 待复核 |
| M-B3.7 | 美术升级（本地 www 窗口语言）+ 文字工具折叠命令 + 16 个颜文字 | 完成（本地，未推）。总 633；check:local 83 / media 72；浏览器实测折叠与插入；两张截图（M-B3.8 已把工具折叠改成内容折叠） |
| M-B3.8 | 修正：Markdown 内容折叠命令 + 去昵称/武侠别名 + 二进制铺满 + 下一贴不出窗口 | 完成（本地，未推）。总 633；check:write 132 / media 76；866 宽实测；三张截图 |
| M-B3.9 | 分区：最热/最新、公告栏、置顶/精华与审核台管理、上一贴/下一贴只在本区 | 完成（本地，未推）。总 658；check:local 92 / admin 131；866 两张截图 |
| M-B3.10 | 收掉装饰性副标题，窗口/页头标题改为说明类 | 完成（本地，未推）。总 658；check:local 92 / 首页+热榜+技术区 866 三张 |
| M-B3.11 | 板块调整：技术→武艺、新开心法、顶部导航只留回草阁 | 完成（本地，未推）。总 663；check:local 97；三张 866 截图 |
| M-B3.12 | 改名小竹峰 BBS；茶馆→静竹轩、日志→望月台、归档区→藏经阁；页脚免责居中重写 | 完成（本地，已推 c9b3a20）。总 663；四张 866 截图 |
| B4.1 | 生产安全审计：密钥隔离、BBS_ENV 门禁、后台/身份加固、图片 no-store、专项测试与运维文档 | 完成（已推 afe5712）。总 715；security 50 |
| B4.2 | Pages 生产部署：wrangler 生产绑定、D1 APAC、R2、7 条迁移（现为 `0001–0010`）、Secrets/Turnstile/自定义域 | 完成（已推 b275e44）。线上冒烟通过 |
| B4.3 | 干净主题自动放行、0008 公告文案、界面政策文案同步 | 完成（已推 3159c82；0008 已应用，现账本到 0010）。总 718；write 135 |
| B4.4 | 全页 01 底纹、入站须知弹层、文案收敛、0009 公告 | 已上线（随 B4.16）；0009 已应用。总 725；security 57 |
| B4.5 | 楼主/层级/引用、浏览量、作者编辑（编辑回待审）、0010 | 已上线（随 B4.16）；0010 已应用。总 761；thread 36 |
| B4.6 | 全站公告、板块定位/公告重写、去 hero 小字、论坛式页脚 | 已上线（随 B4.7/B4.16）。总 762；local 98 |
| B4.7 | 底纹改回 personal-site 的连续哈希 0/1 流 | 完成（e07816b 已上线）。本地验证 98/57 |
| B4.8 | 静态 CSS 加版本号，避免新 HTML 配旧缓存 | 完成（B4.9 一起推）。local 99；总 763 |
| B4.9 | 32×32「竹」favicon（SVG+PNG）与图标版本号 | 完成（已推 72b7cc3）。local 102；总 766 |
| B4.10 | 去跑马灯/01 图案、纯黑顶底、全站公告改为论坛状态 | 完成（B4.11 一起推）。local 102；总 766 |
| B4.11 | 去 top 斜纹，01 只铺 main，页脚 flex 贴底 | 完成（B4.12 一起推）。local 102；总 766 |
| B4.12 | 发帖/回复确认弹层，Turnstile 移入并懒渲染 | 完成（B4.13 一起推）。media 79；总 769 |
| B4.13 | 五个板块线框小图标（列表 + 板块页） | 完成（165685c，canonical 已提升）。local 104；总 771 |
| B4.14 | 静态 CSS/JS/favicon 改带版本文件名，绕开按路径缓存 | 完成（4c9d12d 已上线）。local 104；总 771 |
| B4.15 | 站长发文 `/admin/write`：固定署名、直接过审、发布即置顶/精华 | 已上线（随 B4.16）。admin 139；总 779 |
| B4.16 | 站长全站公开表单：`bbs_owner` 会话、分区发主题/回复、固定署名/置顶 | 已上线（main 7282cb7 / Pages 1994c83e）。admin 153；总 793 |
| B5.1 | `author_role`、历史日志回填、统一站长写入、站长徽标 | 已推 `b5-admin-identity`，未合并 main。`0011` 仅本地；admin 158 |
| B5.2 | `/admin/content` 全量查询/筛选/分页、编辑/删除/置顶/加精 | 已推分支，未合并。admin-content 82（B5.6 后） |
| B5.3 | 登录默认匿名、站长身份开关、`admin_sessions`、退出撤销 | 已推分支，未合并。`0012` 仅本地；identity 65 |
| B5.4 | `mod_log.actor_name`、管理员动作审计、`/admin/log` | 已推分支，未合并。admin 169 |
| B5.5 | 后台导航整理与日志页 | 已推分支，未合并 |
| B5.6 | 回复查询要求父帖 approved；三条删除路径软删回复；删除返回值修正 | 已推分支，未合并。admin-content 82 |
| B5.7 | 个性化公开页 `private, no-store` + `Vary: Cookie` | 已推分支并进入 PR #1；未合并。 |
| B5.8 | 站长/访客作者/匿名三类缓存响应头专项 | 已推分支并进入 PR #1；未合并。identity 65 |
| B5.9 | 待审回复父帖边界、审核删帖软删回复、无变更不记成功日志 | 已推分支并进入 PR #1；未合并。admin 196 |
| M-B4 | 上线：Pages 项目 + 自定义域 + 密钥与 D1/R2 绑定；作品集 301 与静态 `/log` 退役 | 部分完成：BBS 已上线；作品集 `/log` 301 未完成（`www.304307.xyz/log/log-format` 当前 404） |

每步本地提交，推送和部署单独确认。

## 安全基线（写代码时对照的清单）

- SQL 全部 `prepare().bind()`，没有字符串拼接。
- 进 HTML / XML 的一律过 `esc()`，它是唯一出口：既转义 `& < > " '`，也删掉 C0 控制字符（`char(1)` 进 RSS 会让整份订阅解析失败，实测过）。Markdown 渲染沿用作品集里那个「`html` token 直接转义」的覆盖，用户写的原始 HTML 只会变成可见文字。
- **校验只在服务端**。前端任何检查都能被 `curl` 绕过，只能算体验，不算边界。页面只有发帖工具栏这一小段本站静态 JS；它不碰 DOM 注入，只对 `textarea` 做 `setRangeText`。其余页面仍然没有自有 JS，也就没有 `innerHTML` 这类注入落点。
- 链接最多 2 条，`rel="nofollow ugc noopener"`；只放 `^https?://`（HTML 实体写法在 marked 解完实体后照样被挡）；不许图片、不许 iframe（CSP 也拦着）。
- CSP `default-src 'none'`，只放开 challenges.cloudflare.com 的脚本与框架；`form-action 'self'`。静态侧写在 `_headers`，函数侧写在 `src/render.ts`，两份保持一致（`_headers` 管不到 Functions）。
- **写入路径的边界（M-B2 / M-B3.6 落地版）**：`POST /submit` 只认 POST（其余 405 + `Allow: POST`）；`Content-Type` 不是 urlencoded / multipart → 415；urlencoded 体超 256 KB 或 multipart 超 4 MB → 413；multipart 单图 >2 MB 或 magic 不对 → `?e=img`；返回值一律走 303 + 固定错误码表，用户可控文本不进 HTML、也不回显。蜜罐命中当「成功」处理（假回执，不落库），超限是明确拒绝而不是截断放行。CSRF 靠三样：CSP `form-action 'self'`、cookie `SameSite=Lax`（跨站 POST 带不上）、以及签名 cookie 本身只授予「这是我发过的」而不是任何权限；没有再叠一层 `Origin` 校验——它能挡的东西这三样已经挡了。
- **举报路径的边界（M-B3.5 落地版）**：只报 approved 目标（回复还要求楼上 approved），其余一律 404；只吃 urlencoded、32 KB；理由固定枚举；说明/联系方式清洗后落库；`ip_hash` 按 UTC 日滚动、不存原始 IP；同目标当天去重、每来源每日 10 条；举报页 no-store/noindex、零自有 JS；审核台以转义原文展示，不渲染 Markdown。
- **图片路径的边界（M-B3.6 落地版）**：magic 嗅探决定 MIME，不信浏览器；只收 JPEG/PNG/WebP/GIF，SVG 拒收；单图 ≤2 MB、multipart ≤4 MB；JPEG 剥 APP1/APP2/APP13/COM、PNG 剥 tEXt/zTXt/iTXt/eXIf，WebP/GIF 先原样。R2 key 是随机 UUID + 扩展名，不含原文件名；D1 只存元数据。公开 `/img` 只看目标 `approved`（回复还要求楼上 approved），其余 404；审核 `/admin/image` 只认 `/admin` 会话且同时要求后台门禁开放。两条路由都带 `nosniff`，均 `no-store`（公开图在 B4.1 从 5 分钟改为不缓存）。R2 绑定缺失时图片入口关闭，文字帖照常。
- **回帖自动放行的边界（M-B3.6）**：只对 `intent=reply`、无图、无 `http(s)://` 链接、词表零命中的内容生效；主题帖、图片、链接、命中词全部 `pending`。自动放行仍走 Turnstile、蜜罐、时间戳、三维度窗口和 IP/访客额度；同一次 batch 结算楼上并写 `mod_log(auto_approve, system, clean_reply)`。没有做「按昵称信任」或「按作者历史信任」——那是另一种后门。
- **发帖工具栏的边界（M-B3.6）**：`/assets/compose.js` 是唯一自有 JS，静态同源、不发起网络请求，只读 `data-*` 固定片段并调用 `setRangeText`；页面 CSP `script-src 'self' https://challenges.cloudflare.com`，没有内联脚本；断言检查脚本里没有 `innerHTML`/`eval(`/`fetch(`。读帖页不需要它。
- **分区排序 / 公告 / 置顶 / 精华的边界（M-B3.9）**：排序只认 `hot|new` 两个常量，order 字符串由代码选，用户输入不进 SQL；上一贴/下一贴按 `board_id` 过滤。公告走 `/admin` 会话 + 同源 + 1000 字上限，前台 `esc()` + `pre-wrap`。置顶/精华只改 `status='approved'`，列名来自常量映射，动作写 `mod_log`；审核台的公告/标记表单用 `op` 字段，不复用内容动作的 `action` 枚举。
- **作者删帖的边界（M-B3.5 落地版）**：只认 POST、urlencoded、8 KB；身份是 HMAC 签名的 `bbs_vid`，服务端只存 `author_hash`；pending/approved 可删、deleted 幂等、rejected 403；删回复结算楼上；没有/伪造 cookie 一律 403；`mod_log` 记 actor=author、reason=self；CSRF 靠 `SameSite=Lax`（跨站 POST 带不上 cookie），没有再加 Origin 校验。
- **审核台的边界（M-B3 落地版）**：`ADMIN_KEY` 没配或还是占位值 → `/admin` 全站 503，前台读帖不受影响（原因只 `console.warn`，页面上不写缺了哪个变量）。会话是 `ADMIN_KEY` 签的 HMAC，不含口令也不含 `AUTH_SALT`，`Path=/admin` + `HttpOnly` + `SameSite=Strict` + https 下 `Secure`，8 小时；未登录 401 且不含任何待审字节；动作只吃 urlencoded（>8 KB → 415）并校验 `action`/`kind`/`id` 三个枚举与形状，非法参数退回 `?e=bad`，不进 SQL 也不进 HTML。`mod_log` 记动作和 `ip_hash`，不记原始 IP。审核页一律 `Cache-Control: no-store` + `X-Robots-Tag: noindex, nofollow` + `<meta name="robots">`（`adminHtml()` 统一带，不靠调用方记得传）。
- **审核台举报动作的边界（M-B3.5）**：与队列动作共用会话、同源检查和枚举校验；`delete_target` 只认举报行里存的 `target_type`/`target_id`，不认表单隐藏字段；只删 pending/approved，删回复结算；目标已删除/驳回时只结案；举报动作把举报理由写进 `mod_log.reason`，从举报删内容写 `from_report`。
- 不存原始 IP、不存明文楼主凭据，两者都是加盐 sha256；IP 哈希按 UTC 日滚动，访客 cookie 的 HMAC 签名不滚（作者删自己的帖靠它，别名也由它派生）。`nick_hash` 从 M-B3.8 起不再写入。
- `AUTH_SALT` 没配就拒绝写入，而不是退化成固定盐。
- **不做浏览器指纹**。它要发帖页跑采集脚本（超出那一段静态工具栏），是「标识」而不是「锁定」（脚本农场随机化即废，抗指纹浏览器让正常访客彼此雷同），而且设备标识放在自己域名下的公开站上还得额外写隐私说明。防重复冲击靠 Turnstile + 按 IP 哈希 / 昵称 / 服务端签名 cookie 三个维度的滑动窗口，外加 `pending` 每 IP 每日上限——主题/图片/链接先审决定了冲击波灌不满整个站点；干净回复自动放行则靠 Turnstile、窗口和事后的举报/作者删除/管理员删除兜底。
- UA、`sec-ch-ua`、`Accept-Language` 这类**服务端本来就看得到的头**可以哈希成一个软权重，只用来调低限流阈值，不用于识别身份；不为此加一行 JS。

## 已知代价 / 没定的事

- `fusion-pixel-12px-mono-zh_hans.woff2` 是 **689 KB**（实测文件大小）。VT323 和 JetBrains Mono 都没有中文字形，中文只能靠它；子集化（按常用字裁）值得做，但会牺牲生僻字，先按原样上线。
- 自动放行的直接后果是「词典抓不到的干净垃圾」会直接上线。现在无图、无链接、零命中的主题与回复都自动发布；图片、链接、命中词仍全审。这个规则不依赖身份；靠举报、作者删帖和管理员删除兜底。`settings` 表里还没有自动过审开关——要按昵称/作者信任再开，得先另做身份。
- 图片：驳回/删除后的 R2 对象不立即删，会占存储；需要时再加一个按 `attachments` 对账的 GC 脚本。WebP/GIF 的 EXIF/文本块先原样；每帖 1 张、没有缩略图/尺寸/多图。公开图已 `no-store`，删除后下一次请求即 404；浏览器内存里已下载的副本无法远程收回。
- 2 MB 图在 Free 档 10 ms CPU 里的余量未在生产 workerd 实测；本机只测了 `strip*` 0.9–1.8 ms，multipart 解析没有单独计。上线后若 1101/超时，先降单图上限或上 Paid。
- 发帖工具栏是页面唯一的自有 JS；读帖仍无 JS。它依赖 `setRangeText`，老浏览器可能不支持；没有做降级插入（不点按钮也能手写 Markdown）。
- 颜文字依赖系统符号字体（Segoe UI Symbol / Apple Symbols / Noto Sans Symbols 2）回退；截图里已把带方框的字形换掉，但不同系统仍可能有差异。
- 干净回复自动放行意味着「词典没命中的广告/骚扰」可以直达前台；这是按你的口径做的取舍，不是漏掉了审核。
- 分区热榜只按回复数，没有浏览量；公告只支持纯文本；置顶/精华只对已过审帖生效；审核台只列最近 12 条已过审帖。
- 审核台是「一个人看队列」的设计：没有角色、没有批量操作、没有撤回。真到需要多人或撤销时再改，现在加等于猜需求。
- 页脚免责与举报入口已补（M-B3.5）。删帖身份绑定发帖时那枚 cookie：换设备/清 cookie 就删不了；没有做每帖删除密码。待审帖作者能通过 `POST /delete` 收回，但前台看不到它，页面上没有入口。
- 举报只按 IP 哈希限流，没有绑定访客 cookie；同一人换 IP 仍可再报（每天 10 条/来源）。举报列表只显示最近 20 条，没有分页与批量处理；举报不进词库扫描（理由是枚举，说明是审核员看的原文）。
