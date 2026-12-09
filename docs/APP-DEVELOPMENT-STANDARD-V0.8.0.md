# CCVV AILAB 应用与插件开发规范 V0.8.0

> **当前唯一权威规范：CCVV AILAB V0.8.0（Plugin ZIP 2.0）**  
> 本规范适用于所有面向 CCVV AILAB 的人类开发者与 AI Coding Agent（Antigravity、Claude Code、Codex、Cursor、WorkBuddy 等）。  
> 历史文档（V0.3 / V0.4 / V0.5 / V0.7.0）仅作兼容参考，**不得覆盖本规范**。

---

## 1. 设计理念：安全留在平台，简单还给开发者

AILAB V0.8.0 采用类似 **Discuz! 插件体系** 的极简交付体验：**约定优于配置、免签名直装、跨平台一键打包、平台统一兜底安全隔离**。

核心原则：
1. **默认 Plugin ZIP 2.0（`ailab.json`）**：新应用只需 `ailab.json` 3 个必填业务字段（`slug`、`name`、`version`），其余由平台自动推导。
2. **绝不要求开发者填 `runtimeDigest`**：宿主机在安装时自动绑定当前批准的不可变 Node.js 22 镜像，运行时轮换后已装应用的升级、回滚和配置轮换通过 `pinnedImage` 自动保持兼容。
3. **非安全类仪式全部改为可选**：`sbom.spdx.json`、`licenses/` 和 PWA（`manifest.webmanifest` / `sw.js`）均不作为管理员直装插件的强制门禁；存在则自动校验启用。
4. **有状态能力按需声明、管理员显式授权**：需要独立 PostgreSQL 数据库或持久化存储目录时，直接在 `ailab.json` 声明 `capabilities`，由宿主机策略开关 + 管理员后台二次勾选授权即可直装，无需申请私钥签名。
5. **跨平台一键构建打包**：使用 `scripts/ailab.mjs`（支持 macOS / Windows / Linux）一键初始化、构建并输出可上传的 `.zip`；仅当引入非 Linux 原生 `.node` C++ 扩展时追加 `--docker` 容器构建。
6. **生产服务器零编译**：应用构建始终在外部开发机或一次性构建容器完成；生产服务器只负责校验、隔离运行、路由与健康检查。
7. **硬安全边界绝不妥协**：容器非 root（`1000:1000`）、只读根文件系统、`cap_drop: ALL`、`no-new-privileges`、CPU/内存/PID 限额、无宿主端口、无 Docker Socket、无平台主库权限、严格 ZIP 安全解析与平台 OTA 签名链全部保持不变。

---

## 2. 交付格式选择矩阵

| 格式 | 适用场景 | 信任边界 | 是否推荐 |
| --- | --- | --- | --- |
| **Plugin ZIP 2.0（`ailab.json`）** | 个人、团队、企业内部及 AI Agent 开发的全部 Next.js 应用（无状态 + 策略授权的有状态应用） | 免发行者签名；登录管理员预览权限并显式确认后直装 | **默认首选** |
| **签名 NPKG3** | 公开应用市场（Application Marketplace）多方发行，或宿主机明确关闭免签名有状态策略的高安全场景 | 独立发行者 Ed25519 私钥签名 + 宿主机逐应用白名单策略 | 按需选用 |
| **App ZIP 1.0 / NPKG2** | 既有历史应用兼容运行与维护 | 保留既有校验逻辑 | 仅兼容，不用于新开发 |
| **Direct Deploy / OTA** | AILAB 平台 Core / Worker / Deployment Center 自身升级 | 平台不可变构建来源证明 / 签名 Feed | 仅平台升级，不可与业务包混用 |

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
| `basePath` | 否 | `/apps/<slug>` | 若显式填写，必须严格等于 `/apps/<slug>` |
| `entrypoint` | 否 | 自动探测 `server.js` | standalone 入口相对路径；Monorepo 自动识别唯一 `<subdir>/server.js` |
| `memoryMiB` | 否 | `256` | 容器内存上限，整数 `128–320` MiB |
| `cpu` | 否 | `0.25` | 容器 CPU 上限，`0.1–0.5` |
| `runtime` | 否 | `ailab-node22-v1` | 可填 `node22` 或 `ailab-node22-v1`（无需填 `runtimeDigest`） |
| `pwa` | 否 | 自动检测 | 缺省时若存在 `public/manifest.webmanifest` 与 `public/sw.js` 则自动启用并校验；设为 `false` 显式关闭 |
| `config` | 否 | 无 | 服务端配置变量声明数组（最多 32 项），见第 4 节 |
| `capabilities` | 否 | 无状态 | 声明 `database`、`storage`、`dbSchema`，见第 5 节 |

### 3.3 带配置与有状态能力的完整示例

