# NPAS V2.1-alpha · Performance First / PWA by Default

适用：CCVV AILAB V5 Blue Orbit 集成候选生态内所有新建、迁移、重构和重大升级应用，包括 Static、Native Runtime、Registered、External。此修订仅升级质量规范，不改变现有 Manifest/NPKG 或运行时能力；历史 V2.0/V1.x 文档如与本质量门禁冲突，以本文件为准。既有签名制品不重签、不自动拦截历史安装。新应用必须在需求和架构阶段纳入两项约束。

## MUST 01：Performance First（性能前置）

1. 开发前确定关键用户旅程、数据量（典型/峰值）、并发、设备、网络、冷/热缓存、部署资源与量化预算；由项目负责人确认。迁移先在原系统采集基线（同样的业务行为、脱敏数据规模、设备、网络、并发、环境与缓存条件）；记录旧技术栈瓶颈及新技术栈的额外成本。不得仅因为采用 Next.js 就假定性能改善。无法取得旧系统基线时标 BLOCKED，说明原因，经负责人书面批准替代基线（SLO + 代表性负载）；禁止编造对照数据。
2. 架构遵循 Static First：纯展示/计算/工具优先静态导出；动态应用按页面选择 SSG/SSR/CSR/流式渲染，默认 Server Components（适用时）、小范围 Client Components、代码拆分与懒加载。不能为套模板全站强制 SSR 或 CSR。减少重复请求、全量查询、无用 JS、重型组件和常驻进程；图片/字体优化、分页或虚拟列表；数据库索引、EXPLAIN、N+1、连接池、批量查询与事务边界，按需优化，禁止跨用户缓存。外部 AI/检索耗时与本地处理耗时分开记录，长任务按需异步化并支持取消/超时。
3. 建议初始预算（业务负责人可在开发前按场景调整并说明）：LCP ≤2.5s、INP ≤200ms、CLS ≤0.1（真实用户 p75，分 PC/移动）；上线前用固定设备/网络的生产构建实验室 LCP/CLS 和真实交互记录、TBT 等辅助指标，不把 TBT 冒充 INP 或把 Lighthouse 单次得分当真实用户 p75。普通内部 API p95 读≤500ms、写≤1000ms，错误率≤1%（排除预期业务拒绝并记录口径），复杂查询/上传/外部模型另定 SLA；初始关键路径压缩 JS 建议≤250KiB（超出需有预算及分析），可用包体和内存限制以实际 Runtime/Worker 规则为准。纯静态无 API 可明确 N/A。指标不是平台实测承诺。
4. 迁移验收默认不得出现显著性能回退：同条件多轮（建议至少5次浏览器测试；服务端压测报告样本数）对照 p95 延迟、关键交互、JS/传输、CPU、峰值 RSS/容器内存、吞吐和错误率，较原系统恶化>10%（CLS/错误率等接近零的指标用预先约定的绝对差）需分析、优化、复测；确需例外须由负责人书面批准，明确体验影响和期限。绝对预算同样必须达标或获得批准，不能用旧系统慢来掩盖新系统问题。对有状态迁移还要验证数据正确性、索引及高峰负载。
5. 开发期每个核心页面与接口做性能验证；发布前在真实 production build、目标/等效资源配额、真实 HTTPS 子路径下进行冷启动、首次访问、热访问、弱网、逐级并发及30–60分钟稳定性测试。2核2GB仅是 Lite 目标：动态应用不得突破当前部署资源预算，检查 CPU/内存/磁盘/OOM/重启、日志增长、连接池与泄漏；与 Core、PG、其他应用共同运行测试。通过同条件基线对照与预算报告才能正式发布。上线后采集隐私友好的真实用户指标、API 延迟和资源数据，建立退化告警、可控回退方案。测试包可提前生成用于隔离验收，不能称生产合格。

## MUST 02：PWA by Default（渐进式 Web 应用优先）

