# CCVV Release Toolkit 1.0 — 使用手册（集成候选）

适用基线：V5 Blue Orbit Update Engine；内部 package version 与 NPKG V2 不变。仅发行平台 Core / Worker / Base Runtime，不代替 NPKG 应用发行，也不实现尚缺的 V5 业务功能。默认人工审核发行，不执行无授权的外部仓库写入。生产机不构建源码。

## 1. 一次性准备

1. 创建 **私有** GitHub `ccvv-ailab` 源码仓库，将本包中 Core 目录的内容作为仓库根（`.github/workflows`、Dockerfile 和 pnpm lock 必须在根层）。其余生态源码保留在本地私有工程或单独受控仓库；不要全部放进公开发行仓库。不要提交 `.env`、密钥、备份、数据库或业务数据；实际检查 git staged diff。保持既有项目许可证，不作开源授权。
2. 为源仓库配置 Actions、`release-build` 环境及实际可用的人工审批/受保护默认分支（如套餐不支持环境审批，由所有者限制工作流执行人员并在运行前人工确认）。审计并将模板中的第三方 Action 版本标签替换为实际可信 commit SHA，确认 Syft 版本与依赖安全性。私有 GHCR 镜像应由同一 GitHub owner 管理，检查每个 package 的可见性和 Actions 权限；不要为了方便拉取改成公开。使用一次性 GITHUB_TOKEN 的 packages:write，不需要永久写入 PAT。
3. 创建公开 `ccvv-ailab-releases` 仓库，将 `pages-template/` 的**内容**（含隐藏文件）放到仓库根，开启 GitHub Pages / Deploy from a branch / main / root。保护 main，签名发布后由授权操作者通过 PR 审核合并。公开范围仅静态入口和经审核的发行清单；清单里的镜像路径、版本及更新说明会公开。若不接受元数据公开，则采用受控 HTTPS 静态托管（当前 updater 不支持 feed bearer auth），不要公开此仓库。不要用源码仓库 GITHUB_TOKEN 推送 Pages 目录来假定自动触发 Pages 构建。
4. 复制 `policy.example.json` 到私有工作目录并替换 owner、keyId、channel。必须与服务器 Update Agent 信任配置逐项一致。使用既有信任的离线 Ed25519 密钥；若初次安装，由所有者在离线工作站生成（umask 077、openssl genpkey -algorithm ED25519、openssl pkey -pubout）。禁止私钥进入 GitHub、WorkBuddy 日志或生产机；发布者只获取已签名 envelope。保留密钥的加密备份和撤销/轮换运维方案。
5. 生产机使用受控 Docker 只读凭证（GHCR classic PAT read:packages 及实际 package 读取权限），独立 root Docker context；不要放入公有 feed。测试腾讯云机器对实际 Pages、GHCR 的 HTTPS 连通性。首次服务器部署需要实际不可变 Core/Worker/Runtime refs 并完成原 Update Engine 安装手册，启动 updater 前核对版本/sequence/highest；不能把示例序列视为真实值。
6. 按以下 URL 格式固定配置 `feed`（示例，不是已上线地址）：`https://OWNER.github.io/ccvv-ailab-releases/stable.json`。新版本 Agent 可设置 `feedMode: "by-source"`（默认缺省仍 legacy）。旧版本 Agent 不识别新的查询模式，必须进行一次受控的宿主机 Agent 代码升级。详见末尾。

官方参考：https://docs.github.com/en/packages/working-with-the-container-registry/working-with-the-container-registry；https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site；https://docs.docker.com/reference/cli/docker/buildx/build/；https://github.com/anchore/sbom-action

## 2. 每次发行：构建候选（外部 CI）

将 reviewed 源码合并至私有默认分支。GitHub Actions → **CCVV Release Toolkit - private candidate** → Run workflow，输入真实目标版本；Worker 是否同时更新，按实际兼容性决定（一般同时更新）；Runtime 只有在需更新时填写真实经核验的 `node:22-bookworm-slim@sha256:...`，并要求 Worker。只在审批授权后执行。流水线：冻结依赖、完整 build/typecheck、现有测试、license gate、toolkit tests → 受控构建环境 → GHCR candidate tags（run ID + attempt）→ 获取 `containerimage.digest` → 拒绝 OCI index/非 linux/amd64 → 按 digest 拉取并检验 RepoDigests → 每个镜像生成独立 SPDX SBOM → 私有候选制品。