```json
{
  "slug": "invoice-helper",
  "name": "发票助手",
  "version": "1.0.0",
  "description": "整理、归档并导出团队发票记录",
  "config": [
    {
      "name": "APP_AI_API_KEY",
      "label": "模型接口密钥",
      "description": "用于发票 OCR 识别的服务端密钥",
      "required": true,
      "secret": true
    }
  ],
  "capabilities": {
    "storage": true,
    "database": true
  }
}
```

---

## 4. 服务端配置与密钥安全

1. `ailab.json` 的 `config` 数组仅声明**变量名与界面提示**，严禁写入任何配置值或默认密钥：
   - 允许键名：`APP_[A-Z][A-Z0-9_]{0,63}`（保留变量 `APP_DATABASE_MODE` / `APP_BASE_PATH` / `APP_CONFIG_FILE` / `APP_DATA_DIR` 除外）以及 `OPENAI_API_KEY`、`ANTHROPIC_API_KEY`、`GEMINI_API_KEY`、`DEEPSEEK_API_KEY`、`DASHSCOPE_API_KEY`。
   - 支持友好属性：`label`（中文展示名，≤ 80 字）、`description`（说明，≤ 200 字）、`required`（默认 `false`）、`secret`（默认 `false`）。
2. 管理员在后台上传插件时直接在可视化表单填写配置值，浏览器通过平台公钥（RSA-OAEP + AES-256-GCM）加密提交，运行时自动注入 `process.env`。
3. 严禁将密钥写入源码、`.env`（会被 `ailab pack` 自动排除，且服务端拒绝含 `.env*` 的 ZIP）、`NEXT_PUBLIC_*`、客户端 Bundle 或日志。

---

## 5. 有状态能力：独立数据库与持久化存储

### 5.1 独立 PostgreSQL 数据库（`capabilities.database`）
- 声明 `"database": true`（或 `{"dataVersion": "1"}`）后：
  - 平台自动创建该应用专属的独立数据库与最小权限角色（无 `SUPERUSER` / `CREATEDB` / `CREATEROLE`，无法连接其他数据库），并在容器启动前经只读文件注入 `process.env.DATABASE_URL`。
  - 应用必须提供 `GET /apps/<slug>/api/ready` 就绪接口（验证数据库连接正常返回 HTTP 200 + `Cache-Control: no-store`，且 JSON 必须包含 `status: "ok"`、`appId`、`version`、`basePath` 字段以通过安装器身份探针校验）。
  - **表结构管理二选一**：
    - **应用自管表结构（最简）**：不写 `dbSchema`，直接在应用代码中用 SQL/ORM 建表，平台默认赋予 `dbDataVersion: "1"`，支持自动快照升级与回滚。
    - **平台托管增量迁移**：可选声明 `capabilities.dbSchema`（仅支持安全的 `createTable` / `addColumn` 增量操作，禁止破坏性 DDL）。

### 5.2 持久化文件存储（`capabilities.storage`）
- 声明 `"storage": true`（默认 `{ quotaMiB: 256, cache: true, dataVersion: "1" }`）或自定义 `{ quotaMiB, cache, dataVersion }` 后：
  - 容器内可通过 `process.env.APP_DATA_DIR`（即 `/data`）读写持久化文件；当 `cache: true` 时 `.next/cache` 同步持久化。
  - 宿主机支持两种落盘模式：
    - **目录级自动存储（推荐个人/团队自托管一键直装）**：宿主机 `installer-trust.json` 开启 `"allowAdminUnsignedStorageDirectory": true`，首次安装自动创建非软链隔离目录（权限 `0700`、属主 `1000:1000`）。
    - **独立 ext4 块设备配额卷（默认高隔离模式）**：由运维运行 `node scripts/provision-app-storage.mjs <app.zip> <policy> <hostRoot>` 预分配硬配额卷。

### 5.3 宿主机策略与管理员授权边界
- 宿主机 `runtime/policy/installer-trust.json` 需开启 `"allowAdminUnsignedStateful": true`（或按需细粒度配置 `adminUpload.allowDatabase` / `allowStorage` / `allowDbSchema` / `allowStatefulUpgrade`）。
- 管理员在后台上传有状态插件时，必须明确勾选能力授权确认框，Worker 端强制校验 `approvedCapabilities` 后才允许执行。
- 公开应用市场任务始终禁止安装任何免签名 ZIP。

---

## 6. Next.js 工程约定

