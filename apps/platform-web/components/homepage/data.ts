import type {
  AppCategory,
  DeveloperResource,
  DeveloperStep,
  PublicApp,
  TerminalLine,
  TopologyNodeId,
  TopologyNodeSpec,
} from './types';

export const APP_CATEGORIES: readonly AppCategory[] = [
  '全部',
  '办公效率',
  '知识管理',
  '内容运营',
  '开发工具',
  '其他',
] as const;

export const CATEGORY_DEFAULT_ICON: Readonly<Record<string, string>> = {
  办公效率: 'compass',
  知识管理: 'book',
  内容运营: 'sparkles',
  开发工具: 'code',
  其他: 'box',
};

export const EXAMPLE_PREVIEW_APPS: readonly PublicApp[] = [
  {
    id: 'nav',
    name: '内网业务导航',
    description: '团队内网业务系统统一入口示例。',
    category: '办公效率',
    version: '1.4.3',
    url: '/apps/nav/',
    icon: 'compass',
  },
  {
    id: 'kb',
    name: '团队知识库',
    description: '支持文档沉淀与规范阅读的团队知识库示例。',
    category: '知识管理',
    version: '1.0.0',
    url: '/apps/kb/',
    icon: 'book',
  },
  {
    id: 'ai',
    name: 'AI 业务助手',
    description: '集成平台统一 SSO 与隔离存储的 AI 工具示例。',
    category: '开发工具',
    version: '1.0.0',
    url: '/apps/ai/',
    icon: 'bot',
  },
] as const;

export function formatAppVersion(version: string): string {
  const trimmed = version.trim();
  if (!trimmed) return 'v1.0.0';
  return trimmed.startsWith('v') || trimmed.startsWith('V')
    ? trimmed
    : `v${trimmed}`;
}

