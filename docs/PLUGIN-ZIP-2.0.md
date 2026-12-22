# Plugin ZIP 2.0 — OpenInfinite V1.2.1 插件包协议契约（ABI 1.2.x / 1.0.x）

> **状态：OpenInfinite V1.2.1 默认应用包协议**（支持**零内存静态 AI 插件**与 **Next.js 全栈容器插件**双引擎，完全向后兼容 [App ZIP 1.0](APP-ZIP-1.0.md) 与签名 NPKG2/NPKG3）。  
> 实现源码：[packages/contracts/app-zip.mjs](../packages/contracts/app-zip.mjs)、[packages/contracts/marketplace.mjs](../packages/contracts/marketplace.mjs)、[services/selfhost-worker/installer-engine.mjs](../services/selfhost-worker/installer-engine.mjs)、[apps/platform-web/lib/remote-mcp.mjs](../apps/platform-web/lib/remote-mcp.mjs)、[apps/platform-web/lib/app-sdk.mjs](../apps/platform-web/lib/app-sdk.mjs)、[apps/platform-web/lib/config-envelope-browser.mjs](../apps/platform-web/lib/config-envelope-browser.mjs)。

---

## 1. 定位与信任边界

Plugin ZIP 2.0 是一种面向自托管管理员与团队分发的**免发行者签名标准 ZIP 插件包**，提供接近 Discuz! 插件的极简打包与上线体验，同时由宿主机平台强制执行容器隔离、运行时镜像锁定与安全解压。

- **管理员直装准入**：仅允许已认证的平台管理员在后台上传并确认应用来源；申请数据库、持久化存储、身份认证或 AI 网关等能力时还须经过宿主机策略许可与管理员二次能力授权。
- **团队插件源分发（V0.9.0+ `format: 2`）**：团队可通过 `ailab release-manifest` 生成 `format: 2` 的 `ailab-release.json` 并连同 `.zip` 发布至 GitHub Release；管理员审核上架后，Worker 下载时强制校验严格重定向白名单、精确文件 `sha256` 与 `manifestDigest` 一致性。传统的 `format: 1` 市场描述依然强制要求签名 `.npkg` 并拒绝任何免签名 ZIP（`MARKET_UNSIGNED_ZIP_FORBIDDEN`）。
- **平台升级隔离**：OpenInfinite Core / Worker 平台升级（GitHub Release SLSA 来源证明验签 / Direct Deploy）与 Plugin ZIP 完全隔离，不可混用。
- **远程 MCP 静态沙箱直发（V1.2.1+）**：经管理员签发带 `staticDeploy` 作用域的 `oi_mcp_*` 密钥后，AI Agent 可通过内置 `/api/mcp` 的 `openinfinite_deploy_static` 将静态源码文件由服务端按本契约打包为标准 Plugin ZIP 2.0 并交由 Worker 安装或升级（严格禁止覆盖已有 `native` 容器应用，禁止静默突破作用域扩权）。

---

## 2. ZIP 包目录结构

```text
# 1. Next.js 全栈插件（runtime: "node22"，默认）
my-plugin-1.0.0.zip
├── ailab.json          # 必填：插件声明（可在 ZIP 任意位置，支持 Store=0 或 Deflate=8）
├── payload/            # 必填：Next.js standalone 运行产物
│   ├── server.js       # （或 Monorepo 子目录 <subdir>/server.js）
│   ├── .next/
│   │   ├── BUILD_ID
│   │   └── static/...
│   ├── node_modules/next/package.json
│   └── public/         # 可选（若含 manifest.webmanifest 与 sw.js 则自动启用 PWA）
├── licenses/           # 可选（管理员直装不强制）
├── sbom.spdx.json      # 可选（若提供则校验合法 SPDX 2.2/2.3 结构）
└── README.md           # 可选（解压时忽略）

# 2. 零内存静态 / SPA AI 插件（runtime: "static"，0 MiB 增量内存，V1.2.0+）
my-static-ai-1.0.0.zip
├── ailab.json          # 必填：声明 "runtime": "static"（可选 "spa": true 与 capabilities）
└── payload/            # 必填：纯前端静态产物（禁止包含保留文件 ailab-health.json）
    ├── index.html      # 必填入口
    ├── app.js          # 可引入 /sdk/openinfinite.js 调用 AI 网关与轻 BaaS
    └── style.css
```

