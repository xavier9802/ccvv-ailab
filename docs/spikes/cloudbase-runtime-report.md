# DEV-000.1 · 云端运行验收报告

日期：2026-12-04 | 结论：**CB-01 / CB-02 核心项 PASS — 已对真实云托管服务 `next-platform-poc` 完成 HTTP、SSR、静态资源、Server Action、健康、冷启动恢复与日志验收。**

测试目标：`https://next-platform-poc-346288-13-1342185344.sh.run.tcloudbase.com`（真实云托管默认域名）。所有请求使用无敏感信息的测试数据。

## 1. CB-01：Next.js 运行能力（全部真实执行）

| 子项 | 状态 | 真实证据 |
|---|---|---|
| 首页可访问 | PASS | 首次 HTTP 200（0.528s，冷启动），后续 200（0.17s） |
| 静态 CSS/SVG 加载 | PASS | `/mark.svg` 200；CSS `0_b7xuj24by1a.css` 200；5 个 CSS/JS chunk 全部 200 |
| SSR 页面渲染 | PASS | 页面含「云端运行验证」「服务端时间」「请求标识」及 UTC 时间 `2026-12-04T02:58:45.703Z` |
| 多次请求不同动态标识 | PASS | rid1 `7c64fe6e-...-8aba-2ebef8ea6b61`，rid2 `e5c34c5b-...-8c46aba69118`；恢复后 `3fc35a25-...-827118ef9d2b` |
| Server Actions 提交并回显 | PASS | 真实 POST 提交 `probe=CloudBase真实云端测试` → 响应含「服务端已收到：CloudBase真实云端测试」，`ok:true` |
| `/api/health` 200 + 正确 JSON | PASS | `{"status":"ok","service":"next-platform-poc","stage":"DEV-000","scope":"liveness"}`；`Cache-Control: no-store`；`x-cloudbase-request-id: 702d46b5-...` |
| 服务重启/恢复 | PASS | Min=0 场景等待 90s 后再次请求 HTTP 200（0.17s），health 与 SSR 均正常，实例自动拉起 |
| 构建/运行日志可查 | PASS | `getDeployLog` 返回完整构建日志（buildId 2616219231）；`getProcessLog` 返回部署步骤日志（runId multi_tenant_1xZJNybStP0u1r） |

### 官方自动化脚本
`PROBE_BASE_URL=https://next-platform-poc-346288-13-1342185344.sh.run.tcloudbase.com/ node tests/cloudbase/http-smoke.mjs`
→ `{"status":"HTTP_CHECKS_PASSED","checks":["health","static asset","SSR dynamic request id"]}`。脚本本身未修改。

### Server Action 提交细节
使用 React 19 的 `$ACTION_REF_1` / `$ACTION_1:0` / `$ACTION_1:1` / `$ACTION_KEY` 隐藏字段，multipart POST 到首页，`Accept: text/x-component`，HTTP 200，响应含服务端回显文本。

## 2. CB-02：运行环境验证

| 子项 | 状态 | 真实证据 |
|---|---|---|
| 运行中状态 | PASS | queryCloudRun detail：Status=normal，版本 001 FlowRatio=100，HasTraffic=true |
| 实例数量与扩缩容 | PASS | Min=0 / Max=1，CPU 与内存阈值均 60%，OperationMode=alwaysScale（实测配置） |
| 服务重启及恢复 | PASS | 见 CB-01（冷启动 0.53s，缩容后 90s 再请求 0.17s 恢复） |
| 冷启动表现 | PASS | 首次请求 0.528s（首字节 0.525s）；缩容后恢复 0.17s。无极度冷启动延迟 |
| 网络访问方式 | PASS | 2 个默认域名均 HTTP 200；网关侧 `x-cloudbase-upstream-type: Tencent-CloudBaseRun`；浏览器访问测试域名会显示腾讯云合规确认页（点「确定访问」后正常），curl/API 直达 |
| HTTP 请求限制 | 部分 | 环境 QPS 配额 500；官方限制：请求超时 60s、包体 20 MB（文档核实）；单服务实际限流未压测 |
| 容器文件系统持久性 | 部分 | 架构为无状态（standalone + 外部日志），EnvParams 为空；未做写入持久性实测（PoC 不依赖本地存储） |

## 3. 截图

- 云端默认域名浏览器截图：`next-platform-poc-cloud.png`（显示腾讯云测试域名合规确认页——真实浏览器行为）。
- 应用页面渲染截图：`next-platform-poc-cloud-app.png`（用云端真实 HTML+静态资源本地渲染，显示 SSR 时间、request-id、Server Action 表单；因 file:// 协议 CSS 未应用，仅作 DOM/SSR 内容证据，CSS 加载另由 HTTP 200 证明）。

## 4. 安全观察（真实）

- 服务 `EnvParams={}`：未注入任何云管理凭证，符合「普通业务应用不持有云资源管理凭证」原则。
- 测试数据均为无意义探针文本（"CloudBase真实云端测试"），无个人信息或业务数据。
- 本 PoC 未配置自定义域名，未绑定 `xavier-lab-v3` 的 `ccvv666.cn`。

## 5. DEV-000.2 版本 002 复验（V0.0.3-alpha）

- 在线版本：`next-platform-poc-002`，FlowRatio=100，Status=normal，HasTraffic=true；`queryCloudRun getManageTask` TaskId=2832888、Status=finished。
- `/api/health` 实测 HTTP 200，`x-cloudbase-request-id: 0c8fdfcb-ef66-4982-ab5a-cb823b0a4596`，`cache-control: no-store`。
- 首页 SSR 实测返回完整 HTML，服务端 request-id `b9ff3282-08c0-4546-936b-d51655dfc4b0`，包含「服务端交互」「运行健康」等区块，正文含中文内容。
- 官方脚本复验：`PROBE_BASE_URL=https://next-platform-poc-346288-13-1342185344.sh.run.tcloudbase.com node tests/cloudbase/http-smoke.mjs` → `HTTP_CHECKS_PASSED`（health / static asset / SSR dynamic request id）。
- 配置复核：EnvParams=`{}`、Min=0/Max=1、PUBLIC、无 VpcConf、无自定义域名；未触碰 `xavier-lab-v3`。

## 6. 结论

CB-01 全部 8 项 PASS，CB-02 核心 5 项 PASS、2 项部分（请求极限压测、文件系统持久性未做，超出本 PoC 范围）。DEV-000.2 V0.0.3-alpha 重新部署的版本 002 已完成真实健康、SSR 与官方冒烟复验。所有证据来自真实云托管服务，非 Mock、非本地等价。
