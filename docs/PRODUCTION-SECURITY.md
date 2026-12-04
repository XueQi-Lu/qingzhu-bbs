# 小竹峰 BBS 生产安全与运维

本文只写上线和运维要做的事。代码边界见 `src/config.ts`、`src/admin.ts`、`src/security.ts` 的头注释；B4.1 的审计结论见 [`docs/reports/B4.1-security-audit.md`](reports/B4.1-security-audit.md)。

> 本仓库无法读取 Cloudflare 控制台。文档里的“确认”项必须由部署人逐条在控制台核对，不能仅凭代码存在就当作线上已生效。

## 1. 本地环境

1. 复制本地配置模板（`.dev.vars` 已被 Git 忽略，绝不能提交）：

   ```bash
   cp .dev.vars.example .dev.vars
   ```

2. 模板里的值只允许本地使用：
   - `BBS_ENV=local`
   - `AUTH_SALT=local-dev-only-insecure-salt`
   - `ADMIN_KEY=local-only-admin-key-not-a-real-secret`
   - Turnstile 官方 always-pass 测试密钥

   这些值在 `BBS_ENV=production` 下会被门禁直接拒绝，网站只读、发帖与后台关闭。

3. 起服务：

   ```bash
   npm run db:reset:local
   npm run db:fixture:local
   npm run dev            # 读取 .dev.vars
   ```

4. 本地审核台：`http://127.0.0.1:8787/admin`，口令取 `.dev.vars` 的 `ADMIN_KEY`。

`wrangler.json` 保存 Pages 生产绑定（D1 `bbs`、R2 `bbs-media`）和一个生产 D1 UUID；UUID 是资源标识，不是密钥。本地 `wrangler pages dev` / `d1 execute --local` 使用同一份配置在 `.wrangler/state` 里模拟，不会访问远端库。密钥只放 `.dev.vars`（本地）和 Cloudflare Secrets（生产）。

## 2. 生产变量与 Secrets 清单

在 Pages 项目（Production 环境）配置：

| 名称 | 类型 | 要求 |
| --- | --- | --- |
| `BBS_ENV` | 变量 | **必须精确为 `production`**；缺失、拼错、大小写不对都会关闭敏感入口 |
| `AUTH_SALT` | Secret | ≥ 32 个可打印 ASCII 字符，随机；不能与 `ADMIN_KEY` 相同 |
| `ADMIN_KEY` | Secret | ≥ 24 个可打印 ASCII 字符，随机；不能与 `AUTH_SALT` 相同 |
| `TURNSTILE_SITEKEY` | 变量 | 正式站点密钥，`0x` 开头；测试密钥 `1x/2x/3x` 会被拒绝 |
| `TURNSTILE_SECRET` | Secret | 正式 Secret，`0x` 开头；绝不能把测试密钥带上线 |

生成示例（在本地终端执行，不要把输出贴进对话、提交或日志）：

```bash
openssl rand -base64 48
openssl rand -base64 36
```

配置方式二选一：

- 控制台：Pages 项目 → Settings → Environment variables（Production），Secret 类型用于 `AUTH_SALT`、`ADMIN_KEY`、`TURNSTILE_SECRET`。
- CLI（按提示输入值）：

  ```bash
  npx wrangler pages secret put AUTH_SALT --project-name personal-bbs
  npx wrangler pages secret put ADMIN_KEY --project-name personal-bbs
  npx wrangler pages secret put TURNSTILE_SECRET --project-name personal-bbs
  npx wrangler pages secret put BBS_ENV --project-name personal-bbs
  npx wrangler pages secret put TURNSTILE_SITEKEY --project-name personal-bbs
  npx wrangler pages secret list --project-name personal-bbs
  ```

注意：`BBS_ENV` 和站点密钥是公开/非敏感值，用 Secret 存只是省事；关键是值必须正确。修改变量后要重新部署一次才会生效。

## 3. Turnstile 正式配置

1. Cloudflare 控制台 → Turnstile → Add site。
2. Hostname 只填 `bbs.luxueqi.cc.cd`（不要加通配符，除非确有预览域需求）。
3. Widget 模式用 Managed；拿到 Site Key 和 Secret Key。
4. 按上一节写入 `TURNSTILE_SITEKEY` / `TURNSTILE_SECRET`，重新部署。
5. 验证：打开任意板块，表单底部应出现 Turnstile；提交一条测试主题，应进入待审。若仍显示“发言入口暂未开放”，说明门禁没通过，检查 `BBS_ENV`、两个 Turnstile 值是否都是 `0x` 正式密钥。

