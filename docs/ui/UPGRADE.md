# V5 target Blue Orbit UI upgrade
此轮仅为 V5 集成候选版 UI 与品牌升级，内部版本 0.4.0-alpha 保持兼容。现有数据库、容器标识、域名、路由、认证、环境变量、Installer Worker 与 NPKG 协议保持不变。先备份 DB 与配置，保存旧 Core digest。外部冻结依赖、完整构建与许可检查通过后，只更新 CORE_IMAGE 并重建 core；不重新初始化数据库、不默认启用 Worker 或实验性数据库能力。失败恢复旧 digest。