候选镜像可能在后续检查失败之前已推送，但没有可被升级端消费的签名清单，不能当成正式版本。保留私有 `private-release-candidate` artifact 和 CI run 记录；下载后检查来源 commit、run、实际 package 可见性、每个 digest 和日志，不要将 GitHub 自动过期的 artifact 当永久档案。CI npm 许可门禁不等于 OS/container 许可证或漏洞审查；人工结合 SBOM、风险检查审查。基础 Core/Worker Dockerfile 仍有 tag 依赖，构建不保证字节级复现；生产采用实际构建出的 digest，复现性和供应链基线应另行审核。Candidate JSON 及其证据哈希提供完整性关联，不是独立的构建真实性证明。

## 3. 每次发行：准备升级清单

以下命令在 Core 源码根下运行；将变量换成真实路径和值。`B` 是下载并解压的完整私有候选目录，`P` 为私有发行策略路径。读取目标服务器真实 `sequence` 与 `highest`，由发行负责人在发行账本中统一分配新的全局序列。不要直接把示例 1/2 当生产值。

```bash
T=infra/release-toolkit/release.py
B=/private/release/candidate
P=/private/release/policy.json
SOURCE=1
HIGHEST=1
NEXT=2
python3 "$T" prepare --policy "$P" --source "$SOURCE" --highest "$HIGHEST" \
  --candidate "$B/candidate.json" --sequence "$NEXT" --days 14 \
  --notes /private/release/notes.md --output /private/release/release.json
```

`--migrations` 可传入实际经审核的 JSON 数组，严格仅限两张平台 catalog 表的新增 nullable 列。使用原 Agent 的类型、命名与回滚兼容规则；没有迁移就省略。每个 source→target 都必须在匹配来源版本的隔离环境实测，含数据库兼容、历史运行时、真实升级及回滚、备份恢复、性能、PWA、权限和依赖审查。不要为满足门禁而伪造报告；复杂性能预算按 NPAS 审核。`rollbackCompatible: true` 是发布者经实测作出的声明，不是工具自动证明。

## 4. 离线审阅并签名

把私有候选证据、策略、未签名清单和真实验收报告安全转移到离线工作站（无网络、可信 Python 3.11+ 与 OpenSSL 3，可信 toolkit 与 updater 源码）。生成审核模板：

```bash
python3 "$T" review-template --policy "$P" --source "$SOURCE" --highest "$HIGHEST" \
  --candidate "$B/candidate.json" --manifest /private/release/release.json \
  --report /private/release/staging-report.md --output /private/release/approval.json
```

实际审核人填写 reviewer，仅将真实通过的检查设为 PASS；所有检查通过才允许签名。若有 DB migration 或 runtime 更新还会新增对应的验收项。报告、候选证据或清单改变必须重新审核。人工报告真实性需要审核人保证，工具仅验证字段和哈希。签名命令：

```bash
python3 "$T" sign --policy "$P" --source "$SOURCE" --highest "$HIGHEST" \
  --candidate "$B/candidate.json" --manifest /private/release/release.json \
  --report /private/release/staging-report.md --approval /private/release/approval.json \
  --private-key /offline/keys/release-private.pem --public-key /offline/keys/release-public.pem \
  --output /private/release/signed.json
```

CLI 调用现有 release-sign.py 进行 Ed25519 签名，然后调用真实 Agent verify() 二次校验；签名不会自动上传或发布。只将 signed.json 和必要的公开公钥转出离线环境；实际签名机器不可由 CI 或联网 agent 自动操控。

## 5. 发布 Pages（人工授权，固定地址）

在联网发行工作站，拉取公有发行仓库最新 main，创建分支。验证并写入指定的三个公开路径：

```bash
python3 "$T" verify --policy "$P" --source "$SOURCE" --highest "$HIGHEST" \
  --public-key /trusted/release-public.pem --envelope /private/release/signed.json
python3 "$T" stage --policy "$P" --source "$SOURCE" --highest "$HIGHEST" \
  --public-key /trusted/release-public.pem --envelope /private/release/signed.json \
  --site /work/ccvv-ailab-releases
```