Turnstile 的 siteverify 网络失败会按“未通过”处理，发帖关闭而不是放行。这是有意的失败关闭。

## 4. D1 与 R2 绑定

Pages 的 Git 构建读取仓库根目录的 `wrangler.json`，生产绑定写在那里：

| 绑定 | 类型 | 目标 |
| --- | --- | --- |
| `BBS_DB` | D1 database | `bbs`（生产库，ID 在 `wrangler.json`） |
| `BBS_MEDIA` | R2 bucket | `bbs-media` |

不要在 Pages 控制台再建一个同名 D1/R2 绑定去覆盖它；只在这里维护一份。密钥仍在 Pages 的 Environment variables / Secrets 里配置，不在 `wrangler.json`。

检查：

```bash
npx wrangler d1 list
npx wrangler r2 bucket list
```

绑定缺失时：

- 缺 `BBS_DB`：页面会报错，不能上线。
- 缺 `BBS_MEDIA`：文字帖可用，图片上传入口关闭；`/img` 一律 404。

`wrangler.json` 里的 D1 `database_id` 是生产库 ID；本地命令一律带 `--local`，所以同一份配置不会读写远端。改库或换区域时，更新这个 ID 并重新部署。

## 5. 发帖入口的关闭与恢复

只想临时停止发言（读帖不受影响）：

- 把 `BBS_ENV` 改成非 `local`/`production` 的值（例如 `maintenance`），或删除 `TURNSTILE_SECRET`，重新部署。
- 结果：板块页仍 200，发帖表单消失；`POST /submit` 返回 503；举报/删帖也关闭（它们依赖 `AUTH_SALT` 门禁）。
- 审核台是否关闭取决于 `ADMIN_KEY` 和 `AUTH_SALT`：AUTH_SALT 缺失会同时关掉后台登录限流所需的盐，所以后台也会 503。

恢复：把 `BBS_ENV` 和 Turnstile 值改回正确值，重新部署。不要用“放宽校验”或“跳过 Turnstile”来恢复。

## 6. 管理员口令轮换

1. 生成新的强随机值。
2. `npx wrangler pages secret put ADMIN_KEY --project-name personal-bbs`。
3. 重新部署。
4. 旧会话立即失效（cookie 是 `session_id.exp.HMAC(ADMIN_KEY, 'admin|session_id|exp')`，换密钥后签名不再匹配；服务端也不会再认旧会话签名）；所有设备需重新登录。

轮换不影响访客身份、帖子归属或举报；只影响审核台会话。轮换后检查 `/admin` 不再返回 503，并用新口令登录一次。

## 7. Cookie 与匿名身份密钥轮换

`AUTH_SALT` 同时用于：

- 访客 cookie `bbs_vid` 的 HMAC 签名；
- `author_hash`（作者删自己帖子的凭据）；
- 按天滚动的 IP 哈希；
- 审核台登录失败限流的 IP 哈希。

轮换 `AUTH_SALT` 的后果：

- 所有旧 `bbs_vid` 签名失效，访客会被当成新访客（新别名、新额度桶）。
- 旧帖的 `author_hash` 是按旧盐算的，作者**无法再删除旧帖**；只能由管理员处理。
- 现有 `ip_hash` / `report.ip_hash` 与新盐不再对应，历史计数不会迁移。
- 审核台登录限流窗口重新开始。

因此：只在疑似泄露或明确要求时轮换；轮换前先备份 D1。不要把 `AUTH_SALT` 和 `ADMIN_KEY` 设成同一个值。

Cookie 属性：

- `bbs_vid`：`Path=/`、`HttpOnly`、`SameSite=Lax`、一年；生产强制 `Secure`。
- `bbs_admin`：`Path=/admin`、`HttpOnly`、`SameSite=Strict`、8 小时；生产强制 `Secure`，前台和 `/submit` 收不到。签名为 `session_id.exp.mac`，服务端还要查 `admin_sessions` 是否过期/撤销。
- `bbs_owner`：**不再在登录时自动下发**；必须在审核台开启站长身份后才发，`Path=/`、`HttpOnly`、`SameSite=Lax`、随当前会话过期；生产强制 `Secure`。签名为 `session_id.exp.mac`，且服务端要求同一会话 `owner_mode=1`；关闭身份、退出、会话过期或轮换 `ADMIN_KEY` 后旧 cookie 立即失效。它只允许以 `Lu Xueqi` 在公开页发主题/回复（`/owner/submit`），不是审核台会话。

