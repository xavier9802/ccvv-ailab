# 第三方版权与许可证

本文件为源码归属与审核入口，不是完整依赖许可扫描结果。

| 来源 | 许可 | 依据 / 范围 |
|---|---|---|
| nextjs/saas-starter | MIT | [固定上游提交](https://github.com/nextjs/saas-starter/tree/6e33e58b1e553a41fe22e6b941a7229a002de361)，参考 UI/工具及 Starter 样板；原文 licenses/Vercel-SaaS-Starter-MIT.txt |
| shadcn/ui | MIT | [上游许可](https://github.com/shadcn-ui/ui/blob/main/LICENSE.md)，UI 组件模式及派生源码；原文 licenses/shadcn-ui-MIT.txt |
| npm 直接与传递依赖 | 待逐版本核验 | 安装锁定依赖后运行 license:check；锁文件 inventory 不等于许可证明 |
| Docker/OS 镜像 | 待扫描 | 按实际镜像 digest 生成 SBOM，检查 OS 组件、NOTICE 和源码提供义务 |
| OpenInfinite 品牌及原创代码 | 权属及公开许可待确认 | LICENSE、TRADEMARK.md；不影响原上游许可 |

其他第三方素材、模型或商业 SDK 应另行记录原始授权。不得把引用品牌、开源许可或 AI 生成内容视为商标许可。

### V0.8.5 构建兼容修复

Linux 自托管镜像采用 Debian bookworm（glibc）；锁文件为 Sharp / libvips 的 Linux 可选二进制记录明确的 `libc` 条件，防止 glibc 构建误装 musl 变体。保留全部原有版本和完整性摘要，不删除许可证门禁；musl 平台依赖仍可由匹配平台解析，若实际安装则需按其真实许可状态独立审查。依据：[上游平台构建说明](https://github.com/lovell/sharp-libvips)；[pnpm 锁文件平台条件](https://pnpm.io/lockfile-format)。此修复不授予公开再分发许可。
