# CCVV AILAB 开源合规门禁 V1.0

## 范围与执行
- 源码包内保留原始许可、版权及修改说明；原创部分的公开许可须由权利人另行确认。`LICENSE` 是许可状态说明，不是 MIT/Apache 授权。
- 依赖安装后，在工程根目录执行 `pnpm license:inventory`（清单）及 `pnpm license:check`（严格门禁）。无依赖的 DevKit 可直接 `node scripts/license-audit.mjs --gate`。`pnpm test:license` 运行测试。
- 许可工具使用 Node 内置模块、读取 pnpm 9 lock 记录、已安装 package.json 和许可文件。报告及 SPDX 2.3 格式锁定包清单输出到 `compliance/output/`。并非完整运行时 SBOM，不包含镜像、bundled dependencies、源码相似性或商标检查；许可声明不等于法律结论。
- MIT、ISC、BSD-2/3-Clause、Apache-2.0、PostgreSQL 等按策略允许但必须保留实际许可文本。复杂 SPDX 表达式、Unlicense、GPL/LGPL/AGPL/MPL 等进入人工专项审核；未知、无授权、未安装锁定项、缺失许可文本、冲突或未锁定包默认阻断。未安装跨平台可选包不可自动通过。
- `compliance/reviews.json` 默认空数组。审核人员可添加精确 `key` (name@version)、`status` (REVIEW/NOT_INSTALLED/MISSING_TEXT)、`license`、`reviewer`、`reason`、`evidence`、`expires` (YYYY-MM-DD)；必须有真实证据、版本匹配及有效期，不可为了通过而填虚假授权。UNKNOWN/UNLOCKED/CONFLICT 不可通过该例外绕过。审核记录随版本保存，CI 无法验证人工证据真实性。
- GitHub Actions `license-check.yml` 运行真实依赖安装及门禁。平台候选镜像构建工作流增加 npm gate，并禁止自动推送镜像；可能因未安装跨平台可选包阻断，须查阅原始包许可/完成记录后重跑。内部测试构建可独立完成，不能声称已公开发布。

## OCI / 系统组件发行门禁（人工执行，非 npm gate）
在外部构建机对实际镜像 digest，使用组织批准并固定版本的 Syft 或等效工具生成 SPDX/CycloneDX；逐一检查 core、worker、notes、postgres、traefik、nginx（启用时）及基础镜像与系统组件。保留镜像 digest、扫描工具版本、完整 LICENSE/NOTICE、copyleft 对应源码或书面提供方案、镜像分发许可。需要时扫描 npm 内嵌二进制及 Next.js bundled 组件。未验证时标记 NOT_RUN/BLOCKED。仅执行 npm gate 不得视为完整容器或商业发行许可。

## 发布批准
正式对外开源/商业分发前：权利人确认项目公开许可、审核依赖和镜像、完成商标及素材权利检索、保存人工批准记录。不得将任何自动化报告标记为整套项目无侵权风险。

## 部署与对外发布分离
候选工程可以在权利人授权范围内进行内部构建与部署验证。发布到公共仓库或向客户分发前，必须另行完成许可、镜像、品牌及权利人审批。CI 候选工作流不推送镜像；其本地 image ID 不等同于 registry digest。WorkBuddy 可在获准的外部构建机完成扫描、私有仓库发布及实际 digest 记录。