管理员会话：

- `admin_sessions` 只存 `session_id`、创建/过期/撤销时间、`owner_mode` 和 `ip_hash`；不存原始 IP，不存 cookie/口令。
- 登录建立新会话，后台权限立即可用；公开页默认仍是匿名。
- 退出会把当前行写 `revoked_at` 并清对应 cookie；复制旧 cookie 不能继续访问。
- 服务器重启或浏览器删 cookie 都不是失效依据，只有服务端会话状态算数。

## 8. 数据库备份与恢复

D1 备份（只读导出，不修改线上）：

```bash
mkdir -p backups
npx wrangler d1 export bbs --remote --output=backups/bbs-$(date +%Y%m%d-%H%M).sql
```

恢复演练顺序：

1. 先导出当前库，确认备份文件非空、包含 `CREATE TABLE` 与数据。
2. 在**新库或本地库**导入验证，不要直接覆盖生产：

   ```bash
   npx wrangler d1 create bbs-restore-test
   npx wrangler d1 execute bbs-restore-test --remote --file=backups/bbs-YYYYMMDD.sql
   ```

3. 核对表数量、帖子数、最近时间戳、附件元数据。
4. 确认无误后再决定是否切换绑定；切换前再导出一次当前生产库。

R2 图片备份：

- 对象 key 在 D1 的 `attachments.r2_key`。可用 `rclone`（S3 兼容 endpoint）同步整个桶，或按 key 逐个 `wrangler r2 object get`。
- 恢复时把对象写回 `bbs-media`，保持 key 不变；D1 的附件行不存原始文件名，只存 key/MIME/字节数。
- 不要只备份 D1：没有 R2 对象，图片会 404。

## 9. 图片缓存与删除

- 公开图 `/img/<id>` 现在返回 `Cache-Control: no-store`。删帖/驳回后，下一次请求就会 404，不再有 5 分钟的 HTTP 缓存副本。
- 已经下载到浏览器内存/磁盘的副本无法远程收回；这是客户端行为，不属于服务端缓存。
- 删除内容只改 D1 状态，不立即删除 R2 对象；对象会暂时占存储。当前没有自动 GC。需要清理时，按 `attachments` 与 R2 列表对账，先导出列表、再人工确认后删除；不要直接清空桶。
- 审核图 `/admin/image/<id>` 一直是 `no-store`，且现在同时要求审核台开放 + 有效会话。

## 10. 常见状态码排查

| 状态 | 常见原因 | 处理 |
| --- | --- | --- |
| 401 | `/admin` 未登录、cookie 过期、签名不对、口令错 | 重新登录；检查 `ADMIN_KEY` 是否轮换；确认系统时间正确 |
| 403 | 跨站 Origin/Referer、删别人的帖、举报目标不可见 | 从本站表单操作；确认 `bbs_vid` 仍是原作者；不要手改 Origin |
| 503 | `BBS_ENV` 缺失/未知、密钥缺失/占位/本地默认值、Turnstile 配置不合格 | 查 Pages 环境变量；生产必须是 `production` + 正式 0x 密钥；读日志里的 `admin closed` / `writes closed` 标签（不含密钥原文） |
| 413 | 表单或图片超过上限（urlencoded 256 KB / multipart 4 MB / 单图 2 MB） | 缩小图片或正文；不要截断后重发 |
| 415 | Content-Type 不是 urlencoded / multipart | 用页面表单；不要用 JSON 提交 |
| 429 | 登录失败 5 次 / 15 分钟 | 等待窗口过去；确认不是共享出口 IP 被牵连 |
| 404（图片） | 目标未过审、已删/驳回、附件不存在、R2 对象缺失 | 查 D1 状态与 `attachments.r2_key`；不要向访客解释具体原因 |

## 11. 上线前检查清单

