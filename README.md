# 青竹论坛 · Qingzhu BBS

一个黑白终端风、服务端渲染的轻量论坛，跑在 **Cloudflare Pages Functions + D1 + R2** 上。读帖不需要 JavaScript；访客全匿名，系统分配武侠风别名；干净内容自动发布，带图、带链接或命中审核词表的内容先审后放。

它适合个人站长、兴趣小组和小型社区：没有用户注册系统，没有独立服务器，部署后主要成本是 Cloudflare 免费额度内的 Pages、D1 与 R2。

> 本项目原为个人站点自用论坛，现整理为开源版本。仓库中的域名、站长名和数据库 ID 都是占位示例，部署前请按下面教程换成自己的。

## 功能

- **三层结构**：板块 → 主题 → 回复；板块在 URL 中（`/b/<board>`），主题按楼号访问（`/post/<id>`）。
- **板块**：静竹轩、武艺、心法、望月台、藏经阁（只读归档）；支持最新/最热排序、置顶、精华、板块公告。
- **匿名身份**：服务端签名 Cookie 分配稳定别名；同一浏览器保持同一别名，作者可凭 Cookie 删除自己的帖子。
- **审核**：图片、链接与词表命中进入待审；干净的纯文本主题与回复自动发布。管理员后台处理待审、举报、置顶、加精、编辑与删除。
- **图片**：每帖/回复一张，JPEG/PNG/WebP/GIF，单张不超过 2 MB；服务端嗅探文件类型、剥离 JPEG/PNG 的 EXIF/GPS，图片字节存 R2，未过审图片公开访问返回 404。
- **防刷**：Turnstile 服务端校验、蜜罐字段、表单时间戳、IP 哈希与 Cookie 两维限流、待审每日上限。
- **站长身份**：管理员登录后可选择以站长身份发帖；默认匿名，站长 Cookie 与后台会话分离。
- **订阅与索引**：RSS、Sitemap、canonical、Open Graph 与安全响应头。
- **发帖工具栏**：Markdown 快捷插入与颜文字；这是读帖之外唯一的自有前端脚本。

## 技术栈

| 层 | 选择 |
| --- | --- |
| 托管 | Cloudflare Pages |
| 服务端 | Pages Functions（TypeScript） |
| 数据库 | Cloudflare D1（SQLite） |
| 图片 | Cloudflare R2 |
| 人机校验 | Cloudflare Turnstile |
| 渲染 | 服务端 HTML；Markdown 在请求期渲染 |
| 本地开发 | Wrangler Pages Dev，本地模拟 D1/R2 |

## 部署前必须改的占位值

先全局搜索并替换这些示例值：

| 位置 | 示例值 | 换成 |
| --- | --- | --- |
| `src/site-config.ts` | `https://bbs.example.com`、`bbs.example.com` | 你的论坛正式域名 |
| `src/site-config.ts` | `https://example.com/` | 你的主站地址；没有主站可填论坛首页 `/` |
| `src/owner-identity.ts` | `站长` | 站长公开展示名 |
| `wrangler.json` | `00000000-0000-0000-0000-000000000000` | 你创建的 D1 数据库 ID |
| `wrangler.json` | `qingzhu-bbs`、`bbs`、`bbs-media` | 可保留，也可改成自己的项目/库/桶名；改名后命令同步改 |

`SITE_HOST` 必须与 Turnstile 后台填写的 Hostname、正式访问域名完全一致。生产环境会校验 Turnstile 返回的 hostname，不一致时发帖会被拒绝，这是故意的安全设计。

## 本地运行

### 1. 准备环境

- Node.js 20 或更新版本（推荐 22）
- npm
- 一个 Cloudflare 账号（只本地试跑可先不登录）

```bash
git clone https://github.com/XueQi-Lu/qingzhu-bbs.git
cd qingzhu-bbs
npm install
cp .dev.vars.example .dev.vars
```

Windows PowerShell 复制文件：

```powershell
Copy-Item .dev.vars.example .dev.vars
```

`.dev.vars` 已被 Git 忽略。模板里是本地专用盐、本地管理员口令和 Turnstile 官方测试密钥，**绝不能用于生产**；生产门禁会拒绝这些已知值。

### 2. 初始化本地数据库

```bash
npm run db:reset:local
npm run db:fixture:local
```

- `db:reset:local` 删除本地 `.wrangler` 状态并依次执行 `migrations/0001` 到 `0012`。
- `db:fixture:local` 写入演示数据，只用于本地。
- `db:reset:local` 使用 POSIX `rm -rf`；Windows 请在 Git Bash 中运行，或手动删除 `.wrangler` 后运行 `npm run db:migrate:local`。

### 3. 启动

```bash
npm run dev
```

打开 <http://127.0.0.1:8787>。本地管理员后台是 <http://127.0.0.1:8787/admin>，口令见 `.dev.vars` 的 `ADMIN_KEY`。

注意：同一份 `.wrangler/state` 同时只能跑一个 dev 服务。端口被占用时先停掉旧进程，不要并行起两个 Wrangler。

### 4. 本地检查

