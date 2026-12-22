# OpenInfinite UI 基线

# OpenInfinite 控制台品牌视觉规范（历史 Blue Orbit 参考）
对外正式品牌：**OpenInfinite**（CCVV 出品）；`Next Platform` 与仓库名 `ccvv-ailab` 为内部/历史工程兼容代号。门户首页采用 `OpenInfinite` 极简工程视觉体系（`homepage.css`），管理控制台沿用下方蓝白语义色板（`brand.css`）。

| Token | Value |
|---|---|
| Brand | #1677FF |
| Action (accessible white text) | #1263D8 |
| Auxiliary | #4DA3FF |
| Canvas | #F0F6FF |
| Surface | #FFFFFF |
| Text | #1F2D3D |
| Navy | #102A56 |
| Border | #E1E8F2 |
| Muted | #52657D |

品牌蓝用于装饰和字标；主要小号白字按钮采用更深的操作蓝；绿色仅用于真实成功状态。白色固定导航、浅蓝选中状态、克制阴影、9–15px 圆角。使用 shadcn/ui 源码组件及原有控制台样式，不增运行依赖。首页、登录、工作台、应用安装中心、所有已有管理页和 favicon 共享色彩。业务应用可独立品牌。所有统计来自真实接口或明确标识的预览示例。保持 API、认证、数据库、路由、容器、NPKG 及共享契约不变。不得将尚未实现的功能画成已上线按钮。

Core 品牌资产：`apps/platform-web/public/brand/`；运行图标 `public/mark.svg`；品牌 CSS `app/brand.css`。不依赖外部字体。应用脚手架默认参考此色彩，但不强制重写独立应用品牌。正式商标近似检索仍待完成。

保留此前 shadcn/ui Card、Button、Input 及 Tailwind 4 组件体系；PC、平板、移动端响应式。业务表单与管理功能必须保留 loading/error/empty 等原有状态。

## Layout
- 官网最大宽度 1320px，桌面边距 48px、移动端 16px。首屏、真实应用目录、开发流程与 Self-Hosted Lite 说明保留。
- 控制台白色侧栏固定、允许滚动，小屏使用现有菜单；主要操作蓝、语义成功绿、错误红。
- 继续使用 `app/ui.generated.css`；正式构建通过 `scripts/build-ui.mjs` 重新生成。
- 预览为实际 JSX/CSS 加轻量 Preact 模拟适配，不等同完整 Next.js 运行或生产数据。
