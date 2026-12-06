# DEV-000.1 · 本地工程检查与构建修复报告

日期：2026-12-04 | 结论：**全部本地验收命令 PASS；生成正式 pnpm-lock.yaml；依赖无已知漏洞。**

## 1. 环境与版本核实

| 项 | 工程声明 | 本机实际 | 核实结果 |
|---|---|---|---|
| Node.js | `>=22.16.0 <23`（.nvmrc 22.16.0） | v22.23.1 | PASS（在范围内） |
| pnpm | 10.11.0（packageManager） | 10.11.0（corepack 激活） | PASS |
| Python jsonschema | 4.26.0 | 4.26.0 | PASS |
| Next.js | 16.5.0 | 16.5.0（npm 官方源核实存在） | PASS |
| React / React DOM | 19.3.1 | 19.3.1（核实存在） | PASS |
| TypeScript | 5.9.3 | 5.9.3（核实存在） | PASS |
| @types/node | 22.15.30 | 22.15.30（核实存在） | PASS |
| @types/react / react-dom | 19.2.2 | 19.2.2（核实存在） | PASS |

所有直接依赖版本均通过 `npm view <pkg> version --registry=https://registry.npmmirror.com` 核实真实存在，无需降级或替换。

## 2. 工程检查项

| 检查项 | 结果 | 说明 |
|---|---|---|
| pnpm Workspace | PASS | `pnpm-workspace.yaml` 含 apps/*, packages/*, services/*，识别 2 个 workspace 项目 |
| Manifest JSON Schema | PASS | Draft 2020-12 自检 + 12 项校验全部通过 |
| Next.js standalone 配置 | PASS | `output: 'standalone'`, `outputFileTracingRoot` 指向工程根 |
| Dockerfile 多阶段构建 | PASS | builder + runner，非 root 用户运行，EXPOSE 3000 |
| 静态资源复制路径 | PASS | standalone + `.next/static` + `public` 三层复制到 runner，路径与 monorepo 结构一致 |
| 服务监听地址与端口 | PASS | `HOSTNAME=0.0.0.0 PORT=3000`，dev/start 脚本均绑定 0.0.0.0:3000 |
| Server Actions | PASS | `echoProbe` server action + `useActionState` 客户端表单，构建产物包含 action |
| 健康检查接口 | PASS | `/api/health` → `{status, service, stage, scope}`，`force-dynamic`，`Cache-Control: no-store`，不含敏感信息 |
| TS 配置 | PASS | strict 模式，moduleResolution=bundler，jsx=react-jsx，Next 插件 |
| CloudBase 部署兼容性 | 部分 | standalone + 0.0.0.0:3000 符合云托管容器要求；但当前环境为 NoSQL 模式，PoC 无需 DB 故不受影响 |

## 3. 修复记录

| 问题 | 处理 |
|---|---|
| 本机 `~/.local/bin/pnpm` 是失效 stub（DeepSeek Harness Desktop 生成，指向不存在的 pnpm.cjs） | 未改动用户个人文件；通过 `corepack enable --install-directory /tmp/next-platform-bin` 创建受控 shim 完成构建，Dockerfile 内用官方 corepack 不受影响 |
| 首次 `pnpm install --frozen-lockfile` 报 `ERR_PNPM_EIO`（残留半状态 node_modules） | 清理 `node_modules` 后用独立 store 目录重试成功；确认是本地残留状态，非工程配置问题。最终标准流程可干净复现 |
| npmmirror 不支持 audit 端点 | 改用官方源 `pnpm audit --registry=https://registry.npmjs.org` 完成查询 |
| standalone 本地启动路径 | 源码无问题；需在 `.next/standalone` 目录下执行 `node apps/platform-web/server.js`（与 Dockerfile `WORKDIR /app` + CMD 一致） |

**未修改任何应用源码、依赖版本或架构配置**——现有工程本身可正常构建，仅需生成 lockfile。

## 4. 生成物

- `pnpm-lock.yaml`：lockfileVersion 9.0，由 pnpm 10.11.0 生成，解析 72 个包（含 peer 依赖），importers 覆盖根与 apps/platform-web。

## 5. 验收命令与结果（实际执行）

| # | 命令 | 结果 |
|---|---|---|
| 1 | `pnpm install --lockfile-only` | PASS（生成 lockfile） |
| 2 | `pnpm install --frozen-lockfile` | PASS（29 包安装，可重复执行） |
| 3 | `pnpm typecheck` | PASS（tsc --noEmit 无错误） |
| 4 | `pnpm build` | PASS（Next.js 16.5.0 Turbopack，编译 1.2s，TypeScript 检查 0.8s） |
| 5 | `node --test tests/unit/*.test.mjs` | PASS 19/19 |
| 6 | `python3 tests/unit/test_schema.py` | PASS 12/12 |
| 7 | `node scripts/demo-local.mjs` | PASS（5 次生命周期操作，数据集 ID 一致） |
| 8 | `pnpm audit --registry=https://registry.npmjs.org` | PASS（No known vulnerabilities found） |
| 9 | 本地 standalone 服务 + `PROBE_BASE_URL=http://127.0.0.1:3000/ node tests/cloudbase/http-smoke.mjs` | PASS（health / 静态资源 / SSR 动态请求 ID 三项） |
| 10 | 静态 CSS/JS 资源 HTTP 状态 | PASS（3/3 返回 200） |

## 6. 本地 HTTP 验证证据

```
GET /api/health → 200 {"status":"ok","service":"next-platform-poc","stage":"DEV-000","scope":"liveness"}
GET /mark.svg → 200 <svg...
GET / 两次 → request-id 不同（SSR 动态）
GET /_next/static/chunks/0_b7xuj24by1a.css → 200
GET /_next/static/chunks/3luva2lwm36cj.js → 200
GET /_next/static/chunks/0l3d5hphetyo8.js → 200
页面包含 <form action=...>（Server Action 已注入）
```

注：本地 HTTP smoke 只证明 Next.js 应用在 standalone 模式下可运行，**不代表云端验收通过**。Server Action 实际提交回显、重启持久性、云端上下文需在云托管环境实测（见 cloudbase-runtime-report，当前 BLOCKED）。

## 7. 结论

阶段二全部通过，工程具备部署到 CloudBase 云托管的构建基线。无任何源码级修复需求。