它只写：`stable.json`（legacy 最新兼容入口）、`stable/from-1.json`（实际来源序列）、`releases/stable/2/<payload-sha256>.json`（不可变历史）。实际通道及序号以清单为准。检查 git diff / staged files，只提交这几个公开 JSON，不能 git add 私有工作目录。经所有者审核后 push/PR/main merge，GitHub Pages 自动从分支发布。多人协作时必须串行发行并基于最新主分支重新 stage 校验，禁止 force push 或忽略 PR 冲突。CLI 不自动访问 GitHub，不持有 GitHub 写入令牌。实际 Pages 发布后从服务器验证直接 HTTPS 200、不重定向，并用 CLI verify 校验下载的真实文件；后台检查更新，管理员确认升级。检查旧镜像/历史路径是否仍可用。

## 6. 版本路径、过期与回滚

- 原有 Agent 仅允许 `fromSequence == current sequence` 且 `sequence > highest`，不能无条件跨版本。新 `feedMode=by-source` 依当前 sequence 自动读取 `<channel>/from-<sequence>.json`；尚无路径返回明确提示。未改信任、签名、单源兼容或 replay 校验。已签名清单的最大有效期仍 30 天，默认 14 天。
- 例如 1→2、2→3 分别发布，旧服务器 1 可先走到 2，再检测 3；需要确保 1→2 的签名仍有效且旧镜像仍存在。若中间迁移兼容已验证，也可签发 1→4（可与 3 为相同业务版本、但新的唯一序列）。服务器从 3 回退到 1 时，highest=3，必须发布序列 >3 的针对 1 的新路径。不要重置 highest，不能直接重签旧序列绕过回放保护。
- 发行序列由人工统一分配，同一通道全局递增，`stage` 检查所有已归档签名、碰撞和回退。允许已有同一序列的**同内容**清单刷新签名有效期，签名仍需新审核；不允许替换镜像、迁移或来源。签名过期后路径仍保留历史，但不会自动变为有效。定期检查仍支持的来源，提前重新签名/发布；不能把过期归档直接推回入口。刷新不会降低最新入口。通过公开历史归档保留证据、通过私有账本保存构建/审核记录；不要自动删历史镜像。
- legacy 模式仅适用最新发布清单的精确来源；多服务器或掉队场景建议切换新 Agent。旧 Agent 暂不能切换时，可由运维按原手册预载精确 digest 后导入针对来源的签名清单（非完整离线镜像导入）。

## 7. 已安装的宿主机 Agent 一次性升级

禁止重新运行 prepare.py 覆盖已有 state。由于旧 Agent 还没有自升级机制，WorkBuddy 应在测试机先验证这次 reviewed agent.py，保存 `/var/lib/ailab-updater/config.json`、state.json、当前 agent.py 和 systemd unit，备份平台数据。确认无 RUNNING/NEEDS_ATTENTION 任务，禁止并发管理员操作；按运维审批停 agent，再复核 state（如有中断任务立即停止变更），以 root 安装新版 agent.py 到现有路径、保留权限；将配置中的 feed 确认为不含 query 的 `https://.../<channel>.json`，仅新增 `feedMode: "by-source"`，不改信任或 version/sequence/highest。启动服务、检查 IPC 和更新中心，实测旧路径、当前路径及无路径提示。失败时恢复原文件/config 并验证原服务；不得盲删维护标记。旧 UI 可显示未知错误码，新 Core UI 已加入对应中文提示。之后普通 Core/Worker/Runtime 发行可走后台，Agent 本身、Compose、DB major、OS 仍需运维维护。

## 8. 本地测试与限制

在 Core 根运行 `python3 -m unittest discover -s tests/release-toolkit -v` 和 `pnpm test:updater`。测试使用临时 Ed25519 密钥、假候选制品、模拟宿主机；不等同真实 OCI / Pages 发布。发布工具未创建任何 GitHub 仓库、未推送镜像、未持有实际账号凭证，未执行生产升级。实际 CI、容器、PostgreSQL、SBOM、网络、PWA/性能验收必须在真实环境完成。参见根 `RELEASE-TOOLKIT-VALIDATION.md`。
