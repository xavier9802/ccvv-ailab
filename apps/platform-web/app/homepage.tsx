'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  APPS_HREF,
  DEPLOY_MANUAL_URL,
  OpenInfiniteFooter,
  OpenInfiniteHeader,
  REPO_URL,
  VERSION_LABEL,
  VERSION_TAG,
  copyToClipboard,
} from '../components/openinfinite/shared';

const CAPABILITY_CARDS: readonly [string, string, string, string][] = [
  [
    'Plugin ZIP 2.0',
    '标准化交付',
    '极简 ailab.json 声明，配合 Next.js standalone 制品，管理员审核后安装。',
    'M5 9 20 2l15 7v20l-15 8-15-8z M5 9l15 8 15-8 M20 17v20',
  ],
  [
    'Native Runtime',
    '独立应用运行',
    'Node.js 22、独立容器、同域路由、资源配额及健康检查。',
    'M3 4h34v32H3z M3 12h34 M10 21l6 5-6 5 M20 31h10',
  ],
  [
    'AI Gateway',
    '统一大模型网关',
    'OpenAI 兼容接口、场景别名、主备切换、SSE 与应用级预算。',
    'M20 3v34 M3 20h34 M7 7l26 26 M33 7 7 33 M13 13h14v14H13z',
  ],
  [
    'Identity',
    '统一身份服务',
    'OAuth2 + PKCE，支持已配置的微信网页与 PC 扫码登录。',
    'M20 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16 M6 36v-5q0-9 14-9t14 9v5z',
  ],
  [
    'Data Services',
    '独立数据库与存储',
    '按授权分配 PostgreSQL 与持久化目录，支持数据保留、复用及备份。',
    'M5 9q15-12 30 0v22q-15 12-30 0z M5 9q15 12 30 0 M5 20q15 12 30 0',
  ],
  [
    'Operations',
    '持续运行与更新',
    '应用启停、日志、资源调整、平台发行验证、升级与失败回滚。',
    'M4 19a16 16 0 1 1 8 15 M4 19V6 M4 19h13 M20 10v11l8 5',
  ],
];

const WORKFLOW_STEPS: readonly [string, string, string, string][] = [
  [
    'INIT',
    '初始化工程',
    'node scripts/ailab.mjs init my-tool --full',
    '初始化 DB、Auth、AI、PWA 工程骨架；持久化存储需另行声明。',
  ],
  [
    'BUILD',
    '业务开发',
    'cd my-tool\nnpm install\nnpm run dev',
    '使用标准 Next.js 开发范式实现业务逻辑和界面。',
  ],
  [
    'PACK',
    '标准打包',
    'node /path/to/ccvv-ailab/scripts/ailab.mjs pack .',
    '构建 standalone 产物并生成标准 ZIP。',
  ],
  [
    'VERIFY',
    '本地验证',
    'node /path/to/ccvv-ailab/scripts/ailab.mjs verify ./dist/my-tool-1.0.0.zip',
    '验证本地构建产物；不能替代生产环境验收。',
  ],
  [
    'DEPLOY',
    '授权部署',
    'node /path/to/ccvv-ailab/scripts/ailab.mjs deploy ./dist/my-tool-1.0.0.zip --server https://ailab.example.com',
    '预先安全设置 AILAB_DEPLOY_TOKEN；也可从后台上传 ZIP。域名为示例。',
  ],
];

const INSTALL_COMMAND = `sudo git clone --branch ${VERSION_TAG} --depth 1 \\\n  ${REPO_URL}.git \\\n  /opt/next-platform\n\nsudo bash /opt/next-platform/infra/selfhost/scripts/ailab-host.sh init --version ${VERSION_TAG}`;

