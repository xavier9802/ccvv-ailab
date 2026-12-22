# OpenInfinite 应用与插件开发规范 V1.2.1

> **当前唯一权威规范：OpenInfinite V1.2.1（Plugin ZIP 2.0 · ABI 1.2.x / 1.0.x · 静态 AI + Next.js 全栈 + 内置远程 MCP）**  
> 本规范适用于所有面向 OpenInfinite 的人类开发者与 AI Coding Agent（Antigravity、Claude Code、Codex、Cursor、WorkBuddy 等）。  
> 历史文档（V0.3 / V0.4 / V0.5 / V0.7.0）仅作兼容参考，**不得覆盖本规范**。  
> *(注：文件名沿用 `APP-DEVELOPMENT-STANDARD-V0.8.0.md` 以保持既有链接稳定，内容以 V1.2.1 实际代码为准。)*

---

## 1. 设计理念：安全留在平台，简单还给开发者

OpenInfinite V1.2.1 提供双引擎极简交付体验：**零内存静态 AI 插件 + 轻 BaaS + 内置远程 MCP 一句话直发**，以及 **Next.js 全栈容器插件（约定优于配置、免签名直装、跨平台一键打包、一键统一 SSO 与全链路运维抽屉）**。

核心原则：
1. **默认 Plugin ZIP 2.0（`ailab.json`）**：新应用只需 `ailab.json` 3 个必填业务字段（`slug`、`name`、`version`），其余由平台自动推导。
2. **绝不要求开发者填 `runtimeDigest`**：宿主机在安装时自动绑定当前批准的不可变 Node.js 22 镜像，运行时轮换后已装应用的升级、回滚和配置轮换通过 `pinnedImage` 自动保持兼容。
3. **非安全类仪式全部改为可选**：`sbom.spdx.json`、`licenses/` 和 PWA（`manifest.webmanifest` / `sw.js`）均不作为管理员直装插件的强制门禁；存在则自动校验启用。其中 PWA 在新建或迁移打包应用前应**主动询问用户是否写入**，由用户按需决定。
4. **有状态与认证能力按需声明**：独立 PostgreSQL 数据库、持久化存储目录 `/data`、平台统一身份认证（`capabilities.auth`）与 AI 网关（`capabilities.ai`）均在 `ailab.json` 一行声明，由宿主机策略与管理员后台二次授权即可直装。
5. **后台入口与门户图标开箱即用**：`ailab pack` 自动探测 `/manage` 或 `/admin` 写入 `adminPath`，支持自定义 `icon`；管理员也可在控制台随时手工覆写，无需重装。
6. **跨平台一键构建打包与团队分发**：使用 `scripts/ailab.mjs`（支持 macOS / Windows / Linux）一键 `init` / `pack` / `inspect` / `release-manifest`；仅当引入非 Linux 原生 `.node` C++ 扩展时追加 `--docker` 容器构建。
7. **硬安全边界绝不妥协**：容器非 root（`1000:1000`）、只读根文件系统、`cap_drop: ALL`、`no-new-privileges`、CPU/内存/PID 限额、无宿主端口、无 Docker Socket、无平台主库权限、严格 ZIP 安全解析与平台 GitHub Release SLSA 来源证明验签全部强制生效。

---

## 2. 交付格式选择矩阵

| 格式 | 适用场景 | 信任边界 | 是否推荐 |
| --- | --- | --- | --- |
| **Plugin ZIP 2.0 — 零内存静态 AI（`runtime: "static"`，V1.2.0+）** | 个人与团队轻量 AI 工具、看板、前端 SPA（0 MiB 增量内存，支持同域浏览器 AI 网关与轻 BaaS） | 通过内置远程 MCP（`/api/mcp` → `openinfinite_deploy_static`）受控直发，或管理员后台上传 ZIP | **轻量 AI 首选** |
| **Plugin ZIP 2.0 — Next.js 全栈（`runtime: "node22"`）** | 需要独立 PostgreSQL、`/data` 持久化存储、自定义后端逻辑的 Next.js 全栈应用 | 免发行者签名；登录管理员预览权限并显式确认后直装，或通过团队 GitHub Release（`format: 2`）经 SHA-256 与声明摘要绑定审核上架 | **全栈应用首选** |
| **签名 NPKG3（`format: 1`）** | 多方公开发行者供应链场景，或宿主机关闭免签名有状态策略的高安全场景 | 独立发行者 Ed25519 私钥签名 + 宿主机逐应用白名单策略 | 按需选用 |
| **App ZIP 1.0 / NPKG2** | 既有历史应用兼容运行与维护 | 保留既有校验逻辑 | 仅兼容，不用于新开发 |
| **GitHub Release / Direct Deploy** | OpenInfinite 平台 Core / Worker 自身升级 | 宿主机 `gh` + 本地信任根校验 SLSA 构建来源证明 | 仅平台升级，不可与业务包混用 |

