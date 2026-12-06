# DEV-000 云环境操作手册（未执行）

1. 取得用户批准的独立 CloudBase PG 测试环境、测试预算、CAM 权限、地域与配额；记录脱敏信息。配置只读 TCCLI profile，执行仓库的 discover 探针。只读查询不创建资源。
2. 本地生成 lockfile，审核版本、构建和镜像安全，执行 Next.js 浏览器检查及 HTTP smoke。仓库根 Dockerfile 是候选构建配置，需要实际构建通过。
3. 经单独批准后，在目标环境的 CloudBase 云托管控制台通过官方支持的方式创建测试服务 `next-platform-poc`，端口 3000；先确定最小可用规格、实例范围和访问策略，不自动填写未经验证的资源规格。使用测试镜像，不开放正式业务访问。官方 CLI 也提供 `tcb cloudrun deploy`，但须先核对版本帮助、目标环境与账单。本仓库不自动执行该命令。
4. 测试域名、静态资源、SSR、Server Action、健康检查及重启。禁止用默认域名绕过访问授权。若临时需要公网探针，先审批入口并验证后关闭。
5. CB-02/03：从产品 876 的 API 概览核对服务创建及部署接口。部分链接跳转到 1243 独立云托管（例如 DescribeCloudRunServers），不能直接视为同一服务。以目标环境 API Explorer、实际 SDK 参数、授权及请求 ID 为准；未确认前不实现云端写接口。验证镜像 digest 支持和异常对账。
6. CB-04/05/06/07/08：分别验证角色和 Schema、两应用 SSO、对象隔离、运行时凭证、所有入口及后台任务的停用。任何越权均阻断正式托管。
7. CB-09/10/11/12：故障恢复、真实升级/备份恢复、对象存储直传、账单与冷启动证据。保留 RequestId 和脱敏日志；不在仓库记录密钥、连接串、私人 URL 或真实业务数据。
8. 按管理员批准的测试资源清单清理计算服务，核对测试数据及账单。报告 12 项逐项证据；只有通过门禁才进入 M1。

官方参考：
- https://docs.cloudbase.net/recipes/deploy-nextjs-to-cloudbase-run
- https://cloud.tencent.com/document/product/876/126824
- https://cloud.tencent.com/document/api/876/34820
- https://cloud.tencent.com/document/api/1243/75710 （独立云托管，非已确认可用接口）
- https://cloud.tencent.com/document/product/440/129328
