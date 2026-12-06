# CCVV AILAB V0.4.0-alpha

NPKG V2: signed static or stateless native production payload; common runtime image prepared once by operator. External build with fixed /apps/<slug> path. Use DevKit 0.3 candidate and approved signing key; upload through 应用安装中心 after platform acceptance. No automatic database or upgrade/rollback in this version. V1 Manifest ZIP still supports manual registration. Never embed private keys, credentials, arbitrary host scripts or image tar. License evidence and true server validation mandatory.

# CCVV AILAB（Next Platform 开发代号） Self-Hosted Lite · 开发和接入

Next.js 独立构建、端口 3000、非 root，平台模式在构建时指定 APP_BASE_PATH=/apps/<slug>，URL 保留前缀。Manifest 1.0 支持 Docker / PostgreSQL 新声明，旧 CloudBase 声明仍可登记。使用 DevKit 0.2 校验和生成 .npkg。包是声明，不能包含执行脚本；占位镜像不可安装。经运维批准的真实不可变 digest 才允许无状态 managed 安装。需要数据库/存储/认证/配置的应用暂由运维独立部署并注册入口；数据库账号独立，绝不能使用平台数据库凭证。健康接口返回 status/appId/version/basePath。第三方应用使用独立 origin，不共享主站源。


公开发行前请完成 NPAS 开源合规门禁：锁定依赖、许可证扫描、版权声明、容器 SBOM 与人工审核。参见 /legal/THIRD_PARTY_LICENSES.md。
