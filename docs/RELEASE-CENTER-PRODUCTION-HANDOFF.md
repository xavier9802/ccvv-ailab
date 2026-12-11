# CCVV AILAB 发行中心 V2.0 · 历史执行单（已归档）

> **历史归档声明**：本文为 V0.4.x 时期（主仓尚为私有仓库、采用离线 Ed25519 + 独立 Pages 发行仓阶段）的历史运维执行单，真实主机信息已脱敏。  
> **当前 V1.0.x 正式状态**：`xavier9802/ccvv-ailab` 主仓、GitHub Releases 与 GHCR 三大核心镜像（`core` / `worker` / `ailab-node22-v1`）均已公开；现行新机部署见 [infra/selfhost/README.md](../infra/selfhost/README.md)，在线更新见 [infra/updater/README.md](../infra/updater/README.md)。

## 历史记录（当时已核验状态）

- 源码仓库：`xavier9802/ccvv-ailab`（当时为私有，现已公开）。
- 历史公开发行站点仓库：`xavier9802/ccvv-ailab-releases`。
- GitHub Pages 发布构建已成功；站点静态页包含发行历史读取逻辑。
- 当前 Stable 签名归档为序号 3，版本 0.4.0-alpha.1，来源序号 1；stable.json 与 stable/from-1.json 指向同一已签名包。
- 发行历史索引已发布：releases/stable-index.json。
- Release Toolkit 历史索引生成测试已加入主项目；完整 Release System CI 通过。
- 发行中心生产架构为 **Offline Signing**。不部署服务器签名器，不将 Ed25519 私钥放入 GitHub Secrets、CI、服务器、WorkBuddy 或公开仓库。

## 脱敏示例配置

- 生产域名：`https://ailab.example.com`（请替换为实际域名）。
- 目标服务器：`<host-instance-id>`，Ubuntu 24.04 LTS，2 vCPU / 约 2 GB RAM。
- 当前已知 Core 基线：0.4.0-alpha.1。必须在服务器实查真实镜像 digest、Compose 路径、服务状态与配置后再操作。
- 现有发行信任 Key ID：ccvv-release-1。必须从实际 Update Agent 信任配置中取出匹配公钥；严禁重新生成生产密钥或替换公钥。

## A. 生产主机盘点与备份

1. 通过已授权的运维 SSH 会话连接 `<host-instance-id>`。不得把 SSH 私钥、GitHub PAT、App RSA 私钥或 Ed25519 私钥粘贴到聊天。
2. 确认真实项目绝对路径、Compose project 名、运行服务、Core/Worker 镜像 digest、挂载卷、数据库、反向代理路由、.env、活动应用和更新代理状态。
3. 备份 PostgreSQL、全局角色、.env、Compose 文件、routes、policies、runtime/update-agent 状态、发行公钥及必要业务数据；记录 SHA-256。验证备份文件可读且落在受保护位置。
4. 保留当前 Core 镜像 digest，确保能原样回滚。不得删除卷、重置数据库、改域名或覆盖现有应用数据。
5. 检查服务器是否存在旧的 runtime/release-signer/release-private.pem。若存在，停止部署并由所有者处理密钥事件；不得自动删除或迁移。

## B. GitHub App 与 Actions 配置

GitHub App 必须安装到以下两个仓库：
- xavier9802/ccvv-ailab
- xavier9802/ccvv-ailab-releases

所需最小权限：
- 源码仓库：Actions Read & Write、Contents Read。
- 公开发行仓库：Contents Read & Write、Pull Requests Read & Write。

先用 GitHub App 安装页确认两个仓库均在安装范围。记录 App ID 与安装 ID；RSA 私钥只保存在受保护的主机密钥目录及 GitHub Actions Secret 中。

源码仓库 Actions Variables：
- RELEASE_KEY_ID=ccvv-release-1
- RELEASE_FEED_BASE_URL=https://xavier9802.github.io/ccvv-ailab-releases
- RELEASE_PUBLIC_KEY_SHA256=<实际匹配公钥 PEM 文件的 SHA256>

