import type { Metadata } from 'next';
import './style.css';
import './ui.generated.css';
import './homepage.css';
import './brand.css';
export const metadata: Metadata={title:'CCVV AILAB · 企业级 AI 应用平台',description:'面向创作者与开发者的独立应用实验室，统一管理、部署与分发 Next.js 应用',icons:{icon:'/brand/app-icon.svg'}};
export default function Layout({children}:Readonly<{children:React.ReactNode}>){return <html lang="zh-CN"><body>{children}</body></html>}
