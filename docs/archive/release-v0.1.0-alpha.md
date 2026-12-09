# V0.1.0-alpha 交付决策及缺陷处理

## 本轮产品决策

1. 结束仅 PoC 页面交付，直接将主站改为应用门户和管理控制台。旧探针移动至 `/probe`。
2. 注册接入为唯一开放模式；界面、API 和 Worker CLI 一并禁用真实云端写操作。继承原有引擎源码供后续修复和 Mock 契约测试，生产 Dockerfile 不复制这些模块。
3. 保留 CloudBase NoSQL；最小目录使用 `np_catalog_v1` 固定文档及独立审计集合，避免触碰既有部署任务与生产业务数据。限制目录规模，后续按需要拆分集合。
4. 使用无新增前端库的自定义 CSS、线性 SVG 图标和 React 组件，因为当前无法联网安装 Tailwind/shadcn/ui/Lucide。这是有意识的交付偏离；未来可迁移设计系统。
5. 暂用环境引导管理员 + 受控平台本地账号、scrypt、签名 Cookie、角色校验；未验证 CloudBase Auth/SSO，不伪装成已支持。账号删除可撤销会话；退出只清除当前浏览器 Cookie；尚需生产级认证治理。
6. `.npkg` 只解析校验根 Manifest，不执行脚本、不验证签名、不接收完整镜像。示例镜像不可部署。登记版本不是云端真实版本，发布/隐藏仅指门户可见性。
7. Notes 独立应用使用浏览器本地存储用于演示，不接触云端管理凭证；不具备真实云端业务持久化、附件或跨应用认证。

## 遗留缺陷处理

- BUG-015：Worker 正式入口明确禁用，未完成生产任务授权服务；不可启用。
- BUG-016：移除旧通配符授权。生产级 CPU/内存/网络授权策略尚未完成；产品无云写路径。
- BUG-017：Engine 对完整规范化 payload 进行比较，新增版本与健康地址变更回归测试。
- BUG-018：租约续期、所有阶段 fencing token 和对账仍需验证；隔离原型。
- BUG-019：健康检查身份绑定和 SSRF 防护尚未完成；原型不进入产品运行链路，禁止使用其真实云接口。
- BUG-020：完整独立操作语义尚未完成；产品仅提供目录发布、隐藏、解绑与恢复，不伪装成启停云服务。
- 扩充 Manifest、NoSQL Provider 和旧 Data Gateway 的核心集合保护列表，SDK 依赖归属 `packages/providers` 和主站正式声明；真实业务应用绕过网关的权限风险尚未实测。

## 本轮未实现功能

完整自主安装/升级/回滚/卸载、部署任务执行及云日志、统一 CloudBase Auth/跨应用 SSO、正式 SDK/CLI、运行时应用级数据网关、云存储、跨设备 Notes、生产级独立数据模型均未完成。开发者中心当前提供协议模板及接入指南。

## 测试边界

详见 VALIDATION.md 与本目录日志。依赖解析网络阻断，未运行完整构建和 UI。完整构建、真实云端验证、安全门禁需要在 WorkBuddy 已接入环境中执行。本轮未购买资源、未更新现有云服务、未使用用户凭证。

## 追加：真实云端验收结果（2026-12-04）

上述"测试边界"为上传包原始状态。本轮已在 WorkBuddy 已接入的 CloudBase 环境完成完整构建与云端验收，详见 `docs/spikes/v010-cloudbase-acceptance.md`：

- 本地 112/112 测试、16/16 Schema、12/12 产品测试、完整 typecheck、Next.js 生产构建全部 PASS。
- `next-platform-core` 测试服务部署至版本 006，地址 `https://next-platform-core-346288-13-1342185344.sh.run.tcloudbase.com/`，FlowRatio=100。
- 修复两项实际缺陷：容器运行时凭证缺失（专用服务端 API Key 经 `CLOUDBASE_APIKEY` 注入）；事务内 `set` 携带 `_id` 触发 `INVALID_PARAM`（`store.mjs` 去掉 `_id`）。移除临时诊断路由。
- 全部产品功能（登录、接入、Manifest 导入、发行、配置、发布隐藏）、越权阻断（匿名/普通用户/跨域）、重启持久化、核心集合 ADMINONLY + 匿名 401 均 PASS。
- 全程 `managedEnabled=false`，自主部署引擎仍禁用；未触碰生产服务与集合，未购买收费资源。
- 归档截图：`np-core-v006-portal-published.png`、`np-core-v006-admin.png`、`np-core-v006-admin-loggedin.png`（位于工程根目录）。