源码仓库 Actions Secrets：
- RELEASE_APP_ID
- RELEASE_APP_INSTALLATION_ID
- RELEASE_APP_PRIVATE_KEY（GitHub App RSA PEM，不是 Ed25519 发布私钥）

可使用已登录且有管理权限的 GitHub CLI 配置非敏感变量：
~~~bash
gh variable set RELEASE_KEY_ID --repo xavier9802/ccvv-ailab --body 'ccvv-release-1'
gh variable set RELEASE_FEED_BASE_URL --repo xavier9802/ccvv-ailab --body 'https://xavier9802.github.io/ccvv-ailab-releases'
sha256sum /secure/path/release-public.pem | awk '{print $1}'
gh variable set RELEASE_PUBLIC_KEY_SHA256 --repo xavier9802/ccvv-ailab --body '<上一条命令的真实输出>'
~~~

使用安全管道设置 App Secrets：
~~~bash
printf '%s' "$RELEASE_APP_ID" | gh secret set RELEASE_APP_ID --repo xavier9802/ccvv-ailab
printf '%s' "$RELEASE_APP_INSTALLATION_ID" | gh secret set RELEASE_APP_INSTALLATION_ID --repo xavier9802/ccvv-ailab
gh secret set RELEASE_APP_PRIVATE_KEY --repo xavier9802/ccvv-ailab < /secure/path/github-app.pem
~~~
禁止 set -x，禁止将密钥写入 shell history、日志或临时公开文件。

创建源码仓库 Actions Environment：release-publishing：
- 配置授权 reviewer。
- 限制部署分支为 main。
- 验证发布工作流确实等待环境审批后才执行。

公开发行仓库：
- 保持 Public，Pages 从 main 根目录部署。
- 确认 .nojekyll、.ccvv-release-site 存在。
- 配置 main 保护规则，允许上述 GitHub App 在受保护发行环境审批后合并自动发行 PR；不得为此关闭整个分支保护。
- 确认仓库只包含公开页面、签名 JSON、历史索引与公开文档，不含源码、CI artifact、SBOM 报告、私钥、App 凭据或业务数据。

## C. 安装发行中心 API 到生产 Core

1. 从 WorkBuddy 当前实际部署目录和源代码工作树确认待部署 commit，不能只按仓库最新版本号猜测。
2. 确认离线工作站上的生产 Ed25519 公钥与服务器 Update Agent 当前信任的公钥逐字节一致，Key ID 为 ccvv-release-1。私钥留在离线工作站。
3. 准备 GitHub App RSA PEM 和匹配公钥文件的安全本地路径。只将 App RSA 凭据与 Ed25519 公钥交给安装脚本。
4. 在已备份的生产项目目录执行：
~~~bash
sudo env \
  NP_PUBLIC_ORIGIN='https://ailab.example.com' \
  NP_RELEASE_GITHUB_APP_ID='<真实 App ID>' \
  NP_RELEASE_GITHUB_INSTALLATION_ID='<真实 Installation ID>' \
  NP_RELEASE_KEY_ID='ccvv-release-1' \
  RELEASE_PUBLIC_KEY_SOURCE='/secure/path/release-public.pem' \
  RELEASE_GITHUB_APP_PRIVATE_KEY_SOURCE='/secure/path/github-app.pem' \
  ./scripts/install-release-system.sh
~~~
5. 安装器只重建 Core，不重建数据库。若 /api/ready 未通过、应用访问异常、镜像 digest 不匹配或任何数据/路由变化，立即停止并恢复原 Core digest。
6. 安装后确认 .env 中只有文件路径，不包含 PEM 内容；runtime/release-app/app.pem 权限为 0400，公钥文件只读；容器只读挂载 /run/release-app。

## D. 配置并验证 GitHub 集成

