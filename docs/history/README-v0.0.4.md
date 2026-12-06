# Next Platform · V0.0.4-alpha（DEV-000.1 / DEV-000.2 / DEV-000.3）

CloudBase First / NoSQL First 的技术验证工程。请先读 `AGENTS.md`、`DEVELOPMENT.md`（规格书 V0.2）、`docs/spikes/` 下的验证报告。这不是生产发布版。DEV-000.3 冻结架构、修复 BUG-001~014，建立独立 Deployment Worker 与真实 Provider/Engine/Gateway 连接，所有修复在本地自动化测试中验证通过。

> 版本变更见 [CHANGELOG](CHANGELOG.md)，逐项验收见 [VALIDATION](VALIDATION.md)。以下历史版本说明保留作参考。

## V0.0.4-alpha 快速状态

```bash
# 本地完整验收（最终实测 PASS）
pnpm install --frozen-lockfile
pnpm typecheck && pnpm build
pnpm test:local                            # node --test tests/unit/*.test.mjs → 98/98 PASS
pnpm test:worker                           # 5/5 PASS（独立 Worker 直调 Provider）
pnpm test:schema                           # python3 tests/unit/test_schema.py → 16/16 PASS
pnpm worker:once                           # 独立 Worker 单次推进（需注入凭证）
```

**本轮（DEV-000.3）结果**：BUG-001~014 全部修复并验证，其中 BUG-001 经真实云端响应二次发现并修复（字符串 `FlowRatio` 解析）；架构正式冻结（CloudBase First、NoSQL First、Next.js App Router、Manifest + `.npkg`、Repository、Data Gateway、独立 Worker、CloudBase Provider）。用户授权选择工具通道后，**层级①真实云端部署已完成**：`next-platform-poc-managed` 版本 001（Status=normal，FlowRatio=100）上线并通过 HTTP 验收，生产服务未受影响。**层级②/③项目代码自主部署**与 **L3 正式模块云端集成验收** 仍为 **BLOCKED**（需凭证注入路径，本轮未注入，未主张此项成功）。层级区分与授权清单见 `docs/spikes/worker-managed-deployment-report.md`。

DEV-000.3 报告索引：
- `docs/spikes/v0.0.4-defect-resolution.md`：BUG-001~014 修复对照表。
- `docs/spikes/nosql-integration-report.md`：正式 NoSQL 模块集成测试（分层标注）。
- `docs/spikes/worker-managed-deployment-report.md`：真实自主部署闭环与授权清单。
- `docs/spikes/runtime-credential-isolation-report.md`：运行时凭证与权限隔离。

- 真实云环境：`wzlf-d7g4e7sjb5570d346`（上海/个人版/遗留 NoSQL，含活跃生产服务 `xavier-lab-v3`）；未新建 PG 环境、未升级套餐。
- 数据层：`CloudBaseNoSQLProvider` + `PlatformDataGateway` + `NoSQLDeploymentEngine`；平台集合统一使用 `np_` 命名空间，既有 `xavier_cms_*` 集合只读快照、未修改。
- 真实 NoSQL：4 个 `np_*` 集合均为 `ADMINONLY`；唯一索引冲突、跨集合事务提交/回滚、并发幂等、租约锁与过期租约恢复均已云端实测。匿名/无管理凭证客户端读写 `np_*` 与 `xavier_cms_*` 均被 401 阻断。
- Manifest V0.2：新增 `database.provider=cloudbase-nosql`、`schemaVersion`、集合与索引声明；平台保留集合禁止应用声明。
- **云托管部署：PASS** — `next-platform-poc` DEV-000.1 版本 001、DEV-000.2 版本 002（BuildId 2616227579，TaskId 2832888）均为 `normal` / FlowRatio=100；版本 002 官方 HTTP 冒烟 PASS。
- **实际访问地址**：`https://next-platform-poc-346288-13-1342185344.sh.run.tcloudbase.com/`（浏览器访问会显示腾讯云测试域名合规确认页，点「确定访问」后正常）。
- 费用：DEV-000.1 实测新增 0.83 资源点 ≈ 0.00083 元；DEV-000.2 未新建收费资源，用量接口无法把差值精确归因到本轮 NoSQL 测试。
- **残留风险**：未签发 API Key / 客户端凭证，因此“持有有效客户端凭证的业务应用是否越权”未做真实测试；普通应用永不持有数据库管理凭证仍是硬约束。