dev 服务运行期间，另开终端按需执行：

```bash
npm run typecheck
npm run check:local
npm run check:security
npm run check:lexicon
npm run lexicon:check
```

其余 `check:*` 脚本会播种测试数据并清理，适合改动对应功能后运行。不要把 fixture 或检查脚本指向生产数据库。

## 部署到 Cloudflare（详细教程）

下面以 GitHub 仓库连接 Cloudflare Pages 为主线。顺序不要颠倒：先建 D1/R2 和 Turnstile，再填绑定与 Secrets，最后部署和绑域名。

### 第 1 步：Fork 或克隆仓库

Fork 本仓库，或把代码推到你自己的 GitHub 仓库。先完成“部署前必须改的占位值”，尤其是 `src/site-config.ts` 的正式域名。

### 第 2 步：登录 Wrangler

```bash
npx wrangler login
npx wrangler whoami
```

确认登录的是要部署的 Cloudflare 账号。

### 第 3 步：创建 D1 数据库

```bash
npx wrangler d1 create bbs
```

命令会输出 `database_id`。把 ID 填入 `wrangler.json` 的 `d1_databases[0].database_id`，替换全零占位 UUID。绑定名必须保持 `BBS_DB`，除非你同步修改代码。

如果改了数据库名，`wrangler.json` 的 `database_name` 和后续所有 `wrangler d1 ... bbs` 命令都要一起改。

### 第 4 步：创建 R2 图片桶

```bash
npx wrangler r2 bucket create bbs-media
```

`wrangler.json` 中绑定名是 `BBS_MEDIA`，桶名默认 `bbs-media`。不绑 R2 时文字帖仍可用，但图片上传入口会关闭。

### 第 5 步：对生产 D1 执行迁移

先确认 `wrangler.json` 已填真实 D1 ID，再执行：

```bash
npx wrangler d1 migrations apply bbs --remote
npx wrangler d1 migrations list bbs --remote
```

这会按顺序应用 `migrations/` 下的迁移。以后升级时先备份，再对新增迁移重复执行 `migrations apply`；不要手工改已应用的旧迁移文件。

> 仓库的 `npm run db:migrate:remote` 是故意失败的保护命令，防止误把本地脚本当生产迁移流程。生产只用上面的 Wrangler migrations 命令。

### 第 6 步：创建 Turnstile

1. 打开 Cloudflare Dashboard → **Turnstile** → **Add site**。
2. Hostname 填你的论坛域名，例如 `bbs.example.com`，不要带 `https://` 和路径。
3. Widget 模式选 **Managed**。
4. 保存生成的 **Site Key** 与 **Secret Key**。正式密钥以 `0x` 开头；`1x/2x/3x` 是测试密钥，生产会被拒绝。

如果还要用 `*.pages.dev` 预览域名发帖，需要把预览域名也加入 Turnstile，并理解生产 hostname 校验只认 `SITE_HOST`；正式站建议只开放自定义域名发帖。

### 第 7 步：创建 Pages 项目并连接 GitHub

1. Cloudflare Dashboard → **Workers & Pages** → **Create** → **Pages** → **Connect to Git**。
2. 授权 GitHub，选择你的仓库。
3. 构建设置：

   | 配置项 | 值 |
   | --- | --- |
   | Production branch | `main` |
   | Framework preset | `None` |
   | Build command | 留空，或 `npm run typecheck`（只做类型检查） |
   | Build output directory | `public` |
   | Root directory | `/` |

4. 先不要急着验收发帖；首次部署可能因 Secrets 未配置而只读，这是安全门禁的预期行为。

Pages 会读取仓库根目录的 `wrangler.json`，其中的 D1/R2 绑定应与第 3、4 步创建的资源一致。不要再在控制台建同名绑定覆盖它。

### 第 8 步：配置生产变量与 Secrets

在 Pages 项目 → **Settings** → **Environment variables** → **Production** 中配置：

| 名称 | 类型 | 要求 |
| --- | --- | --- |
| `BBS_ENV` | 变量 | 必须精确为 `production` |
| `AUTH_SALT` | Secret | 至少 32 个可打印 ASCII 字符，随机生成 |
| `ADMIN_KEY` | Secret | 至少 24 个可打印 ASCII 字符，随机生成，且不能与 `AUTH_SALT` 相同 |
| `TURNSTILE_SITEKEY` | 变量 | Turnstile 正式 Site Key，`0x` 开头 |
| `TURNSTILE_SECRET` | Secret | Turnstile 正式 Secret Key，`0x` 开头 |

生成随机值（在自己终端执行，不要把输出贴到聊天、提交或日志）：

```bash
openssl rand -base64 48
openssl rand -base64 36
```

也可以用 Wrangler 写入。项目名换成你的 Pages 项目名，命令会提示输入值：

```bash
npx wrangler pages secret put BBS_ENV --project-name qingzhu-bbs
npx wrangler pages secret put AUTH_SALT --project-name qingzhu-bbs
npx wrangler pages secret put ADMIN_KEY --project-name qingzhu-bbs
npx wrangler pages secret put TURNSTILE_SITEKEY --project-name qingzhu-bbs
npx wrangler pages secret put TURNSTILE_SECRET --project-name qingzhu-bbs
npx wrangler pages secret list --project-name qingzhu-bbs
```

