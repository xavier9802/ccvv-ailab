# WorkBuddy：CCVV AILAB 发行工具链初始化（历史归档）

> **历史归档声明**：本文对应早期私有仓库 + 离线 Ed25519 签名 + `release-candidate.yml`（已退役）发行方案。  
> **现行方案（V1.0.x）**：主仓 `xavier9802/ccvv-ailab` 与 GHCR 核心镜像（`core` / `worker` / `ailab-node22-v1`）均已公开，请使用 `.github/workflows/release-images.yml`、`infra/selfhost/README.md` 与 `infra/updater/README.md`。

以下为历史归档内容：

以本包为唯一源码基线，读取 Core `infra/release-toolkit/README.md`、`infra/updater/README.md`、根 `RELEASE-TOOLKIT-VALIDATION.md`。目标是建立真实私有 GitHub 构建仓库、私有 GHCR、公开但只含签名清单的 Pages 发行站点，并实际完成一条测试版本发行→后台升级→回滚链路。禁止未经所有者明确授权创建外部仓库、公开任何内容或产生费用；只请求非敏感的 GitHub owner、仓库及更新域名，使用已经授权的凭证，禁止要求用户粘贴私钥、PAT 到聊天。

1. 审核工作树、许可证和敏感文件；默认私有 Core repo（Core 内容作为仓库根），独立 public releases repo（只用 pages-template，须经公开授权）。配置最小权限、branch protection / release-build 审批，审核并 pin Actions。实际验证 GHCR 三个 package 为私有，Pages 根目录不含源码、密钥、证据报告或业务数据。
2. 在外部运行 `release-candidate.yml`，记录真实 source commit、run ID、全部测试、依赖门禁、镜像 digest 与 SBOM。不要伪造构建结果。修复发现的缺陷并归档；不得移除门禁。若用户未授权推送，停在本地验证，不创建发布资源。
3. 配置实际服务器的 root Docker 只读凭证与 feed 地址、公钥、实际版本序列。若旧 Agent 已存在，按 README 一次性受控升级 agent.py，保留 state.json 和 highest；不得重复 prepare.py 或重初始化数据库。先测试环境验证，不能未经审批启用生产。
4. 使用真实候选 artifact 和测试机 source/ highest，运行 prepare，执行实际升级和兼容性测试，生成实测报告、review-template。由所有者在独立离线签名环境审核并签发；WorkBuddy 不接触生产私钥。首次测试允许独立测试密钥和测试信任策略，禁止复用为生产密钥。
5. verify、stage，经批准将仅公开 JSON 提交至 releases 分支，PR 合并并确认实际 HTTPS 直接返回 200。检查 GHCR 读取、来源路径、过期、反篡改、回放、失败恢复及数据库安全，验证旧服务器可按来源发现适用发行版本。只有真实验收通过才能进入生产。
6. 输出真实仓库 URL、GHCR package 位置与权限、Pages feed URL、版本/序列、构建日志、实际测试与部署报告、修复源码。用 PASS/FAIL/BLOCKED/NOT_RUN/NOT_IMPLEMENTED 区分结果；不得声称完整 V5 已实现。所有私有信息脱敏，保留旧版本镜像和备份。
