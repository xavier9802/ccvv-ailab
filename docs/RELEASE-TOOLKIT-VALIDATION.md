# CCVV AILAB V5 — Release Toolkit 1.0 candidate（历史归档）

> **历史归档声明**：本文记录早期 V5 候选阶段的 Release Toolkit 测试状态。当前主仓与 GHCR 镜像已公开，现行发版以 `.github/workflows/release-images.yml` 和公开 GitHub Releases（SLSA v1 来源证明）为准。

基线：`CCVV-AILAB-V5-blue-orbit-update-ecosystem.zip`；直接解包修改原 Core，不改变内部版本号、NPKG、Blue Orbit 或 NPAS。新增 CLI、构建工具、GitHub Actions、公开 Pages 模板、审核策略和测试。Updater 增加可选来源路径，旧配置默认不变。签名密钥不得公开。

| 检测项 | 结果 | 实际范围 |
|---|---|---|
| Release Toolkit Python tests | PASS 17/17 | 临时真实 Ed25519 签名，CLI prepare/review/sign/verify/stage 往返，证据篡改、错误 repo/tag、缺 worker、过期、序列回放及归档冲突、迁移白名单、来源模式与 404；假候选数据，不是真实 CI 构建 |
| 原 Python updater | PASS 22/22 | 真签名与模拟 Host 流程 |
| 原 Node updater | PASS 14/14 | IPC/HMAC/API/runtime 回归 |
| workflow YAML | PASS（结构解析） | 不等同 Actions 实际执行 |
| 私有仓库创建/发布、真实 GHCR 拉取、Pages 更新 | NOT_RUN | 未授权或配置真实账号与仓库 |
| Next.js 完整构建、真实镜像 SBOM/许可与漏洞审核 | NOT_RUN | 环境没有 Docker/pnpm/完整依赖 |
| systemd 实机更新、PG 迁移/恢复、2GB 性能及 PWA | NOT_RUN | 需要 WorkBuddy 测试环境 |

测试日志：Core `docs/evidence/release-toolkit/`。新增脚本不会自动签发生产版本，实际 reviewer 必须确认报告与来源序列；CI artifacts 哈希不证明报告真实性。固定入口、按来源路径、历史归档均依靠实际 Pages 发布。旧 Agent 自更新、完整离线镜像包导入和先前 V5 缺失功能仍未实现。禁止把该工程视为正式全功能 V5 或已部署发行服务。