1. 每个面向用户的 Web 应用默认应可安装为独立 PWA；新建或迁移均从需求阶段考虑。纯 API/非交互后台、不可控外部站点等确实无法实现者必须有书面批准及替代体验；不能因开发方便省略。平台门户的 PWA 不能替代业务应用各自的 PWA。支持浏览器普通访问；不支持安装的设备给出可行指引而非伪造系统安装按钮。
2. 提供 Web App Manifest（与 AILAB manifest.json/NPKG 应用协议不同）：name、short_name、稳定唯一 id、start_url、scope、display=standalone、theme_color、background_color；192×192 和512×512 图标、可用 maskable 图标，按需 apple-touch-icon。HTTPS（本地开发可用安全上下文例外）；验证 manifest、图标 MIME、可访问 URL、安装、独立窗口启动、深层链接、刷新。安装提示检测实际浏览器支持；iOS/iPadOS Safari 等提供适配指引，不承诺所有平台自动提示或功能相同。适配移动触控、安全区域、系统返回、横竖屏、键盘、可访问性与弱网状态。
3. 同域名子路径必须严格隔离：平台模式 `/apps/<slug>/`（尾斜杠防止相邻 slug 混淆）；示例 `/apps/medkb/manifest.webmanifest`，Web Manifest id、start_url、scope 为 `/apps/medkb/`（id 跨版本稳定），SW URL `/apps/medkb/sw.js`、注册 scope `/apps/medkb/`；独立模式 root 另行构建和验证。不得使用 `Service-Worker-Allowed: /` 扩大子应用 scope，网关不得将 SW/manifest 回退为主站 HTML。平台根 SW（如有）也不得拦截、缓存其他业务应用路径；同源仍非安全隔离，首期只允许可信应用。不同应用 CacheStorage、IndexedDB、localStorage 名称以 appId 和用途区分；SW 处理请求时还须检查同源及路径边界，不能仅依赖注册 scope（scope 约束受控页面而非所有 fetch URL）。禁止清理全域缓存或注销其他应用 SW。
4. Service Worker 默认实现安全的离线降级（公开静态资源/公开离线提示），不要求所有业务全离线。只缓存明确白名单的公共资源；默认网络直连 API、认证、个性化 SSR/RSC、健康检查、医疗/用户数据、写操作及敏感响应。禁止因离线而保存 token、Cookie 认证响应、患者信息或其他敏感信息；公开缓存资源也需防止 URL 查询泄漏。缓存策略按应用版本命名、设容量/过期策略，退出登录清理本应用适用数据；升级兼容旧客户端，在安全时机提示刷新，保留正在编辑内容，清理仅本 app 的旧缓存。回滚、停用、卸载需验证旧缓存不会让用户误以为应用仍在运行，明确浏览器已离线时无法远程保证删除全部本地缓存。离线写入、通知、同步只有实际业务需要且经权限/隐私/冲突与幂等设计时才实现；否则明确提示离线不可操作，不能显示虚假成功。
5. PWA 验收必须在生产 HTTPS 环境中覆盖支持范围内的 Android Chrome、iOS/iPadOS Safari、桌面 Chrome/Edge（具体版本与真实设备或模拟器证据记录）：安装与启动、普通浏览器 fallback、触控/响应式、弱网/断网提示、恢复联网、版本更新、回滚/停用行为、跨 app 缓存和身份隔离。至少用两个同源应用和主站验证 SW 不越界、不污染缓存；检查登录、退出、切换账户及敏感请求不落缓存（如适用）。设备不可用标 NOT_RUN/BLOCKED，不伪造通过。新应用交付须含 PWA 设计及实测报告，迁移应用还要核查原有 manifest id、SW scope、缓存、旧安装入口与升级路径，不能盲目删除旧站点 SW。

## 质量门禁与证据

- 开发前：填写 `quality/quality-report.json` 的项目身份、类型、部署形态、预算及 PWA 计划；保留旧系统基线/授权的替代基线、架构记录。实现阶段按预算测试并优化，迁移不得省略对照。
- 发布验收：`pnpm quality:check`（Starter）或 `node scripts/quality-check.mjs /path/to/project`（DevKit），检查状态与本地证据文件是否齐备。它是报告结构/证据存在性检查，不运行浏览器、压测或审计，不证明证据真实或指标达标；验收人必须阅读原始证据、批准例外并核对发行制品摘要。
- 所有适用项 PASS 且含证据才能通过报告检查；允许仅特定项目 N/A，必须给原因、证据；PWA 整体豁免或迁移无旧基线须提供独立书面批准。FAIL/BLOCKED/NOT_RUN 一律不通过；不能以通过静态检查取代完整构建或真实验收。测试包签名及隔离部署仍可用于取得验收证据；正式发布门禁独立于现有 NPKG 安装协议，不宣称后台已自动执行。
- WorkBuddy 负责授权的外部构建、真实设备/服务器及最终发布证据；AI Coding 工具负责性能设计、PWA 实现、开发验证与修复，不等到生产用户发现问题才优化。证据脱敏，不含凭证、个人数据或真实患者信息。

参考：Google Web Vitals https://web.dev/articles/vitals ；Next.js PWA 指南 https://nextjs.org/docs/app/guides/progressive-web-apps ；MDN PWA installability https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable ；MDN SW scope header https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Service-Worker-Allowed 。
