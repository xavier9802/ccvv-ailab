# Next Platform 0.1.0-alpha · CloudBase 部署说明

## 1. 目标与保护范围

复用已有传统 NoSQL 环境。新增 `next-platform-core` 测试服务，绝不覆盖 `next-platform-poc`、`next-platform-poc-managed`、`xavier-lab-v3` 等既有服务。不购买 PG 环境，不创建额外收费资源，除非已获用户确认。本次包没有硬编码目标环境 ID；部署代理需读取已授权环境。

**当前是待构建和云验收的 alpha 交付。** 必须先完成以下测试再开放公网。现有环境的环境级运行凭证隔离尚未证明，其他普通应用如能绕过集合安全规则，应停止正式发布并解决隔离，不能仅依靠集合前缀。平台核心与业务应用不得共享云管理密钥。

## 2. 本地或 CI 构建

Node 22.16+ / pnpm 10.11.0。在工程根目录运行：

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build:all
node --test tests/unit/*.test.mjs
python3 tests/unit/test_schema.py
```

原锁文件已复用；本轮只使用已锁定的依赖版本并补充 importer。若冻结安装/类型检查/构建失败，应修复并重新验证，不跳过测试。不要添加未审核的依赖或更换框架。

## 3. 初始化 NoSQL 数据

仅创建以下两个新集合（已存在则检查归属和结构，禁止覆盖）：

| 集合 | 说明 |
| --- | --- |
| `np_catalog_v1` | 固定 `_id=platform`，平台目录、版本、用户、配置及登录计数 |
| `np_catalog_audit_v1` | 独立审计文档，按 `createdAt` 降序查询，必要时建立普通索引 |

数据库客户端安全规则应拒绝普通客户端读写这两个集合；只允许受控服务端身份访问。确保实际运行身份具备必要的数据权限且不具备云资源管理写权限；验证其他业务服务不能读取或修改平台集合。不要修改已有 `np_jobs`、`np_instances`、`np_locks`、`np_audit_logs` 或 `xavier_cms_*`。

初始化固定文档：

```bash
node apps/platform-web/scripts/setup.mjs seed-json
```

使用 CloudBase 工具/控制台在确认文档不存在后写入输出的完整 JSON（只初始化一次）。也可以在具有受控 CloudBase 数据库 SDK 身份的运行环境设置 `CLOUDBASE_ENV_ID` 和与之相同的 `NP_CONFIRM_INIT` 后执行 `node apps/platform-web/scripts/setup.mjs init-cloudbase`。该脚本检查固定 ID 并在事务内创建；某些 SDK 在不存在时可能抛错，脚本将失败关闭，此时使用控制台安全初始化，不覆盖已有记录。

## 4. 创建云托管服务

根目录为构建上下文，Dockerfile=`Dockerfile`，服务名称建议 `next-platform-core`，端口 3000，监听 0.0.0.0。CPU 及内存按当前环境允许的最低合理规格（可从已验证的 0.25 核、512MB 测试，若构建或运行不足再评估）；最小实例优先 0，最大 1；具体配额和费用由用户确认。

设置以下服务端环境变量（不写入镜像、仓库或前端）：

| 变量 | 值 |
| --- | --- |
| `NP_STORAGE` | `cloudbase` |
| `CLOUDBASE_ENV_ID` | 已授权真实环境 ID |
| `NP_SERVICE_NAME` | `next-platform-core` |
| `NP_ADMIN_NAME` | 自选引导管理员账号 |
| `NP_ADMIN_PASSWORD_HASH` | `setup.mjs credentials` 生成的 scrypt 哈希 |
| `NP_SESSION_SECRET` | 同一脚本生成的独立随机密钥（至少 32 字符） |
| `NP_PUBLIC_ORIGIN` | 精确 HTTPS origin（协议+域名及必要端口，不带路径/尾斜线） |

不要注入 `CLOUDBASE_SECRET_ID` / `CLOUDBASE_SECRET_KEY` 或 `DEPLOYMENT_WRITE_AUTH_TOKEN`。SDK 通过云托管支持的服务端身份访问；若身份无法满足最小授权，不得自动使用高权限凭证绕过。`NP_PUBLIC_ORIGIN` 应在获取实际访问地址后设置。配置文件 `cloudbaserc.json` 仅为服务名提示，不是未经验证的 CLI 自动部署命令。

首次启动无默认密码。使用 `NP_BOOTSTRAP_PASSWORD` 的安全环境变量传入自选强密码，通过 `node apps/platform-web/scripts/setup.mjs credentials` 在私有终端生成哈希和随机密钥。避免终端输出进入对话或云日志。

## 5. 云端验收

1. `/api/health` 返回 `service=next-platform-core`、`version=0.1.0-alpha`、`managedDeployment=false`；这只证明进程存活。
2. `/`、`/admin` 静态资源和移动端 UI 正常；未登录管理操作返回 403。
3. 管理员登录后，注册一个已获准测试的 HTTPS 应用；未发布时不在门户显示，发布后出现，隐藏/解绑后消失；恢复后仍需主动发布。
4. 导入 `examples/notes-demo-1.0.0.npkg`；占位镜像不能触发自动部署。对不同版本的完整 JSON 进行登记并检查配置保存与审计。
5. 创建普通用户，检查其无法修改平台目录或读取管理信息；从后台移除账号后旧会话无法授权。
6. 并发重复登记、服务重启后数据持久化、事务失败不写入审计；从非平台业务身份尝试读写两个核心集合（只用专用测试数据，不触碰既有生产数据）。
7. 任意云资源写操作入口拒绝，实际 CloudBase 服务列表不发生意外变更。Worker 启动失败是有意设计。
8. 记录真实测试结果、云资源、成本和页面截图；未通过项保持 BLOCKED/FAIL。默认保持测试用途，不开放真实业务数据。

## 6. 独立 Notes 样板

可选新增 `next-platform-notes` 服务（费用需已授权），使用根目录 `Dockerfile.notes`，端口 3000。没有数据库管理员凭证，数据只保存在当前浏览器，禁止敏感数据。用独立 `manifest.json` 或 `.npkg` 登记入口。未连接 CloudBase Auth/Data Gateway，不能视为正式业务应用或 SSO 验证。

## 7. 回滚与数据

本版不执行云端版本回滚；使用 CloudBase 控制台的历史版本机制进行测试服务回滚。独立平台集合备份后再做任何数据迁移。解绑只更改目录，不会停止或删除云托管服务。不要删除已有资源或集合来清理错误。
