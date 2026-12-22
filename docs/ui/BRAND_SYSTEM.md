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
