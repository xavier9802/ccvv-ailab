# AILAB V1.0.2 插件化应用开发与打包快速指南（Plugin ZIP 2.0）

**默认路线：Plugin ZIP 2.0（`ailab.json` / ABI `1.0.x`）。** 对标 Discuz! 插件开发体验：开发者或 AI Agent 只需要按约定写标准 Next.js 应用 + 极简 `ailab.json`，在 **macOS / Windows / Linux** 上一条命令打包成 `.zip`，管理员在后台上传并确认权限即可上线，无需签名、无需手填服务器镜像摘要、不强制 SBOM 或 PWA。

完整权威规范：[CCVV AILAB 应用与插件开发规范 V1.0.2](https://github.com/xavier9802/ccvv-ailab/blob/main/docs/APP-DEVELOPMENT-STANDARD-V0.8.0.md) · [Plugin ZIP 2.0 协议契约](https://github.com/xavier9802/ccvv-ailab/blob/main/docs/PLUGIN-ZIP-2.0.md) · [AI Agent Skill](https://github.com/xavier9802/ccvv-ailab/blob/main/.agents/skills/ailab-app-builder/SKILL.md) · [新服务器一键部署手册](https://github.com/xavier9802/ccvv-ailab/blob/main/infra/selfhost/README.md)。

平台仍完全保留容器强隔离（非 root、只读根文件系统、无宿主端口、CPU/内存/PID 限额）、ZIP 安全校验、加密配置通道，以及 App ZIP 1.0 和签名 NPKG2/NPKG3 向后兼容。

---

## 三步上线

### 1. 一键初始化插件项目

```sh
node scripts/ailab.mjs init my-tool --name "我的工具"
# 按需组合独立数据库、持久化目录 /data 与一键统一身份认证（SSO）：
node scripts/ailab.mjs init my-tool --name "我的工具" --with-storage --with-db --with-auth
```

生成的 `ailab.json` 只需最核心字段：

```json
{
  "slug": "my-tool",
  "name": "我的工具",
  "version": "1.0.0",
  "description": "一句话说明应用用途",
  "icon": "compass",
  "adminPath": "/manage"
}
```

平台自动按约定推导：`id`（默认 `app.ailab.<slug>`）、`basePath`（固定 `/apps/<slug>`）、`entrypoint`（自动探测 `server.js`）、`adminPath`（若存在 `app/manage` 或 `app/admin` 页面自动补齐）、默认配额（`256 MiB / 0.25 CPU`）以及宿主机当前批准的不可变 Node.js 22 运行时镜像（无需填写 `runtimeDigest`）。

### 2. 本地开发与一键打包（macOS / Windows / Linux 通用）

```sh
cd my-tool
npm install
npm run dev

# 构建并打包为标准插件 ZIP（输出到 dist/my-tool-1.0.0.zip）
node /path/to/ccvv-ailab/scripts/ailab.mjs pack .
```

- **纯 JS/TS Next.js 应用**：直接在 macOS / Windows / Linux 上一键打包即可。
- **包含原生 C++ 二进制模块（如 `sharp`、`bcrypt`、`better-sqlite3`）**：`ailab pack` 会自动检测非 Linux 的 `.node`/`.dylib`/`.dll` 并提示追加 `--docker`，由 CLI 自动在 `linux/amd64` Node 22 容器中构建并打包：
  ```sh
  node /path/to/ccvv-ailab/scripts/ailab.mjs pack . --docker
  ```

### 3. 后台上传启用与运维

登录 AILAB 管理后台 → **应用管理** → 点击 **上传安装插件 (.zip)** 选择 `dist/<slug>-<version>.zip`：
1. 后台自动解析 `ailab.json`，展示应用名称、版本、路由路径、资源配额和申请能力（数据库 / 存储 / 统一 SSO / AI）；
2. 若声明了 `config` 配置项，直接在表单填写（经浏览器端公钥加密传输，绝不写入插件包）；后续可在「管理 → 运行配置」中回显非敏感项并保留原密钥做增量轮换；
3. 若申请了独立 PostgreSQL 数据库或 `/data` 持久化存储，勾选权限授权确认框（通过 `ailab-host.sh init` 部署的新服务器已默认自动开启插件模式并绑定官方 `ailab-node22-v1` 运行底座；旧机可运行 `sudo bash infra/selfhost/scripts/enable-plugin-mode.sh --approve` 补启）；
4. 点击 **上传并安装**，完成隔离运行与健康检查后即上线。点击应用行右侧「应用后台」可直达后台，「管理」抽屉提供实时脱敏容器日志、资源监控、备份恢复、升级与回滚。

---

## 按需扩展能力

完整配置与能力示例见 [ailab.example.json](./ailab.example.json)：

- **`adminPath` 与 `icon`**（可选）：声明独立后台相对路径（如 `/manage`，缺省时由 `ailab pack` 自动探测）与门户卡片图标（内置 SVG 图标名、简短 Emoji 或相对路径 `/icon.svg`）；管理员亦可在控制台随时手工覆写。
- **`capabilities.auth`**（可选，V0.9.0+）：设为 `true`（或初始化时追加 `--with-auth`），安装时自动创建 OAuth2+PKCE 机密客户端并只读挂载至 `/run/ailab-auth/client.json`（`AILAB_AUTH_FILE`），经 Docker 内网 `http://core:3000/api/identity/token` 换票，卸载时自动回收。
- **`capabilities.ai`**（V1.0.0）：通过 `--with-ai` 初始化服务端网关助手；管理员配置并授权后，应用从 `AILAB_AI_FILE` 读取 `baseUrl` / `apiKey` / `defaultModel`，不得暴露令牌或上游密钥。支持平台模型别名与预算控制。
- **微信统一登录**：声明 `capabilities.auth: true` 后，继承平台已配置的微信网页/扫码登录；普通成员自动授权不等于管理员授权。
- **资源声明**：内存 128–2048 MiB、CPU 0.1–4.0，实际受宿主机容量与实时水位限制；兼容 ABI 0.8.x / 0.9.x / 1.0.x。
- **`config`**（可选）：声明服务端环境变量 `{ name, label?, description?, required?, secret? }`，配置值由管理员在后台加密录入并支持增量轮换。
- **`capabilities.storage`**（可选）：设为 `true`（默认 256 MiB + 缓存）或 `{ quotaMiB, cache, dataVersion }`，容器内通过 `APP_DATA_DIR`（`/data`）读写持久化文件；卸载后自动保留，可在重装时复用或在「已保留的数据资源」二次确认销毁。
- **`capabilities.database`**（可选）：设为 `true` 或 `{ dataVersion: "1" }`，为应用分配独立隔离 PostgreSQL 数据库与受限角色（通过 `DATABASE_URL` 访问），需提供 `/api/ready` 接口；卸载后自动保留，支持复用或二次确认销毁。
- **团队插件源分发（V0.9.0+）**：运行 `node scripts/ailab.mjs release-manifest dist/<slug>-<version>.zip --repo owner/repo --out dist/ailab-release.json`，将 `.zip` 与 `ailab-release.json` 一并上传到 GitHub Release，即可在 AILAB「应用市场」审核上架并一键在线安装/升级。
- **PWA / SBOM / `licenses/`**（可选）：按需放入即自动校验启用，不放亦可正常上线；新建或迁移打包应用时，若用户未明确表态，AI Agent 与开发者应**主动询问用户是否需要写入 PWA 体验**（桌面图标、独立全屏窗口与安全静态缓存）。

### V1.0.0 验证与单应用部署
```sh
# 可按需初始化完整骨架（DB + Auth + AI + PWA；存储另加 --with-storage）
node scripts/ailab.mjs init my-tool --full
# 打包后运行本地 standalone 探针
node /path/to/ccvv-ailab/scripts/ailab.mjs verify ./dist/my-tool-1.0.0.zip
# 预先安全设置 AILAB_DEPLOY_TOKEN（后台颁发的单应用发布令牌）
node /path/to/ccvv-ailab/scripts/ailab.mjs deploy ./dist/my-tool-1.0.0.zip --server https://ailab.example.com
```
本地 verify 不替代真实数据库、微信、AI 网关、宿主策略和生产健康验收。使用 HTTPS，令牌通过环境变量提供，不进入源码、命令示例真实值或日志。单应用令牌不得用于平台升级；管理员上传 ZIP 仍是标准备选路径。

## 安全边界说明

- 插件包永远不能自行指定容器镜像、启动命令、宿主端口、网络或任意宿主机挂载目录。
- ZIP 解压强制拦截路径穿越（`..`）、符号链接逃逸、ZIP64/加密项、大小写与路径碰撞、`.env*`/`.git` 敏感文件及超限体积（压缩包 ≤ 200 MiB、解压 ≤ 384 MiB、单文件 ≤ 96 MiB、条目 ≤ 12,000）。
- 平台自身升级（GitHub Release SLSA 来源证明验签 / Direct Deploy）与业务插件包完全分离，信任链保持不变。
