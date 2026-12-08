# AILAB Identity & Services SDK · V5.3

统一账号、应用授权及服务端身份查询。沿用现有平台账号及 PostgreSQL catalog，不新增身份服务器。此为 AILAB 专用授权码协议（借鉴 OAuth 2.0 + PKCE），不是经过认证的 OIDC/OAuth 通用提供方。不提供 SAML、社交登录或跨应用业务数据授权。

## 管理员设置

发布应用，在「统一身份认证」创建客户端；回调自动绑定到已登记应用的 /api/ailab/callback。为各平台用户明确授权 member 或 manager，应用角色与平台 admin 权限无关。客户端密钥仅创建/轮换时返回，平台保存摘要。通过现有 NPKG3 秘密配置注入应用服务端（例如 APP_AILAB_CLIENT_SECRET），不得设置 NEXT_PUBLIC 变量。回调地址变化需重新登记，停用/隐藏应用时授权接口拒绝访问。

可信单域名路径应用共享浏览器 origin，无法隔离恶意应用脚本或同源请求；仅适用于完全可信自有应用。第三方不可信应用必须单独 HTTPS origin，且其发布及业务权限另行审核。此版本不改变现有平台管理 cookie 路径，也不宣称单域名应用具备浏览器级隔离。

## 服务端接入

复制 identity-sdk.mjs 到 server-only 代码，配置 identityClient({origin,clientId,clientSecret,redirectUri})。origin 使用平台真实 HTTPS origin，不接受浏览器传入的地址；密钥仅从安全配置读取。

1. 登录入口调用 client.begin()，将 state、verifier 和 expiresAt 保存于应用自己的短期服务端会话，浏览器仅持有随机会话标识。重定向到返回的 url。
2. 平台显示账号确认页面；用户登录或复用现有平台会话，再点击继续。平台校验应用及账号授权，签发 60 秒单次授权码，绑定客户端、回调和 PKCE。
3. 应用固定回调读取 code/state，原子领取并删除之前保存的 pending，调用 client.exchange({code,state,pending})；必须校验 state，不能跨浏览器复用。应用服务端保存 accessToken，避免在 URL、客户端 JS、浏览器日志中泄露。
4. 返回 profile 为 {sub,name,appId,role}，短期凭证最长 5 分钟且不超过平台会话有效期。受保护请求调用 client.profile(token)，失败则拒绝并重新登录。不得将旧 profile 永久缓存为授权。应用角色由平台独立授予，不替代应用业务细粒度权限。
5. 应用退出调用 client.revoke(token)，并删除本地会话。平台退出会撤销该平台会话及其派生的现有身份凭证，其他设备的独立会话不受影响。应用自身会话的注销需要应用调用 revoke 并清理；不是所有第三方应用的全局登出。降级到 V5.2 时旧版本不会识别新的撤销记录，需在回滚后轮换平台会话密钥以使旧会话失效。授权撤销、密钥轮换、账号删除、应用下线均使相关调用失效。

所有 token/profile/revoke 调用均为服务端 HTTPS POST，不开放 CORS，不接收浏览器 Cookie/Origin。应用自己负责本地 session cookie、CSRF、业务权限、日志脱敏与回调 URL 清理（303 到不含 code 的页面）。公共 API 当前仅提供身份查询与撤销；原 runtime SDK 提供运行身份、健康检查、数据库及存储目录，数据库依旧每应用隔离。没有任意跨应用数据库访问或消息总线。

## 轻量化和边界

客户端 30、授权 300、待兑换码 100、短期凭证 200、未过期平台会话撤销记录 512；过期记录按需清理，使用现有 catalog 大小门禁。没有第三方 SDK 依赖。部署中心独立账号不参与 SSO。


## 可直接使用的单实例 Next.js 会话适配器

SDK 提供 identitySession，可在一个动态 Route Handler 中完成登录、回调、当前身份和退出，无须应用自己编写 PKCE 或保存 token 的逻辑。示例：app/api/ailab/[action]/route.ts（将 SDK 文件路径改为项目实际路径）。

    import {identityClient,identitySession} from '@/lib/identity-sdk.mjs'
    export const runtime = 'nodejs'
    export const dynamic = 'force-dynamic'
    const client = identityClient({
      origin: process.env.APP_AILAB_ORIGIN!,
      clientId: process.env.APP_AILAB_CLIENT_ID!,
      clientSecret: process.env.APP_AILAB_CLIENT_SECRET!,
      redirectUri: process.env.APP_AILAB_CALLBACK!,
    })
    const service = identitySession({
      client, appOrigin: process.env.APP_PUBLIC_ORIGIN!,
      basePath: process.env.AILAB_BASE_PATH || '',
    })
    async function route(req:Request,{params}:{params:Promise<{action:string}>}){
      return service.handle(req,(await params).action)
    }
    export const GET = route
    export const POST = route

应用登录按钮使用同源 POST 表单提交到应用 basePath + /api/ailab/login；当前身份 GET /api/ailab/profile；退出 POST /api/ailab/logout。回调固定 GET /api/ailab/callback。适配器使用 HttpOnly、Secure、SameSite=Lax、路径限定的随机 Cookie，只在内存保存 PKCE 和 token；会话最多 128 个，进程重启即失效。受保护服务端业务请求应使用 service.current(req) 并结合业务权限。不要在不同 Next route bundle 中依赖该 Map 共享；多进程应用改用前述低层 SDK 和自有服务端会话存储。应用页面自身仍应处理 CSRF。
