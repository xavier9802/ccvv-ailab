import { randomUUID } from 'node:crypto';
import ProbeForm from '../probe-form';
export const dynamic = 'force-dynamic';
export default function Page() {
  return <main><header><img src="/mark.svg" width="34" height="34" alt="OpenInfinite"/><span>OpenInfinite</span><small>ENGINEERING / DEV-000</small></header><section className="hero"><div className="eyebrow">HISTORICAL · TECHNICAL SPIKE</div><h1>云端运行验证</h1><p>用于验证 Next.js SSR、静态资源、Server Actions 和健康检查。不提供正式业务、账号或部署管理能力。</p><span className="tag">技术验证版本 · 云端验收待执行</span></section><section className="grid"><article><div className="eyebrow">01 / SSR</div><h2>服务端渲染</h2><p>服务端时间（UTC）</p><code id="server-time">{new Date().toISOString()}</code><p>请求标识</p><code id="request-id">{randomUUID()}</code><a href="/probe" >重新加载页面</a></article><article><div className="eyebrow">02 / HEALTH</div><h2>运行健康</h2><p>探针只判断进程响应，不代表数据库、认证或云资源就绪。</p><a href="/api/health">打开健康接口 →</a></article><article className="wide"><div className="eyebrow">03 / SERVER ACTION</div><h2>服务端交互</h2><ProbeForm/></article></section><footer>DEV-000 · 无业务数据 · 不执行云资源变更</footer></main>;
}