1. 从生产 Core 的已登录管理员后台打开「发行版本 → 平台发行中心」。
2. 检查 GET /api/releases 返回 configured=true，且最近 10 条 Build/Publish workflow 查询正常。configured=true 仅说明 App API 与公钥配置可用，不等于发行环境全部验收通过。
3. 若显示 GITHUB_APP_AUTH_FAILED，核对 App ID、Installation ID、RSA PEM、时钟、安装范围及权限；不得通过扩大为全仓库/管理员权限绕过。
4. 验证构建工作流能被后台成功 dispatch；验证发布工作流能被后台成功 dispatch；验证发布作业会等待 release-publishing 环境审批。
5. 确认公开发行仓库 App Token 具备 contents:write 和 pull_requests:write，且自动 PR 合并符合 main 分支保护规则。

## E. 首次真实发行闭环

1. 先核实实际安装实例的 Update Agent 当前序号与最高序号。文档中的 Stable 序号 3 仅是已知公开 Feed 状态；如果服务器状态不同，使用服务器真实值。
2. 从后台发起一个 Alpha 构建。目标版本使用未占用的 SemVer 版本；更新通道和成熟度分别选择，不能混淆。第一轮保持 Alpha，不得将未执行的验收项伪装成 PASS。
3. 等待完整构建、测试、许可证和依赖门禁通过；下载私有 artifact offline-signing-bundle。失败时保留日志并修复，不跳过门禁。
4. 将 artifact 转移到离线签名工作站。核实 signing.env 的 source/highest/sequence 与真实 Feed 和安装实例一致。
5. 所有者在离线工作站运行 bash sign-offline.sh。签名私钥不得离开工作站。只将生成的 signed.json 上传到后台。
6. 在 release-publishing 环境执行人工审批。发布工作流重新验签、验证归档与序号，生成发行仓库 PR；确认 PR 已合并。
7. 确认 Pages 对 latest feed、source route、immutable archive、channel index 均返回 HTTP 200，并逐字节比对本地与线上内容。任何一个不一致都不算发布成功。
8. 通过已登录管理员后台核对 Build/Publish 运行记录及版本/序号。保存构建日志、PR、Actions run、公开 Feed 与验签报告。

## F. 安全验收与交付

- 验证无管理员会话、非管理员会话、错误 Origin 均不能发起构建或发布。
- 验证错误 Key ID、错误签名、篡改 payload、过期清单、错误 channel/source、序号回放、未批准镜像仓库均被拒绝。
- 验证来源专属路由、latest 指针、不可变归档与 history index 对应同一签名包。
- 验证发布失败或 PR 未合并时，工作流明确失败且不宣称已发布。
- 生产 Core /api/ready、登录、现有应用、数据库和现有 Update Engine 状态必须保持正常。
- 输出脱敏部署报告，逐项标记 PASS / FAIL / BLOCKED / NOT_RUN；记录实际 commit、Core digest、App 权限、变量/Secret 名称（不含值）、Pages run、首次版本/序号、PR 与 Feed URL。

## 明确停止条件

- 缺少 GitHub App 安装或 RSA 凭据：停止 GitHub 集成，不生成假凭据。
- 找不到与现有 Update Agent 完全匹配的 Ed25519 公钥：停止发行，不生成新生产密钥。
- 离线私钥不在所有者受控签名工作站：停止签名，不请求上传私钥。
- 生产备份无法验证、Core 健康检查失败、现有应用/数据库异常：回滚 Core 并停止。
- Release PR 未合并或 Pages 未返回准确签名文件：不得报告发行成功。

**最终验收定义：** 生产 Core 管理后台可用、GitHub App 授权通过、构建 artifact 可生成、所有者可离线签名、受保护审批通过、签名 Feed 与历史索引成功发布、Update Agent 可按来源获取并验签。单纯页面可访问或 Actions workflow 成功均不足以宣告发行中心投产。