---

## 3. 极简插件声明：`ailab.json`

放在应用项目根目录，并由打包器写入 ZIP 根目录。

### 3.1 最小可用示例（仅 3 个必填字段）

```json
{
  "slug": "quick-note",
  "name": "快捷笔记",
  "version": "1.0.0"
}
```

### 3.2 字段完整定义

| 字段 | 必填 | 默认值 / 约定 | 约束说明 |
| --- | --- | --- | --- |
| `slug` | 是 | — | `2–40` 位小写字母、数字、连字符，以字母开头；决定路由 `/apps/<slug>` |
| `name` | 是 | — | 应用展示名称，非空，最多 `80` 字符 |
| `version` | 是 | — | 严格三段式 `MAJOR.MINOR.PATCH`（如 `1.0.0`），升级必须单调递增 |
| `description` | 否 | `""` | 应用简介，最多 `500` 字符 |
| `id` | 否 | `app.ailab.<slug>` | 反向域名式唯一标识（至少三级，小写，如 `com.team.crm`）；首次上线后不可更改 |
| `platform` | 否 | 省略 | 兼容 `0.8.x`、`0.9.x`、`1.0.x`、`1.1.x`、`1.2.x`（通常可省略） |
| `basePath` | 否 | `/apps/<slug>` | 若显式填写，必须严格等于 `/apps/<slug>` |
| `adminPath` | 否 | 打包自动探测 `/manage` 或 `/admin` | 应用独立管理后台相对路径（如 `/manage`，最多 `120` 字符，不含 `..`）；控制台可手工覆写 |
| `icon` | 否 | 按分类默认图标 | 门户首页图标：支持内置 SVG 图标名（如 `compass`/`bot`/`book`/`code`/`shield`/`rocket`/`database`/`chart`/`sparkles`/`wrench`）、简短 Emoji（≤ 8 字符）或相对图片路径（如 `/icon.svg`） |
| `entrypoint` | 否 | 自动探测 `server.js` | 仅原生模式：standalone 入口相对路径；Monorepo 自动识别唯一 `<subdir>/server.js` |
| `memoryMiB` / `cpu` | 否 | 原生 `256`/`0.25`；静态 `0`/`0` | 原生范围 `128–2048` MiB、`0.1–4.0` CPU；静态模式固定 `0` |
| `runtime` | 否 | `ailab-node22-v1` | 原生填 `node22`/`ailab-node22-v1`（可省略）；零内存静态填 `"static"`（支持可选 `spa: true`） |
| `pwa` | 否 | 自动检测 | 缺省时若存在 `manifest.webmanifest` 与 `sw.js` 则自动启用并校验；设为 `false` 显式关闭 |
| `config` | 否 | 无 | 仅原生模式：服务端配置变量声明数组（最多 32 项），见第 4 节 |
| `capabilities` | 否 | 无状态 | 声明 `database`、`storage`、`dbSchema`、`auth`、`ai`、`appData`、`appFiles`，见第 5 节 |

### 3.3 带配置、有状态能力与一键 SSO 的完整示例

```json
{
  "slug": "invoice-helper",
  "name": "发票助手",
  "version": "1.0.0",
  "description": "整理、归档并导出团队发票记录",
  "icon": "compass",
  "adminPath": "/manage",
  "config": [
    {
      "name": "APP_INVOICE_REGION",
      "label": "业务区域",
      "required": false,
      "secret": false
    }
  ],
  "capabilities": {
    "storage": true,
    "database": true,
    "auth": true,
    "ai": true
  }
}
```

---

## 4. 服务端配置与增量轮换安全

1. `ailab.json` 的 `config` 数组仅声明**变量名与界面提示**，严禁写入任何配置值或默认密钥：
   - 允许键名：`APP_[A-Z][A-Z0-9_]{0,63}`（保留变量 `APP_DATABASE_MODE` / `APP_BASE_PATH` / `APP_CONFIG_FILE` / `APP_DATA_DIR` 除外）以及 `OPENAI_API_KEY`、`ANTHROPIC_API_KEY`、`GEMINI_API_KEY`、`DEEPSEEK_API_KEY`、`DASHSCOPE_API_KEY`。
   - 支持友好属性：`label`（中文展示名，≤ 80 字）、`description`（说明，≤ 200 字）、`required`（默认 `false`）、`secret`（默认 `false`）。
