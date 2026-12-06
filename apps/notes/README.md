# Notes 1.3.0 · Self-Hosted Lite 样板

浏览器本地笔记，无服务端数据库与账号同步；仅用于验证路径分发、健康及生命周期。`Dockerfile.notes` 在外部 CI 构建 `APP_BASE_PATH=/apps/notes`。健康响应 appId=com.xavier.notes, version=1.3.0, basePath=/apps/notes。真实 digest 由 `scripts/release-selfhost.mjs` 填入发布 manifest；源码 .npkg 是不可安装占位包。验证首页/about/health/mark.svg/静态 chunks、实际浏览器笔记和启停卸载。不要记录敏感数据。
