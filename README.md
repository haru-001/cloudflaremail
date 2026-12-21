# CloudflareMail - 临时邮箱服务

[![Deploy to Cloudflare Workers](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/ChouHX/cloudflaremail)

基于 **Cloudflare Workers + D1 + R2 + Email Routing** 的自托管临时邮箱：收信、验证码提取、发信、转发、多用户与 API 调用。
后端源自 [idinging/freemail](https://github.com/idinging/freemail)，前端为 React + Vite 重写的控制台。

## 功能

| 类别 | 功能 |
|------|------|
| 📥 收件 | 「全部」视图汇总名下所有邮箱的新邮件（每封带彩色收件邮箱标签）· 单邮箱视图 · 每 10 秒自动收信 · 新邮件高亮和提示 · HTML（沙箱隔离）/纯文本切换 · 下载原始 .eml |
| 🔑 验证码 | 自动识别验证码（数字 / 字母数字混合 / 分组 123 456 / G-123456 / 全角，中英日韩等多语种，排除优惠码、订单号、金额、年份、邮编）· **列表里点验证码直接复制**，不用打开邮件 · 列表顶部「最新验证码」条（10 分钟内，任何视图可见）· 详情页大号验证码卡片 |
| 🔔 提醒 | 浏览器系统通知（页面在后台时弹出，点击直达邮件）· 标签页标题显示未读数 |
| ⚡ 快捷操作 | 顶部搜索框输入名称直接创建邮箱并复制（按 `/` 聚焦）· 「全部」视图按邮箱多选筛选 · 回复 / 转发 · 查看原始邮件头 · 手机宽度预览 |
| 🛡️ 防追踪 | 默认拦截邮件里的远程图片、外链样式和字体（CSP），1×1 追踪像素始终移除；可对单封邮件「显示图片」或永久信任发件人 |
| 📭 一键退订 | 识别 `List-Unsubscribe`，支持 RFC 8058 的由服务器代为一键退订（不暴露你的 IP），否则打开退订页面 |
| 🗂️ 多邮箱 | 邮箱选择器按域名折叠分组、按未读排序；「全部」视图可切换「按时间 / 按邮箱分组」并折叠 |
| 🔍 搜索 | 跨所有邮箱服务端搜索（主题 / 发件人 / 摘要 / 验证码 / 收件地址），结果高亮关键词 |
| 📘 API 说明页 | 界面内的 `/docs` 页面：新手步骤、可修改参数的 curl / Python / JS 示例、「试一试」直接看真实返回 |
| 🔗 分享 | 生成邮箱只读分享链接（1 小时 ~ 7 天），对方无需登录即可查看最近 30 封邮件和验证码 |
| ✨ 创建邮箱 | 独立页面 · 随机名称长度区间 3–16 位（默认 3–5 位）· 一次生成 1/3/5/10 个 · 自定义前缀 · 有效期（永久/1 小时/1 天/7 天/30 天）|
| ✉️ 发件 | Resend 集成 · 多域名密钥 · 发件记录 · 无发件权限的账号自动隐藏「写邮件」|
| 👥 账号 | 管理员 / 普通用户 / 邮箱单独登录 / 访客演示 · 邮箱配额 · 邮箱归属隔离 |
| 🔌 API | 根令牌调用 · 生成邮箱 · 取邮件列表和正文 · **取最新验证码（支持等待新邮件）** |
| 🧹 批量清理 | 「我的邮箱」页批量清理 N 天前的验证码邮件 / 所有邮件，或只清验证码标记；删除前列出含账号信息（密码、API Key、恢复码、注册、收据）的邮件并默认保留；`CODE_RETENTION_DAYS` 定时自动清理 |
| 🌐 根域名授权 | 管理员把整个域名授权给用户（任意建邮箱、不占上限、看到该域名全部邮件）· 域名可设为私有 |
| 👁️ 总览 | 管理员默认只看自己名下的邮箱和邮件，点顶部「总览」看全站 · 可批量清空用户邮件 |
| 🧹 维护 | 邮箱有效期：到期后保留 72 小时可**单个或批量续期**，超过 72 小时自动清空全部数据 · 每小时定时清理旧邮件和过期邮箱（含 R2 文件）· 删除邮件/邮箱时同步删除 R2 文件 · 登录限速 |

## 部署

整个部署分 6 步。第一次部署大约 15 分钟。

### 0. 准备

- 一个托管在 Cloudflare 的域名（例如 `example.com`），用来收信
- Node.js 18+，以及 pnpm（`npm i -g pnpm`）
- 登录 Wrangler：`npx wrangler login`

### 1. 创建 D1 数据库和 R2 存储桶

```bash
# D1：记下输出里的 database_id
npx wrangler d1 create maill_free_db

# R2：用来保存原始邮件（.eml）
npx wrangler r2 bucket create mail-eml
```

然后修改 `wrangler.toml`：

```toml
[[d1_databases]]
binding = "TEMP_MAIL_DB"          # 不要改
database_name = "maill_free_db"   # 第 1 步的数据库名
database_id = "xxxxxxxx-xxxx-..." # 第 1 步输出的 database_id

[[r2_buckets]]
binding = "MAIL_EML"              # 不要改
bucket_name = "mail-eml"
```

表结构会在第一次请求时自动创建。你也可以手动初始化：
`npx wrangler d1 execute maill_free_db --remote --file=./d1-init.sql`

### 2. 构建前端

```bash
cd frontend
pnpm install
pnpm build        # 输出到 ../public
cd ..
```

> 仓库里已经带了构建好的 `public/`。只改后端时可以跳过这一步，但改了 `frontend/` 就必须重新构建。

### 3. 安装后端依赖并部署

```bash
npm install       # 安装 postal-mime（邮件解析）和 wrangler
npx wrangler deploy
```

部署成功后，你会得到 `https://cloudflaremail.<你的子域>.workers.dev`。如果要用自己的域名访问控制台，在 Workers → 设置 → 域和路由 里添加自定义域。

### 4. 配置变量和机密

打开 Cloudflare 控制台 → Workers 和 Pages → 你的 Worker → **设置 → 变量和机密**：

| 名称 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `MAIL_DOMAIN` | 文本 | ✅ | 收信域名，多个用逗号分隔，例如 `example.com,mail.example.com` |
| `ADMIN_PASSWORD` | **机密** | ✅ | 管理员密码 |
| `JWT_TOKEN` | **机密** | ✅ | 会话签名密钥，随机长字符串（`openssl rand -hex 32`）。改了会让所有人重新登录 |
| `ADMIN_NAME` | 文本 | | 管理员用户名，默认 `admin` |
| `ADMIN_TOKEN` | **机密** | 推荐 | API 根令牌，脚本调用用。不设置时会退回用 `JWT_TOKEN` 当根令牌（不推荐） |
| `RESEND_API_KEY` | **机密** | | 发件用，格式见下文 |
| `MAIL_RETENTION_DAYS` | 文本 | | 邮件保留天数，例如 `7`。不填或 `0` 表示不自动删除 |
| `EXPIRED_MAILBOX_GRACE_HOURS` | 文本 | | 邮箱过期后保留多少小时可续期，超过后自动清空邮箱和全部邮件，默认 `72`（`0` = 一过期就清空） |
| `SESSION_EXPIRE_DAYS` | 文本 | | 登录有效天数，默认 7 |
| `GUEST_PASSWORD` | 机密 | | 设置后可用 `guest` 账号登录只读演示 |
| `FORWARD_RULES` | 文本 | | 全局转发规则，格式见下文 |

> ⚠️ `wrangler.toml` 里有 `keep_vars = true`，所以重新部署不会清空控制台里的变量。**这一行不要删。**
> 也不要把上面的变量写进 `wrangler.toml` 的 `[vars]`，否则每次部署都会覆盖控制台里的值。

### 5. 配置 Email Routing（收信必需）

1. Cloudflare 控制台 → 你的域名 → **电子邮件 → 电子邮件路由**，点「启用」，按提示添加 MX 和 TXT 记录
2. 切到「路由规则」→ **Catch-all 地址** → 操作选「发送到 Worker」→ 选择 `cloudflaremail` → 保存并启用
3. `MAIL_DOMAIN` 里的每个域名（含子域）都要做一遍
4. 如需转发，先在「目标地址」里添加并验证转发目标邮箱

### 6. 验证

1. 打开控制台地址，用 `ADMIN_NAME` / `ADMIN_PASSWORD` 登录
2. 进入「创建邮箱」，随机生成一个 3–5 位地址
3. 用别的邮箱给它发一封带验证码的信，10 秒内应该出现在控制台的「全部」里
4. 在列表里点验证码，应该提示已复制

### 定时任务与限速（已在 wrangler.toml 中配置，无需额外操作）

```toml
[triggers]
crons = ["17 * * * *"]     # 每小时清理一次旧邮件 / 过期超过 72 小时的邮箱

[[ratelimits]]
name = "LOGIN_LIMITER"      # 同一 IP 每分钟最多 10 次登录
namespace_id = "1001"
simple = { limit = 10, period = 60 }
```

可以在控制台 → Worker → 设置 → 触发事件 里看到 Cron，并手动触发一次测试。

### 更新已有部署

```bash
git pull
cd frontend && pnpm install && pnpm build && cd ..
npm install
npx wrangler deploy
```

然后在 Cloudflare 控制台 → 缓存 → **清除所有内容**，浏览器强制刷新（Ctrl/⌘ + Shift + R）。

> 如果是从旧版升级：表结构没有变化，不需要迁移；旧密码在第一次登录时会自动升级为 PBKDF2。
> 建议新加一个 `ADMIN_TOKEN` 机密。注意：根令牌不再接受 `?admin_token=` 网址参数，只能放在请求头里。

## API

所有接口都可以用**根令牌**调用，放在请求头里：

```
Authorization: Bearer <ADMIN_TOKEN>
# 或
X-Admin-Token: <ADMIN_TOKEN>
```

根令牌拥有管理员权限。用它创建的邮箱会挂在管理员账号下，在控制台里也能看到。浏览器登录后的 Cookie 也可以调这些接口，但只能访问自己名下的邮箱。

下面的例子先设置两个变量：

```bash
BASE=https://mail.example.com
TOKEN=你的ADMIN_TOKEN
```

### 生成随机邮箱

`GET /api/generate`

| 参数 | 说明 |
|------|------|
| `length` | 随机名长度，1–32，默认 8 |
| `domain` | 指定域名（必须在 `MAIL_DOMAIN` 中），或用 `domainIndex` 指定序号 |
| `expiresIn` | 可选，有效期秒数（60 ~ 31536000），到期后由定时任务回收 |

```bash
curl -s -H "Authorization: Bearer $TOKEN" "$BASE/api/generate?length=5&domain=example.com&expiresIn=3600"
# {"email":"k3x9a@example.com","expires":1765600000000,"expires_at":"2026-12-13T03:00:00.000Z"}
```

### 创建自定义邮箱

`POST /api/create`，请求体：`{"local":"hello","domain":"example.com","expiresIn":86400}`

```bash
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"local":"hello","domain":"example.com"}' "$BASE/api/create"
```

### 取最新一封邮件 / 验证码（推荐给自动化脚本）

`GET /api/emails/latest`

| 参数 | 说明 |
|------|------|
| `mailbox` | 邮箱地址（必填） |
| `since` | 只看这个时间之后到达的邮件：毫秒或秒级时间戳，或 ISO 时间 |
| `wait` | 没有新邮件时最多等待的秒数（0–25），期间每 2 秒查一次 |
| `content` | 传 `0` 不返回正文，速度更快 |

```bash
# 注册前记下时间，提交注册后等最多 25 秒拿验证码
SINCE=$(date +%s)
curl -s -H "Authorization: Bearer $TOKEN" \
  "$BASE/api/emails/latest?mailbox=k3x9a@example.com&since=$SINCE&wait=25&content=0"
# {"found":true,"code":"482913","email":{"id":105,"sender":"noreply@github.com","subject":"...","received_at":"2026-12-13 02:20:18",...}}
```

没有邮件时返回 `{"found":false,"code":"","email":null}`。

### 其他接口

| 接口 | 说明 |
|------|------|
| `GET /api/domains` | 可用域名列表 |
| `GET /api/mailboxes?page=1&size=20&q=` | 我的邮箱列表 |
| `GET /api/emails?mailbox=xxx&limit=20` | 某个邮箱的邮件列表（最多 50，含 `verification_code`）|
| `GET /api/emails/recent?limit=50` | 名下所有邮箱的最新邮件（每封带 `mailbox`）|
| `GET /api/email/:id` | 单封邮件详情（含 `content` / `html_content`）|
| `GET /api/email/:id/download` | 下载原始 .eml |
| `DELETE /api/email/:id` | 删除单封邮件（同时删除 R2 文件）|
| `DELETE /api/emails?mailbox=xxx` | 清空某个邮箱 |
| `DELETE /api/mailboxes?address=xxx` | 删除邮箱及其所有邮件 |
| `POST /api/send` | 发信：`{"from":"a@example.com","to":"b@x.com","subject":"hi","text":"..."}`（需要 Resend）|
| `GET /api/emails/search?q=github&limit=50` | 在名下所有邮箱里搜索 |
| `GET /api/emails/unread-counts` | 名下每个邮箱的未读数：`[{"mailbox","unread"}]`（只含有未读的邮箱）|
| `POST /api/mailboxes/renew` | 续期：`{"addresses":[...],"expiresIn":秒数}`，`0` = 改为永久；未过期的从原到期时间延长，已过期的从现在算起（单次最多 100 个）|
| `GET /api/mailboxes?expiry=expired` | 只看已过期（宽限期内）的邮箱；也支持 `expiring`（24 小时内到期）、`permanent` |
| `POST /api/mailboxes/batch-delete` | 批量删除邮箱及其邮件：`{"addresses":[...]}`（单次最多 100 个）→ `{"success_count","fail_count","results"}` |
| `POST /api/emails/mark-read` | 一键已读：`{"mailbox":"x@example.com"}` 只处理这个邮箱，传 `{}` 处理名下全部 → `{"updated":N}` |
| `POST /api/email/:id/unsubscribe` | 退订：支持一键退订时由服务器提交，否则返回退订链接 / mailto |
| `GET /api/email/:id/headers` | 原始邮件头（只读取 .eml 前 64KB）：`{"headers":[{"name","value"}],"raw":"..."}` |
| `POST /api/mailboxes/share` | 生成只读分享链接：`{"address":"x@example.com","expiresIn":86400}` → `{"url","token","expires_at"}`（600 秒 ~ 7 天）|
| `GET /api/share/:token` | 公开接口（无需登录）：分享邮箱最近 30 封邮件 |
| `GET /api/share/:token/email/:id` | 公开接口：分享邮箱里单封邮件的正文 |

### Python 示例

```python
import time, requests

BASE = "https://mail.example.com"
H = {"Authorization": "Bearer 你的ADMIN_TOKEN"}

addr = requests.get(f"{BASE}/api/generate", params={"length": 5, "expiresIn": 3600}, headers=H).json()["email"]
since = int(time.time())
print("用这个地址注册：", addr)

# ……在这里提交注册……

r = requests.get(f"{BASE}/api/emails/latest",
                 params={"mailbox": addr, "since": since, "wait": 25, "content": 0},
                 headers=H, timeout=40).json()
print("验证码：", r["code"] if r["found"] else "暂未收到")
```

## 其他配置格式

<details>
<summary><strong>RESEND_API_KEY</strong></summary>

```bash
# 单密钥
RESEND_API_KEY="re_xxxxxxxxxxxxxxxxxxxxxxxx"
# 多域名（推荐）
RESEND_API_KEY="domain1.com=re_key1,domain2.com=re_key2"
# JSON
RESEND_API_KEY='{"domain1.com":"re_key1","domain2.com":"re_key2"}'
```

系统根据发件人域名自动选择密钥。详见 [Resend 配置教程](docs/resend.md)。
</details>

<details>
<summary><strong>FORWARD_RULES</strong></summary>

按前缀匹配，`*` 为兜底。转发目标必须先在 Email Routing 的「目标地址」中验证。

```bash
FORWARD_RULES="vip=a@example.com,news=b@example.com,*=fallback@example.com"
FORWARD_RULES='[{"prefix":"vip","email":"a@example.com"},{"prefix":"*","email":"fallback@example.com"}]'
FORWARD_RULES="disabled"   # 关闭
```

单个邮箱也可以在控制台「邮箱设置」里单独设置转发，优先级高于全局规则。
</details>

## 本地开发

```bash
npm install
cd frontend && pnpm install && pnpm dev   # 前端开发服务器，/api 代理到 8787
npx wrangler dev                           # 另开终端，本地 Worker（8787）
npm run test:code                          # 验证码提取和邮件解析测试
```

## 故障排除

| 现象 | 排查 |
|------|------|
| 收不到邮件 | Email Routing 是否启用、Catch-all 是否指向这个 Worker、`MAIL_DOMAIN` 是否包含该域名；`npx wrangler tail` 看实时日志 |
| 部署后变量没了 | 确认 `wrangler.toml` 里有 `keep_vars = true`，且变量没写在 `[vars]` 里 |
| 登录后马上掉线 / 所有人被踢下线 | `JWT_TOKEN` 被改过或没设置 |
| 登录提示「过于频繁」 | 同一 IP 每分钟超过 10 次登录；等一分钟，或调大 `[[ratelimits]]` 的 `limit` |
| API 返回 401 | 根令牌要放在请求头里，不再支持 `?admin_token=`；配置了 `ADMIN_TOKEN` 后，`JWT_TOKEN` 不再能当根令牌用 |
| 页面还是旧版 | Cloudflare 清除缓存 + 浏览器强制刷新 |
| 中文邮件乱码 | 确认部署前执行过 `npm install`（需要 postal-mime） |

```bash
npx wrangler tail                                                         # 实时日志
npx wrangler d1 execute maill_free_db --remote --command "SELECT COUNT(*) FROM messages"
```

## 注意事项

- **费用**：D1、R2 都有免费额度。建议设置 `MAIL_RETENTION_DAYS`，让旧邮件自动清理
- **安全**：务必使用强 `ADMIN_PASSWORD`、`JWT_TOKEN`、`ADMIN_TOKEN`，并都设成「机密」类型；根令牌只放在请求头里
- **分享链接**：用 `JWT_TOKEN` 签名，不存数据库。到期、删除或重建邮箱后自动失效；如需立刻作废所有分享链接，只能更换 `JWT_TOKEN`（所有人需要重新登录）
- **浏览器通知**：需要用户在页面右上角点铃铛授权；只在页面处于后台时弹出
- 改动明细见 [docs/optimization-review.md](docs/optimization-review.md)

## 许可证

Apache-2.0
