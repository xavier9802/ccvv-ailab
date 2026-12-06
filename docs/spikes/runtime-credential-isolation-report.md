# DEV-000.3 · 运行时凭证及权限隔离报告

日期：2026-12-04 | 目标版本：V0.0.4-alpha

## 1. 凭证隔离设计（代码层，已实现）

- `CloudBaseDeploymentProvider`：凭证经构造参数 `{ credentials: { secretId, secretKey, token } }` 由受控执行层注入，通过 `Object.defineProperty` 设为不可枚举属性；不进入 DTO、不写日志、不进源码/镜像/前端变量。临时凭证 token 通过 `x-tc-token` 头透传，错误统一脱敏。
- `CloudBaseNoSQLProvider`：只接受注入的可信服务端数据库客户端，不自行读取凭证；事务客户端由执行层构造。
- `PlatformDataGateway`：普通应用只持有应用 token，token 以哈希存储，不落明文；每次请求强制应用身份 + 安装实例身份；平台核心集合不可授权、不可网关访问。
- 独立 Worker：唯一允许同时组合可信数据库客户端与云管理凭证的组件；`EnvParams` 不含密钥。

## 2. 本机凭证核查（真实执行）

| 检查项 | 结果 |
|---|---|
| `TENCENTCLOUD_SECRET_ID/SECRET_KEY/TOKEN` 环境变量 | 未设置 |
| `CLOUDBASE_ENV_ID` 环境变量 | 未设置 |
| `~/.tccli/default.credential` | 不存在 |
| `~/.cloudbase/auth.json`、`~/.config/cloudbase/auth.json`、`~/.tencentcloud/credentials` | 不存在 |
| 工程 `.env` 文件 | 仅 `.env.example` 模板，无实际值 |
| 源码/镜像/日志中的明文密钥 | 未发现 |

结论：本机无任何可用于真实云端写操作的凭证。所有写方法默认闸门会正确拒绝，符合最小权限设计。

## 3. 应用级身份隔离验证层级

用户强调「仅匿名 401 不足以证明应用级隔离」。本轮按此原则如实记录：

| 验证项 | 层级 | 状态 | 证据 |
|---|---|---|---|
| 匿名 HTTP 直连 `np_*` / `xavier_cms_*` 读写 | 真实云端探针（V0.0.3） | PASS | 401 `MISSING_CREDENTIALS`，写入未落库 |
| Web SDK 无凭证直连 | 真实云端探针（V0.0.3） | PASS | `@cloudbase/js-sdk` 返回 `MISSING_CREDENTIALS` |
| 集合 `ADMINONLY` 权限 | 真实云端（V0.0.3） | PASS | 权限列表显式 `resourceIds` 查询返回 ADMINONLY |
| 服务端应用身份 + 安装实例身份强制 | 本地正式模块单测（本轮） | PASS | `data-gateway.test.mjs`：无 instanceId / 不匹配均拒绝 |
| 令牌撤销/过期/轮换 | 本地正式模块单测（本轮） | PASS | `TOKEN_REVOKED` / `TOKEN_EXPIRED` / 轮换后旧 token 失效 |
| 跨应用业务集合阻断 | 本地正式模块单测（本轮） | PASS | 不同 instanceId/scope 访问被拒 |
| **持有有效客户端凭证的业务应用越权** | 真实云端 | **BLOCKED** | 需授权签发受限客户端凭证；未签发，避免扩大权限 |
| 普通云托管应用是否自动获得环境级身份/凭证 | 真实云端 | **BLOCKED** | 需部署一个受控测试应用到环境内实测其默认身份；本轮未部署新应用 |

## 4. 平台内部集合防护

`PLATFORM_INTERNAL_COLLECTIONS = ['np_jobs','np_instances','np_locks','np_audit_logs']`（已修补 V0.0.3 遗漏的 `np_jobs/np_instances`）：

- 作为 grant 目标：`INTERNAL_COLLECTION_NOT_GRANTABLE`。
- 经网关访问：`INTERNAL_COLLECTION_FORBIDDEN`。
- Manifest 声明保留集合：语义校验拒绝（V0.2 已有）。

本地单测 18 项覆盖，真实云端网关层面对凭证化应用的阻断待授权补测。

## 5. 结论与边界

- 凭证隔离的**代码设计**完整，本地单测充分验证；未发现源码/镜像/日志中的明文密钥。
- 匿名越权阻断有真实云端证据；但**应用级隔离的完整证明**（凭证化应用越权、环境级身份泄漏）仍为 BLOCKED，需一次性授权补测，不能用匿名 401 代替。
- 本轮未修改 `xavier_cms_*` 或 `xavier-lab-v3`，未签发凭证，未输出密钥。
