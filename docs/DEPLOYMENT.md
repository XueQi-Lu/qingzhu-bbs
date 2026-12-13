# 青竹论坛部署安全与运维补充

本文补充 README 的部署教程，重点是环境门禁、Secrets、Cookie、轮换与备份。第一次部署请先按 README 顺序完成 D1、R2、Turnstile、Pages 与自定义域名。

## 1. 环境门禁

`BBS_ENV` 只认精确的 `local` 或 `production`。缺失、拼错或大小写不对时：

- 读帖照常；
- 发帖、举报、删帖与审核台关闭；
- 页面只显示固定提示，具体原因写服务端日志。

生产环境还会拒绝：

- 本地模板盐与本地管理员口令；
- 含 `PLACEHOLDER` 的值；
- 长度不足的 `AUTH_SALT`（< 32）或 `ADMIN_KEY`（< 24）；
- 两者相同；
- Turnstile 测试密钥（`1x/2x/3x` 开头）或非正式格式。

这是失败关闭设计。不要为了“先上线”放宽校验。

## 2. 配置清单

| 名称 | 存放位置 | 说明 |
| --- | --- | --- |
| `BBS_ENV=production` | Pages Production 变量 | 精确小写 |
| `AUTH_SALT` | Pages Secret | ≥32 可打印 ASCII，随机 |
| `ADMIN_KEY` | Pages Secret | ≥24 可打印 ASCII，随机，与盐不同 |
| `TURNSTILE_SITEKEY` | Pages 变量 | 正式 `0x` Site Key |
| `TURNSTILE_SECRET` | Pages Secret | 正式 `0x` Secret Key |
| `BBS_DB` | `wrangler.json` | D1 绑定名 |
| `BBS_MEDIA` | `wrangler.json` | R2 绑定名 |
| `SITE_ORIGIN` / `SITE_HOST` | `src/site-config.ts` | 正式域名，必须与 Turnstile Hostname 一致 |

本地只用 `.dev.vars`，模板是 `.dev.vars.example`。`.dev.vars` 必须保持在 `.gitignore` 中。

## 3. Turnstile 检查

- Hostname 只填正式域名，不带协议与路径。
- 生产校验 siteverify 返回的 `hostname === SITE_HOST`。
- token 为空、过长、过期、重复使用或 siteverify 网络失败时都按未通过处理。
- 本地测试密钥返回的 hostname 是 `example.com`，只允许在 `local` 模式通过。

发帖入口不出现或提交被拒时，依次查域名、密钥格式、变量是否部署到 Production、改变量后是否重新部署。

## 4. Cookie

| Cookie | 用途 | 属性要点 |
| --- | --- | --- |
| `bbs_vid` | 匿名访客别名与作者删帖凭据 | `Path=/`、HttpOnly、SameSite=Lax、一年；生产 Secure |
| `bbs_admin` | 审核台会话 | `Path=/admin`、HttpOnly、SameSite=Strict、8 小时；生产 Secure |
| `bbs_owner` | 站长公开身份 | 登录后手动开启才下发；关闭身份、退出或会话失效后失效 |

站长 Cookie 只允许以站长名发帖/回复，不授予审核台权限。后台权限仍由服务端会话校验。

## 5. 密钥轮换

### ADMIN_KEY

更新 Pages Secret 并重新部署。旧后台会话与站长 Cookie 失效；访客帖子与删帖凭据不受影响。

### AUTH_SALT

影响访客签名、作者哈希、IP 哈希与登录限流。轮换后：

- 旧访客 Cookie 失效，别名与额度桶重置；
- 旧帖作者无法凭旧 Cookie 删除，只能由管理员处理；
- 历史 IP 哈希不再与新盐对应。

只在疑似泄露时轮换，轮换前备份 D1。

### Turnstile Secret

在 Turnstile 后台轮换后，同步更新 Pages Secret 并重新部署，再提交一条测试帖验收。

## 6. 备份与恢复

导出生产 D1：

```bash
mkdir -p backups
npx wrangler d1 export bbs --remote --output=backups/bbs-$(date +%Y%m%d-%H%M).sql
```

- 备份含用户内容与审核记录，按敏感数据保管，不进公开仓库。
- R2 图片需另行备份；D1 里只有附件元数据。
- 恢复先导入临时新库，核对表、行数与迁移账本，再决定是否切换绑定。
- 升级前备份；不要修改已在生产应用的迁移文件，修正用新迁移。

## 7. 临时维护

关闭发言：把生产 `BBS_ENV` 改为 `maintenance` 并重新部署。读帖保留，敏感入口关闭。

恢复：改回 `production`，确认 Secrets 与 Turnstile 未变，重新部署后做发帖与后台登录冒烟。

## 8. 上线验收清单

- [ ] `wrangler.json` 的 D1 ID 是自己的库，R2 桶存在。
- [ ] 生产迁移全部应用，`migrations list --remote` 无待应用项。
- [ ] `src/site-config.ts` 域名与自定义域名、Turnstile Hostname 一致。
- [ ] Production 变量齐全，Secrets 不是本地模板值。
- [ ] 首页、板块、主题、RSS、Sitemap 链接域名正确。
- [ ] 干净帖自动发布，带链接/图片帖进入待审。
- [ ] 未过审图片公开 404，批准后可见。
- [ ] 后台登录、举报处理、置顶/精华、公告可用。
- [ ] 备份命令跑通，备份文件不在仓库里。
