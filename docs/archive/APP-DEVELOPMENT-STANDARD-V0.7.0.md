# CCVV AILAB 应用开发规范 V0.7.0（历史归档）

> **⚠️ 已被 V0.8.0 取代**：新应用开发与 AI Coding Agent 请一律以 **[docs/APP-DEVELOPMENT-STANDARD-V0.8.0.md](APP-DEVELOPMENT-STANDARD-V0.8.0.md)** 与 **[docs/PLUGIN-ZIP-2.0.md](PLUGIN-ZIP-2.0.md)** 为准。本文档仅保留用于维护既有 App ZIP 1.0（`format: 1`, `platform: "0.7.x"`）历史应用，**不得用于新应用开发**。

> **历史基线：CCVV AILAB V0.7.0**  
> 默认应用交付协议：App ZIP 1.0。  
> 本规范适用于在 AILAB V0.7.0 上新建、迁移、维护和发行的应用。若历史文档与当前代码、测试或本规范冲突，以当前实现和本规范为准；未经验证的能力不得写成平台承诺。

## 1. 平台定位与开发原则

AILAB 是 Next.js 应用的受控运行与管理平台。源码开发、依赖安装、构建、质量检查和打包在外部开发/构建环境完成；生产平台负责管理员准入、包校验、隔离运行、路由、健康检查和生命周期管理。

必须遵守：

1. **外部构建**：不得在 AILAB 生产服务器安装依赖、执行应用构建脚本或运行任意 Git 源码。
2. **默认 ZIP First**：普通无状态 Next.js 应用优先使用 App ZIP 1.0，不要求逐应用创建发行者密钥。
3. **能力按需开放**：只有确实需要数据库、持久化文件、迁移或发行者能力授权时，才进入签名 NPKG3 路线。
4. **PWA by Default**：面向用户的 Web 应用默认提供应用级 PWA，Service Worker 和缓存限制在应用自己的子路径。
5. **性能前置**：开发前确定关键旅程、设备、数据规模、并发和资源预算；迁移项目先记录旧系统基线。
6. **真实证据**：编译成功、CI fixture、包结构校验和生产安装验收是不同层级，必须分别报告。
7. **最小权限**：应用包不能自行选择运行镜像、启动命令、宿主端口、网络、挂载目录或容器权限。
8. **平台升级与应用发行分离**：AILAB Core/Worker 的 Direct Deploy / OTA 制品与普通应用 ZIP 完全不同，不得混用。

## 2. 应用交付路线选择

| 路线 | 适用范围 | 信任方式 | 当前边界 |
|---|---|---|---|
| **App ZIP 1.0（默认）** | Next.js standalone、无状态、管理员直接导入 | ZIP 不带发行者签名；登录管理员审核并明确确认 | 不支持数据库、持久化存储、数据库迁移及发行者能力授权；不能通过应用市场作为已签名发行者包分发 |
| **NPKG3（有状态/授权能力）** | PostgreSQL、持久化文件、受限迁移、发行者能力授权 | 受信发行者签名 + 服务器策略逐应用授权 | 需管理员配置发行者公钥、应用 ID、运行时和能力权限；不得绕过授权 |
| **NPKG2（兼容）** | 既有历史应用 | 原有签名校验 | 主要用于兼容，不作为 V0.7.0 新应用默认路线 |
| **Direct Deploy / OTA** | AILAB 平台 Core、Worker、部署中心自身 | 平台发行证明、不可变镜像摘要及平台更新信任链 | 只用于平台升级，不用于普通业务应用 ZIP |

### 2.1 App ZIP 的信任边界

App ZIP 是一种**无发行者签名的应用导入格式**，不是免审核或自动可信。

- 仅允许经过身份认证的管理员在应用安装与发行中心直接上传。
- 管理员必须审核来源、源码、依赖、权限、SBOM、许可证及应用行为，并勾选信任确认。
- 服务端仍须执行包结构、Manifest、PWA、SPDX、CRC、运行时摘要、容量、容器隔离和健康检查。
- ZIP 的 SHA-256 用于标识包字节及检查完整性，不证明作者身份，也不能替代人工审核。
- App ZIP 不允许通过公开应用市场的已签名发行流程安装。