报告索引：
- 环境与基线：`docs/spikes/cloudbase-environment-audit.md`、`local-build-report.md`、`cloudbase-api-capability-matrix.md`、`pg-environment-feasibility.md`
- 部署与运行：`docs/spikes/cloudbase-deployment-report.md`、`cloudbase-runtime-report.md`、`auto-deployment-closed-loop.md`、`cost-report.md`
- DEV-000.2 NoSQL：`docs/spikes/nosql-environment-snapshot.md`、`nosql-capability-report.md`、`nosql-access-boundary-report.md`、`nosql-to-pgdoc-migration.md`
- DEV-000.3 缺陷与验收：`docs/spikes/v0.0.4-defect-resolution.md`、`nosql-integration-report.md`、`worker-managed-deployment-report.md`、`runtime-credential-isolation-report.md`
- 决策：`docs/adr/0013-nosql-first-and-data-gateway.md`

---

## 以下为 V0.0.1-alpha 原始说明（保留参考）


## 1. 离线可运行的本地验证

要求 Node.js 22.x（本次实际 22.16.0）、Python 3 + jsonschema 4.26.0。

```bash
node --test tests/unit/*.test.mjs
python3 tests/unit/test_schema.py
node scripts/demo-local.mjs
```

如果缺少 jsonschema，联网后 `python3 -m pip install -r requirements-dev.txt`。Windows 可使用 `python` 代替 `python3`。Mock 使用临时 JSON 文件，仅用于验证状态与恢复，不是 PostgreSQL 事务或跨 Worker 并发测试。卸载重装保留的只是模拟数据集标识，不代表真实数据恢复。

## 2. 本地 Next.js 验证页面（待联网构建验证）

Node 22.x，候选 pnpm 10.11.0；依赖使用精确直接版本，当前尚无实际生成的 pnpm lockfile。首次联网时检查官方安全公告和依赖兼容性，执行：

```bash
corepack enable
corepack prepare pnpm@10.11.0 --activate
pnpm install --lockfile-only
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build
pnpm dev
```

浏览器打开 `http://localhost:3000`，检查页面、服务端时间、静态图标、Server Action 回显、`/api/health`。第二个终端运行：

```bash
PROBE_BASE_URL=http://localhost:3000 node tests/cloudbase/http-smoke.mjs
```

PowerShell: `$env:PROBE_BASE_URL='http://localhost:3000'; node tests/cloudbase/http-smoke.mjs`。

`/api/health` 是 liveness，不判断数据库、认证或应用可用性。只读验证页不存业务数据。真正的 SSR/Server Action/浏览器验证尚未执行。

## 3. 真实 CloudBase 环境只读发现

先在腾讯云控制台确认独立测试环境、地域、PG 模式、套餐、可用资源与预算。不要使用正式业务数据。按官方 TCCLI 安装指南安装，使用最小权限 CAM 身份，只授权目标环境的 `tcb:DescribeEnvs` 所需权限（实际 CAM 权限和资源范围仍待确认）。使用本地 `tccli configure --profile next-platform-readonly`，不要把密钥复制到项目或聊天中。清除可能覆盖该 profile 的其他凭证环境变量，或使用明确受控的临时凭证。探针只查询指定环境，输出有限的元数据，不输出原始返回结果。

```bash
export CLOUDBASE_ENV_ID='你的测试环境ID'
export TCCLI_PROFILE='next-platform-readonly'
node tests/cloudbase/discover.mjs
```

PowerShell:

```powershell
$env:CLOUDBASE_ENV_ID='你的测试环境ID'
$env:TCCLI_PROFILE='next-platform-readonly'
node tests/cloudbase/discover.mjs
```

配置来自 shell 环境变量，不自动读取 `.env.example`。`DISCOVERED` 仅说明环境查询成功，不代表任何 CB 验收通过。`NOT_RUN` 的退出码为 2，不能当作成功。安装/启停/删除等云端写操作没有实现。

## 4. 云托管镜像验证（未执行）

在生成并审核 lockfile、通过本地 typecheck/build 后，使用仓库根目录的 Dockerfile 在开发机或 CI 构建。它不是自管生产 Docker 服务。不要在未审批预算前运行云资源创建命令。

```bash
docker build -t next-platform-poc:local .
docker run --rm -p 127.0.0.1:3000:3000 next-platform-poc:local
```

确认运行后，按 `infra/cloudbase/README.md` 进行经过审批的 DEV-000 测试部署。正式应用发行必须采用批准镜像仓库、不可变镜像引用和签名，不使用本 PoC 的本地标签作为发布凭据。

## 5. 后续交付

详见 [CloudBase 验证报告](docs/spikes/cloudbase-report.md)。当前 M0 未退出；M1/M2/M3/M4/M5 未完成。现有 Mock 不能作为 CloudBase Provider 的生产 fallback。
