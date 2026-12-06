import Link from 'next/link';
export default function About(){return <main><h1>Notes · 应用信息</h1><p>版本 1.2.0 · 独立运行与子路径验证</p><p>数据仅保存在当前浏览器。</p><a href={`${process.env.NEXT_PUBLIC_APP_BASE_PATH||''}/mark.svg`}>静态资源检查</a> · <Link href="/">返回笔记</Link></main>}