## 3. Manifest 类型必须区分

| 文件/协议 | 用途 | 关键字段 |
|---|---|---|
| App ZIP 内的 manifest.json | V0.7.0 ZIP 安装契约 | format=1、platform=0.7.x、id、slug、basePath、runtimeDigest |
| public/manifest.webmanifest | 浏览器 PWA 安装与启动 | id、scope、start_url、display、图标 |
| NPKG3 原生应用 Manifest | 签名有状态/授权能力包 | platform=0.5.x、运行时、能力、配置、存储/数据库声明 |
| 平台目录 Manifest 1.0 | 旧版目录/注册应用元数据 | manifestVersion=1.0、compatibility、artifact、capabilities 等 |

不要把 PWA 的 manifest.webmanifest 当作 AILAB 包 Manifest；也不要把目录 Manifest 1.0 直接当作 App ZIP Manifest。Native Builder 3.0 的准备阶段读取 NPKG3 原生 Manifest；app-zip pack 再将其转换为 App ZIP 1.0。

## 4. App ZIP 1.0 Manifest 规范

App ZIP 的 Manifest 使用 format=1、platform=0.7.x：

| 字段 | 约束 |
|---|---|
| id | 稳定的反向域名式 ID；小写，至少三级，例如 com.example.inventory |
| slug | 2–40 位小写字母、数字或连字符；以字母开头 |
| version | 严格 MAJOR.MINOR.PATCH，例如 1.2.0；不接受 prerelease/build metadata |
| name | 非空，最多 80 字符 |
| description | 字符串，最多 500 字符 |
| kind | 固定 native |
| basePath | 必须精确等于 /apps/{slug}，不带末尾斜杠 |
| runtime | 固定 ailab-node22-v1 |
| runtimeDigest | 64 位小写 SHA-256；必须来自服务器已批准的不可变运行时策略，不能猜测或使用示例值 |
| arch | 固定 linux/amd64 |
| entrypoint | standalone 服务入口，通常为 server.js；Monorepo 可使用经验证的相对入口 |
| memoryMiB | 128–320 MiB |
| cpu | 0.1–0.5 |
| stateless | 固定 true |
| pwa | manifest 与 serviceWorker 必须分别为 /apps/{slug}/manifest.webmanifest 和 /apps/{slug}/sw.js |
| configuration | 可选；最多 32 项，每项只能包含 name、required、secret |

应用身份在首次发行后保持稳定。更新必须保持 id、slug、basePath 和 kind 不变，并使用更高的三段式版本号。不得通过改 slug 绕开升级兼容检查。

### 4.1 配置声明

配置 Manifest 只声明变量名称和输入属性，不包含配置值。每项结构严格为：

~~~json
{ "name": "APP_PUBLIC_MODE", "required": false, "secret": false }
~~~

- 名称限于 APP_*（保留变量除外）以及平台明确允许的模型服务密钥变量。
- 禁止把密码、Token、私钥、数据库 URL 或生产环境变量写入源码、构建参数、日志、SBOM 或 ZIP。
- 配置值由管理员在上传界面录入，通过平台配置加密通道提交；不进入 ZIP。
- 配置值在服务器端以受限权限的应用级文件保存；这不等于静态加密存储。主机权限、备份和运维访问仍需保护。
- 浏览器侧不得使用 NEXT_PUBLIC_* 暴露秘密。

## 5. Next.js 工程结构与构建约束

### 5.1 必备工程条件

- Next.js 应用使用 Node.js Runtime，输出 standalone；package.json 必须声明 Next.js 依赖和可执行的 build 脚本。
- 配置正确的 basePath：/apps/{slug}。
- Monorepo 必须设置正确的 outputFileTracingRoot，并确保 tracing root 位于工作区内；pnpm workspace 必须有根 pnpm-workspace.yaml，npm workspace 必须在根 package.json 声明 workspaces。
- next.config.js、next.config.mjs、next.config.ts 三者只能存在一个。
- 工作区根目录必须只有一个锁文件：npm package-lock.json（lockfile v2/v3）或 pnpm pnpm-lock.yaml。
- pnpm 必须在工作区根 package.json 精确声明 packageManager 版本；不接受浮动版本。
- Builder 当前只支持 npm 和 pnpm；Yarn、Bun 和混合锁文件不属于已验证路径。
- 应用目录须包含 public/manifest.webmanifest、public/sw.js、licenses/；构建输入另需真实、非空的 SPDX SBOM。
- 构建目录必须是全新目录，不得复用旧 .next 构建产物。

