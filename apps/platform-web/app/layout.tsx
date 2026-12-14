import type { Metadata } from 'next';
import './style.css';
import './ui.generated.css';
import './homepage.css';
import './brand.css';
export const metadata: Metadata={title:'OpenInfinite — AI Native Application Platform',description:'CCVV OpenInfinite：为 AI Coding 构建的自托管应用基础设施，基于 Next.js 与 Plugin ZIP 2.0 统一管理、部署与分发独立应用',icons:{icon:'/brand/app-icon.svg'}};
export default function Layout({children}:Readonly<{children:React.ReactNode}>){return <html lang="zh-CN"><body>{children}</body></html>}
