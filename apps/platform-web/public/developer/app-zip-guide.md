# AILAB V0.8.0 插件化应用开发与打包快速指南（Plugin ZIP 2.0）

**默认路线：Plugin ZIP 2.0（`ailab.json`）。** 对标 Discuz! 插件开发体验：开发者或 AI Agent 只需要按约定写标准 Next.js 应用 + 极简 `ailab.json`，在 **macOS / Windows / Linux** 上一条命令打包成 `.zip`，管理员在后台上传并确认权限即可上线，无需签名、无需手填服务器镜像摘要、不强制 SBOM 或 PWA。

完整权威规范：[CCVV AILAB 应用与插件开发规范 V0.8.0](https://github.com/xavier9802/ccvv-ailab/blob/main/docs/APP-DEVELOPMENT-STANDARD-V0.8.0.md) · [Plugin ZIP 2.0 协议契约](https://github.com/xavier9802/ccvv-ailab/blob/main/docs/PLUGIN-ZIP-2.0.md) · [AI Agent Skill](https://github.com/xavier9802/ccvv-ailab/blob/main/.agents/skills/ailab-app-builder/SKILL.md)。

平台仍完全保留容器强隔离（非 root、只读根文件系统、无宿主端口、CPU/内存/PID 限额）、ZIP 安全校验、加密配置通道，以及 App ZIP 1.0 和签名 NPKG2/NPKG3 向后兼容。

---

## 三步上线

### 1. 一键初始化插件项目

```sh
node scripts/ailab.mjs init my-tool --name "我的工具"
# 如需要持久化文件目录或独立数据库，可直接附带：
node scripts/ailab.mjs init my-tool --name "我的工具" --with-storage --with-db
```

生成的 `ailab.json` 只需最核心字段：

```json
{
  "slug": "my-tool",
  "name": "我的工具",
  "version": "1.0.0",
  "description": "一句话说明应用用途"
}
```

平台自动按约定推导：`id`（默认 `app.ailab.<slug>`）、`basePath`（固定 `/apps/<slug>`）、`entrypoint`（自动探测 `server.js`）、默认配额（`256 MiB / 0.25 CPU`）以及宿主机当前批准的不可变 Node.js 22 运行时镜像（无需填写 `runtimeDigest`）。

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

### 3. 后台上传启用

登录 AILAB 管理后台 → **应用安装与插件中心** → 选择 `dist/<slug>-<version>.zip`：
1. 后台自动解析 `ailab.json`，展示应用名称、版本、路由路径、资源配额和申请能力；
2. 若声明了 `config` 配置项，直接在表单填写（经浏览器端公钥加密传输，绝不写入插件包）；
3. 若申请了独立 PostgreSQL 数据库或 `/data` 持久化存储，勾选权限授权确认框（宿主机可通过一行命令一键开启完整插件模式：`sudo bash infra/selfhost/scripts/enable-plugin-mode.sh --approve`）；
4. 点击 **上传并安装**，完成隔离运行与健康检查后即上线。后续迭代提高 `version` 重新打包上传即可一键升级与回滚。

---

## 按需扩展能力

完整配置与能力示例见 [ailab.example.json](./ailab.example.json)：

- **`config`**（可选）：声明服务端环境变量 `{ name, label?, description?, required?, secret? }`，配置值由管理员在后台加密录入。
- **`capabilities.storage`**（可选）：设为 `true`（默认 256 MiB + 缓存）或 `{ quotaMiB, cache, dataVersion }`，容器内通过 `APP_DATA_DIR`（`/data`）读写持久化文件。默认要求宿主机通过 `scripts/provision-app-storage.mjs` 预分配独立 ext4 卷；若希望彻底免运维一键直装，可在宿主机 `runtime/policy/installer-trust.json` 中同时开启 `"allowAdminUnsignedStorageDirectory": true` 启用目录级自动存储。
- **`capabilities.database`**（可选）：设为 `true` 或 `{ dataVersion: "1" }`，为应用分配独立隔离 PostgreSQL 数据库与受限角色（通过 `DATABASE_URL` 访问），需提供 `/api/ready` 接口；可自行管理表结构，也可配合 `capabilities.dbSchema` 声明增量化建表迁移，均支持带自动快照的升级与回滚。
- **PWA**（可选）：在 `public/` 下放入 `manifest.webmanifest`、`sw.js` 与图标即自动启用，不放也可正常上线。
- **SBOM / `licenses/`**（可选）：管理员直装不强制要求；公开发行至应用市场时仍须走签名 NPKG3 审核流程。

## 安全边界说明

- 插件包永远不能自行指定容器镜像、启动命令、宿主端口、网络或任意宿主机挂载目录。
- ZIP 解压强制拦截路径穿越（`..`）、符号链接逃逸、ZIP64/加密项、大小写与路径碰撞、`.env*`/`.git` 敏感文件及超限体积（压缩包 ≤ 200 MiB、解压 ≤ 384 MiB、单文件 ≤ 96 MiB、条目 ≤ 12,000）。
- 平台自身升级（Direct Deploy / OTA）与业务插件包完全分离，信任链保持不变。