### 5.2 推荐工程结构

~~~text
my-app/
├── app/
│   ├── page.tsx
│   └── api/health/route.ts
├── public/
│   ├── manifest.webmanifest
│   ├── sw.js
│   └── icons/icon-192.png
├── licenses/NOTICE
├── next.config.mjs
├── package.json
├── package-lock.json  # 或 pnpm-lock.yaml，二选一
└── ...
~~~

SBOM 由实际依赖清单生成并审核，作为单独输入交给 Builder；不要用测试 fixture、空 packages 数组或手写占位文件冒充真实 SBOM。

### 5.3 Next 配置

构建时 Builder 会注入 APP_BASE_PATH。Next 配置应将它用于 basePath；本地开发可使用该应用固定 slug 的回退值。

~~~js
const basePath = process.env.APP_BASE_PATH || "/apps/demo";

export default {
  output: "standalone",
  basePath
};
~~~

Monorepo 还必须按实际目录结构配置 outputFileTracingRoot，不得指向工作区外部路径。

## 6. 运行时接入

### 6.1 端口与环境

平台运行时使用 Node.js 22、Linux AMD64。应用监听 PORT=3000、HOSTNAME=0.0.0.0，以 production 模式启动。平台会注入应用 ID、版本和 basePath 等身份变量；不得自行选择容器镜像、启动命令、宿主端口、网络、挂载目录或容器权限。

### 6.2 健康检查

每个 Native 应用必须提供 /api/health（对外完整路径为 /apps/{slug}/api/health）。

- 返回 status=ok、appId、version、basePath 等运行身份。
- 设置 Cache-Control: no-store，不得缓存健康结果。
- 健康检查只返回运行状态，不泄漏配置、Token、数据库信息或个人数据。
- 优先使用 sdk/native/runtime.mjs 的 healthResponse() 与 runtimeIdentity()，不要手写与平台身份契约不一致的返回值。

### 6.3 SDK 使用边界

- runtimeIdentity()：读取平台注入的应用身份，只在服务端使用。
- healthResponse()：生成平台兼容健康响应。
- identityClient() / identitySession()：可选平台身份接入；需要真实的应用授权、精确 HTTPS 回调和服务端凭据。它不会自动完成业务角色、资源级授权或多进程共享 Session。
- databaseUrl()：仅用于经过批准的签名 NPKG3 PostgreSQL 应用。
- dataDirectory()：仅用于经过批准的签名 NPKG3 持久化存储应用。
- App ZIP 不得调用数据库或持久化目录能力，也不得把容器临时目录当作持久化业务存储。

## 7. PWA 与同源路径隔离

所有用户界面默认实现 PWA：

1. Web Manifest 的 id 与 scope 必须精确为 /apps/{slug}/；start_url 必须在同一范围内。
2. Service Worker 地址固定为 /apps/{slug}/sw.js，注册 scope 固定为 /apps/{slug}/。
3. 至少提供 192×192 与 512×512 图标，或满足验证器要求的 any 图标；所有图标必须是应用本地路径。
4. 不得使用 Service-Worker-Allowed: / 扩大作用范围；不得拦截或缓存其他应用、主站和平台 API。
5. 默认只缓存明确允许的公开静态资源。认证响应、Cookie、Token、用户/业务数据、健康接口、API 写操作和个性化响应不进入 CacheStorage。
6. 缓存名称必须包含应用身份；更新和卸载只清理本应用缓存。不得全域清理或注销其他应用的 Service Worker。
7. 验证 HTTPS 安装、普通浏览器访问、深层链接刷新、独立窗口启动、弱网/断网提示、恢复联网和版本更新。

同一 Origin 的路径隔离不是强安全边界。仅将可信的一方应用放在共享 Origin；不可信第三方代码必须使用独立 Origin。

