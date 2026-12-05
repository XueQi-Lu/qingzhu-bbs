# B5 管理员身份与内容管理体系报告

日期：2026-12-05
范围：`personal-bbs` 本地实现与本地 D1 验收。
状态：B5.1–B5.9 **已推送至 `b5-admin-identity`，并已进入 PR #1（目标 `main`）**；**PR 未合并**。Cloudflare Pages PR 预览部署成功；**Production Pages 未部署新版本**。生产 D1 仍为 `0001–0010`，没有执行远端迁移。

## 1. 迁移

### `0011_admin_identity.sql`

- `posts`、`replies` 增加 `author_role TEXT NOT NULL DEFAULT 'visitor'`，只允许 `visitor|owner`。
- 按 `mod_log` 的 `owner_publish`/`owner_reply` 回填历史站长内容：
  - 对应行改 `author_role='owner'`；
  - 统一 `author_name='Lu Xueqi'`、`author_hash='owner'`（历史迁移按当时名字；当前新内容使用陆雪琪）。
- 只有作者名字相同、没有 owner 日志的内容不认定为站长。
- 新增角色索引，供后台内容筛选使用。

### `0012_admin_sessions.sql`

- 新增 `admin_sessions`：`session_id`、`created_at`、`expires_at`、`revoked_at`、`owner_mode`、`ip_hash`。
- `mod_log` 增加 `actor_name`。
- 不存原始 IP，不存 cookie、口令或 Secret。

## 2. 身份与权限架构

- **普通访客**：继续 `bbs_vid` 签名 cookie → `author_hash` → 武侠别名；提交时服务端固定写 `author_role='visitor'`，忽略客户端传来的角色/名字/哈希。
- **管理员后台**：`bbs_admin` 只带 `session_id.exp.mac`，`Path=/admin`；服务端查询 `admin_sessions`，同时校验签名、cookie 过期、数据库过期和 `revoked_at`。
- **公开站长身份**：`bbs_owner` 只在 `/admin` 开启身份后下发；服务端要求同一会话 `owner_mode=1`。关闭身份、退出、过期或轮换 `ADMIN_KEY` 后旧 cookie 失效。
- **登录默认匿名**：登录只发 `bbs_admin`；公开页仍是普通匿名表单。后台权限与公开身份互不影响。
- **缓存边界**：带站长或访客作者身份的公开页返回 `private, no-store` + `Vary: Cookie`，避免共享缓存复用个性化 HTML；匿名只读页仍是 `must-revalidate`。
- **`OWNER_HASH`**：只作为站长内容标记，不参与登录、权限或后台门禁。

## 3. 内容管理

- `/admin/content` 查询全部已发布帖子/回复，支持：
  - 主题/回复；
  - 板块；
  - 作者身份（visitor/owner）；
  - 日期范围；
  - 标题/正文/作者关键词；
  - 30 条/页分页。
- 帖子：编辑标题/正文、删除、置顶/取消、加精/取消。
- 回复：编辑/删除，显示所在帖子、作者、楼层与引用；删除后结算 `reply_count`/`last_reply_at`。
- 删除帖子会软删其回复；`/img` 因目标不再 approved 返回 404，附件不会通过公开路径泄漏。
- 管理员编辑保持 `approved`，重新清洗并扫描词表；只改内容/标记，不改原作者姓名、哈希、角色。
- 站长可以后台选开放板块发主题；公开站长表单可回复自己的或其他人的已发布主题，固定署名、无 Turnstile、无访客额度桶。

## 3.1 B5.6 删除一致性

- `/admin/content` 的回复查询同时要求 `replies.status='approved'` 和父帖 `posts.status='approved'`；父帖删除后，回复不再出现在后台已发布内容列表。
- 作者 `/delete`、举报 `delete_target`、后台 `/admin/content` 删除三条路径都会软删父帖的所属回复，并清零 `reply_count`/`last_reply_at`；不物理删除历史内容。
- `deleteContentPost()` 的返回值改为读取帖子更新结果（batch 中第二条），不再把第一条回复更新的 `0 changes` 当成失败。
- 删除父帖后，帖子和回复的附件通过 `/img` 都是 404；没有回复的帖子删除也返回明确的 `done=deleted`。

## 3.2 B5.7 个性化缓存隔离

- 发现公开页会因 `bbs_owner`/`bbs_vid` 改变表单与编辑入口，补充 `private, no-store` + `Vary: Cookie`；匿名只读页仍保持 `must-revalidate`。
- 这是 B5.7 的代码收尾，不包含三类响应头的专项断言。

## 3.3 B5.8 缓存验收补齐

- 在 `check-admin-identity` 中对三类真实 HTTP 响应头分别断言：
  - 有效 `bbs_owner`：`Cache-Control` 含 `private`、`no-store`，`Vary` 含 `Cookie`；
  - 实际 `/submit` 取得的有效 `bbs_vid` 作者页：同样含 `private`、`no-store`、`Vary: Cookie`；
  - 无身份 cookie 的匿名页：仍为 `public, max-age=0, must-revalidate`，不套用个性化头。
- 本地 D1 身份专项 **65 / 0**；不是生产实测。
- PR #1 的 Cloudflare Pages 预览检查已通过；预览环境不等于 Production。

## 3.4 B5.9 待审回复一致性

