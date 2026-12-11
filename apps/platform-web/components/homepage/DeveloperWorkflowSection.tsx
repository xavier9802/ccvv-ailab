'use client';

import { useEffect, useRef, useState } from 'react';
import { copyToClipboard } from './clipboard';
import { DEVELOPER_RESOURCES, DEVELOPER_STEPS } from './data';
import type { TerminalTokenTone } from './types';

function getToneClass(tone?: TerminalTokenTone): string | undefined {
  switch (tone) {
    case 'dim':
      return 't-dim';
    case 'ok':
      return 't-ok';
    case 'blue':
      return 't-blue';
    case 'amber':
      return 't-amber';
    case 'redact':
      return 't-redact';
    default:
      return undefined;
  }
}

export function DeveloperWorkflowSection() {
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const [copiedStepIdx, setCopiedStepIdx] = useState<number | null>(null);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const currentStep = DEVELOPER_STEPS[activeIndex] ?? DEVELOPER_STEPS[0];

  async function handleCopyCommand() {
    const ok = await copyToClipboard(currentStep.copyCmd);
    if (!ok) {
      return;
    }
    setCopiedStepIdx(activeIndex);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setCopiedStepIdx(null);
      timerRef.current = null;
    }, 1600);
  }

  const isCopied = copiedStepIdx === activeIndex;

  return (
    <section
      className="band-porcelain section-pad"
      id="developers"
      aria-labelledby="developers-heading"
    >
      <div className="container">
        <div className="section-kicker-bar">
          <div className="kicker-left">
            <span className="kicker-code">DEV.03</span>
            <span className="kicker-sep">/</span>
            <span>STANDARD PLUGIN DELIVERY PIPELINE</span>
          </div>
          <div>NO DOCKERFILE · NO CERT SIGNING</div>
        </div>

        <div className="section-header-row">
          <div>
            <h2 className="section-title" id="developers-heading">
              标准插件开发流程
            </h2>
            <p className="section-subtitle">
              无需配置签名证书或手写 Dockerfile，本地开发完成后直接打包 .zip
              上传上线。
            </p>
          </div>
        </div>

        <div className="dev-stage reticle-frame">
          <span className="reticle-corner rc-tl" aria-hidden="true" />
          <span className="reticle-corner rc-tr" aria-hidden="true" />
          <span className="reticle-corner rc-bl" aria-hidden="true" />
          <span className="reticle-corner rc-br" aria-hidden="true" />

          <div
            className="dev-rail"
            role="tablist"
            aria-label="插件开发 5 步流程"
          >
            {DEVELOPER_STEPS.map((step, index) => {
              const isActive = index === activeIndex;
              return (
                <button
                  key={step.stepNumber}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`dev-step-btn${isActive ? ' is-active' : ''}`}
                  onClick={() => setActiveIndex(index)}
                >
                  <span className="dev-step-num">{step.stepNumber}</span>
                  <span className="dev-step-title">{step.shortTitle}</span>
                  <span className="dev-step-cmd">{step.shortCmd}</span>
                </button>
              );
            })}
          </div>

          <div className="dev-stage-body" role="tabpanel">
            <div className="dev-stage-info">
              <div>
                <div className="dev-stage-kicker">{currentStep.kicker}</div>
                <h3 className="dev-stage-heading">{currentStep.heading}</h3>
                <p className="dev-stage-desc">{currentStep.desc}</p>
                <ul className="dev-checklist">
                  {currentStep.checks.map((item) => (
                    <li key={item}>
                      <span className="check-sq" aria-hidden="true" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div
                className="mono"
                style={{
                  fontSize: '11px',
                  color: 'var(--ink-muted)',
                  paddingTop: '14px',
                  borderTop: '1px dashed var(--border-frame)',
                }}
              >
                点击上方编号步骤切换对应工程规范与终端输出
              </div>
            </div>

            <div className="dev-stage-terminal-wrap">
              <div className="dev-term-header">
                <span>{currentStep.termTitle}</span>
                <button
                  type="button"
                  className={`dev-term-copy${isCopied ? ' copied' : ''}`}
                  onClick={handleCopyCommand}
                >
                  {isCopied ? '已复制' : '复制命令'}
                </button>
              </div>
              <pre className="terminal-well dev-term-body">
                {currentStep.outputLines.map((line, lineIdx) => (
                  <div key={lineIdx}>
                    {line.map((token, tokenIdx) => {
                      const cls = getToneClass(token.tone);
                      return cls ? (
                        <span key={tokenIdx} className={cls}>
                          {token.text}
                        </span>
                      ) : (
                        <span key={tokenIdx}>{token.text}</span>
                      );
                    })}
                  </div>
                ))}
              </pre>
            </div>
          </div>

          <div className="dev-resources">
            {DEVELOPER_RESOURCES.map((resource) => (
              <a
                key={resource.path}
                className="resource-link"
                href={resource.href}
                download
              >
                <div className="resource-left">
                  <span className="resource-type">{resource.type}</span>
                  <div>
                    <div className="resource-title">{resource.title}</div>
                    <div className="resource-path">{resource.path}</div>
                  </div>
                </div>
                <span
                  className="mono"
                  style={{ color: 'var(--cobalt)', fontSize: '13px' }}
                >
                  ↓
                </span>
              </a>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
