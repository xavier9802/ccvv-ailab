# Ecosystem V1 · 第一阶段整合
## 基线
输入 next-platform-v0.1.0-alpha-verified.zip，保留原 NoSQL catalog 与 audit 集合及登录。旧报告为历史证据，不是本版测试结果。
官方 Starter 已通过 GitHub 连接器核对 main 提交 6e33e58b1e553a41fe22e6b941a7229a002de361：Next 15.6 canary / React 19.1、Postgres/Drizzle、Stripe、shadcn/ui，MIT。不能直接作为 NoSQL 平台模板。容器无法解析 github.com，未克隆整个 upstream；本轮另交付可独立开发的 CloudBase 路径样板，适配上游 Card 组件，未移植账单、团队或认证。
## 单一契约
packages/contracts/manifest.schema.mjs 与 validate.mjs 为运行时契约；JSON Schema 副本用于工具及下载，发布时校验一致。Manifest 1.0 可选 routing，旧包仍能导入。CLI 可产生单 manifest .npkg；签名、镜像可信度和自动部署不在此阶段。
## 路由
现有 catalog app 文档增加可选 route，避免新集合及数据迁移；路由冲突在原有事务内校验，隐藏/解绑不释放路径。可信自有应用、明确 HTTPS NP_PUBLIC_ORIGIN、管理员手动确认。OPERATOR_CONFIRMED 表示人工记录，不是云端 API 探测。新发行版本重新验收。平台不代理请求、不开启网关写入、不自动创建服务。
## CloudBase 部署
先备份现有 np_catalog_v1、np_catalog_audit_v1 并核实凭证有效期，保留环境变量和原始 006 版本，原地部署新版或隔离测试。无需重新初始化现有数据。使用原 Dockerfile；确认 npm 依赖、typecheck/build。将 NP_PUBLIC_ORIGIN 设为正式自定义 HTTPS 主域名（需与实际访问 Origin 一致）。
Notes 使用 Dockerfile.notes，构建参数 APP_BASE_PATH=/apps/notes。若云托管不支持构建参数，使用单独测试 Dockerfile 显式 ENV（构建时）。配置主域名 / 到 core、/apps/notes 到 notes，保留完整路径；先查询已有规则，禁止覆盖生产规则。真实测试首页、/about、/api/health（appId=com.xavier.notes、version=1.2.0、basePath=/apps/notes）、页面引用的 _next 静态资源。
在平台导入 examples/notes-path-1.2.0.npkg，登记原始可访问地址；已有 com.xavier.notes 则记录新发行版本（若版本冲突则分配未用版本并同步构建身份，勿覆盖历史发行）。在“应用分发”保存计划，实际配置网关并验证后确认。发布入口后门户链接改为主域名相对路径。撤销链接不等于停用服务；应先移除网关规则，再确认释放路径记录。禁止不可信应用接入同一 Origin；同源浏览器脚本可访问管理员接口，路径不是安全隔离。
## 未验收
真实网关控制台配置、路径透传及 CDN/SSR/Server Actions、跨应用 SSO、Data Gateway 生产集成、业务 NoSQL、自动网关写入、自主部署均未在本次验证。现有后台仍使用原生 CSS，不引入新的未锁定 UI 依赖。