修改变量或 Secrets 后必须重新部署一次才会生效。

### 第 9 步：绑定自定义域名

1. Pages 项目 → **Custom domains** → **Set up a custom domain**。
2. 输入与 `SITE_HOST` 相同的域名。
3. 域名在同一 Cloudflare 账号时通常自动写 DNS；外部 DNS 则按提示添加 CNAME 到 `<project>.pages.dev`。
4. 等证书签发完成，用 `https://你的域名/` 访问。

### 第 10 步：重新部署并验收

在 Pages 项目中对最新提交执行 **Retry deployment**，或向 `main` 推一个新提交。逐项检查：

- [ ] 首页、板块页、主题页能打开，静态 CSS/JS 正常。
- [ ] `/admin` 未登录时要求登录；用 `ADMIN_KEY` 能进入后台。
- [ ] 板块页出现 Turnstile；提交一条干净纯文本主题后能发布。
- [ ] 提交带链接或图片的主题后进入待审，后台能批准/拒绝。
- [ ] 图片批准后可见；未批准时直达图片 URL 返回 404。
- [ ] `/rss.xml`、`/sitemap.xml` 中的链接是你的正式域名。
- [ ] 举报、作者删帖、板块公告、置顶/精华可用。
- [ ] 浏览器控制台无 CSP 报错；响应带安全头。

如果页面能读但不能发帖，优先检查：`BBS_ENV` 是否精确为 `production`、两个随机 Secret 长度、Turnstile 是否正式 `0x` 密钥、Turnstile Hostname 与 `SITE_HOST` 是否一致、改完变量后是否重新部署。门禁失败时服务端日志会写原因，公开页面只显示固定提示。

## 日常运维

### 备份 D1

```bash
mkdir -p backups
npx wrangler d1 export bbs --remote --output=backups/bbs-$(date +%Y%m%d-%H%M).sql
```

备份文件包含帖子与审核数据，不要提交到公开仓库。恢复前先在新库演练，不要直接覆盖生产。

### 轮换管理员口令

重新生成 `ADMIN_KEY`，更新 Pages Secret 并重新部署。旧后台会话和站长 Cookie 会失效，需要重新登录。

### 轮换 AUTH_SALT

`AUTH_SALT` 影响访客 Cookie、作者删帖凭据、IP 哈希与登录限流。轮换后旧访客会被视为新访客，旧帖作者也无法凭旧 Cookie 删除。只在疑似泄露时轮换，并先备份。

### 临时关闭发言

把生产 `BBS_ENV` 改为非 `production` 的值（例如 `maintenance`）并重新部署：读帖保留，发帖、举报、删帖与后台敏感入口关闭。恢复时改回 `production` 并重新部署。

### 升级

1. 阅读上游变更与新增迁移。
2. 备份生产 D1。
3. 合并代码，先在本地跑迁移与检查脚本。
4. 对生产执行 `npx wrangler d1 migrations apply bbs --remote`。
5. 部署 Pages 并做冒烟验收。

## 目录结构

```text
qingzhu-bbs/
├── functions/          # Pages Functions 路由入口
├── src/                # 服务端逻辑：渲染、写入、审核、后台、安全
│   └── site-config.ts  # 部署者要改的域名与主站地址
├── public/             # 静态 CSS/JS、字体、favicon、404
├── migrations/         # D1 迁移，0001–0012
├── lexicon/            # 审核词表与上游许可
├── scripts/            # 本地 fixture 与检查脚本
├── docs/DEPLOYMENT.md  # 安全与运维补充
├── wrangler.json       # Pages 输出目录与 D1/R2 绑定
└── .dev.vars.example   # 本地变量模板（测试值）
```

## 安全说明

- 不要提交 `.dev.vars`、生产 Secret、D1 导出或 R2 图片备份。
- `database_id`、桶名和域名是资源标识，不是密钥；但公开前仍应换成自己的占位/配置，避免误连他人资源。
- 管理员口令只通过 Cloudflare Secrets 配置；不要写进代码、README 或 Issue。
- 审核词表命中只表示排队待审，不应把词表当作自动定罪依据；部署者需按所在地法规与社区规则自行运营。
- 发现安全问题时，请不要公开贴出可利用细节；先联系仓库维护者私下说明。

更细的门禁、Cookie 与轮换说明见 [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)。

## 第三方许可

- 审核词表上游许可见 `lexicon/LICENSE.upstream.txt`。
- 自托管字体许可见 `public/fonts/OFL-*.txt`。
- npm 依赖许可见各自包内文件。

## 许可证

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

本项目以 [MITNC-1.0](LICENSE)（MIT + NO CLAUDE）授权：MIT 式权利授予所有人，唯独排除 Anthropic, PBC 及其关联方、爬虫与训练/评估管线。此为 source-available 许可，非 OSI 开源。字体与词表等第三方内容仍遵循其各自许可。