1. **输出与路由**：`next.config.*` 必须设置 `output: 'standalone'` 与 `basePath: '/apps/<slug>'`；使用 Node.js Server Runtime（不依赖 Edge Runtime）。
2. **健康接口**：必须实现 `GET /apps/<slug>/api/health`（返回 HTTP 200 + `Cache-Control: no-store`，JSON 必须包含 `status: "ok"`、`appId`、`version`、`basePath`，可优先读取 `AILAB_APP_ID` / `AILAB_APP_VERSION` / `AILAB_BASE_PATH`）。使用数据库时额外实现 `GET /apps/<slug>/api/ready`（同样返回 `status: "ok"`、`appId`、`version`、`basePath`）。
3. **环境变量读取**：运行时平台自动注入 `AILAB_APP_ID`、`AILAB_APP_VERSION`、`AILAB_BASE_PATH`、`AILAB_CACHE_NAMESPACE`、`PORT=3000`、`HOSTNAME=0.0.0.0`、`NODE_ENV=production`。
4. **PWA（按需可选）**：若提供 `public/manifest.webmanifest`、`public/sw.js` 及本地图标，则 `id`、`scope`、`start_url` 与图标路径必须严格限定在 `/apps/<slug>/` 内，Service Worker 不得缓存鉴权响应或敏感业务数据。
5. **工程质量**：遵循 [docs/QUALITY_STANDARD.md](QUALITY_STANDARD.md)（响应迅速、明确的空态/加载/错误态、服务端输入校验、禁止伪造后端成功状态）。

---

## 7. 跨平台开发、构建与一键打包（macOS / Windows / Linux）

官方工具为仓库内的 [scripts/ailab.mjs](../scripts/ailab.mjs)（也可通过 `pnpm ailab` 调用）：

```sh
# 1. 一键初始化标准插件项目（按需追加 --with-db / --with-storage / --with-pwa）
node scripts/ailab.mjs init my-tool --name "我的工具"

# 2. 本地安装依赖、编写业务代码并调试
cd my-tool
npm install
npm run dev

# 3. 一键构建并打包为标准 Plugin ZIP 2.0（输出 dist/my-tool-1.0.0.zip）
node /path/to/ccvv-ailab/scripts/ailab.mjs pack .

# 若项目包含原生 C++ 模块（如 sharp / bcrypt / better-sqlite3），在 macOS / Windows 上追加 --docker：
node /path/to/ccvv-ailab/scripts/ailab.mjs pack . --docker

# 4. 可选：查看并校验打包结果
node /path/to/ccvv-ailab/scripts/ailab.mjs inspect ./dist/my-tool-1.0.0.zip
```

`ailab pack` 自动完成以下保障：
- 自动识别 `npm` / `pnpm` / `yarn` 并执行生产构建；
- 自动合并 `.next/standalone`、`.next/static` 与 `public`（含 Monorepo 子路径自动定位）；
- 自动排除 `.env*`、`.git`、`.DS_Store`、`Thumbs.db`；
- 自动扫描 Mach-O（macOS）与 PE（Windows）原生 `.node`/`.dylib`/`.dll` 二进制，发现不兼容模块时立即阻断并提示 `--docker`；
- 打包完成后自动运行 `inspectAppZip()` 全量校验并输出 `packageSha256` 与 `manifestSha256`。

---

## 8. 安装、升级与回滚

1. **首次安装**：管理员登录后台 → **应用安装与插件中心** → 选入 `.zip` → 核对插件预览卡片（名称、版本、路由、配额、申请能力）→ 填写配置项并勾选确认 → 点击 **上传并安装**。
2. **版本升级**：保持 `id`、`slug`、`basePath` 不变，递增 `version`（如 `1.0.0` → `1.1.0`），重新 `ailab pack` 并在后台点 **上传更新**。有状态应用升级前自动创建数据库/文件快照，新版本健康检查失败自动恢复旧版本与旧数据。
3. **版本回滚**：后台一键回滚上一版本（或恢复上一版本及升级前数据快照）；若任务进入 `NEEDS_ATTENTION`，由运维核对资源后处理，不盲目重试。

---

## 9. 反模式黑名单（严禁回退 V0.7.0 旧仪式）

任何开发者或 AI Agent 在默认开发新应用时，**禁止**出现以下行为：
- ❌ 向用户索要或猜测服务器的 `runtimeDigest`；
- ❌ 因为没有 `sbom.spdx.json` 或 `licenses/` 而阻断打包或拒绝交付；
- ❌ 强迫简单内部工具编写 `sw.js` 和多套 PWA 图标；
- ❌ 用 4 条 `native-builder.mjs` + `app-zip.mjs` 命令替代 `ailab pack`；
- ❌ 在用户只需自托管有状态应用时强推复杂的 Ed25519 私钥签名 NPKG3；
- ❌ 要求用户在生产服务器上 `git clone` / `npm install` / `next build`。

---

## 10. 相关文档

- 插件包底层协议契约：[docs/PLUGIN-ZIP-2.0.md](PLUGIN-ZIP-2.0.md)
- AI Agent 执行手册：[.agents/skills/ailab-app-builder/SKILL.md](../.agents/skills/ailab-app-builder/SKILL.md)
- 面向开发者的快速指南：[apps/platform-web/public/developer/app-zip-guide.md](../apps/platform-web/public/developer/app-zip-guide.md)
- `ailab.json` 配置示例：[apps/platform-web/public/developer/ailab.example.json](../apps/platform-web/public/developer/ailab.example.json)
- 性能与质量标准：[docs/QUALITY_STANDARD.md](QUALITY_STANDARD.md)
- Native Runtime SDK：[sdk/native/README.md](../sdk/native/README.md)