export function extractAppSlug(app: PublicApp): string {
  const match = /^\/apps\/([^/?#]+)/.exec(app.url);
  if (match && match[1]) {
    return match[1];
  }
  const normalized = app.id
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return normalized || 'app';
}

export function buildContainerLogLines(app: PublicApp): readonly TerminalLine[] {
  const slug = extractAppSlug(app);
  const dbName = `db_${slug.replace(/-/g, '_')}`;
  const dataDir = `/data/${slug}`;
  const route = app.url.startsWith('/apps/') ? app.url : `/apps/${slug}/`;

  return [
    [
      { text: '09:42:01', tone: 'dim' },
      { text: ' ' },
      { text: 'INFO', tone: 'ok' },
      { text: `  [traefik] route ${route} healthy (200 OK · 5ms)` },
    ],
    [
      { text: '09:42:04', tone: 'dim' },
      { text: ' ' },
      { text: 'PGSQL', tone: 'blue' },
      { text: ` connected isolated ${dbName} · mount ${dataDir}` },
    ],
    [
      { text: '09:42:08', tone: 'dim' },
      { text: ' ' },
      { text: 'INFO', tone: 'ok' },
      { text: '  [sandbox] rootfs=read-only uid=1001 gid=1001' },
    ],
    [
      { text: '09:42:14', tone: 'dim' },
      { text: ' ' },
      { text: 'OAUTH', tone: 'blue' },
      { text: ' PKCE session verified · token=' },
      { text: '[REDACTED]', tone: 'redact' },
    ],
    [
      { text: '09:42:19', tone: 'dim' },
      { text: ' ' },
      { text: 'AUDIT', tone: 'amber' },
      { text: ` sanitized stream attached for ${slug}` },
    ],
  ];
}

export const DEVELOPER_STEPS: readonly DeveloperStep[] = [
  {
    stepNumber: '01',
    shortTitle: '初始化脚手架',
    shortCmd: 'ailab init <slug>',
    kicker: 'STEP 01 / 05 · SCAFFOLD',
    heading: '初始化脚手架 — ailab init <slug>',
    desc: '通过 CLI 生成标准 Next.js 插件项目与极简 3 字段 ailab.json 清单，无需手写 Dockerfile 或配置反向代理规则。',
    checks: [
      '自动写入标准 ailab.json 清单与基础目录结构',
      '预置 basePath 环境变量与健康检查端点 /api/health',
      '兼容官方 JSON Schema 静态校验',
    ],
    termTitle: 'SHELL // STEP 01 · AILAB INIT',
    copyCmd: 'npx ailab init my-team-tool',
    outputLines: [
      [{ text: '$', tone: 'blue' }, { text: ' npx ailab init my-team-tool' }],
      [{ text: '> Creating Next.js plugin workspace ./my-team-tool', tone: 'dim' }],
      [
        { text: '[OK]', tone: 'ok' },
        { text: ' Generated ailab.json (Plugin ZIP 2.0 · 3-field manifest)' },
      ],
      [
        { text: '[OK]', tone: 'ok' },
        { text: ' Configured /api/health & 同域路由前缀适配' },
      ],
      [
        { text: '[OK]', tone: 'ok' },
        { text: ' Ready: cd my-team-tool && npm run dev' },
      ],
    ],
  },
  {
    stepNumber: '02',
    shortTitle: '专注业务开发',
    shortCmd: 'Next.js 本地调试',
    kicker: 'STEP 02 / 05 · LOCAL DEV',
    heading: '专注业务开发 — Next.js 本地调试',
    desc: '像常规 Next.js 应用一样在本地迭代页面与接口；如需接入平台登录或数据库，在清单声明能力即可自动注入上下文。',
    checks: [
      '标准 Next.js App Router / Pages Router 开发体验',
      '按需声明 capabilities.auth 自动接入 OAuth2+PKCE',
      '本地直连开发库，上线自动切换隔离 PostgreSQL 与 /data',
    ],
    termTitle: 'SHELL // STEP 02 · NEXT.JS DEV',
    copyCmd: 'npm run dev',
    outputLines: [
      [{ text: '$', tone: 'blue' }, { text: ' npm run dev' }],
      [{ text: '  Next.js (AILAB Plugin Runtime)', tone: 'dim' }],
      [{ text: '  - Local:        http://localhost:3000/apps/my-team-tool' }],
      [{ text: '  - Auth Mock:    OAuth2+PKCE dev session enabled' }],
      [{ text: '[OK]', tone: 'ok' }, { text: ' Ready in 612ms · Hot reload active' }],
    ],
  },
  {
    stepNumber: '03',
    shortTitle: '一键打插件包',
    shortCmd: 'ailab pack .',
    kicker: 'STEP 03 / 05 · PACKAGE',
    heading: '一键打插件包 — ailab pack .',
    desc: '一键构建产物并按 Plugin ZIP 2.0 规范打包为独立 .zip 文件，自动校验清单字段与产物完整性，无需签名证书。',
    checks: [
      '自动执行 Next.js 生产构建与依赖精简',
      '依据 manifest.schema.json 校验 ailab.json 字段',
      '输出单文件 .zip 制品，支持任意环境直接上传',
    ],
    termTitle: 'SHELL // STEP 03 · AILAB PACK',
    copyCmd: 'ailab pack .',
    outputLines: [
      [{ text: '$', tone: 'blue' }, { text: ' ailab pack .' }],
      [
        {
          text: '> Validating ailab.json against Plugin ZIP 2.0 schema...',
          tone: 'dim',
        },
      ],
      [
        { text: '[OK]', tone: 'ok' },
        { text: ' Manifest valid: slug="my-team-tool" version="1.0.0"' },
      ],
      [{ text: '> Building standalone Next.js bundle...', tone: 'dim' }],
      [
        { text: '[OK]', tone: 'ok' },
        { text: ' Artifact ready: ./dist/my-team-tool-1.0.0.zip (14.2 MB)' },
      ],
    ],
  },
  {
    stepNumber: '04',
    shortTitle: '上传即刻上线',
    shortCmd: '自动路由与健康校验',
    kicker: 'STEP 04 / 05 · DEPLOY & ROUTE',
    heading: '上传即刻上线 — 自动路由与健康校验',
    desc: '在管理控制台上传 .zip 后，平台自动拉起只读非特权容器沙箱、分配独立库与 /data、注册 Traefik 同域路径并完成健康探活。',
    checks: [
      '只读根文件系统 + 非特权容器沙箱安全启动',
      '自动挂载隔离 PostgreSQL 独立库与 /data 持久目录',
      '健康校验通过后秒级注册 /apps/<slug>/ 同域路由',
    ],
    termTitle: 'DEPLOY PIPELINE // STEP 04 · AUTO-PROVISION',
    copyCmd: 'curl -s /api/health',
    outputLines: [
      [
        { text: '[core]', tone: 'blue' },
        { text: '     upload accepted: my-team-tool-1.0.0.zip' },
      ],
      [
        { text: '[storage]', tone: 'blue' },
        { text: '  provisioned db_my_team_tool & /data/my-team-tool' },
      ],
      [
        { text: '[sandbox]', tone: 'blue' },
        { text: '  started container (ro-rootfs, non-root uid=1001)' },
      ],
      [
        { text: '[health]', tone: 'ok' },
        { text: '   GET /apps/my-team-tool/api/health → 200 OK (5ms)' },
      ],
      [
        { text: '[traefik]', tone: 'ok' },
        { text: '  live at /apps/my-team-tool/' },
      ],
    ],
  },
  {
    stepNumber: '05',
    shortTitle: '统一运营管理',
    shortCmd: '后台直达与实时日志',
    kicker: 'STEP 05 / 05 · OPERATE',
    heading: '统一运营管理 — 后台直达与实时日志',
    desc: '上线后可在管理控制台一键直达插件独立后台，随时查看脱敏实时日志、资源水位，并支持增量环境变量轮换与数据生命周期控制。',
    checks: [
      '管理控制台直达应用前台与独立管理后台',
      '内置只读脱敏实时日志流与 CPU / 内存占用监控',
      '支持增量配置热更新与卸载数据保留 / 复用 / 销毁',
    ],
    termTitle: 'OPS DRAWER // STEP 05 · LIVE OBSERVABILITY',
    copyCmd: '/admin',
    outputLines: [
      [
        { text: '09:45:01', tone: 'dim' },
        { text: ' ' },
        { text: 'STATUS', tone: 'ok' },
        { text: '  my-team-tool v1.0.0 · RUNNING · 14m uptime' },
      ],
      [
        { text: '09:45:03', tone: 'dim' },
        { text: ' ' },
        { text: 'SSO', tone: 'blue' },
        { text: '     auto-injected OAuth2+PKCE active (zero-secret)' },
      ],
      [
        { text: '09:45:07', tone: 'dim' },
        { text: ' ' },
        { text: 'LOGS', tone: 'blue' },
        { text: '    token=' },
        { text: '[REDACTED]', tone: 'redact' },
        { text: ' · sanitized stream attached' },
      ],
      [
        { text: '09:45:11', tone: 'dim' },
        { text: ' ' },
        { text: 'CONFIG', tone: 'amber' },
        { text: '  env revision #3 rotated without downtime' },
      ],
    ],
  },
] as const;

export const DEVELOPER_RESOURCES: readonly DeveloperResource[] = [
  {
    type: 'MD',
    title: '插件开发规范',
    path: '/developer/guide.md',
    href: '/developer/guide.md',
  },
  {
    type: 'JSON',
    title: 'Manifest 模板',
    path: '/developer/manifest.json',
    href: '/developer/manifest.json',
  },
  {
    type: 'SCHEMA',
    title: 'JSON Schema',
    path: '/developer/manifest.schema.json',
    href: '/developer/manifest.schema.json',
  },
] as const;

export const TOPOLOGY_NODE_ORDER: readonly TopologyNodeId[] = [
  'traefik',
  'core',
  'installer',
  'sandbox',
  'storage',
] as const;

export const TOPOLOGY_NODES: Readonly<Record<TopologyNodeId, TopologyNodeSpec>> = {
  traefik: {
    id: 'traefik',
    pillLabel: 'Traefik',
    ariaLabel: '查看 Traefik 节点规格',
    kicker: 'NODE 01 // EDGE ROUTER',
    name: 'Traefik 同域边缘网关',
    desc: '统一承接团队域名 HTTPS 入口，自动发现已上线插件容器并将 /apps/<slug>/* 精确分发至对应沙箱，同时负责 TLS 与健康探活。',
    m1: 'HTTPS · /apps/* & /admin',
    m2: '同域隔离 · 自动健康摘除',
    m3: 'Ingress & Path Dispatch',
  },
  core: {
    id: 'core',
    pillLabel: 'AILAB Core',
    ariaLabel: '查看 AILAB Core 节点规格',
    kicker: 'NODE 02 // CONTROL PLANE',
    name: 'AILAB Core 控制平面',
    desc: '提供管理控制台、Plugin ZIP 2.0 解包校验、容器编排、统一 OAuth2+PKCE 身份签发、只读脱敏日志流与增量环境变量轮换。',
    m1: 'OAuth2 + PKCE (S256)',
    m2: '零静态密钥自动注入',
    m3: 'Control Plane & SSO',
  },
  installer: {
    id: 'installer',
    pillLabel: 'Installer · SLSA',
    ariaLabel: '查看 Installer SLSA 节点规格',
    kicker: 'NODE 03 // UPGRADE ENGINE',
    name: 'Installer · SLSA 升级守护',
    desc: '监听并校验 GitHub Release 的 SLSA 构建来源证明，验证通过后执行一键在线升级；若新版本健康检查异常则自动触发回滚。',
    m1: 'GitHub Release + SLSA',
    m2: '来源证明验签 · 故障回滚',
    m3: 'Supply Chain Guard',
  },
  sandbox: {
    id: 'sandbox',
    pillLabel: 'Plugin Sandboxes',
    ariaLabel: '查看 Plugin Sandboxes 节点规格',
    kicker: 'NODE 04 // PLUGIN SANDBOXES',
    name: '只读非特权容器沙箱集群',
    desc: '每个已发布插件独立运行在只读根文件系统与非特权 UID 容器中，互不干扰，与平台核心及宿主环境严格隔离。',
    m1: 'Next.js Standalone Runtime',
    m2: 'RO-ROOTFS · Non-Root UID',
    m3: 'Isolated App Execution',
  },
  storage: {
    id: 'storage',
    pillLabel: 'PostgreSQL & /data',
    ariaLabel: '查看 PostgreSQL 与 /data 存储节点规格',
    kicker: 'NODE 05 // STATEFUL ISOLATED STORAGE',
    name: 'PostgreSQL 独立库与 /data 持久卷',
    desc: '按插件 slug 自动分配隔离 PostgreSQL 数据库账号与专属 /data/<slug> 持久化目录，卸载时支持灵活选择保留、复用或彻底销毁。',
    m1: 'db_<slug> & /data/<slug>',
    m2: '每插件独立凭证与卷隔离',
    m3: 'Stateful Lifecycle',
  },
};

export const SAMPLE_AILAB_JSON = `{
  "slug": "team-assistant",
  "name": "团队智能助手",
  "version": "1.0.0"
}`;