- [ ] 当前提交 SHA 已记录，工作区干净。
- [ ] `.dev.vars` 未提交；仓库 `git grep` 不到真实密钥。
- [ ] `BBS_ENV=production`，拼写精确。
- [ ] `AUTH_SALT`、`ADMIN_KEY` 为强随机、互相独立、长度达标。
- [ ] Turnstile 使用正式 `0x` 密钥；测试密钥没有上线。
- [ ] `wrangler.json` 的 `BBS_DB` 指向生产 D1（非全零 UUID），`BBS_MEDIA` 指向 `bbs-media`；控制台没有重复绑定。
- [ ] 自定义域 `bbs.luxueqi.cc.cd` 已生效，HTTPS 正常。
- [ ] 生产库迁移状态已核对；没有重复执行非幂等迁移。
- [ ] 前台读帖、板块、帖子、RSS、sitemap 正常。
- [ ] 发帖表单出现 Turnstile；图片/链接/命中词进待审；干净主题与纯文本回复自动发布。
- [ ] `/admin` 未登录 401、错误口令限流、登录后能看到队列。
- [ ] 未过审图片 `/img` 404；审核图需要会话。
- [ ] 公开图响应 `Cache-Control: no-store`。
- [ ] 生产 `bbs_admin` cookie 带 `Secure; HttpOnly; SameSite=Strict; Path=/admin`，且退出后服务端会话已 `revoked_at`。
- [ ] 生产 `bbs_owner` 只在开启站长身份后下发；关闭/退出后旧 cookie 不再切换公开表单。
- [ ] 安全响应头（CSP、nosniff、Referrer-Policy、frame-ancestors）在 Functions 和静态资源上都存在。
- [ ] 已做一次 D1 导出备份，并验证备份可读。
- [ ] 建议：在 `/admin*` 前加 Cloudflare Access 或 WAF 速率限制，作为口令之外的第二道门。

## 12. 数据库迁移管理

现状（2026-12-05）：生产 D1 `bbs` 在 APAC，账本 `d1_migrations` **10 条**（`0001–0010` 全部应用）。`0003–0006` 的 `ALTER` 已执行，不能重跑；`0009_short_board_notices.sql`、`0010_thread_features.sql` 已应用，`posts.views`/`posts.edited_at`、`replies.edited_at`/`replies.parent_reply_id` 已核对存在。`0004_import_logs.sql` 是被 Git 忽略的本地数据导入，**没有**应用到生产；其产物已移到 `migrations-local/`，不能再放回 `migrations/`，否则 Wrangler 会把它列为待应用迁移。B4.16 对账时远端输出 `No migrations to apply!`；仓库加入 B5 的 `0011`/`0012` 后，未部署前远端会显示这两条待应用，属预期。

B5 在 `b5-admin-identity` / PR #1 新增了两条迁移，**只在本地 D1 应用，生产尚未应用；PR 未合并、未部署 Production**。PR #1 的 Cloudflare Pages 预览部署只用于审查，不代表 Production Pages 或生产 D1 已更新：

- `0011_admin_identity.sql`：加 `posts.author_role`/`replies.author_role`，并从 `mod_log` 的 owner 日志回填历史站长内容。
- `0012_admin_sessions.sql`：建 `admin_sessions`，给 `mod_log` 加 `actor_name`。

部署 B5 时必须按 `0011` → `0012` 顺序应用，并在应用前确认 `wrangler d1 migrations list bbs --remote` 的待应用列表只有这两条；不得跳过、重放或手工执行 `0003–0006` 的 `ALTER`。

Wrangler 自带 `d1_migrations` 账本，生产迁移状态以它为准；本仓库不另建 `schema_migrations`，也不要新增 `0008_migrations_ledger.sql`——`0008` 已被 `0008_auto_topic_notice.sql` 占用，该草案作废。下一个可用编号是 `0013`。`db:migrate:remote` 已改为直接失败的保护命令；生产只走现有账本流程，不要手工重放 SQL。

新增迁移的流程：

1. 新文件按 `0013_*.sql` 递增命名，只追加，不改已应用的 `0001–0012`。
2. 先在本地 `db:reset:local`，跑通受影响套件；应用前运行 `wrangler d1 migrations list bbs --remote`，确认待应用项符合预期（当前若未部署 B5，只会看到 `0011`/`0012`）。
3. 再按账本流程应用到远端；应用后只读核对 `d1_migrations` 末尾记录与关键表/列，不要在控制台盲跑 SQL。

本阶段不修改生产库结构，也不执行远端迁移。

本阶段不修改生产库结构，也不执行远端迁移。