- 待审回复查询要求父帖仍为 `approved`；父帖未审或删除时回复不进入审核队列。
- 审核台删除待审主题时同批软删除所属 `pending`/`approved` 回复，清零 `reply_count`、`last_reply_at=NULL`；已失效父帖的回复不能放行。
- 审核动作只在目标真实更新时写成功日志，重复/不存在的目标不再伪造成功审计；并发审核同一目标只产生一次状态转换和一条成功审计。
- 新增专项后本地 D1 `check:admin` **196 / 0**。

## 4. 审计

`mod_log` 继续作为唯一操作日志，新增 `actor_name`。记录：

- `approve` / `reject` / `delete`
- `edit` / `owner_edit` / `owner_delete`
- `pin` / `unpin` / `feature` / `unfeature`
- `owner_publish` / `owner_reply`
- `notice`
- `login` / `login_fail` / `logout`
- `identity_enable` / `identity_disable`
- 原有访客 `author` 与 `system` 日志语义不变

`/admin/log` 显示最近 100 条，含操作者、目标、时间、原因和 IP 哈希前 16 位。

## 5. 匿名兼容

- 未登录仍可读、发帖、回复、举报、编辑/删除自己的内容。
- 别名仍由 `bbs_vid` 稳定分配；普通访客看不到彼此真实身份。
- 访客表单里 `author_role=owner`、`author_hash=owner`、`author_name=陆雪琪` 等字段全部被忽略。
- 原有 `/submit`、`/edit`、`/delete`、`/report` 路径未改。

## 6. 验收结果（本地 D1）

- 从空库 `npm run db:reset:local` 成功应用 `0001–0012`。
- `npm run typecheck`：通过（B5.9）。
- `check:admin`：**196 / 0**（B5.9 本轮）。
- `check:admin-identity`：**65 / 0**（B5.8 本轮，含三类缓存头）。
- `check:admin-content`：**82 / 0**（B5.6 本地结果，B5.9 未重跑）。
- `check:local`：104 / 0（历史本地结果，B5.9 未重跑）。
- `check:write`：135 / 0（历史本地结果）。
- `check:security`：57 / 0（历史本地结果）。
- `check:thread`：36 / 0（历史本地结果）。
- `check:reports`：125 / 0（历史本地结果，B5.9 未重跑）。
- `check:media`：79 / 0（历史本地结果）。
- `check:injection` 43、`check:lexicon` 61 未重跑。

专项覆盖包括：0011 历史回填、登录默认匿名、会话落库、身份开关、关闭后旧 cookie 失效、退出撤销、过期会话、角色字段伪造、站长回复他人主题、内容全量分页/筛选、编辑保持作者、删除计数、附件不可见、跨源拒绝、`actor_name`，以及 B5.6 的三条父帖删除路径、B5.8 的三类公开页缓存头、B5.9 的待审回复父帖边界、真实失效父帖、并发审核和审核删除一致性。

## 7. 已知问题与暂缓

1. `admin_sessions` 没有自动清理任务；过期/撤销行会保留，当前规模可接受。
2. 没有“踢掉其他设备/查看会话列表”的后台 UI；退出只撤销当前会话。
3. 后台内容列表只列 `approved`；`rejected`/`deleted` 通过审计日志追溯，未做恢复功能。
4. R2 孤儿对象自动清理仍暂缓；删除内容后 `/img` 已不可访问，但 R2 字节不自动删。
5. 管理员公开表单仍不支持图片（沿用 B4.16 边界）。
6. 生产未部署 B5：生产管理员真实登录、生产身份开关、生产 D1 迁移仍待部署阶段验收。
7. 本地 dev 的 D1 偶发 `fetch failed`/internal error 是工具链瞬时失败，重跑即过；测试脚本已按真实现象保留，不做吞错。

## 8. 主要修改文件

- 迁移：`migrations/0011_admin_identity.sql`、`migrations/0012_admin_sessions.sql`
- 身份/写入：`src/owner-identity.ts`、`src/owner-write.ts`、`src/author.ts`、`src/write.ts`、`src/owner.ts`、`src/security.ts`
- 管理/会话：`src/admin.ts`、`src/admin-session.ts`、`src/admin-identity.ts`、`src/admin-content.ts`、`src/admin-log.ts`、`src/admin-nav.ts`、`src/moderation.ts`、`src/deletion.ts`
- 读模型/展示：`src/queries.ts`、`src/pages.ts`、`src/render.ts`
- 路由：`functions/admin/{content,identity,log,logout,write}.ts`、`functions/admin/image/[id].ts`、`functions/owner/submit.ts`、`functions/b/[board].ts`、`functions/post/[id].ts`、`functions/log/[slug].ts`
- 资产：`public/assets/bbs.20261204-b5.1.css`、`public/favicon.20261204-b5.1.*`、`public/404.html`
- 测试/脚本：`scripts/check-admin.mjs`、`scripts/check-admin-content.mjs`、`scripts/check-admin-identity.mjs`、`scripts/check-readonly.mjs`、`package.json`
- 文档：`README.md`、`docs/PRODUCTION-SECURITY.md`、本报告

## 9. 部署前步骤（未执行）

1. 确认 `wrangler d1 migrations list bbs --remote` 只有 `0011`/`0012` 待应用。
2. 经明确授权后按顺序应用 `0011` → `0012`。
3. 部署代码；用生产 `ADMIN_KEY` 登录一次，确认默认匿名。
4. 开启站长身份，发一条测试主题/回复，确认 `[站长]` 与审计。
5. 关闭身份、退出，再用旧 cookie 验证 401/匿名。
6. 检查 `/admin/content`、`/admin/log` 与 D1 账本。
