# OpenInfinite 自托管新机部署与运维指南

本手册面向全新 Linux AMD64（推荐 Ubuntu Server 24.04 LTS）服务器，通过统一入口 `infra/selfhost/scripts/ailab-host.sh` 完成一键部署、诊断与备份。

---

## 1. 部署前准备

- **服务器规格**：Ubuntu Server 24.04 LTS（Linux x86_64），最低推荐 `2C2G / 40GB`（`lite-2c2g`），多应用推荐 `4C8G / 80GB`（`standard-4c8g`）或 `8C16G`（`pro-8c16g`）。
- **域名与端口**：将域名 A 记录解析到新机公网 IP（如未启用 IPv6 请勿配置 AAAA）；云防火墙放行 TCP `80 / 443`（HTTPS 证书签发与访问）及受控 SSH。
- **基础软件**：已安装 `docker`（含 `docker compose` v2）、`python3` 与官方 `/usr/bin/gh`（用于宿主机本地验证 GitHub SLSA 构建来源证明）。

---

## 2. 新服务器一键部署（交互向导）

```bash
# 1. 拉取当前最新稳定版本源码（以 v1.2.1 为例）
sudo git clone --branch v1.2.1 --depth 1 https://github.com/xavier9802/ccvv-ailab.git /opt/next-platform

# 2. （可选）只读环境预检
sudo bash /opt/next-platform/infra/selfhost/scripts/ailab-host.sh preflight

# 3. 一键初始化与部署（默认读取本地 package.json 版本 v1.2.1；也可加 --version latest）
sudo bash /opt/next-platform/infra/selfhost/scripts/ailab-host.sh init --version v1.2.1
```

执行 `init` 时会自动完成以下步骤（全程无需手工复制镜像 `@sha256` 摘要）：
1. **宿主机预检**：校验 OS/架构、可用磁盘、Docker/Compose/`/usr/bin/gh`、80/443 端口占用，并按硬件自动推荐 `NP_HOST_PROFILE`。
2. **SLSA 来源证明验签**：调用 `resolve-release.py` 从官方 GitHub Release 下载 `ailab-release.json` 与 `ailab-release.attestation.jsonl`，验证通过后自动提取 `core / worker / runtime` 不可变镜像摘要。
3. **生成私密配置**：交互填写域名、ACME 邮箱、确认宿主档位、输入管理员密码（不回显），以 `0600` 权限生成 `.env`（含 `NP_HOST_PROFILE`）和 Traefik HTTPS 路由。
4. **启动核心栈**：拉取并启动 `db`、`core`、`gateway`（HTTPS 自动签发）。
5. **启用插件直装与 Runtime 底座**：自动绑定官方验证过的 `ailab-node22-v1` 运行底座，初始化独立库分配凭据并启动 `installer`。
6. **启用系统更新代理**：自动配置 `ailab-updater.service`（SLSA 来源证明模式），并在收尾执行 `doctor` 健康诊断。

### 非交互 / 运维 Agent 自动化部署

运维 Agent（如 WorkBuddy）可提前准备 `root:root 0600` 的初始密码文件后执行：

```bash
sudo bash /opt/next-platform/infra/selfhost/scripts/ailab-host.sh init \
  --version v1.2.1 \
  --domain openinfinite.example.com \
  --email ops@example.com \
  --profile auto \
  --password-file /root/.ailab-init-password \
  --approve
```

完成后请立即删除临时密码文件（`rm -f /root/.ailab-init-password`）。

常用可选参数：
- `--core-only`：仅安装 `db + core + gateway`，不开启插件直装与系统更新代理。
- `--skip-updater`：跳过 `ailab-updater.service` 安装（后续可运行 `ailab-host.sh updater --approve` 单独补装）。
- `--github-token-file <path>`：在 GitHub API 限流网络环境下传入只读 Token 文件（`0400/0600`）。

---

## 3. 中断恢复与幂等重跑

如果首次部署因 DNS 尚未生效、80/443 防火墙未放行或拉镜像超时而中断：
- **切勿删除 `.env` 或执行 `docker compose down -v`**；
- 修复网络/DNS/防火墙后，直接**重新执行同一条 `ailab-host.sh init` 命令**即可；
- 脚本检测到已有 `.env` 与 `runtime/routes/core.yml` 时会自动保留原有密码与数据库凭据，幂等继续完成剩余步骤。

---

## 4. 日常运维命令

```bash
# 查看宿主机、容器、档位、Runtime 底座、Updater 与 HTTPS /api/ready 状态
sudo bash /opt/next-platform/infra/selfhost/scripts/ailab-host.sh doctor

# 平台 PostgreSQL 全量备份（生成 runtime/backups/*.dump 与 .sha256）
sudo bash /opt/next-platform/infra/selfhost/scripts/ailab-host.sh backup

# 单独开启/刷新插件直装模式（可选绑定新的 Runtime 摘要）
sudo bash /opt/next-platform/infra/selfhost/scripts/ailab-host.sh plugin-mode --approve

# 单独开启/同步系统在线更新代理
sudo bash /opt/next-platform/infra/selfhost/scripts/ailab-host.sh updater --approve
```

- **平台后续版本升级**：登录管理后台 → **系统更新** → **检查最新版本** → 确认一键升级（自动备份、零插件重启、失败自动回滚）。
- **Runtime 底座磁盘说明**：`Dockerfile.runtime` 锁定固定 Node.js 22 基础摘要，常规平台发版不会更换 Runtime 摘要，因此老宿主机不会因日常更新而重复拉取 Runtime 或触发 `runtimeHistory` 上限。
- **备份提醒**：`ailab-host.sh backup` 备份平台主库；请另行加密异地备份 `.env`、`runtime/policy/` 及各业务插件的独立数据库与 `runtime/installer/storage/` 目录。
