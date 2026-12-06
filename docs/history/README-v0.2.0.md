# Next Platform 0.1.0-alpha

面向个人及小团队的 Next.js 应用管理平台。基于 V0.0.4 工程演进为 M1 产品候选版本，CloudBase First / NoSQL First。

## 交付边界

- `/` 公共应用门户：搜索、分类、公开登记入口。
- `/admin` 管理控制台：工作台、应用注册/编辑/发布/隐藏/解绑与恢复、Manifest 和 .npkg 导入、发行记录、接入实例、非秘密配置表单、平台账号与角色、操作审计、开发者下载、系统信息。
- `/api/platform` 服务端 API：管理员鉴权、同源 POST、输入校验、事务持久化和审计；匿名只返回已发布目录。无默认账号密码。
- `/api/health` 进程存活检查，`/probe` 保留原技术验证页。
- `apps/notes` 独立 Next.js 样板：浏览器本地笔记 CRUD，无云数据权限，尚非正式云端业务应用。
- `registered` 是本版唯一可用接入模式。`managed` 未通过安全门禁；Worker CLI 禁用，产品 API 无云资源写操作。`npkg` 仅读取根 manifest.json，校验结构与 ZIP CRC，不验证发行者签名或执行任何安装脚本。

**本版提供 CloudBase 部署候选源码及配置，未完成真实依赖安装、Next.js 构建、容器构建和云端复验。不是已验证的生产发布。**

## 本地启动

Node.js 22.16+，pnpm 10.11.0；使用继承锁文件，联网环境需先确认 frozen install。

```bash
corepack enable
pnpm install --frozen-lockfile
```

在安全的本地终端，通过环境变量提供自选强密码（至少 12 字符），执行：

```bash
node apps/platform-web/scripts/setup.mjs credentials
```

脚本读取 `NP_BOOTSTRAP_PASSWORD` 并输出 scrypt 哈希与随机会话密钥。输出应私下保存，不进入聊天、Git 或部署日志。将输出的两个值填写到 `apps/platform-web/.env.local`（模板见根目录 `.env.example`），同时配置 `NP_STORAGE=local`、`NP_ADMIN_NAME=admin`。本地存储为单进程文件模式，仅 Next dev 允许，正式生产禁止此模式。

```bash
pnpm typecheck
pnpm build:all
pnpm dev
# localhost:3000/admin
```

Notes 使用 `pnpm dev:notes`，访问 3001；也可单独构建。

## 部署至 CloudBase

详见 [CloudBase 部署说明](infra/cloudbase/README.md)。建议新增 `next-platform-core` 测试服务，不覆盖旧 PoC 或 xavier-lab-v3。根目录 Dockerfile 构建主站，Dockerfile.notes 构建 Notes。CloudBase 运行时需要显式配置 NoSQL 环境、HTTPS origin、管理员密码哈希、会话密钥。不要注入云资源管理密钥。

## 数据模型与安全

本次使用最小化的独立平台目录 `np_catalog_v1`（固定文档 `platform`）及 `np_catalog_audit_v1`（每次管理操作独立记录）。应用、版本、账号、配置通过目录文档存储；每次管理变更与审计在同一短事务提交。当前容量上限 100 个应用、每应用 20 个声明发行版本、50 个额外账号、目录 480000 bytes；审计 UI 仅显示最近 100 条，历史记录保留。后续再拆为独立集合以支持更大规模。未修改旧集合或生产服务。

管理员账户由环境引导，可新增管理员及普通用户；Cookie HttpOnly/SameSite=Strict、生产 Secure；scrypt 密码散列、签名会话、账号级失败次数限制。尚未接入 CloudBase Auth 或跨应用 SSO；没有 MFA、完整账号恢复流程、全局防滥用或生产级会话吊销（退出仅删除本浏览器 Cookie；删除账户/修改引导密码哈希会使其已签发会话失效）。生产公开部署前应补齐这些能力。

公开应用 URL 对任何访问者可见，应用自身仍需处理业务鉴权。配置只保存平台侧，暂不推送远端。严禁把真实业务数据或管理员凭证写入 Manifest/配置/Notes。

## 验收

```bash
pnpm test:local
pnpm test:schema
pnpm test:product
```

`VALIDATION.md` 和 `docs/release-v0.1.0-alpha.md` 记录本次独立测试、阻塞及验收门禁。历史云端证据留存在 `docs/spikes` 和 `docs/history`，并不证明本版已通过云端验证。

## 0.2.0-alpha 生态整合
见 [docs/ecosystem-v1.md](docs/ecosystem-v1.md)。本次只开放人工确认路由记录；旧数据保持兼容。
