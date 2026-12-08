# AILAB App Builder · 使用说明

面向可读写项目、可执行命令的开发智能体。当前为 App Factory 1.0 开发候选版，兼容 AILAB 0.6.0；不要求改动生产平台。

## 接入

1. 将经过审核的 DevKit 解压到本地独立目录。保留 scripts、packages/contracts、sdk/native、docs、skills 的相对位置。
2. 在智能体支持的 Skill 目录导入本目录（SKILL.md）；告知智能体 DevKit 的绝对路径。不同智能体的导入机制不同，尚未逐一实测。
3. 管理员一次性提供实际批准的公开 installer-trust.json，含运行时摘要及发行者公钥；禁止向智能体提供签名私钥、平台 OTA 私钥或生产凭证。
4. 使用自然语言提出需求，例如“开发一个适配 AILAB 的个人项目管理应用，支持移动端，输出正式安装包”。智能体依照 Skill 完成可执行部分，报告真实结果。

## 已实现命令（在 DevKit 根目录）

```bash
node scripts/app-factory.mjs create /path/to/new-app com.example.myapp myapp 我的应用 /trusted/installer-trust.json
node scripts/app-factory.mjs validate /path/to/new-app/manifest.json
node scripts/app-factory.mjs doctor /path/to/new-app . /path/to/new-app/manifest.json
node scripts/app-factory.mjs build /path/to/new-app . /path/to/new-app/manifest.json /reviewed/sbom.json /tmp/prepared
```

创建工程后需要真实业务开发、锁定依赖、许可证与 SBOM 审核、功能/PWA/性能验收。build 输出 PREPARED_NOT_SIGNED；不是正式应用包。

## 独立签名端（管理员/受控执行器）

在与构建端隔离的可信环境配置真实发行者私钥及公钥策略。经审核人员或独立可信政策确认实际制品和证据后，生成权限 0600 的授权文件（在制品目录之外）：

```json
{"format":1,"appId":"com.example.myapp","version":"1.0.0","keyId":"approved-publisher","reviewSha256":"实际审核摘要","issuedAt":0,"expiresAt":0}
```

时间为当前 Unix 秒；最长有效期 24 小时，摘要必须为实际 64 位 SHA-256。不得使用示例值。此文件由可信控制面提供，不能由业务应用生成后自我授权。运行：

```bash
node scripts/app-factory-sign.mjs /tmp/prepared /trusted/intent.json /trusted/installer-trust.json /secure/publisher.pem /output/myapp.npkg
node scripts/app-factory.mjs inspect /output/myapp.npkg /trusted/installer-trust.json
```

签名端不运行应用代码；复用 Native Builder 的签名和解包验证。不自动建立生产信任、不上传、不部署。当前提供独立受控入口，未开通实际无人值守签名服务。正式自动签名还需要独立流水线的可信来源、不可变版本与证据审核、密钥保管、审计和真实环境验收。

## 发行与更新

上传签名 .npkg 至应用安装中心。可选 describe 命令生成 ailab-release.json，与同名包一起发布到授权的公开 GitHub Release，供应用市场管理员审核。升级用 upgrade-check OLD_MANIFEST NEW_MANIFEST；保留原 ID、slug、发行者与业务数据。不得把平台 ailab-deploy.zip 当成应用包。

仅 Native Starter 当前自动生成；Static、AI、Stateful、Mobile 专用模板和真实零代码跨智能体验收仍属后续开发。