2. 管理员在后台上传插件时直接在可视化表单填写配置值，浏览器通过平台公钥（RSA-OAEP + AES-256-GCM）加密提交，运行时自动注入 `process.env`。
3. **V0.9.x 增量配置轮换**：
   - 控制台管理抽屉的「运行配置」仅回显 `secret: false` 的公开配置项（`publicConfig`），敏感项只展示已配置的键名状态（`configuredKeys`），绝不向数据库或浏览器泄露密文或明文。
   - 轮换配置时默认启用 `keepExistingSecrets: true`，管理员只改非敏感项或某一项密钥时，未填写的旧密钥由特权 Worker 在解密内存中自动保留合并。
4. 严禁将密钥写入源码、`.env`（会被 `ailab pack` 自动排除，且服务端拒绝含 `.env*` 的 ZIP）、`NEXT_PUBLIC_*`、客户端 Bundle 或日志。

---

## 5. 平台托管能力：数据库、存储、SSO 与 AI

### 5.1 独立 PostgreSQL 数据库（`capabilities.database`）
- 声明 `"database": true`（或 `{"dataVersion": "1"}`）后：
  - 平台自动创建该应用专属的独立数据库与最小权限角色（无 `SUPERUSER` / `CREATEDB` / `CREATEROLE`，无法连接其他数据库），并在容器启动前经只读文件注入 `process.env.DATABASE_URL`。
  - 应用必须提供 `GET /apps/<slug>/api/ready` 就绪接口（验证数据库连接正常返回 HTTP 200 + `Cache-Control: no-store`，且 JSON 必须包含 `status: "ok"`、`appId`、`version`、`basePath` 字段以通过安装器身份探针校验）。
  - **表结构管理二选一**：
    - **应用自管表结构（最简）**：不写 `dbSchema`，直接在应用代码中用 SQL/ORM 建表，平台默认赋予 `dbDataVersion: "1"`，支持自动快照升级与回滚。
    - **平台托管增量迁移**：可选声明 `capabilities.dbSchema`（仅支持安全的 `createTable` / `addColumn` 增量操作，禁止破坏性 DDL）。
  - **卸载保留与治理（V0.9.x）**：卸载有状态插件时默认安全保留独立数据库与 `/data` 目录并记入 `retainedResources`；重装同应用时可显式勾选「复用已保留数据」（安全核验属主并原子轮换密码），或在「已保留的数据资源」面板输入完整 `appId` 二次确认后彻底销毁。

### 5.2 持久化文件存储（`capabilities.storage`）
- 声明 `"storage": true`（默认 `{ quotaMiB: 256, cache: true, dataVersion: "1" }`）或自定义 `{ quotaMiB, cache, dataVersion }` 后：
  - 容器内可通过 `process.env.APP_DATA_DIR`（即 `/data`）读写持久化文件；当 `cache: true` 时 `.next/cache` 同步持久化。
  - 宿主机支持目录级自动存储（`allowAdminUnsignedStorageDirectory: true`）与独立 ext4 块设备配额卷两种模式；销毁保留数据时自动拒绝符号链接与独立块设备卷（需运维手动回收）。

### 5.3 一键统一身份认证（`capabilities.auth` · V0.9.x）
- 声明 `"capabilities": { "auth": true }`（或使用 `ailab init <slug> --with-auth`）后：
  - 安装或升级时，Worker 自动在平台身份系统创建（或复用）该应用的机密 OAuth2+PKCE 客户端，自动为初始管理员授予 `manager` 角色，并将凭据写入模式 `0440` 的 root 托管文件，以只读方式挂载到容器 `/run/ailab-auth/client.json`（环境变量 `AILAB_AUTH_FILE=/run/ailab-auth/client.json`）。
  - 文件结构包含 `clientId`、`clientSecret`、`issuer`、`internalIssuer`（`http://core:3000`）、`redirectUri`（`<origin>/apps/<slug>/api/ailab/callback`）、`authorizeUrl`、`tokenUrl`、`profileUrl`、`revokeUrl`。
  - 浏览器跳转 `authorizeUrl` 登录授权，插件服务端直接通过 Docker 内网 `tokenUrl`（`http://core:3000/api/identity/token`）完成 PKCE 换票，无需公网回环，卸载时自动回收客户端与密钥文件。

