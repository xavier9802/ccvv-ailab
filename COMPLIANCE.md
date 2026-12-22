# OpenInfinite 合规与开源门禁说明

## 1. 公开状态与许可边界（Source-Available / All Rights Reserved）
- **仓库与官方镜像可见性**：主仓 `xavier9802/ccvv-ailab`、正式 GitHub Releases（`ailab-release.json` + SLSA v1 来源证明）以及 GHCR 三大核心镜像（`ccvv-ailab-core`、`ccvv-ailab-worker`、`ailab-node22-v1`）当前均为 **Public**，可供查看、评估与自托管一键部署（见 `infra/selfhost/README.md`）。
- **原创代码版权**：`LICENSE` 是当前许可状态声明，而非 MIT / Apache-2.0 等开源再分发授权。主仓公开可访问不等于授予开源二次分发或商业再许可；原创代码保留所有权利，待权利人另行正式确认目标许可协议后再行变更。
- **第三方依赖归属**：源码与镜像内均完整保留上游第三方许可文本、版权与归属说明（见 `NOTICE`、`THIRD_PARTY_LICENSES.md` 与 `licenses/`）。

## 2. 依赖与许可自动化门禁
- 依赖安装后，在工程根目录执行 `pnpm license:inventory`（清单）及 `pnpm license:check`（严格门禁）。无依赖的 DevKit 可直接 `node scripts/license-audit.mjs --gate`。`pnpm test:license` 运行测试。
- 许可工具使用 Node 内置模块、读取 pnpm lock 记录、已安装 `package.json` 和许可文件。报告及 SPDX 2.3 格式锁定包清单输出到 `compliance/output/`。并非完整运行时 SBOM，不包含镜像、bundled dependencies、源码相似性或商标检查；许可声明不等于法律结论。
- MIT、ISC、BSD-2/3-Clause、Apache-2.0、PostgreSQL 等按策略允许但必须保留实际许可文本。复杂 SPDX 表达式、Unlicense、GPL/LGPL/AGPL/MPL 等进入人工专项审核；未知、无授权、未安装锁定项、缺失许可文本、冲突或未锁定包默认阻断。未安装跨平台可选包不可自动通过。
- `compliance/reviews.json` 默认空数组。审核人员可添加精确 `key` (`name@version`)、`status` (`REVIEW/NOT_INSTALLED/MISSING_TEXT`)、`license`、`reviewer`、`reason`、`evidence`、`expires` (`YYYY-MM-DD`)；必须有真实证据、版本匹配及有效期，不可为了通过而填虚假授权。`UNKNOWN/UNLOCKED/CONFLICT` 不可通过该例外绕过。审核记录随版本保存，CI 无法验证人工证据真实性。
- GitHub Actions `license-check.yml` 与正式发版工作流 `.github/workflows/release-images.yml` 均强制运行真实依赖安装与 `pnpm license:check` 门禁，通过后方可执行正式镜像推送与 GitHub Release SLSA 签发。

## 3. OCI / 系统组件合规审查
对正式发行的不可变镜像 digest（`core`、`worker`、`ailab-node22-v1` 及宿主机使用的 `postgres`、`traefik`、`nginx` 基础镜像），如需开展企业级审计或对外商业分发，仍须使用固定版本 Syft 等工具补充镜像级 SPDX/CycloneDX 扫描与 copyleft/商标检索；仅通过 npm 依赖门禁不等同于完整商业发行法律结论。

## 4. 商标与对外商业分发
正式以开源协议授权或对外商业再分发前，须由权利人另行确认公开许可协议、完成商标检索（见 `TRADEMARK.md`）并保存书面批准记录。不得将任何自动化门禁报告表述为整套项目的法律无侵权担保。