export default function Homepage() {
  const [signedIn, setSignedIn] = useState(false);
  const [activeStep, setActiveStep] = useState(0);
  const [stepCopyState, setStepCopyState] = useState<'idle' | 'ok' | 'fail'>('idle');
  const [installCopyState, setInstallCopyState] = useState<'idle' | 'ok' | 'fail'>('idle');

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/platform', { cache: 'no-store', credentials: 'same-origin', signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && typeof data === 'object' && 'user' in data) {
          setSignedIn(Boolean(data.user));
        }
      })
      .catch(() => {
        // Ignore silent auth check failures on public landing page
      });
    return () => controller.abort();
  }, []);

  const currentStep = WORKFLOW_STEPS[activeStep] ?? WORKFLOW_STEPS[0];

  async function handleCopyStep() {
    const ok = await copyToClipboard(currentStep[2]);
    setStepCopyState(ok ? 'ok' : 'fail');
    window.setTimeout(() => setStepCopyState('idle'), 1400);
  }

  async function handleCopyInstall() {
    const ok = await copyToClipboard(INSTALL_COMMAND);
    setInstallCopyState(ok ? 'ok' : 'fail');
    window.setTimeout(() => setInstallCopyState('idle'), 1400);
  }

  return (
    <div className="oi-site" id="top">
      <a className="oi-skip-link" href="#main-content">
        跳到主要内容
      </a>

      <OpenInfiniteHeader active="home" signedIn={signedIn} />

      <main id="main-content">
        <section className="oi-hero oi-wrap">
          <div className="oi-meta oi-mono">
            <span>CCVV / APPLICATION INFRASTRUCTURE</span>
            <span>{VERSION_LABEL} · SELF-HOSTED</span>
          </div>

          <div className="oi-hero-grid">
            <div>
              <div className="oi-mono oi-muted">DESIGNED FOR THE AI CODING ERA</div>
              <h1>
                From idea
                <br />
                to infinity.
                <span>从创意，到无限。</span>
              </h1>
              <p>
                为 AI Coding 构建的应用基础设施。以 Next.js 为技术基座，将 Agent 创造的应用转化为可验证、可部署、可持续运行的软件。
              </p>
              <div className="oi-actions">
                <Link className="oi-btn" href={APPS_HREF}>
                  进入应用中心 ↗
                </Link>
                <a className="oi-btn oi-btn-light" href="#install">
                  部署 OpenInfinite
                </a>
                <a className="oi-btn oi-btn-light" href={REPO_URL} target="_blank" rel="noopener noreferrer">
                  查看源码 ↗
                </a>
              </div>
            </div>

            <div className="oi-art">
              <span className="oi-art-corner oi-mono">FIG. 01 / APPLICATION SYSTEM</span>
              <svg viewBox="0 0 560 490" role="img" aria-label="独立应用和共享服务的抽象工程结构">
                <defs>
                  <pattern id="oi-grid-pattern" width="24" height="24" patternUnits="userSpaceOnUse">
                    <path d="M24 0H0V24" fill="none" stroke="#ddd" strokeWidth=".7" />
                  </pattern>
                  <linearGradient id="oi-layer-fill">
                    <stop stopColor="#171717" />
                    <stop offset="1" stopColor="#555" />
                  </linearGradient>
                </defs>
                <rect x="20" y="20" width="520" height="450" fill="url(#oi-grid-pattern)" />
                <g fill="none" stroke="#888" strokeWidth="1">
                  <path
                    d="M280 72V126M100 170H460M100 170V220M460 170V220M280 320V395"
                    strokeDasharray="4 4"
                  />
                  <path d="M65 290L280 172 495 290 280 408Z" />
                  <path d="M65 290V315L280 433 495 315V290" />
                </g>
                <g fill="#fff" stroke="#171717" strokeWidth="2">
                  <path d="M80 195L222 117 364 195 222 273Z" />
                  <path d="M80 195V231L222 309 364 231V195" />
                  <path d="M196 255L338 177 480 255 338 333Z" />
                  <path d="M196 255V291L338 369 480 291V255" />
                </g>
                <g fill="url(#oi-layer-fill)">
                  <path d="M80 195L222 117 364 195 222 273Z" />
                  <path d="M196 255L338 177 480 255 338 333Z" />
                </g>
                <g fill="none" stroke="#f5f5f3" strokeWidth="14" strokeLinejoin="round">
                  <path d="M151 196L221 157 290 196 221 235Z" />
                  <path d="M267 255L337 216 407 255 337 294Z" />
                </g>
                <g fontFamily="ui-monospace, SFMono-Regular, Consolas, monospace" fontSize="11" fill="#333">
                  <text x="30" y="65">AGENT / INPUT</text>
                  <text x="382" y="402">RUNTIME / OUTPUT</text>
                  <text x="35" y="456">01 — CONTRACT</text>
                  <text x="407" y="456">02 — RUNTIME</text>
                </g>
                <circle cx="280" cy="72" r="5" fill="#2458d3" />
              </svg>
              <div className="oi-art-bottom oi-mono">INDEPENDENT APPS · SHARED CAPABILITIES</div>
            </div>
          </div>

          <div className="oi-rail">
            <div>
              <span className="oi-mono oi-muted">01 / FOUNDATION</span>
              <b>Next.js 16</b>
            </div>
            <div>
              <span className="oi-mono oi-muted">02 / DELIVERY</span>
              <b>Plugin ZIP 2.0</b>
            </div>
            <div>
              <span className="oi-mono oi-muted">03 / RUNTIME</span>
              <b>Node.js 22</b>
            </div>
            <div>
              <span className="oi-mono oi-muted">04 / OPERATIONS</span>
              <b>Self-hosted</b>
            </div>
          </div>
        </section>

        <section className="oi-section" id="platform">
          <div className="oi-wrap">
            <div className="oi-section-head">
              <div>
                <div className="oi-mono oi-muted">01 / PLATFORM</div>
                <h2>
                  应用独立。
                  <br />
                  能力共享。
                </h2>
              </div>
              <p>
                让 Agent 专注业务开发，让平台处理重复的工程工作。以声明式契约申请服务，在授权后接入统一运行环境。
              </p>
            </div>

            <div className="oi-cap-grid">
              {CAPABILITY_CARDS.map(([code, title, desc, d], idx) => (
                <article className="oi-cap" key={code}>
                  <div className="oi-cap-index oi-mono">
                    <span>{`0${idx + 1} / ${code}`}</span>
                    <span aria-hidden="true">↗</span>
                  </div>
                  <svg viewBox="0 0 40 40" aria-hidden="true">
                    <path d={d} />
                  </svg>
                  <h3>{title}</h3>
                  <p>{desc}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="oi-section oi-dark" id="workflow">
          <div className="oi-wrap">
            <div className="oi-section-head">
              <div>
                <div className="oi-mono oi-muted">02 / AGENT WORKFLOW</div>
                <h2>
                  从代码生成，
                  <br />
                  到工程交付。
                </h2>
              </div>
              <p>
                App Builder Skill、开发规范与 CLI 为 Agent 提供明确的上下文、构建约束与验证方式。以下为真实命令示例，不是现场执行结果。
              </p>
            </div>

            <div className="oi-flow">
              <div className="oi-steps" role="group" aria-label="开发流程步骤">
                {WORKFLOW_STEPS.map(([tag, title], idx) => (
                  <button
                    key={tag}
                    type="button"
                    className={idx === activeStep ? 'oi-step oi-step-active' : 'oi-step'}
                    aria-pressed={idx === activeStep}
                    onClick={() => {
                      setActiveStep(idx);
                      setStepCopyState('idle');
                    }}
                  >
                    <span className="oi-step-num oi-mono">{`0${idx + 1}`}</span>
                    <span>
                      <strong>{title}</strong>
                      <small>{tag}</small>
                    </span>
                  </button>
                ))}
              </div>

              <div className="oi-term">
                <div className="oi-termbar">
                  <span className="oi-mono">{`SHELL / ${currentStep[0]}`}</span>
                  <button type="button" className="oi-copy" onClick={() => void handleCopyStep()}>
                    {stepCopyState === 'ok' ? '已复制' : stepCopyState === 'fail' ? '请手动复制' : '复制命令'}
                  </button>
                </div>
                <pre>{currentStep[2]}</pre>
                <div className="oi-termdesc">{currentStep[3]}</div>
              </div>
            </div>

            <div className="oi-dev-assets">
              <a href="/developer/guide.md" download>
                插件开发规范 (.md) ↗
              </a>
              <a href="/developer/ailab.example.json" download>
                ailab.json 模板 ↗
              </a>
              <a href="/developer/manifest.schema.json" download>
                JSON Schema ↗
              </a>
            </div>
          </div>
        </section>

        <section className="oi-section" id="architecture">
          <div className="oi-wrap">
            <div className="oi-section-head">
              <div>
                <div className="oi-mono oi-muted">03 / ARCHITECTURE</div>
                <h2>
                  一台服务器，
                  <br />
                  一个应用生态。
                </h2>
              </div>
              <p>
                面向自托管团队的分层架构。应用运行、特权安装、公共服务与宿主更新各有职责；不是面向不可信租户的公共云沙箱。
              </p>
            </div>

            <div className="oi-diagram">
              <div className="oi-layer">
                <strong>Developer / AI Agent</strong>
                <small>Skill · CLI · Next.js Standalone</small>
              </div>
              <div className="oi-arrow" aria-hidden="true">
                ↓
              </div>
              <div className="oi-layer">
                <strong>Plugin ZIP 2.0</strong>
                <small>Manifest · Validation · Capability approval</small>
              </div>
              <div className="oi-arrow" aria-hidden="true">
                ↓
              </div>
              <div className="oi-layer oi-layer-core">
                <strong>OpenInfinite Core</strong>
                <small>Traefik · Installer Worker · 管理控制台</small>
              </div>
              <div className="oi-arrow" aria-hidden="true">
                ↓
              </div>
              <div className="oi-nodes">
                <div className="oi-node">
                  <b>Native Runtime</b>
                  <br />
                  Node.js / Docker
                </div>
                <div className="oi-node">
                  <b>AI Gateway</b>
                  <br />
                  模型 / 预算
                </div>
                <div className="oi-node">
                  <b>Identity</b>
                  <br />
                  OAuth2 / 微信
                </div>
                <div className="oi-node">
                  <b>Data Services</b>
                  <br />
                  PostgreSQL / 存储
                </div>
              </div>
              <div className="oi-layer">
                <strong>Host Installer &amp; Updater</strong>
                <small>来源证明 · 不可变镜像 · 健康检查</small>
              </div>
            </div>
          </div>
        </section>

        <section className="oi-section oi-install" id="install">
          <div className="oi-wrap oi-install-grid">
            <div>
              <div className="oi-mono oi-muted">04 / GET STARTED</div>
              <h2>
                你的应用。
                <br />
                你的服务器。
              </h2>
              <p>
                准备 Linux AMD64 主机、Docker Compose、Python 3、支持来源证明验证的 GitHub CLI，以及已解析的域名。通过正式发行初始化平台、插件运行时及更新代理。
              </p>
              <a
                className="oi-btn"
                href={DEPLOY_MANUAL_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                阅读部署手册 ↗
              </a>
            </div>

            <div className="oi-cmd">
              <div className="oi-cmd-head">
                <span className="oi-mono">{`INSTALL / ${VERSION_LABEL}`}</span>
                <button type="button" className="oi-copy" onClick={() => void handleCopyInstall()}>
                  {installCopyState === 'ok' ? '已复制' : installCopyState === 'fail' ? '请手动复制' : '复制命令'}
                </button>
              </div>
              <pre>{INSTALL_COMMAND}</pre>
              <p className="oi-cmd-note">
                当前仓库及 CLI 保留历史工程名 AILAB。请先核对部署手册和发行来源；此页面不会执行安装。
              </p>
            </div>
          </div>
        </section>
      </main>

      <OpenInfiniteFooter active="home" />
    </div>
  );
}
