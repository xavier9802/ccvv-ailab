# CCVV AILAB V0.4.0-alpha.2

NPKG V2: signed static or stateless native production payload; common runtime image prepared once by operator. External build with fixed /apps/<slug> path. Use DevKit 0.3 candidate and approved signing key; upload through 应用安装中心 after platform acceptance. No automatic database or upgrade/rollback in this version. V1 Manifest ZIP still supports manual registration. Never embed private keys, credentials, arbitrary host scripts or image tar. License evidence and true server validation mandatory.

# CCVV AILAB（Next Platform 开发代号） Self-Hosted Lite · 开发和接入

Next.js 独立构建、端口 3000、非 root，平台模式在构建时指定 APP_BASE_PATH=/apps/<slug>，URL 保留前缀。Manifest 1.0 支持 Docker / PostgreSQL 新声明，旧 CloudBase 声明仍可登记。使用 DevKit 0.2 校验和生成 .npkg。包是声明，不能包含执行脚本；占位镜像不可安装。经运维批准的真实不可变 digest 才允许无状态 managed 安装。需要数据库/存储/认证/配置的应用暂由运维独立部署并注册入口；数据库账号独立，绝不能使用平台数据库凭证。健康接口返回 status/appId/version/basePath。第三方应用使用独立 origin，不共享主站源。


公开发行前请完成 NPAS 开源合规门禁：锁定依赖、许可证扫描、版权声明、容器 SBOM 与人工审核。参见 /legal/THIRD_PARTY_LICENSES.md。

## 应用级管理入口
Manifest 1.0 的 `entrypoints.admin` 为可选字段，值为应用自身的绝对路径（例如 `/admin`）。应用列表仅在声明该字段时显示「管理应用」。已确认的网关分发和正在运行的 managed 应用优先通过 `/apps/<slug>/admin` 访问；普通 registered 应用回退到自身 HTTPS Origin。应用必须自行完成后台鉴权，当前版本不提供跨应用 SSO。

## 应用永久删除
管理员可在应用管理列表执行永久删除。平台会先检查发布状态、路由保留、安装/运行资源及未完成任务；必须先撤销门户发布、释放人工配置的网关路由，并完成 managed/installer 卸载。确认删除后，平台事务清理应用登记、发行与配置元数据、应用关联任务历史；共享 OCI 镜像保留，外部业务数据库、业务文件和远端服务不删除。操作审计保留最小删除事件。