### 5.4 统一 AI 网关（`capabilities.ai` · V1.0.0）
- 需要 LLM 或 Embedding 的应用声明 `"ai": true`，或使用 `ailab init <slug> --with-ai`。管理员配置并授权网关后，Worker 自动创建应用级令牌，挂载只读 `/run/ailab-ai/client.json`（`AILAB_AI_FILE`）。
- 服务端读取文件中的 `baseUrl`、`apiKey`、`defaultModel`（默认 `default`），使用 Bearer 应用令牌访问 OpenAI 兼容 `/chat/completions` 或 `/embeddings`（以文件中的 baseUrl 为准）。禁止将令牌发送给浏览器或写入日志；上游 API Key 仅由平台管理。
- 平台支持 `default` / `fast` / `strong` / `embedding` 场景别名、SSE、主备切换及全局/分应用每日请求与 Token 预算。应用必须处理未配置、拒绝、限额与上游错误，不得伪造成功。AI 网关不等于免费模型服务。
- `capabilities.auth: true` 的应用可继承平台已配置的公众号网页授权和 PC 扫码登录；平台处理 UnionID 合并、域名校验文件、可选自动注册及 member 授权；manager 仍由管理员显式授权。无需为每个应用重复设置微信密钥。

### 5.5 零内存静态 AI、轻 BaaS 与内置远程 MCP（V1.2.0 / V1.2.1）
- **零内存静态 AI 插件（`runtime: "static"`）**：由共享 `installer-static` Nginx 托管，增量常驻内存为 `0 MiB`；设置 `spa: true` 时由 Traefik 自动提供无刷新 HTTP 200 回退，无需修改宿主机 `nginx.conf`。
- **同域浏览器 AI 网关 & 轻 BaaS 4 件套（`/sdk/openinfinite.js`）**：引入 `<script src="/sdk/openinfinite.js"></script>` 后通过 `const oi = OpenInfinite.createClient()` 调用：
  - `oi.auth.me()`（`/api/app-sdk/me`）：零 OAuth 样板的同域身份信息；
  - `oi.ai.chat()` / `oi.ai.stream()`（`/api/ai/browser/v1/*`，需声明 `capabilities.ai: true`）：同域登录态调用统一模型别名与主备切换，上游 API Key 永不暴露给前端；
  - `oi.db.collection(name)`（`/api/app-sdk/data/*`，需声明 `capabilities.appData: true`）：按 `(appId, userId)` 强隔离的 JSON 轻文档库（`32 KiB/doc`、`500 docs/collection`、`5 MiB/app`）；
  - `oi.files`（`/api/app-sdk/files/*`，需声明 `capabilities.appFiles: true`）：沙箱轻文件存储（强制 `CSP: sandbox` + `nosniff`，`10 MiB/file`、`50 MiB/app`）。
- **内置远程 Streamable HTTP MCP（`/api/mcp`）**：管理员在后台「MCP 与开发」签发细粒度限权密钥（`oi_mcp_*`）后，AI 客户端即可零本地路径调用 `openinfinite_deploy_static`、`openinfinite_list_apps`、`openinfinite_status` 与 `openinfinite_logs`（严格隔离后台管理接口、禁 Cookie CSRF、防覆盖原生容器应用、防静默扩权与限流审计）。

### 5.6 宿主机策略与管理员授权边界
- 宿主机 `runtime/policy/installer-trust.json` 需开启 `"allowAdminUnsignedStateful": true`（可通过 `sudo bash infra/selfhost/scripts/enable-plugin-mode.sh --approve` 一键开启）。
- 管理员在后台上传有状态插件时，必须明确勾选能力授权确认框，Worker 端强制校验 `approvedCapabilities` 后才允许执行。资源声明范围并非可用容量承诺；实际受宿主规格、运行应用及实时内存水位限制。AI、认证亦需平台配置及授权。

---

## 6. Next.js 工程约定

