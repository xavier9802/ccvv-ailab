import { BrandMark } from './BrandMark';

export interface HomeFooterProps {
  version?: string;
  adminHref?: string;
}

export function HomeFooter({
  version = 'V0.9.0',
  adminHref = '/admin',
}: HomeFooterProps) {
  return (
    <footer className="site-footer">
      <div className="container">
        <div className="footer-grid">
          <div>
            <a
              href="#top"
              className="brand-link"
              aria-label="CCVV AILAB 回到顶部"
            >
              <BrandMark />
              <span className="brand-wordmark">CCVV AILAB</span>
            </a>
            <p className="footer-brand-desc">
              面向自托管团队的 Next.js 插件与应用管理平台。
            </p>
            <div
              className="mono"
              style={{ fontSize: '11px', color: 'var(--ink-muted)' }}
            >
              CCVV AILAB {version} · Self-Hosted Lite
            </div>
          </div>

          <div>
            <h3 className="footer-col-title">入口</h3>
            <ul className="footer-links">
              <li>
                <a href="#apps">应用中心</a>
              </li>
              <li>
                <a href="#features">核心能力</a>
              </li>
              <li>
                <a href={adminHref}>管理控制台</a>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="footer-col-title">开发者</h3>
            <ul className="footer-links">
              <li>
                <a href="#developers">插件开发流程</a>
              </li>
              <li>
                <a href="/developer/guide.md" download>
                  插件开发规范
                </a>
              </li>
              <li>
                <a href="/developer/manifest.json" download>
                  Manifest 模板
                </a>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="footer-col-title">平台</h3>
            <ul className="footer-links">
              <li>
                <a href="#deployment">自托管架构</a>
              </li>
              <li>
                <a href="/api/health">健康状态接口</a>
              </li>
              <li>
                <a href="/legal/THIRD_PARTY_LICENSES.md">开源与版权</a>
              </li>
              <li>
                <a href="/legal/TRADEMARK.md">品牌说明</a>
              </li>
            </ul>
          </div>
        </div>

        <div className="footer-bottom">
          <span style={{ fontWeight: 600, color: 'var(--ink)' }}>
            CCVV AILAB
          </span>
          <span className="mono">Build independently. Run together.</span>
        </div>
      </div>
    </footer>
  );
}