> 不允许同时存在 `ailab.json` 和 `manifest.json`（触发 `APP_ZIP_MANIFEST_AMBIGUOUS`）。

---

## 3. 安全硬约束（不可绕过）

1. **体量上限**：
   - Next.js 原生插件：压缩包 ≤ `200 MiB`（`APP_ZIP_MAX_PACKAGE`）、解压总大小 ≤ `384 MiB`（`APP_ZIP_MAX_RAW`）
   - 零内存静态插件（`runtime: "static"`）：压缩包 ≤ `50 MiB`（`APP_ZIP_MAX_STATIC_PACKAGE`）、解压总大小 ≤ `128 MiB`（`APP_ZIP_MAX_STATIC_RAW`）
   - 单文件解压大小 ≤ `96 MiB`（`APP_ZIP_MAX_FILE`），总条目数 ≤ `12,000`（`APP_ZIP_MAX_FILES`）
2. **ZIP 结构与解压安全**：
   - 必须为标准非 ZIP64、未加密 ZIP；中央目录（Central Directory）与本地文件头（Local File Header）逐项一致性校验；
   - 拒绝数据区重叠（`APP_ZIP_ENTRY_OVERLAP`）、重复路径、大小写碰撞（`APP_ZIP_CASE_COLLISION`）与文件/目录路径碰撞（`APP_ZIP_PATH_COLLISION`）；
   - 拒绝绝对路径、反斜杠 `\`、盘符 `C:`、`.` / `..` 路径穿越、控制字符、符号链接及特殊文件；
   - 拒绝任何 `.env` / `.env.*` 与 `.git` 路径；
   - 拒绝 `ailab.json` / `manifest.json` / `sbom.spdx.json` / `README.md` / `payload/` / `licenses/` 之外的任意顶层路径；
   - 流式解压期间强制二次校验每字节 CRC-32 与精确解压长度。
3. **运行期沙箱与状态比对**：
   - 固定非 root（`1000:1000`）、只读根文件系统、`--cap-drop ALL`、`no-new-privileges=true`、PID 限制 `96`、CPU/内存硬配额、`--pull never`、无宿主端口；
   - 应用包无法指定 Docker 镜像、入口命令、宿主机挂载或额外网络；
   - V0.9.1 起，归档校验、启停与升级中的 release spec 比对全部采用递归键排序 `canonicalEqual()`，兼容 PostgreSQL `JSONB` 嵌套键序存储。

---

## 4. `ailab.json` 规范化规则

| 输入字段 | 规范化输出 | 说明 |
| --- | --- | --- |
| `slug`（必填） | `slug`、`basePath: "/apps/<slug>"` | `/^[a-z][a-z0-9-]{1,39}$/` |
| `name`（必填） | `name`（trim） | `1–80` 字符 |
| `version`（必填） | `version` | 严格三段式 `MAJOR.MINOR.PATCH` |
| `description` | `description`（默认 `""`） | `0–500` 字符 |
| `id` | `id`（默认 `app.ailab.<slug>`） | 三级及以上反向域名 ID，≤ 100 字符 |
| `platform` | 接受 `0.8.x` / `0.9.x` / `1.0.x` / `1.1.x` / `1.2.x`（可省略） | 规范化向后兼容 |
| `adminPath` | 相对路径（如 `/manage`） | 仅允许 `/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+$/`（≤ 120 字符）；`ailab pack` 在缺省时自动探测 `/manage` 与 `/admin` |
| `icon` | 内置图标名 / Emoji / 相对图片路径 | 防 XSS 严格校验（≤ 64 字符，拒绝外链与脚本协议） |
| `runtime` | `ailab-node22-v1` 或 `static` | 原生容器接受 `"node22"` / `"ailab-node22-v1"` / 省略；零内存静态插件填 `"static"`（`0 MiB` / `0 CPU`，拒绝 `database`/`storage`） |
| `spa` | 布尔值（仅 `runtime: "static"`） | 设为 `true` 时 Traefik 自动生成双层无刷新 SPA 回退路由（HTTP 200 回退 `index.html`，免改 `nginx.conf`） |
| `runtimeDigest` | 省略（可选显式 64 位 hex，仅原生模式） | 省略时安装自动绑定宿主机当前批准镜像；重验历史归档时通过 `pinnedImage` 兼容运行时轮换 |
| `entrypoint` | 自动探测 `server.js` 或唯一 `<subdir>/server.js`（仅原生模式） | 经 `nativeLayout` 安全路径验证 |
| `memoryMiB` / `cpu` | 原生默认 `256` / `0.25`；静态固定 `0` / `0` | 原生范围 `128..2048` MiB、`0.1..4.0` CPU；实际受宿主机容量预检限制 |
| `pwa` | 缺省自动探测；`false` 关闭；`true`/对象强制校验 | 原生探测 `public/`、静态探测 `payload/` 下的 `manifest.webmanifest` + `sw.js` |
| `config` / `configuration` | 规范化为 `{name, required, secret}[]`，同时保留 `configMeta`（`label`/`description`） | 最多 32 项（仅原生模式），支持非敏感项回显与保留原密钥增量轮换 |
| `capabilities.database` | `database: "postgresql"`；无 `dbSchema` 时默认 `dbDataVersion: "1"` | 仅原生模式；接受 `true`、`"postgresql"` 或 `{ dataVersion }` |
| `capabilities.dbSchema` | 经 `databaseSchema()` 校验，默认 `dataVersion: "1"` | 仅原生模式；仅允许增量 `createTable` / `addColumn` |
| `capabilities.storage` | 经 `storageSchema()` 校验，默认 `{ quotaMiB: 256, cache: true, dataVersion: "1" }` | 仅原生模式；接受 `true` 或对象 |
| `capabilities.auth` | `auth: true`（可声明在 `capabilities.auth` 或顶层 `auth`） | 原生模式自动注册 OAuth2+PKCE 并挂载 `/run/ailab-auth/client.json`；静态模式直接复用同域 `/api/app-sdk/me` |
| `capabilities.ai` | `ai: true`（也接受顶层 `ai`，不能重复声明） | 原生模式挂载 `/run/ailab-ai/client.json`；静态模式走同域浏览器网关 `/api/ai/browser/v1/*`（`mode: 'browser'`，密钥永不进浏览器） |
| `capabilities.appData` | `appData: true`（V1.2.0+） | 启用 OpenInfinite 轻 BaaS 隔离 JSON 文档存储（`/api/app-sdk/data`，按 `(appId, userId)` 隔离） |
| `capabilities.appFiles` | `appFiles: true`（V1.2.0+） | 启用 OpenInfinite 轻 BaaS 沙箱文件存储（`/api/app-sdk/files`，强制 `CSP: sandbox` + `nosniff`） |
| `stateless` | 自动推导为 `!(database || storage)` | 若显式填写必须与能力一致 |

---

## 5. 与 App ZIP 1.0 对照

| 维度 | App ZIP 1.0（V0.7.x 兼容） | Plugin ZIP 2.0（V1.2.x 默认） |
| --- | --- | --- |
| 声明文件 | `manifest.json`（必须是第 1 条且无压缩） | `ailab.json`（任意位置，支持 Store / Deflate） |
| 必填字段数 | 16 个 | **3 个**（`slug`、`name`、`version`） |
| `runtimeDigest` | 必须手填服务器当前 64 位摘要 | **自动绑定宿主机批准运行时**（且兼容运行时轮换） |
| `sbom.spdx.json` & `licenses/` | 强制必填 | **可选**（存在时校验） |
| PWA（`manifest.webmanifest` + `sw.js`） | 强制必填 | **可选 / 自动探测启用** |
| 数据库与持久化存储 | 不支持 | **支持**（宿主机策略开关 + 管理员授权 + 卸载保留复用/销毁） |
| 平台统一 SSO 与后台/图标 | 不支持 | **支持**（`capabilities.auth`（可继承平台微信登录）、`adminPath` 自动探测、`icon`） |
| 团队插件源市场 | 不支持 | **支持**（`ailab release-manifest` 生成 `format: 2` 描述） |
| 打包工具与平台 | Linux AMD64 / Node 22 四条命令 | **macOS / Windows / Linux** 一条命令 `ailab pack` |