1. **输出与路由**：`next.config.*` 必须设置 `output: 'standalone'`、`basePath: '/apps/<slug>'` 与 `images: { unoptimized: true }`；使用 Node.js Server Runtime（不依赖 Edge Runtime）。
2. **健康接口**：必须实现 `GET /apps/<slug>/api/health`（返回 HTTP 200 + `Cache-Control: no-store`，JSON 必须包含 `status: "ok"`、`appId`、`version`、`basePath`，优先读取 `AILAB_APP_ID` / `AILAB_APP_VERSION` / `AILAB_BASE_PATH`）。使用数据库时额外实现 `GET /apps/<slug>/api/ready`（同样返回 `status: "ok"`、`appId`、`version`、`basePath`）。
3. **后台入口**：若插件含独立管理后台，推荐使用 `/manage` 或 `/admin` 路由，`ailab pack` 会自动探测并写入 `adminPath`，也可在 `ailab.json` 显式声明。
4. **环境变量读取**：运行时平台自动注入 `AILAB_APP_ID`、`AILAB_APP_VERSION`、`AILAB_BASE_PATH`、`AILAB_CACHE_NAMESPACE`、`PORT=3000`、`HOSTNAME=0.0.0.0`、`NODE_ENV=production`（启用 SSO 时额外注入 `AILAB_AUTH_FILE`，启用 AI 时注入 `AILAB_AI_FILE`）。
5. **PWA（按需可选，开发/打包前主动询问）**：若用户未明确说明是否需要 PWA，开发者或 AI Agent 应**主动询问用户是否写入 PWA 体验**（添加到主屏幕、独立全屏窗口与安全静态缓存，尤其适合移动端高频工具与交互应用），既不强迫简单内部工具接入，也不在未确认时静默跳过。若确认启用，需提供 `public/manifest.webmanifest`、`public/sw.js` 及本地图标（`192x192` + `512x512` 或 `any`），且 `id`、`scope`、`start_url` 与图标路径必须严格限定在 `/apps/<slug>/` 内，Service Worker 不得缓存 `/api/*`、鉴权响应或敏感业务数据。
6. **工程质量**：遵循 [docs/QUALITY_STANDARD.md](QUALITY_STANDARD.md)（响应迅速、明确的空态/加载/错误态、服务端输入校验、禁止伪造后端成功状态）。

---

## 7. 跨平台开发、构建、打包与团队分发（macOS / Windows / Linux）

官方工具为仓库内的 [scripts/ailab.mjs](../scripts/ailab.mjs)（也可通过 `pnpm ailab` 调用）：

```sh
# 1. 一键初始化标准插件项目（按需追加 --with-db / --with-storage / --with-auth / --with-pwa）
node scripts/ailab.mjs init my-tool --name "我的工具" --with-db --with-auth

# 2. 本地安装依赖、编写业务代码并调试
cd my-tool
npm install
npm run dev

# 3. 一键构建并打包为标准 Plugin ZIP 2.0（输出 dist/my-tool-1.0.0.zip，自动探测 /manage 或 /admin）
node /path/to/ccvv-ailab/scripts/ailab.mjs pack .

# 若项目包含原生 C++ 模块（如 sharp / bcrypt / better-sqlite3），在 macOS / Windows 上追加 --docker：
node /path/to/ccvv-ailab/scripts/ailab.mjs pack . --docker

# 4. 可选：查看并校验打包结果
node /path/to/ccvv-ailab/scripts/ailab.mjs inspect ./dist/my-tool-1.0.0.zip

# 5. 可选：生成团队插件源 GitHub Release 描述文件（format: 2）
node /path/to/ccvv-ailab/scripts/ailab.mjs release-manifest ./dist/my-tool-1.0.0.zip --repo owner/my-tool --out ./dist/ailab-release.json
```

`ailab pack` 自动完成以下保障：
- 自动识别 `npm` / `pnpm` / `yarn` 并执行生产构建；
- 自动合并 `.next/standalone`、`.next/static` 与 `public`（含 Monorepo 子路径自动定位）；
- 自动探测 `.next/app-path-routes-manifest.json` 及 `app/(manage|admin)/page.*` 并补齐默认 `adminPath`；
- 自动排除 `.env*`、`.git`、`.DS_Store`、`Thumbs.db`；
- 自动扫描 Mach-O（macOS）与 PE（Windows）原生 `.node`/`.dylib`/`.dll` 二进制，发现不兼容模块时立即阻断并提示 `--docker`；
- 打包完成后自动运行 `inspectAppZip()` 全量校验并输出 `packageSha256`、`manifestSha256` 与 `adminPath`。

---

