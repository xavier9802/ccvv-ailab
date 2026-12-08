# App Signing Pipeline 1.0 · 独立可信控制仓（开发候选）

兼容 AILAB 0.6.0。此机制不修改生产平台、OTA 签名密钥或 Fleet 开关。仅用于管理员明确授权的可信自有 Native Next 应用，不是任意第三方代码签名服务。

## 一次性配置（管理员 / WorkBuddy）

1. 通过已审核 DevKit 的 export-control 命令生成独立控制仓目录，建立独立 **私有** GitHub 仓库。控制仓 main 仅允许可信管理员写入；业务开发智能体不得拥有 Contents write、Secrets 管理权限或管理员凭证。配置主分支保护（如当前计划支持），不为此购买服务。若无法隔离写权限，不启用自动签名。
2. 在 policy/installer-trust.json 填入生产已批准的公开应用发行策略。应用专用 Ed25519 私钥与平台 OTA 私钥绝对分离。私钥只存控制仓 Actions Secret APP_FACTORY_PUBLISHER_KEY（当前一控制仓一密钥）；APP_FACTORY_SOURCE_READ_TOKEN 仅授予指定业务源码仓读取权限。不要把任何私钥写入 Git 或对话。
3. 在 policy/auto-sign.json 为每个首次授权应用登记 appId、slug、源码 repo 全名和不可变数字 ID、keyId、五项明确布尔能力。默认均 false；权限提升必须再次审核。与 installer-trust.json 的精确 appId 和公钥、批准 runtime digest 一致；生产仍需 WorkBuddy 核对真实信任配置。已授权应用后续新版本无需逐版填写 intent。
4. 将导出的目录提交到控制仓 main。管理员配置 agent 的专用细粒度 GitHub 凭证：仅控制仓 Actions write / Contents read，以及业务源码仓必要权限，禁止控制仓 Contents write；不得向应用脚本泄露该凭证。不要复用全权 GitHub 登录。
5. 给智能体控制仓公开标识文件（无密钥）：
   {"format":1,"controlRepo":"OWNER/PRIVATE-CONTROL","controlRepoId":123,"controlCommit":"实际审核过的40位main提交"}
   控制工具升级时由管理员审核并更新 pin。用户不应逐版操作。

### 一次性配置自动化（推荐 WorkBuddy 在可信管理员终端执行）

工具提供本地管理员专用 bootstrap，不在智能体业务构建环境运行。先准备实际已批准的公开 trust policy、精确 auto policy、权限 0600 的应用发行者私钥与源码只读 token 文件。使用已登录管理员 gh CLI；不得将任何 secret 放入命令行参数值（文件路径除外）、聊天、Git 或日志。

```bash
node scripts/app-factory-bootstrap.mjs OWNER/PRIVATE-CONTROL AUTO_POLICY TRUST_POLICY APP_PRIVATE_KEY_FILE SOURCE_READ_TOKEN_FILE NEW_CONFIG
node scripts/app-factory-bootstrap.mjs OWNER/PRIVATE-CONTROL AUTO_POLICY TRUST_POLICY APP_PRIVATE_KEY_FILE SOURCE_READ_TOKEN_FILE NEW_CONFIG --apply
```

可追加 --reviews /trusted/license-reviews.json，导入管理员实际审核的非默认依赖许可记录。记录须精确匹配 appId、name、version、license，并有 reviewer、reason、evidence、expires（YYYY-MM-DD）、scope:private-first-party；未知许可证依然阻断。禁止将 fixture-only 测试审核或平台历史审核自动迁移为业务应用授权。

不带 --apply 只校验策略、公私钥匹配和真实源码仓身份。带 --apply 创建新的私有仓、提交受审控制文件、设置两个 Actions Secrets、生成绑定远程真实提交的 client config。不会覆盖既有仓、不会修改生产信任策略；部分失败必须由管理员核查已创建仓及 Secrets 后继续，不盲目重跑。首次配置和生产公钥信任必须由管理员确认，不应复用 OTA 私钥。独立控制仓的写权限隔离及实际 release 验收仍必须完成。

## 智能体自动发行

业务源码仓 main 固定提交，必须是真实完成的应用，含 package-lock.json、manifest.json、实际 npm test、typecheck、licenses/NOTICE。初版自动流水线仅支持 npm Native 单项目；pnpm、static 仍走已有手动审核工具。流水线执行真实 npm ci/typecheck/test/audit/npm sbom、保守 SPDX allowlist、Native Builder prepare。无法自动确认许可、功能、数据安全或质量时 fail closed，不得改测试规避。质量证据与真正的发行权利仍需遵循 docs/QUALITY_STANDARD.md，自动签名并非代码审计。

```bash
node scripts/app-factory.mjs release CONTROL_CONFIG OWNER/SOURCE COMMIT APP_ID VERSION TRUST_POLICY NEW_OUTPUT
# 若超时或请求结果不确定，保留 request.json，不重复创建任务
node scripts/app-factory.mjs release-resume OUTPUT TRUST_POLICY
```

自动提交 workflow_dispatch；等待指定请求 ID 和固定控制仓提交的真实 run。签名端独立 checkout，验证源码仓 ID 与 main commit，安全解包，按精确应用、版本、权限、运行时、review digest 自动生成授权并 seal。签名 runner 不执行应用脚本。私有控制仓以 app-<slug>-vX.Y.Z 保留不可变发行记录；版本必须高于全部历史 tag。失败或部分发布不覆盖旧 tag，不自动删除记录。下载后再次核验完整 NPKG3、签名、公钥、SHA-256、源码提交及请求 ID。

交付 OUTPUT/signed/app.npkg，上传 AILAB 应用安装中心。签名成功不等于生产安装或性能/PWA 真实设备验收成功。不会自动公开源码或发布到业务仓市场。GitHub 免费额度、Secrets 和私有仓访问权限仍需用户现有账号支持；无新增付费服务。

## 安全边界

信任前提是管理员控制的独立仓及明确授权的一方源码。构建代码可以伪造自身测试，自动检查不是恶意代码沙箱。不得自动签不可信第三方项目。签名作业不调用构建代码，下载制品经过限制路径/大小/类型及完整签名索引校验。源码只读 token 在 checkout 后不持久化；业务构建 job 无签名密钥。若怀疑凭证泄露，停用控制仓 workflow、轮换发行者密钥并按生产信任策略处理，不自动扩大授权。
