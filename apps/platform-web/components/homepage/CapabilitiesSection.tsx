'use client';

import { useEffect, useRef, useState } from 'react';
import { copyToClipboard } from './clipboard';
import { SAMPLE_AILAB_JSON } from './data';

export function CapabilitiesSection() {
  const [copiedManifest, setCopiedManifest] = useState<boolean>(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  async function handleCopyManifest() {
    const ok = await copyToClipboard(SAMPLE_AILAB_JSON);
    if (!ok) {
      return;
    }
    setCopiedManifest(true);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setCopiedManifest(false);
      timerRef.current = null;
    }, 1600);
  }

  return (
    <section
      className="band-grid section-pad"
      id="features"
      aria-labelledby="features-heading"
    >
      <div className="container">
        <div className="section-kicker-bar">
          <div className="kicker-left">
            <span className="kicker-code">CAP.02</span>
            <span className="kicker-sep">/</span>
            <span>ENGINEERING CAPABILITY MATRIX</span>
          </div>
          <div>4 CORE SUBSYSTEMS // VERIFIED</div>
        </div>

        <div className="section-header-row">
          <div>
            <h2 className="section-title" id="features-heading">
              核心能力
            </h2>
            <p className="section-subtitle">
              围绕插件极简交付、数据隔离与一站式运维，让团队只聚焦业务本身。
            </p>
          </div>
        </div>

        <div className="cap-matrix reticle-frame">
          <span className="reticle-corner rc-tl" aria-hidden="true" />
          <span className="reticle-corner rc-tr" aria-hidden="true" />
          <span className="reticle-corner rc-bl" aria-hidden="true" />
          <span className="reticle-corner rc-br" aria-hidden="true" />
          <span className="cap-center-reticle" aria-hidden="true" />

          {/* Capability 01 */}
          <div className="cap-cell">
            <div>
              <div className="cap-head">
                <div className="cap-title-group">
                  <span className="cap-num">01</span>
                  <h3 className="cap-title">Plugin ZIP 2.0</h3>
                </div>
                <span className="cap-spec-label">MANIFEST // 3 FIELDS</span>
              </div>
              <p className="cap-desc">
                只需一份 3 字段 ailab.json，通过 ailab pack 打包
                .zip，上传即可秒级上线。
              </p>
            </div>

            <div className="code-box">
              <div className="code-box-head">
                <span>ailab.json</span>
                <button
                  type="button"
                  className={`mini-copy-btn${copiedManifest ? ' copied' : ''}`}
                  onClick={handleCopyManifest}
                >
                  {copiedManifest ? '已复制' : '复制'}
                </button>
              </div>
              <pre className="code-pre">
                <span className="j-punc">{'{'}</span>
                {'\n  '}
                <span className="j-key">&quot;slug&quot;</span>
                <span className="j-punc">:</span>{' '}
                <span className="j-str">&quot;team-assistant&quot;</span>
                <span className="j-punc">,</span>
                {'\n  '}
                <span className="j-key">&quot;name&quot;</span>
                <span className="j-punc">:</span>{' '}
                <span className="j-str">&quot;团队智能助手&quot;</span>
                <span className="j-punc">,</span>
                {'\n  '}
                <span className="j-key">&quot;version&quot;</span>
                <span className="j-punc">:</span>{' '}
                <span className="j-str">&quot;1.0.0&quot;</span>
                {'\n'}
                <span className="j-punc">{'}'}</span>
              </pre>
            </div>
          </div>

          {/* Capability 02 */}
          <div className="cap-cell">
            <div>
              <div className="cap-head">
                <div className="cap-title-group">
                  <span className="cap-num">02</span>
                  <h3 className="cap-title">有状态能力托管</h3>
                </div>
                <span className="cap-spec-label">STORAGE // ISOLATED</span>
              </div>
              <p className="cap-desc">
                自动分配隔离 PostgreSQL 独立库与 /data
                持久目录，支持卸载保留、复用与销毁。
              </p>
            </div>

            <div className="isolation-schematic">
              <div className="iso-flow">
                <div className="iso-node">
                  <div className="iso-node-title">app_slug</div>
                  <div className="iso-node-sub">Plugin Instance</div>
                </div>
                <svg
                  width="72"
                  height="58"
                  viewBox="0 0 72 58"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M0 29H32M32 12V46M32 12H68M32 46H68"
                    stroke="#0860E6"
                    strokeWidth="1.5"
                  />
                  <polygon points="70,12 64,9 64,15" fill="#0860E6" />
                  <polygon points="70,46 64,43 64,49" fill="#0860E6" />
                </svg>
                <div className="iso-branches">
                  <div className="iso-target">
                    <span>PG Isolated DB</span>
                    <span style={{ color: 'var(--cobalt)', fontWeight: 600 }}>
                      db_&lt;slug&gt;
                    </span>
                  </div>
                  <div className="iso-target">
                    <span>/data Volume</span>
                    <span style={{ color: 'var(--cobalt)', fontWeight: 600 }}>
                      /data/&lt;slug&gt;
                    </span>
                  </div>
                </div>
              </div>

              <div className="iso-lifecycle">
                <span>卸载数据生命周期策略</span>
                <div className="lifecycle-pills">
                  <span className="lifecycle-pill">保留</span>
                  <span className="lifecycle-pill">复用</span>
                  <span className="lifecycle-pill">销毁</span>
                </div>
              </div>
            </div>
          </div>

          {/* Capability 03 */}
          <div className="cap-cell">
            <div>
              <div className="cap-head">
                <div className="cap-title-group">
                  <span className="cap-num">03</span>
                  <h3 className="cap-title">统一身份认证 (SSO)</h3>
                </div>
                <span className="cap-spec-label">AUTH // OAUTH2+PKCE</span>
              </div>
              <p className="cap-desc">
                声明 capabilities.auth 自动注入 OAuth2+PKCE
                客户端，插件免配密钥直连平台账号。
              </p>
            </div>

            <div className="sso-schematic">
              <div className="sso-rail">
                <div className="sso-stage">
                  <div className="sso-stage-tag">01 DECLARE</div>
                  <div className="sso-stage-name">capabilities.auth</div>
                  <div className="sso-stage-desc">清单声明即启用</div>
                </div>
                <div className="sso-stage">
                  <div className="sso-stage-tag">02 HANDSHAKE</div>
                  <div className="sso-stage-name">OAuth2 + PKCE</div>
                  <div className="sso-stage-desc">S256 挑战校验</div>
                </div>
                <div className="sso-stage">
                  <div className="sso-stage-tag">03 SESSION</div>
                  <div className="sso-stage-name">平台统一身份</div>
                  <div className="sso-stage-desc">免配静态密钥</div>
                </div>
              </div>
              <div className="sso-footer-bar">
                <span>AUTO-INJECTED CLIENT // ZERO CLIENT SECRET</span>
                <span style={{ color: 'var(--emerald)', fontWeight: 600 }}>
                  READY
                </span>
              </div>
            </div>
          </div>

          {/* Capability 04 */}
          <div className="cap-cell">
            <div>
              <div className="cap-head">
                <div className="cap-title-group">
                  <span className="cap-num">04</span>
                  <h3 className="cap-title">全链路运维抽屉</h3>
                </div>
                <span className="cap-spec-label">OPS // SANITIZED STREAM</span>
              </div>
              <p className="cap-desc">
                管理控制台直达应用后台，内置只读脱敏实时日志、资源占用与增量配置轮换。
              </p>
            </div>

            <div>
              <div
                className="terminal-well"
                style={{
                  padding: '12px 14px',
                  fontSize: '11.5px',
                  lineHeight: 1.7,
                }}
              >
                <div>
                  <span className="t-dim">09:41:12</span>{' '}
                  <span className="t-ok">INFO</span>
                  {'  [router] /apps/your-plugin/ → 200 OK (6ms)'}
                </div>
                <div>
                  <span className="t-dim">09:41:14</span>{' '}
                  <span className="t-blue">AUTH</span>
                  {'  session verified · token='}
                  <span className="t-redact">[REDACTED]</span>
                </div>
                <div>
                  <span className="t-dim">09:41:19</span>{' '}
                  <span className="t-amber">CONF</span>
                  {'  incremental env revision #14 applied'}
                </div>
              </div>

              <div className="telemetry-bars">
                <div className="metric-bar-card">
                  <div className="metric-bar-head">
                    <span>CPU UTIL</span>
                    <span>示例水位</span>
                  </div>
                  <div className="metric-track">
                    <div className="metric-fill" style={{ width: '18%' }} />
                  </div>
                </div>
                <div className="metric-bar-card">
                  <div className="metric-bar-head">
                    <span>MEMORY</span>
                    <span>容器限额监控</span>
                  </div>
                  <div className="metric-track">
                    <div
                      className="metric-fill emerald"
                      style={{ width: '36%' }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