### CLI 验证、推送部署与状态日志观测
```sh
# 可按需初始化零内存静态 AI 或 Next.js 全栈骨架
node scripts/ailab.mjs init paper-cards --static --spa --with-ai --with-data --with-files
node scripts/ailab.mjs init my-tool --full
# 打包后运行本地探针校验
node /path/to/ccvv-ailab/scripts/ailab.mjs verify ./dist/my-tool-1.0.0.zip
# 预先安全设置 OPENINFINITE_DEPLOY_TOKEN（单应用令牌或开启容器升级的 oi_mcp_* 密钥）
node /path/to/ccvv-ailab/scripts/ailab.mjs deploy ./dist/my-tool-1.0.0.zip --server https://openinfinite.example.com
node /path/to/ccvv-ailab/scripts/ailab.mjs status --server https://openinfinite.example.com
node /path/to/ccvv-ailab/scripts/ailab.mjs logs --server https://openinfinite.example.com --lines 120
```
本地 verify 不替代真实数据库、微信、AI 网关、宿主策略和生产健康验收。使用 HTTPS，令牌通过环境变量提供，不进入源码、命令示例真实值或日志。单应用令牌不得用于平台升级；管理员上传 ZIP 仍是标准备选路径。

---

## 8. 安装、运维抽屉、升级与回滚

1. **首次安装**：管理员登录后台 → **应用管理** → 点击 **上传安装插件 (.zip)** → 核对插件预览卡片（名称、版本、路由、配额、申请能力）→ 填写配置项并勾选确认 → 点击 **上传并安装**。
2. **日常运维抽屉**：列表行统一对齐「访问应用」「应用后台」「管理」；点击 **管理** 打开右侧 4 标签抽屉：
   - **运行控制**：启停容器、门户发布/隐藏、编辑门户信息（含 `icon` 与 `adminPath` 手工覆写）、上传更新包、回滚与卸载；
   - **运行日志与资源**：由 Worker 只读采集最近 200 行容器日志（自动脱敏连接串/Token/已声明密钥，24 KiB 尾部截断）及实时 CPU/内存/重启次数；
   - **运行配置**：回显非敏感项并支持保留原密钥的增量加密轮换；
   - **备份与恢复**：停容器后执行数据库 / 文件 / 完整状态快照备份与恢复。
3. **版本升级与回滚**：保持 `id`、`slug`、`basePath` 不变，递增 `version`（如 `1.0.0` → `1.1.0`），重新 `ailab pack` 并在抽屉点击 **上传更新包**。有状态应用升级前自动创建数据库/文件快照，新版本健康检查失败自动恢复旧版本与旧数据（V0.9.1 起所有 spec 比对使用递归规范化 `canonicalEqual()`，完全免疫 PostgreSQL `JSONB` 嵌套键序重排）。

---

## 9. 反模式黑名单（严禁回退 V0.7.0 旧仪式）

任何开发者或 AI Agent 在默认开发新应用时，**禁止**出现以下行为：
- ❌ 向用户索要或猜测服务器的 `runtimeDigest`；
- ❌ 因为没有 `sbom.spdx.json` 或 `licenses/` 而阻断打包或拒绝交付；
- ❌ 强迫拒绝 PWA 的简单内部工具编写 `sw.js` 和多套图标，或在用户未明确表态时未询问即静默跳过 PWA；
- ❌ 用 4 条 `native-builder.mjs` + `app-zip.mjs` 命令替代 `ailab pack`；
- ❌ 在用户只需自托管有状态或团队分发插件时强推复杂的 Ed25519 私钥签名 NPKG3；
- ❌ 在需要平台登录时手动让用户复制粘贴 `clientSecret` 到 `config`，而忽略 `capabilities.auth: true` / `--with-auth`；
- ❌ 为已获授权的统一 AI 网关应用重复索取上游密钥，或将应用令牌暴露给浏览器；
- ❌ 要求用户在生产服务器上 `git clone` / `npm install` / `next build`。

---

## 10. 相关文档

- 插件包底层协议契约：[docs/PLUGIN-ZIP-2.0.md](PLUGIN-ZIP-2.0.md)
- AI Agent 执行手册：[.agents/skills/ailab-app-builder/SKILL.md](../.agents/skills/ailab-app-builder/SKILL.md)
- 面向开发者的快速指南：[apps/platform-web/public/developer/app-zip-guide.md](../apps/platform-web/public/developer/app-zip-guide.md)
- `ailab.json` 配置示例：[apps/platform-web/public/developer/ailab.example.json](../apps/platform-web/public/developer/ailab.example.json)
- 性能与质量标准：[docs/QUALITY_STANDARD.md](QUALITY_STANDARD.md)
- Native Runtime SDK：[sdk/native/README.md](../sdk/native/README.md)
- 自托管新机一键部署手册：[infra/selfhost/README.md](../infra/selfhost/README.md)