## 8. 安全、数据与资源

- App ZIP 是无状态应用包。应用容器可写临时目录不代表获得持久化能力；容器替换后不得假设临时数据仍存在。
- 需要跨设备共享数据、数据库、持久化文件或迁移时，必须改用经过授权的签名 NPKG3 路线；不能偷偷把业务数据写入临时文件、镜像层或平台数据库。
- 应用必须自行实现业务身份验证、角色授权、对象级权限、输入校验、CSRF 防护、速率限制和审计；平台安装管理员身份不等于终端用户身份。
- 不得将 Docker Socket、宿主路径、任意 shell、任意 entrypoint、host port、privileged、Linux capabilities 或自定义运行镜像放进应用包。
- 运行容器采用非 root 用户、只读根文件系统、丢弃全部 capabilities、禁止提权、限制 CPU/内存/PIDs 和日志；应用不得连接平台数据库或访问其他应用数据。
- 依赖必须锁定版本并审查来源、维护状态和许可证。不得把患者数据、真实客户数据、生产凭证或个人信息用于测试。
- 任何第三方应用不得仅凭 ZIP 上传进入公共应用市场；ZIP 只适用于管理员直接审核准入。

## 9. 性能与质量标准

所有新建、迁移和重大升级应用遵循 docs/QUALITY_STANDARD.md：

- 开发前记录关键旅程、典型/峰值数据量、并发、设备/网络、资源预算和 PWA 计划。
- 迁移项目在相同条件下采集旧系统基线；无法取得时必须标记 BLOCKED 并经负责人批准替代基线，不得编造对比数据。
- 参考预算：真实用户 p75 LCP ≤2.5s、INP ≤200ms、CLS ≤0.1；普通内部 API p95 读 ≤500ms、写 ≤1000ms，错误率 ≤1%。按应用场景调整时必须在开发前记录原因。
- 在 production build 和目标/等效资源配额下测试冷启动、热访问、弱网、并发、30–60 分钟稳定性、CPU、峰值 RSS、磁盘、OOM 和错误率。
- PWA 需在真实支持范围的设备/浏览器验证；设备不可用必须标记 NOT_RUN/BLOCKED。
- quality:check 仅在所用 Starter/DevKit 实际提供时运行；不要假定 AILAB 根仓库存在该命令。报告结构检查不等于真实浏览器、压测或安全测试。

## 10. 标准构建与打包流程

### 10.1 构建环境

Native Builder 3.0 必须在一次性或可销毁的外部 Linux AMD64、Node.js 22、非 root 环境运行。不得在生产 Lite 主机编译。构建环境不是自动沙箱：--build 会执行项目构建脚本及其依赖代码，只能对已审核源码运行。构建环境不得挂载生产凭证、平台 OTA 私钥或 Docker Socket。

### 10.2 标准命令

以下命令从 AILAB 源码工具仓库根目录执行。WORKSPACE 是应用工作区根，PROJECT 是应用相对路径（独立项目使用 .），NPKG3_MANIFEST 是 Native Builder 输入 Manifest（platform: 0.5.x），REVIEWED_SBOM 是真实审核过的 SPDX 文件，OUT 必须是一个尚不存在的新目录。

~~~bash
node scripts/native-builder.mjs doctor "$WORKSPACE" "$PROJECT" "$NPKG3_MANIFEST"

node scripts/native-builder.mjs prepare \
  "$WORKSPACE" "$PROJECT" "$NPKG3_MANIFEST" \
  "$REVIEWED_SBOM" "$OUT" --build --install

node scripts/app-zip.mjs pack \
  "$OUT/stage" "$OUT/manifest.json" "$OUT/app.zip"

node scripts/app-zip.mjs inspect "$OUT/app.zip"
sha256sum "$OUT/app.zip"
~~~

doctor 是静态预检，不代表构建成功。prepare 执行真实构建、standalone staging、PWA 与 SBOM 结构检查，并生成 review.json、reviewSha256。它不会替你生成真实 SBOM，也不会自动批准许可证。app-zip pack 生成 App ZIP；inspect 必须对最终交付文件执行。最终需同时记录 package SHA-256（ZIP 全包摘要）和 manifest SHA-256（应用声明摘要）；配置加密入口会绑定 Manifest 摘要。

