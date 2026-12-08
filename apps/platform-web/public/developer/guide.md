# CCVV AILAB · Native Runtime 3.0 (V0.5.1)

面向可信自有应用的 Next.js 单实例自托管。保留 NPKG3 ABI（platform: "0.5.x"）、NPKG2 阅读兼容、共享 Node.js 22 不可变运行时、非 root 只读容器、应用级 PWA 和签名准入。应用安装中心不是任意源码执行器；GitHub/构建机负责编译、依赖锁定及签名。第三方不可信应用必须采用独立浏览器 origin。

## 1. 选择 Next.js 缓存模式

传统 ISR/数据缓存：从开发者中心下载 native-cache-handler.cjs，复制到项目内，配置：

```js
import { fileURLToPath } from 'node:url';
export default {
  output: 'standalone',
  basePath: '/apps/your-slug',
  cacheHandler: fileURLToPath(new URL('./native-cache-handler.cjs', import.meta.url)),
  cacheMaxMemorySize: 0,
};
```

该适配器采用单进程、按签名包摘要隔离的本地缓存，限制单条 8 MiB、命名空间 24 MiB 数据和 256 条、512 个失效标签。支持 time-based ISR、revalidatePath、revalidateTag 的立即失效；不声称支持多实例一致性或所有 stale-while-revalidate 自定义语义。默认写入容器允许写入的 .next/cache；配置 storage.cache:true 时写入受配额限制的挂载缓存。没有持久化挂载时，缓存可随容器替换而丢失；缓存不属于业务备份。

Cache Components / PPR：使用 Next.js 16 的 cacheComponents:true，沿用上述 cacheHandler 处理传统服务缓存，但将 cacheMaxMemorySize 改为 8 * 1024 * 1024，保留 Next.js 自带的 use cache 内存处理器。使用 use cache、cacheLife、cacheTag 和 Suspense/connection() 实现静态壳与动态内容。不要把旧版动态路由 segment revalidate/dynamic 选项与 Cache Components 混用；Cache Components 不支持 Edge runtime。cacheHandler 与 cacheHandlers 是两种不同接口。当前不提供 Redis、分布式 Cache Components 持久化或 Edge 全球调度。

## 2. 构建与安装

- 锁定依赖，使用 Linux AMD64 / Node.js 22 的外部构建环境，配置 output:'standalone'、basePath:'/apps/<slug>'；Monorepo 必须配置正确的 outputFileTracingRoot。
- 提供 /api/health 返回 status:'ok', appId, version, basePath；数据库应用额外提供 /api/ready。PWA 需要同应用路径下的 manifest.webmanifest、sw.js、192/512 图标，scope/start_url/id 不得越界。
- 在源仓库执行 scripts/build-native.mjs PROJECT MANIFEST NEW_STAGE REVIEWED_SBOM NEW_MANIFEST [--build]。使用 scripts/npkg2.mjs pack3 STAGE MANIFEST KEY_ID PRIVATE OUT，签名私钥只留在受控构建环境。许可清单必须审核，示例 SBOM 不可用于发行。
- 使用经批准的共享运行时 digest，上传 NPKG3 至应用安装中心，经发行者、签名、容量、健康、路由检查后安装。不上传宿主机脚本、任意镜像、真实密钥或业务数据。

## 3. 有状态能力与安全边界

独立 PostgreSQL、配置注入、持久化目录、签名受限增量迁移及备份/回滚均需启用经过审核的 Native V5 宿主机策略。下载 native-sdk.mjs 并在 server-only 模块使用；不得暴露 DATABASE_URL 或秘密变量。旧版 Manifest 1.0 仍可用于注册外部应用。跨应用 SSO、任意 ORM 迁移、任意 Git 源码自动安装、多实例调度不属于本版本能力。应用自身负责业务鉴权。

工程验收记录及代码位于 https://github.com/xavier9802/ccvv-ailab 。生产安装前应使用真实宿主机 readiness 检查；隔离 CI 不是生产验收。

## 4. Native Builder 3.0

使用开发者中心的《通用打包操作说明》进行 npm/pnpm 单项目或工作区诊断、锁定构建及经过审核的 NPKG3 签名。生产主机不拉取或执行任意 Git 仓库源码。

## 5. 统一身份认证（V5.3）

应用身份服务为可选接入，使用精确回调、一次性授权码、PKCE、机密客户端密钥和应用级角色。参见开发者中心《身份接入规范》。

## 6. 应用独立发行（V5.4）

开发者中心《应用发行规范》说明如何使用已签名 NPKG 和经审核的安装策略生成 GitHub Release 元数据。管理员审核后通过应用市场在线安装或更新。应用市场不自动授予发行者信任。

## 7. V6.0 Fleet Foundation（开发里程碑）

《节点接入规范》描述可选节点观测及容量评估；不改变 V5.4 本地应用安装机制。
