# V6.0 Fleet Foundation — 节点接入

这是 V6.0 的第一工程里程碑：可选远程节点登记、独立签名健康报告、资源观察、容量评估。不是集群调度器。不改变 V5.4 单机部署、NPKG3 0.5.x ABI、应用路由、数据库、缓存及 OTA 基线。未接入节点时无需安装任何额外服务。

## 在远程 Linux 主机接入

从受信任的 AILAB 源码版本获取 scripts/node-agent.mjs 和 packages/contracts/node-fleet.mjs，保持目录结构。使用 Node.js 22 非 root 专用账号。无需 Docker socket、SSH 密钥、平台管理员密码或数据库连接；不开放节点入站端口。

    node scripts/node-agent.mjs init /path/to/node-private.pem

仅将输出的 publicKey（Base64 SPKI）填入 AILAB 后台「节点管理」，获得节点 ID。私钥文件权限 0600，不共享、不上传。创建本地 JSON 配置：

    {
      "origin": "https://YOUR-AILAB-ORIGIN",
      "nodeId": "YOUR-REGISTERED-NODE-UUID",
      "diskPath": "/",
      "probes": [{"id":"local-app","url":"http://127.0.0.1:3000/api/health"}]
    }

origin 使用真实且可信的 AILAB HTTPS 地址，不带末尾斜杠；diskPath 指定需要监控的实际部署卷。probes 可为空，最多 12 条，只允许配置中明确的 IPv4 loopback HTTP 路径和非默认显式端口，不跟随跳转，不读取响应体或收集业务数据。节点本地配置不应由不可信应用修改。

    node scripts/node-agent.mjs once /path/to/node.json /path/to/node-private.pem
    node scripts/node-agent.mjs run /path/to/node.json /path/to/node-private.pem

run 是前台循环，报告结束后休眠 30 秒，可由现有 systemd 用户服务管理；未自动安装系统服务。请求 HTTPS 验证保持启用；节点不接收平台指令。时间需由宿主机正常同步。平台维护期间报告暂拒绝，节点下次循环重试。节点 120 秒无报告显示离线，报告只保留最新快照。

## 安全与运行边界

每节点独立 Ed25519 密钥，明确登记，签名域隔离、时间窗、严格单调时间戳及最小报告间隔，事务内再次验证。管理员可停用再删除节点；停用清除最新快照，保留重放水位。密钥轮换使用先停用/删除、重新登记新公钥与节点 ID，不复用旧私钥。节点最多 12 个，报告最多 8 KiB，保持现有 catalog 大小限制。报告只包含 CPU/负载、内存、指定文件系统余量、架构、运行时间、探针标识和状态，不包括真实探针 URL 或业务内容。平台不提供远程执行或通用转发 API。

签名证明报告来自已登记密钥，不证明宿主机没有被入侵。CPU/内存采集是主机视角；容器内采集不作为主机容量依据。容量建议保留 512 MiB 可用内存和 5 GiB 磁盘，仅 AMD64 可进入现有运行时候选，启发式 CPU 负载判断不能代替 cgroup、配额或调度锁。没有跨节点应用写入、租约、HA、流量切换、数据库复制或共享缓存，也不会自动迁移现有应用。需独立生产验收才能开启后续实际远程部署。

## 后续实际多节点运行验收门禁

1. 节点运行时准入：独立受限执行器、节点 ID/安装策略与签名包绑定，禁止任意 shell 或 Docker API 转发。
2. 调度：事务性资源预留、租约与 fencing token；同一有状态应用保持单写者。网络分区或执行结果不明确时禁止在另一节点盲目重建。
3. 网关：仅转发至经运维批准的节点网络地址，验证端到端 TLS、健康、应用路径和 PWA 范围，保持可回滚路由切换。
4. 数据：先验收无状态单实例跨节点迁移；有状态节点迁移必须验证备份/恢复与旧实例隔离。数据库复制、共享缓存和 HA 独立验收，不以健康报告替代。
5. 至少两台隔离 Linux 主机实测安装、升级、失败恢复、网络分区及重新接入。未达上述条件不宣布完整 V6.0。
