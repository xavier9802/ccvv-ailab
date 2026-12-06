# 0.1.0-alpha 优先约束
先阅读 README、VALIDATION、docs/release-v0.1.0-alpha.md 和 infra/cloudbase/README.md。本轮为产品候选版本，registered 模式优先；真实 managed 写操作禁用，未验收前禁止重新开放。原 Worker 仅供隔离测试。不得自动切换生产数据到本地。严格保护已有业务环境、集合及服务。下方为继承历史约束。

# Next Platform — AI Coding 项目指令

本文件为项目级开发指令，非已安装的 Skill。先阅读 DEVELOPMENT.md 及 schemas/app-manifest.schema.json。

## 硬性约束
- 生产部署目标 CloudBase。不要采用自管 Docker socket、Traefik、K8s 作为首期生产依赖。
- **NoSQL First（V0.2）**：复用现有 CloudBase NoSQL 环境，首期默认数据库为 CloudBase 原生 NoSQL；PostgreSQLProvider 仅为未来可选扩展，不得把新建 PG 环境作为 M1 门禁。
- 平台数据只放 `np_` 命名空间；严禁修改现有 `xavier_cms_*` 集合与数据。事务、唯一索引、租约锁、幂等和恢复必须真实测试，不能用文档或 Mock 替代。
- 普通应用不得持有数据库管理员凭证；所有数据访问经 `PlatformDataGateway`，服务端校验应用身份、集合授权、租户范围并审计。
- 真实云资源操作禁止放在数据库事务内；事务只持久化任务状态、幂等键、租约与审计。
- V0.0 真实云能力验证优先；未获得环境权限/预算确认，不创建收费资源。
- 仅可信 container 包自动安装；外部应用仅登记入口。预构建镜像，禁止执行包内任意 shell。
- Manifest 与 SDK 契约优先；变更字段同时更新 schema、类型、fixture、文档和测试。
- 管理 API 与执行 Worker 分离，任务持久化、幂等、可对账；任何云端 API 未经验证不得伪造。
- 默认拒绝，隔离应用数据和云端管理凭证。停用要验证所有入口，不得只隐藏菜单。
- 云端无状态；秘密不进入源码、镜像、安装包、前端变量和日志。
- LocalMockProvider 只用于本地测试；不得作为生产 fallback。
- 业务数据默认保留；破坏性迁移或永久删除须人工审批及恢复方案。

## 开发入口
执行 DEV-000，按 DEVELOPMENT.md 第 03、09、12 章完成 Spike。先建立本地可运行最小项目及真实健康检查，锁定依赖版本。云环境缺失则标记 NOT_RUN/阻塞，继续可独立完成的契约和 Mock 测试。

## 每次交付
列出实际改动、运行命令、测试结果、未验证项、风险和下一任务。区分真实集成测试与 Mock。禁止编造云端调用、测试通过、生产就绪和费用数字。

## 0.2.0-alpha
路由契约位于 packages/contracts；新应用必须支持构建时 Base Path。禁止把人工确认状态描述为云 API 发布成功。
