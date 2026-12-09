# 情侣心愿 (Couple Wish)

[English Version](README.md)

一款完全由单身狗基于对爱情的美好幻想做出的工具。目标是让情侣关系更加自然平等地发展。希望大家都能拥有一段甜甜的、健康的亲密关系。

![demo-cn](https://drive.msbank.icu/webdav/couple-wish/demo-cn.webp?t=1123s-tfqpm0)

## 主要功能

- **伴侣配对**：创建帐户并使用唯一代码与伴侣安全配对连接。
- **许愿及愿望清单**：写下心愿，设定预计时间、费用、分类和优先级。
- **实现与记录**：为伴侣实现愿望，并留下图片、视频或文本记录，保存珍贵的恋爱回忆。未实现愿望时默认隐藏信息，保留一些神秘感。
- **回忆墙**：可以查看在实现愿望过程中留下的所有视频和照片，支持将一部分视频和照片隐藏，只在回忆墙里留下最美丽的瞬间。
- **心里话空间**：情侣专属的心里话板块。你可以给对方发一段文字或图片视频，设置对方必须为你实现足够多的愿望（时长要求）后才能解锁查看。
- **统计数据**：查看双方付出的统计。默认隐藏自己的付出板块，需要手动确认才能查看，鼓励大家更多地关注对方为自己付出了多少。
- **备份与导入**：轻松导出和导入心愿、回忆日志、媒体文件和心里话记录。导出的内容携带密码，导入前系统将校验当前数据库是否存在双方的邮箱，保障数据安全。
- **密码恢复**：请求您的伴侣进行协助或使用恢复密钥。
- **安全设计**：系统没有后台和管理员，这意味着想要获取用户的信息，需要较高的技术门槛。
- **多语言支持**：完全支持英文和中文切换。
- **全平台响应式与移动端 APK**：针对手机屏幕全面优化底部导航与触控体验，支持通过 Capacitor 打包为 Android 安装包（APK），可由 GitHub Actions 自动构建或本地一键出包。

## Serverless 架构说明

本分支（`serverless`）采用全 Serverless 云原生架构，无需自行购买和维护传统服务器：

- **前端与边缘后端**：**Cloudflare Pages + Cloudflare Pages Functions**（前端静态资源托管于 Cloudflare 全球边缘网络，后端 API 由 `functions/api/[[route]].ts` 提供无服务器运行环境）。
- **数据库**：**Supabase (PostgreSQL)**（托管式 PostgreSQL 数据库，支持通过 Supabase REST/Client API 或标准 PostgreSQL 连接串访问）。
- **对象存储**：**Cloudflare R2**（用于存储实现愿望和心里话中的照片、视频等媒体文件，支持原生 `R2_BUCKET` 绑定或 S3 兼容 API 访问）。
- **人机验证**：**Cloudflare Turnstile**（当通过 Web 浏览器访问时启用 Turnstile 验证防止暴力破解；当通过 Android 移动端 App 访问时自动禁用，保证原生流畅体验）。
- **移动端客户端**：**Capacitor (Android)**（将前端应用打包为原生 Android APK，支持 GitHub Actions 自动构建，或使用 `npm run build:apk` 本地一键出包）。

## 部署指南（Cloudflare Pages + Supabase + R2）

### 第一步：初始化 Supabase 数据库

1. 登录 [Supabase](https://supabase.com/) 并创建一个新项目。
2. 进入项目控制台左侧菜单的 **SQL Editor**，新建一个查询（New Query）。
3. 将本仓库中的 `supabase/schema.sql` 文件内容完整复制到 SQL Editor 中，点击 **Run** 执行。该脚本会自动创建 `users`、`wishes`、`fulfillment_logs`、`secrets`、`password_reset_requests` 等数据表、外键索引以及 `updatedAt` 自动更新时间触发器。
4. 进入 **Project Settings -> API**，获取以下信息：
   - **Project URL**（对应 `SUPABASE_URL`）
   - **Project API keys -> `Secret key`**（`sb_secret_...`，对应 `SUPABASE_SECRET_KEY`）。
     新版 Supabase 已用 `sb_secret_` 密钥取代旧的 `service_role` JWT；两者均可直接粘贴到 `SUPABASE_SECRET_KEY`，旧 key 也可填入 `SUPABASE_SERVICE_ROLE_KEY`。
   - *(可选)* 如需使用直连 PostgreSQL 模式，可在 **Project Settings -> Database** 中获取连接串（对应 `DATABASE_URL`）。

### 第二步：配置 Cloudflare R2 对象存储

1. 登录 [Cloudflare 控制台](https://dash.cloudflare.com/)，进入 **R2 Object Storage** 并创建一个存储桶（桶名自选，例如 `couple-wish`）。
2. 您可以使用以下任意一种方式连接 R2（**均需在 Cloudflare Pages 控制台配置**）：
   - **方式 A（推荐，原生绑定）**：在 Cloudflare Pages 项目的 **Settings -> Functions -> R2 bucket bindings** 中添加绑定，变量名设为 `R2_BUCKET`，并选择您创建的存储桶。
   - **方式 B（S3 API 密钥）**：在 R2 控制台右上角点击 **Manage R2 API Tokens**，创建一个具有 **对象读写（Object Read & Write）** 权限的令牌，然后在 **Settings -> Environment variables** 中填入 `R2_ACCOUNT_ID`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY` 和 `R2_BUCKET_NAME`。
3. *(可选)* **桶路径**：如需把媒体文件存放在桶的子目录下（例如 `media/`），在 **Settings -> Environment variables** 中设置 `R2_BUCKET_PATH=media`；留空则存放于桶根目录。
4. *(可选)* 如果您为 R2 存储桶配置了公开访问域名，可将其配置到 `R2_PUBLIC_URL`；如果留空，系统会自动通过内置的 `/uploads/*` Cloudflare Function 代理读取媒体文件。

> **注意**：本仓库**不包含 `wrangler.toml`**。Cloudflare Pages 只要检测到该文件，就会把「变量和密钥」页面锁定为只读（仅机密变量可编辑），使用者将无法自行配置 Supabase 凭据、R2 桶名称与桶路径。删除该文件后，所有配置项均可在 Dashboard 中自由增删改。

### 第三步：部署到 Cloudflare Pages

1. 在 Cloudflare 控制台进入 **Workers & Pages -> Create application -> Pages -> Connect to Git**，选择您的代码仓库。
2. **务必将部署分支切换为 `serverless`**（本分支包含 `functions/` 目录；若部署 `main` 分支则没有 Pages Functions，所有 `/api/*` 请求会落到静态资源并返回 `405 Method Not Allowed`）。
3. 配置构建选项：
   - **Framework preset**：`Vite`
   - **Build command**：`npm run build`
   - **Build output directory**：`dist`
4. 在 **Settings -> Environment variables** 中配置以下环境变量（见下表），然后触发部署即可。

### 第三步补充：Pages 项目设置

由于本仓库不提供 `wrangler.toml`，以下几项需在 Cloudflare Pages 控制台中设置：

| 控制台位置 | 配置项 | 值 |
| :--- | :--- | :--- |
| **Settings -> Build & deployments** | Build command | `npm run build` |
| **Settings -> Build & deployments** | Build output directory | `dist` |
| **Settings -> Builds & deployments** | Framework preset | `Vite` |
| **Settings -> Functions -> Compatibility date** | 兼容日期 | `2024-11-01` 或更新 |
| **Settings -> Functions -> Compatibility flags** | 兼容标志 | `nodejs_compat`（可选，建议保留） |
| **Settings -> Functions -> R2 bucket bindings** | 变量名 | `R2_BUCKET` → 选择您的存储桶 |

## Cloudflare Pages 环境变量说明

在 Cloudflare Pages 的 **Settings -> Environment variables** 中配置以下环境变量：

| 变量名 | 是否必填 | 说明 |
| :--- | :---: | :--- |
| `SUPABASE_URL` | 必填 | Supabase 项目 URL（例如 `https://xyzcompany.supabase.co`） |
| `SUPABASE_SECRET_KEY` | 必填 | Supabase Secret Key（`sb_secret_...`，即新版 service_role；旧 `service_role` JWT 亦可粘贴于此） |
| `SUPABASE_SERVICE_ROLE_KEY` | 可选 | 旧版 `service_role` JWT 的变量名（与上一项二选一即可） |
| `DATABASE_URL` | 可选 | PostgreSQL 数据库直连连接串（若不使用 Supabase HTTP API 时配置） |
| `R2_ACCOUNT_ID` | 必填* | Cloudflare 账户 ID（若未配置原生 `R2_BUCKET` 绑定则必填） |
| `R2_ACCESS_KEY_ID` | 必填* | Cloudflare R2 S3 API Access Key ID |
| `R2_SECRET_ACCESS_KEY` | 必填* | Cloudflare R2 S3 API Secret Access Key |
| `R2_BUCKET_NAME` | 必填* | Cloudflare R2 存储桶名称（桶名自选） |
| `R2_BUCKET_PATH` | 可选 | 桶内存储路径（对象前缀），例如 `media` 表示存放在 `media/<文件>`；留空则存放于桶根目录 |
| `R2_PUBLIC_URL` | 可选 | R2 存储桶公开访问域名（若留空，媒体文件将通过内置的 `/uploads/*` Cloudflare Function 提供访问） |
| `JWT_SECRET` | 必填 | JWT 身份认证签名加密密钥（至少 32 个字符，例如 `openssl rand -base64 48`）；未配置真实值时服务将拒绝启动 |
| `BACKUP_PASSWORD` | 必填 | 数据备份导出与导入 ZIP 包的加密/解密密码；缺失时导出/导入接口将直接失败（不降级为默认密码） |
| `ALLOWED_ORIGINS` | 可选 | 允许调用 API 的浏览器来源列表，以英文逗号分隔（原生 App 来源 `capacitor://localhost` / `https://localhost` 始终放行）；留空表示仅允许同源请求 |
| `JWT_TTL_SECONDS` | 可选 | 签发的 JWT 有效期（秒），默认 `604800`（7 天） |
| `RATE_LIMIT_WINDOW_MS` | 可选 | 全局限流窗口（毫秒），各接口已有独立的默认值 |
| `RATE_LIMIT_MAX` | 可选 | 全局限流每个窗口的最大请求数，各接口已有独立的默认值 |
| `BACKUP_KDF_ITERATIONS` | 可选 | 备份加密的 PBKDF2 迭代次数，默认 `600000`，最低 `210000` |
| `ALLOW_REGISTRATION` | 可选 | 默认为 `true`（允许注册）；设为 `false`（例如情侣双方完成注册后关闭）将禁止新用户注册，防止项目对外公开时被恶意注册产生额外的 R2 存储与流量开销 |
| `ALLOW_NATIVE_CAPTCHA_EXEMPTION` | 可选 | 为 `true`（默认）时，原生 App 来源的请求可豁免 Turnstile 人机验证；设为 `false` 则所有请求都必须通过验证码 |
| `ALLOW_LEGACY_BACKUP_IMPORT` | 可选 | 默认为 `false`：拒绝没有认证 manifest 的历史备份包；设为 `true` 可重新启用旧版导入路径 |
| `TRUST_PROXY` | 可选 | 默认为 `false`。仅当应用确实部署在会重写 `X-Forwarded-For` / `CF-Connecting-IP` 的反向代理之后时才设为 `true` |
| `VITE_TURNSTILE_SITE_KEY` | 可选 | Cloudflare Turnstile 站点密钥（Web 端访问时启用；移动端 App 访问时自动禁用） |
| `TURNSTILE_SECRET_KEY` | 可选 | Cloudflare Turnstile 服务端密钥（后端校验 Web 请求时使用） |
| `VITE_API_BASE_URL` | 可选 | 移动端独立 APK 构建时连接的后端 API 域名（例如 `https://couple-wish.pages.dev`） |

> **提示**：如果您在 Cloudflare Pages 的 **Settings -> Functions -> R2 bucket bindings** 中绑定了名为 `R2_BUCKET` 的存储桶，则无需必填 `R2_ACCOUNT_ID`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`。

## 移动端 Android APK 构建（Capacitor）

本项目已集成 [Capacitor](https://capacitorjs.com/)（配置文件为 `capacitor.config.ts`），支持将应用打包为原生 Android APK。移动端会自动隐藏 Cloudflare Turnstile 人机验证组件，并通过 `VITE_API_BASE_URL` 与您的云端 API 通信。

> 本仓库**不包含 `.gitlab-ci.yml`**。GitLab.com 要求未验证账户使用**外币信用卡**完成身份验证才能运行 CI/CD（银联卡无法通过），且每次失败都会推送邮件通知，因此不提供 GitLab 流水线配置。请使用下面两种方式之一。

### 方式一：GitHub Actions 自动构建 APK（推荐，无需外币卡）

GitHub Actions 对公开仓库完全免费，且**不需要任何支付方式验证**。

仓库已内置 `.github/workflows/android-apk.yml`，推送到 `serverless`（或 `main`）分支即自动触发：

1. 在 GitHub 上新建一个仓库（可以先不推代码）。
2. 在 **Settings -> Secrets and variables -> Actions -> Variables** 中新增：
   - `VITE_API_BASE_URL`：您部署好的 Cloudflare Pages 域名，例如 `https://couple-wish.pages.dev`
   - `VITE_TURNSTILE_SITE_KEY`：Cloudflare Turnstile 站点密钥
3. 将本仓库代码推送到该 GitHub 仓库（`git remote add github <你的仓库地址>` 后 `git push github serverless`）。
4. 流水线跑完后，在 **Actions -> 对应的运行记录 -> Artifacts -> couple-wish-apk-xxx** 下载 `couple-wish.apk`（保留 90 天）。

### 方式二：本地构建 APK

无需任何 CI 平台，适合快速验证（已实测在本机跑通，产物 4.1 MB）：

1. 安装 Android SDK（脚本可自动完成）与 JDK 17/21：
   ```bash
   npm run setup:android
   ```
   脚本会下载 Android command line tools 到 `%LOCALAPPDATA%\Android\Sdk`（macOS 为 `~/Library/Android/sdk`），
   自动接受许可协议并安装 `platform-tools`、`platforms;android-36`、`build-tools;36.0.0`。
   若你已装 Android Studio，可跳过这一步，只需设置 `ANDROID_HOME`。
2. 在 `.env` 中设置后端地址与 Turnstile 站点密钥：
   ```env
   VITE_API_BASE_URL="https://cp.msbank.icu"
   VITE_TURNSTILE_SITE_KEY="0x4AAAAAADTaKVyGeQQTjZwh"
   ```
3. 出包：
   ```bash
   npm run build:apk
   ```
   脚本会自动完成「检查工具链 → 构建前端 → `cap sync android` → Gradle 编译」的全流程，
   产物输出到 `apk-output/couple-wish.apk`，可用 `adb install -r apk-output/couple-wish.apk` 直接安装到手机。

> 首次构建需要下载 Gradle 8.14.3 与全部依赖，约 15 分钟；之后走 Gradle 缓存会快很多。


### 手动构建 APK（进阶）

```bash
npm install
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug
# 产物：android/app/build/outputs/apk/debug/app-debug.apk
```

## 安全说明

### 必填密钥

| 变量名 | 规则 |
| :--- | :--- |
| `JWT_SECRET` | **必填**，至少 32 个字符，可使用 `openssl rand -base64 48` 生成。若仍使用历史内置默认值 `supersecret_jwt_key_here`，服务将拒绝运行——公开的签名密钥意味着任何人都能伪造任意账号的令牌。 |
| `BACKUP_PASSWORD` | **必填**。缺失时备份导出/导入接口会直接失败（HTTP 500），绝不会用公开已知的密码去"加密"备份包。 |

### 可选配置

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `ALLOWED_ORIGINS` | *(空)* | 允许调用 API 的浏览器来源列表，以英文逗号分隔，例如 `https://couple-wish.pages.dev`；原生 App 来源（`capacitor://localhost`、`https://localhost`）始终放行。留空表示仅允许同源请求。 |
| `JWT_TTL_SECONDS` | `604800` | 签发令牌的有效期（7 天）。 |
| `RATE_LIMIT_WINDOW_MS` / `RATE_LIMIT_MAX` | 各接口默认值 | 限流器的全局覆盖项。各接口已有独立默认额度（登录/注册 15 分钟 10 次、重置码 15 分钟 5 次、配对 15 分钟 20 次、上传 1 分钟 30 次、普通接口流量 1 分钟 120 次）。 |
| `BACKUP_KDF_ITERATIONS` | `600000` | 备份密钥的 PBKDF2-HMAC-SHA256 迭代次数，最低 `210000`。 |
| `ALLOW_REGISTRATION` | `true` | 设为 `false` 时关闭注册系统（后端直接拦截 `POST /api/auth/register` 并返回 HTTP 403，前端同步隐藏注册入口），用于在双方注册完成后保护公开部署下的 R2 存储与带宽开销。 |
| `ALLOW_NATIVE_CAPTCHA_EXEMPTION` | `true` | 为 `true` 时，原生 App 来源的请求跳过 Turnstile 人机验证；设为 `false` 则所有请求都必须通过验证码。 |
| `ALLOW_LEGACY_BACKUP_IMPORT` | `false` | 为 `true` 时，允许导入没有认证 manifest 的历史备份包。保持 `false` 可确保只接受通过认证的备份包。 |
| `TRUST_PROXY` | `false` | 仅在应用位于会重写转发来源头的反向代理之后时才开启，否则客户端可伪造 IP 绕过限流。 |

### 传输、备份与防滥用

- Android 端已禁用明文流量（`android:usesCleartextTraffic="false"`、`res/xml/network_security_config.xml`、Capacitor 的 `server.cleartext: false` 与 `android.allowMixedContent: false`），并通过 `android:allowBackup="false"` 禁止 `adb backup` 导出应用私有数据。**因此后端必须以 HTTPS 方式提供服务。**
- 导出的备份使用 AES-256-GCM 加密，密钥由 `BACKUP_PASSWORD` 经 PBKDF2-HMAC-SHA256（默认 600,000 次迭代）派生；备份包内的 manifest（KDF 参数与各条目 IV）带有 HMAC-SHA256 认证标签，被篡改的备份会在导入时被直接拒绝，而不会被信任。
- 认证接口（登录、注册、密码找回）已启用限流，用于缓解撞库与暴力破解。
- 两人绑定需要显式的**同意握手**：一方生成有效期 15 分钟的配对码并线下分享，只有持有该配对码的一方才能接受。旧的 `POST /api/users/pair`（接受原始用户 ID）已被移除——它让任何知道用户 ID 的人都能劫持该账号的配对关系。
- 每个签发的 JWT 都带有 token 版本随机数。修改密码（或重置恢复码）会轮换该随机数，从而使此前签发的所有令牌立即失效。
- API 仅对白名单来源返回 `Access-Control-Allow-Origin` 响应头（`ALLOWED_ORIGINS` 加上原生 App 来源），绝不会返回 `*`，因为接口使用 `Authorization: Bearer` 认证。
- 上传仅允许图片/视频白名单类型、大小上限 25 MB，并以随机 key 存储；文件扩展名与响应 Content-Type 均由 MIME 白名单推导，绝不采信客户端提交的文件名。

## 本地开发

1. 将 `.env.example` 复制并重命名为 `.env`，填入您的 Supabase 和 Cloudflare R2 配置。
2. 运行 `npm install` 安装所有依赖。
3. 运行 `npm run dev` 启动本地开发服务器（Express + Vite 中间件）。

如需在本地完整模拟 Cloudflare Pages Functions（含 `functions/` 目录与边缘运行时），可使用：

```bash
npm run build      # 先产出 dist/
npm run dev:cf     # 通过 wrangler 在本地启动 Pages（默认 http://localhost:8788）
```

## 部署自检

部署完成后，访问 `https://<你的域名>/api/health` 可得到配置自检报告（仅报告各项是否已配置，不会返回任何密钥值）：

```json
{
  "ok": true,
  "database": { "ok": true, "detail": "schema reachable" },
  "storage": { "ok": true, "mode": "r2-binding", "detail": "Using the R2_BUCKET binding" },
  "checks": { "SUPABASE_URL": { "ok": true }, "...": {} }
}
```

- `ok` 为 `false` 时接口返回 `503`，并列出缺失项。
- `storage.mode` 为 `memory-fallback` 表示既没有 `R2_BUCKET` 绑定也没有 S3 凭据，上传的文件只会暂存在内存中，重新部署后即丢失。
- 若变量名写成了空格（例如 `SUPABASE URL`）而非下划线（`SUPABASE_URL`），也会被判定为未配置——变量名区分大小写且必须使用下划线。

## 许可证

本项目基于 Apache License 2.0 协议开源。

### 致谢

本项目的部分代码由 `Gemini 3.1 Pro Preview` 协助构建。

## 作者主页

- 个人网站：[https://git2lains.github.io/personal-site](https://git2lains.github.io/personal-site)