### 10.3 ZIP 包结构与限制

~~~text
app.zip
├── manifest.json       # 第一个 Local File Entry，UTF-8、Stored
├── payload/            # Next.js standalone 输出、.next/static、public 等
├── licenses/           # 实际上游许可证和 NOTICE
└── sbom.spdx.json      # SPDX 2.2/2.3，非空 packages
~~~

当前契约上限：压缩包 200 MiB、解压后总量 384 MiB、单文件 96 MiB、最多 12,000 个条目。拒绝 ZIP64、加密条目、路径穿越、重复/大小写冲突、路径碰撞、特殊文件、包内符号链接、超限文件及 CRC 不匹配。Manifest 必须是第一个本地文件条目且不压缩。不要手工拼装 ZIP，使用官方 packer。

SBOM 的非空结构检查不代表 SBOM 完整或许可证已获批准；必须对真实依赖清单进行人工审查。

## 11. 上传、更新与回滚

1. 登录 AILAB 管理后台 → 应用安装与发行中心。
2. 选择 App ZIP，核对应用身份、版本、运行时、配置声明和来源。
3. 审查源码、依赖、SBOM、许可证、权限与行为后，勾选管理员信任确认并上传。
4. 若 Manifest 声明配置，在后台按要求填写；值通过加密配置入口提交，不写入 ZIP。
5. 等待服务端包校验、运行时摘要校验、容量预检、解压、启动、内部健康、PWA 和公开路由检查全部通过。
6. 更新选择已有应用的“上传更新”，必须是同一 id、slug、basePath、kind 且版本更高的 ZIP。更新会短暂中断访问；安装中心保留上一版本并提供受控回滚。
7. 如果任务进入 NEEDS_ATTENTION，不要盲目重试或手动删除容器/目录；先核对任务、容器所有权、路由、归档和实际运行状态。

App ZIP 更新只适用于无状态 ZIP 应用。数据库、存储及状态迁移按 NPKG3 的兼容性、备份和回滚门禁执行。

## 12. AI Agent 与零代码开发约定

用户可以用自然语言描述目标，不需要自己编写代码。Agent 负责把需求转成页面、数据模型、交互、测试和可安装应用，但不得虚构平台能力或隐瞒边界。

- Agent 默认采用 App ZIP；只在用户明确需要跨设备持久化/多人共享数据、数据库、持久化文件或迁移时，才评估 NPKG3。
- 若是否需要持久化会改变架构且用户没有说明，Agent 只问一个关键问题：数据是否需要跨设备保存或多人共享？
- Agent 必须先检查现有项目和 SDK，再开发；不得无依据重写已有应用或删除数据。
- Agent 必须完成 production build、真实 SBOM/许可证审核、ZIP pack/inspect、SHA-256 和测试记录。
- 缺少 Linux AMD64 Node 22 构建环境、批准的 runtime digest、真实 SBOM 或必要授权时，必须明确 BLOCKED；不得用占位摘要、fixture 或伪造日志凑出“可部署包”。
- Agent 交付源码、App ZIP、摘要、功能说明、测试状态和未完成项。只有实际在目标 AILAB 主机安装并通过健康检查，才可报告“部署成功”。

## 13. 规范依据与维护

- App ZIP 契约：docs/APP-ZIP-1.0.md
- 质量规范：docs/QUALITY_STANDARD.md
- Native Builder 实现：scripts/native-builder.mjs
- App ZIP 实现：scripts/app-zip.mjs、packages/contracts/app-zip.mjs
- Runtime SDK：sdk/native/README.md
- 安装与生命周期实现：services/selfhost-worker/installer-engine.mjs、services/selfhost-worker/release-engine.mjs
- 真实构建/运行验证：tests/installer/app-zip.test.mjs、tests/runtime-compat/generic-builder-smoke.mjs

代码和测试定义实际能力。每次平台升级若改变包格式、运行时、Manifest、资源上限或生命周期行为，必须同步更新本规范、公开开发指南、Agent Skill、示例和测试。
