'use client';

import { useId, useState } from 'react';
import {
  EXAMPLE_PREVIEW_APPS,
  formatAppVersion,
  TOPOLOGY_NODES,
  TOPOLOGY_NODE_ORDER,
} from './data';
import type { PublicApp, TopologyNodeId } from './types';

export interface ArchitectureSectionProps {
  apps: readonly PublicApp[];
  domainLabel?: string;
}

function truncateLabel(value: string, maxChars: number): string {
  const chars = Array.from(value);
  if (chars.length <= maxChars) return value;
  return `${chars.slice(0, maxChars - 1).join('')}…`;
}

export function ArchitectureSection({
  apps,
  domainLabel = '同域统一入口',
}: ArchitectureSectionProps) {
  const [selectedNode, setSelectedNode] = useState<TopologyNodeId>('traefik');
  const uid = useId().replace(/:/g, '');
  const arrowCobaltId = `${uid}-arrow-cobalt`;
  const arrowEmeraldId = `${uid}-arrow-emerald`;
  const arrowSlateId = `${uid}-arrow-slate`;

  const activeSpec = TOPOLOGY_NODES[selectedNode];
  const firstApp = apps[0] ?? EXAMPLE_PREVIEW_APPS[0];
  const secondApp = apps[1] ?? EXAMPLE_PREVIEW_APPS[1];

  function handleNodeKeyDown(
    event: React.KeyboardEvent<SVGGElement>,
    nodeId: TopologyNodeId,
  ) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      setSelectedNode(nodeId);
    }
  }

  return (
    <section
      className="band-grid section-pad"
      id="deployment"
      aria-labelledby="deployment-heading"
    >
      <div className="container">
        <div className="section-kicker-bar">
          <div className="kicker-left">
            <span className="kicker-code">ARCH.04</span>
            <span className="kicker-sep">/</span>
            <span>SELF-HOSTED LITE · SYSTEM TOPOLOGY</span>
          </div>
          <div>DOCKER COMPOSE // SLSA PROVENANCE</div>
        </div>

        <div className="section-header-row">
          <div>
            <div className="section-eyebrow">SELF-HOSTED LITE</div>
            <h2 className="section-title" id="deployment-heading">
              单机轻量自托管，一键在线升级
            </h2>
            <p className="section-subtitle">
              统一 Docker Compose 编排（Traefik + PostgreSQL + Core +
              Installer），支持从 GitHub Release
              来源证明验签后一键在线升级与自动回滚，小规格云主机即可稳定运行。
            </p>
          </div>
        </div>

        <div className="arch-card reticle-frame">
          <span className="reticle-corner rc-tl" aria-hidden="true" />
          <span className="reticle-corner rc-tr" aria-hidden="true" />
          <span className="reticle-corner rc-bl" aria-hidden="true" />
          <span className="reticle-corner rc-br" aria-hidden="true" />

          <div className="arch-diagram-stage">
            <div className="arch-svg-frame">
              <svg
                className="arch-svg"
                viewBox="0 0 1120 398"
                xmlns="http://www.w3.org/2000/svg"
                role="img"
                aria-label="CCVV AILAB 可交互自托管系统拓扑架构图"
              >
                <defs>
                  <marker
                    id={arrowCobaltId}
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#0860E6" />
                  </marker>
                  <marker
                    id={arrowEmeraldId}
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#0E8A52" />
                  </marker>
                  <marker
                    id={arrowSlateId}
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#475569" />
                  </marker>
                </defs>

                {/* Single-Host Boundary Frame */}
                <rect
                  x="196"
                  y="14"
                  width="908"
                  height="370"
                  rx="3"
                  fill="#F7F9FC"
                  stroke="#B8C7DC"
                  strokeDasharray="5 4"
                  strokeWidth="1.2"
                />
                <text
                  x="214"
                  y="35"
                  fill="#64748B"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  fontSize="10.5"
                  fontWeight="600"
                >
                  SINGLE-HOST DOCKER COMPOSE BOUNDARY (2 vCPU · 2 GB RAM+)
                </text>

                {/* Static Ingress: Client / Unified Domain */}
                <g>
                  <rect
                    x="16"
                    y="144"
                    width="146"
                    height="110"
                    rx="3"
                    fill="#FFFFFF"
                    stroke="#C7DDFC"
                    strokeWidth="1.4"
                  />
                  <rect
                    x="16"
                    y="144"
                    width="146"
                    height="24"
                    rx="2"
                    fill="#F0F6FF"
                  />
                  <text
                    x="28"
                    y="160"
                    fill="#0860E6"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fontSize="10"
                    fontWeight="600"
                  >
                    INGRESS // HTTPS
                  </text>
                  <text
                    x="28"
                    y="189"
                    fill="#0A1220"
                    fontFamily="-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, sans-serif"
                    fontSize="13.5"
                    fontWeight="700"
                  >
                    Client / 统一域名
                  </text>
                  <text
                    x="28"
                    y="210"
                    fill="#64748B"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fontSize="10.5"
                  >
                    {truncateLabel(domainLabel, 18)}
                  </text>
                  <text
                    x="28"
                    y="232"
                    fill="#475569"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fontSize="10.5"
                  >
                    /admin · /apps/*
                  </text>
                </g>

                {/* Arrow: Client -> Traefik */}
                <line
                  x1="162"
                  y1="199"
                  x2="216"
                  y2="199"
                  stroke="#0860E6"
                  strokeWidth="1.6"
                  markerEnd={`url(#${arrowCobaltId})`}
                />

                {/* Interactive Node 1: Traefik */}
                <g
                  className={`topo-node${
                    selectedNode === 'traefik' ? ' is-selected' : ''
                  }`}
                  tabIndex={0}
                  role="button"
                  aria-label={TOPOLOGY_NODES.traefik.ariaLabel}
                  aria-pressed={selectedNode === 'traefik'}
                  onClick={() => setSelectedNode('traefik')}
                  onMouseEnter={() => setSelectedNode('traefik')}
                  onFocus={() => setSelectedNode('traefik')}
                  onKeyDown={(event) => handleNodeKeyDown(event, 'traefik')}
                >
                  <rect
                    className="node-outline"
                    x="220"
                    y="118"
                    width="168"
                    height="162"
                    rx="3"
                    fill="#FFFFFF"
                    stroke="#0A1220"
                    strokeWidth="1.5"
                  />
                  <rect
                    x="220"
                    y="118"
                    width="168"
                    height="26"
                    rx="2"
                    fill="#0A1220"
                  />
                  <text
                    x="232"
                    y="135"
                    fill="#FFFFFF"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fontSize="10"
                    fontWeight="600"
                  >
                    01 // EDGE ROUTER
                  </text>
                  <text
                    x="232"
                    y="168"
                    fill="#0A1220"
                    fontFamily="-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, sans-serif"
                    fontSize="15.5"
                    fontWeight="700"
                  >
                    Traefik
                  </text>
                  <text
                    x="232"
                    y="189"
                    fill="#475569"
                    fontFamily="-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, sans-serif"
                    fontSize="11.5"
                  >
                    同域反向代理与分发
                  </text>
                  <line x1="232" y1="202" x2="376" y2="202" stroke="#E2E8F0" />
                  <text
                    x="232"
                    y="221"
                    fill="#0860E6"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fontSize="10.5"
                  >
                    /apps/* → Sandbox
                  </text>
                  <text
                    x="232"
                    y="241"
                    fill="#0860E6"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fontSize="10.5"
                  >
                    /admin → Core
                  </text>
                  <text
                    x="232"
                    y="262"
                    fill="#64748B"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fontSize="10"
                  >
                    TLS · Health Probe
                  </text>
                </g>

                {/* Express Overhead Route: Traefik -> Plugin Sandboxes */}
                <path
                  d="M 388 134 L 418 134 L 418 60 L 720 60 L 720 112 L 748 112"
                  fill="none"
                  stroke="#0860E6"
                  strokeWidth="1.6"
                  markerEnd={`url(#${arrowCobaltId})`}
                />
                <rect
                  x="514"
                  y="50"
                  width="116"
                  height="20"
                  rx="2"
                  fill="#FFFFFF"
                  stroke="#C7DDFC"
                  strokeWidth="1"
                />
                <text
                  x="572"
                  y="64"
                  textAnchor="middle"
                  fill="#0860E6"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  fontSize="9.5"
                  fontWeight="600"
                >
                  /apps/* FORWARD
                </text>

                {/* Straight Route: Traefik -> AILAB Core */}
                <line
                  x1="388"
                  y1="164"
                  x2="452"
                  y2="164"
                  stroke="#0860E6"
                  strokeWidth="1.6"
                  markerEnd={`url(#${arrowCobaltId})`}
                />
                <text
                  x="420"
                  y="156"
                  textAnchor="middle"
                  fill="#0860E6"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  fontSize="9.5"
                  fontWeight="600"
                >
                  /admin
                </text>

                {/* Interactive Node 2: AILAB Core */}
                <g
                  className={`topo-node${
                    selectedNode === 'core' ? ' is-selected' : ''
                  }`}
                  tabIndex={0}
                  role="button"
                  aria-label={TOPOLOGY_NODES.core.ariaLabel}
                  aria-pressed={selectedNode === 'core'}
                  onClick={() => setSelectedNode('core')}
                  onMouseEnter={() => setSelectedNode('core')}
                  onFocus={() => setSelectedNode('core')}
                  onKeyDown={(event) => handleNodeKeyDown(event, 'core')}
                >
                  <rect
                    className="node-outline"
                    x="456"
                    y="88"
                    width="232"
                    height="122"
                    rx="3"
                    fill="#FFFFFF"
                    stroke="#0860E6"
                    strokeWidth="1.4"
                  />
                  <rect
                    x="456"
                    y="88"
                    width="232"
                    height="24"
                    rx="2"
                    fill="#F0F6FF"
                  />
                  <text
                    x="468"
                    y="104"
                    fill="#0860E6"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fontSize="10"
                    fontWeight="600"
                  >
                    02 // CONTROL PLANE
                  </text>
                  <text
                    x="468"
                    y="132"
                    fill="#0A1220"
                    fontFamily="-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, sans-serif"
                    fontSize="15"
                    fontWeight="700"
                  >
                    AILAB Core
                  </text>
                  <text
                    x="468"
                    y="153"
                    fill="#475569"
                    fontFamily="-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, sans-serif"
                    fontSize="11.5"
                  >
                    管理控制台 · OAuth2+PKCE SSO
                  </text>
                  <text
                    x="468"
                    y="173"
                    fill="#475569"
                    fontFamily="-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, sans-serif"
                    fontSize="11.5"
                  >
                    Plugin ZIP 2.0 解析与容器编排
                  </text>
                  <text
                    x="468"
                    y="195"
                    fill="#64748B"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fontSize="10"
                  >
                    只读脱敏日志 · 增量配置轮换
                  </text>
                </g>

                {/* Dashed Route: AILAB Core -> Plugin Sandboxes */}
                <line
                  x1="688"
                  y1="164"
                  x2="748"
                  y2="164"
                  stroke="#475569"
                  strokeWidth="1.4"
                  strokeDasharray="4 3"
                  markerEnd={`url(#${arrowSlateId})`}
                />
                <text
                  x="718"
                  y="156"
                  textAnchor="middle"
                  fill="#475569"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  fontSize="9.5"
                  fontWeight="600"
                >
                  SSO
                </text>

                {/* Dashed Emerald Route: Installer -> AILAB Core */}
                <line
                  x1="572"
                  y1="248"
                  x2="572"
                  y2="214"
                  stroke="#0E8A52"
                  strokeWidth="1.6"
                  strokeDasharray="4 3"
                  markerEnd={`url(#${arrowEmeraldId})`}
                />
                <text
                  x="582"
                  y="234"
                  fill="#0E8A52"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  fontSize="9.5"
                  fontWeight="600"
                >
                  SLSA VERIFY
                </text>

                {/* Interactive Node 3: Installer · SLSA */}
                <g
                  className={`topo-node${
                    selectedNode === 'installer' ? ' is-selected' : ''
                  }`}
                  tabIndex={0}
                  role="button"
                  aria-label={TOPOLOGY_NODES.installer.ariaLabel}
                  aria-pressed={selectedNode === 'installer'}
                  onClick={() => setSelectedNode('installer')}
                  onMouseEnter={() => setSelectedNode('installer')}
                  onFocus={() => setSelectedNode('installer')}
                  onKeyDown={(event) => handleNodeKeyDown(event, 'installer')}
                >
                  <rect
                    className="node-outline"
                    x="456"
                    y="248"
                    width="232"
                    height="122"
                    rx="3"
                    fill="#FFFFFF"
                    stroke="#0E8A52"
                    strokeWidth="1.4"
                  />
                  <rect
                    x="456"
                    y="248"
                    width="232"
                    height="24"
                    rx="2"
                    fill="#ECFDF5"
                  />
                  <text
                    x="468"
                    y="264"
                    fill="#0E8A52"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fontSize="10"
                    fontWeight="600"
                  >
                    03 // UPGRADE ENGINE
                  </text>
                  <text
                    x="468"
                    y="292"
                    fill="#0A1220"
                    fontFamily="-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, sans-serif"
                    fontSize="15"
                    fontWeight="700"
                  >
                    Installer · SLSA
                  </text>
                  <text
                    x="468"
                    y="313"
                    fill="#475569"
                    fontFamily="-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, sans-serif"
                    fontSize="11.5"
                  >
                    GitHub Release 来源证明验签
                  </text>
                  <text
                    x="468"
                    y="333"
                    fill="#475569"
                    fontFamily="-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, sans-serif"
                    fontSize="11.5"
                  >
                    一键在线升级与故障自动回滚
                  </text>
                  <rect
                    x="468"
                    y="342"
                    width="166"
                    height="20"
                    rx="2"
                    fill="#ECFDF5"
                    stroke="#B5E4CC"
                  />
                  <text
                    x="476"
                    y="356"
                    fill="#0E8A52"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fontSize="9.5"
                    fontWeight="600"
                  >
                    SLSA PROVENANCE: VERIFIED
                  </text>
                </g>

                {/* Interactive Node 4: Plugin Sandboxes */}
                <g
                  className={`topo-node${
                    selectedNode === 'sandbox' ? ' is-selected' : ''
                  }`}
                  tabIndex={0}
                  role="button"
                  aria-label={TOPOLOGY_NODES.sandbox.ariaLabel}
                  aria-pressed={selectedNode === 'sandbox'}
                  onClick={() => setSelectedNode('sandbox')}
                  onMouseEnter={() => setSelectedNode('sandbox')}
                  onFocus={() => setSelectedNode('sandbox')}
                  onKeyDown={(event) => handleNodeKeyDown(event, 'sandbox')}
                >
                  <rect
                    className="node-outline"
                    x="752"
                    y="78"
                    width="336"
                    height="148"
                    rx="3"
                    fill="#FFFFFF"
                    stroke="#0A1220"
                    strokeWidth="1.4"
                  />
                  <rect
                    x="752"
                    y="78"
                    width="336"
                    height="24"
                    rx="2"
                    fill="#F1F5FA"
                  />
                  <text
                    x="764"
                    y="94"
                    fill="#0A1220"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fontSize="10"
                    fontWeight="600"
                  >
                    04 // PLUGIN SANDBOXES (RO-ROOTFS · NON-ROOT)
                  </text>

                  <rect
                    x="766"
                    y="112"
                    width="308"
                    height="46"
                    rx="2"
                    fill="#F7F9FC"
                    stroke="#E2E8F0"
                  />
                  <circle cx="780" cy="129" r="3.5" fill="#0E8A52" />
                  <text
                    x="792"
                    y="133"
                    fill="#0A1220"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fontSize="11"
                    fontWeight="600"
                  >
                    {truncateLabel(firstApp.url, 28)}
                  </text>
                  <text
                    x="1064"
                    y="133"
                    textAnchor="end"
                    fill="#64748B"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fontSize="10"
                  >
                    {formatAppVersion(firstApp.version)}
                  </text>
                  <text
                    x="792"
                    y="149"
                    fill="#64748B"
                    fontFamily="-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, sans-serif"
                    fontSize="10.5"
                  >
                    {truncateLabel(firstApp.name, 16)} · 只读沙箱
                  </text>

                  <rect
                    x="766"
                    y="168"
                    width="308"
                    height="46"
                    rx="2"
                    fill="#F7F9FC"
                    stroke="#E2E8F0"
                  />
                  <circle cx="780" cy="185" r="3.5" fill="#0E8A52" />
                  <text
                    x="792"
                    y="189"
                    fill="#0A1220"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fontSize="11"
                    fontWeight="600"
                  >
                    {truncateLabel(secondApp.url, 28)}
                  </text>
                  <text
                    x="1064"
                    y="189"
                    textAnchor="end"
                    fill="#64748B"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fontSize="10"
                  >
                    {formatAppVersion(secondApp.version)}
                  </text>
                  <text
                    x="792"
                    y="205"
                    fill="#64748B"
                    fontFamily="-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, sans-serif"
                    fontSize="10.5"
                  >
                    {truncateLabel(secondApp.name, 16)} · 只读非特权沙箱
                  </text>
                </g>

                {/* Straight Vertical Route: Sandboxes -> Storage */}
                <line
                  x1="920"
                  y1="226"
                  x2="920"
                  y2="254"
                  stroke="#0860E6"
                  strokeWidth="1.6"
                  markerEnd={`url(#${arrowCobaltId})`}
                />
                <text
                  x="930"
                  y="244"
                  fill="#0860E6"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  fontSize="9.5"
                  fontWeight="600"
                >
                  PG + /data
                </text>

                {/* Interactive Node 5: PostgreSQL & /data */}
                <g
                  className={`topo-node${
                    selectedNode === 'storage' ? ' is-selected' : ''
                  }`}
                  tabIndex={0}
                  role="button"
                  aria-label={TOPOLOGY_NODES.storage.ariaLabel}
                  aria-pressed={selectedNode === 'storage'}
                  onClick={() => setSelectedNode('storage')}
                  onMouseEnter={() => setSelectedNode('storage')}
                  onFocus={() => setSelectedNode('storage')}
                  onKeyDown={(event) => handleNodeKeyDown(event, 'storage')}
                >
                  <rect
                    className="node-outline"
                    x="752"
                    y="258"
                    width="336"
                    height="112"
                    rx="3"
                    fill="#FFFFFF"
                    stroke="#0860E6"
                    strokeWidth="1.4"
                  />
                  <rect
                    x="752"
                    y="258"
                    width="336"
                    height="24"
                    rx="2"
                    fill="#F0F6FF"
                  />
                  <text
                    x="764"
                    y="274"
                    fill="#0860E6"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fontSize="10"
                    fontWeight="600"
                  >
                    05 // POSTGRESQL &amp; /DATA ISOLATED STORAGE
                  </text>

                  <rect
                    x="766"
                    y="294"
                    width="148"
                    height="64"
                    rx="2"
                    fill="#F7F9FC"
                    stroke="#E2E8F0"
                  />
                  <text
                    x="776"
                    y="313"
                    fill="#0A1220"
                    fontFamily="-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, sans-serif"
                    fontSize="12.5"
                    fontWeight="700"
                  >
                    PostgreSQL 独立库
                  </text>
                  <text
                    x="776"
                    y="331"
                    fill="#0860E6"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fontSize="10.5"
                  >
                    db_&lt;app_slug&gt;
                  </text>
                  <text
                    x="776"
                    y="347"
                    fill="#64748B"
                    fontFamily="-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, sans-serif"
                    fontSize="10"
                  >
                    按插件自动隔离授权
                  </text>

                  <rect
                    x="926"
                    y="294"
                    width="148"
                    height="64"
                    rx="2"
                    fill="#F7F9FC"
                    stroke="#E2E8F0"
                  />
                  <text
                    x="936"
                    y="313"
                    fill="#0A1220"
                    fontFamily="-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, sans-serif"
                    fontSize="12.5"
                    fontWeight="700"
                  >
                    /data 持久化卷
                  </text>
                  <text
                    x="936"
                    y="331"
                    fill="#0860E6"
                    fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                    fontSize="10.5"
                  >
                    /data/&lt;app_slug&gt;
                  </text>
                  <text
                    x="936"
                    y="347"
                    fill="#64748B"
                    fontFamily="-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, sans-serif"
                    fontSize="10"
                  >
                    卸载保留 / 复用 / 销毁
                  </text>
                </g>
              </svg>
            </div>

            {/* Interactive Node Specification Strip */}
            <div className="topo-spec-strip" aria-live="polite">
              <div
                className="topo-node-pills"
                role="tablist"
                aria-label="选择架构节点查看规格"
              >
                <span className="topo-pills-hint">NODE INSPECTOR:</span>
                {TOPOLOGY_NODE_ORDER.map((nodeId) => {
                  const spec = TOPOLOGY_NODES[nodeId];
                  const isActive = selectedNode === nodeId;
                  return (
                    <button
                      key={nodeId}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      className={`topo-pill-btn${isActive ? ' is-active' : ''}`}
                      onClick={() => setSelectedNode(nodeId)}
                    >
                      {spec.pillLabel}
                    </button>
                  );
                })}
              </div>

              <div className="topo-detail-grid" role="tabpanel">
                <div className="topo-detail-main">
                  <div className="topo-detail-kicker">{activeSpec.kicker}</div>
                  <div className="topo-detail-name">{activeSpec.name}</div>
                  <p className="topo-detail-desc">{activeSpec.desc}</p>
                </div>
                <div className="topo-detail-metric">
                  <span className="topo-m-label">ROUTING / PROTOCOL</span>
                  <span className="topo-m-val">{activeSpec.m1}</span>
                </div>
                <div className="topo-detail-metric">
                  <span className="topo-m-label">SECURITY BOUNDARY</span>
                  <span className="topo-m-val">{activeSpec.m2}</span>
                </div>
                <div className="topo-detail-metric">
                  <span className="topo-m-label">RUNTIME ROLE</span>
                  <span
                    className="topo-m-val"
                    style={{ color: 'var(--cobalt)' }}
                  >
                    {activeSpec.m3}
                  </span>
                </div>
              </div>
            </div>

            <div className="arch-legend">
              <div className="legend-items">
                <span className="legend-item">
                  <span className="legend-line-solid" />
                  业务流量 / 存储访问路径
                </span>
                <span className="legend-item">
                  <span className="legend-line-dashed" />
                  SLSA 验签升级与回滚通道
                </span>
                <span className="legend-item">
                  <span className="legend-box-sandbox" />
                  只读非特权容器沙箱边界
                </span>
              </div>
              <div>悬停或点击任意拓扑节点查看组件工程规格</div>
            </div>
          </div>

          <div className="arch-specs">
            <div className="arch-spec-cell">
              <div className="arch-spec-k">SPEC.A // HARDWARE BASELINE</div>
              <div className="arch-spec-val">2 核 2 GB+</div>
              <div className="arch-spec-desc">
                推荐运行环境，小规格云主机即可稳定运行整套编排栈。
              </div>
            </div>
            <div className="arch-spec-cell">
              <div className="arch-spec-k">SPEC.B // STATEFUL ISOLATION</div>
              <div className="arch-spec-val">独立库 + /data</div>
              <div className="arch-spec-desc">
                按需自动隔离分配，卸载支持数据保留、复用与销毁。
              </div>
            </div>
            <div className="arch-spec-cell">
              <div className="arch-spec-k">
                SPEC.C // SUPPLY CHAIN SECURITY
              </div>
              <div className="arch-spec-val">SLSA 来源验签</div>
              <div className="arch-spec-desc">
                系统一键在线升级，校验 GitHub Release 证明并支持自动回滚。
              </div>
            </div>
          </div>

          <div className="security-footnote">
            <div className="security-left">
              <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                stroke="#0E8A52"
                strokeWidth="1.6"
                aria-hidden="true"
              >
                <path d="M8 1.5L13.5 3.6V7.8C13.5 11.1 11.2 13.7 8 14.7C4.8 13.7 2.5 11.1 2.5 7.8V3.6L8 1.5Z" />
                <path d="M5.6 8.1L7.2 9.7L10.6 6.3" />
              </svg>
              <span>
                所有插件均在只读根文件系统与非特权容器沙箱内运行。
              </span>
            </div>
            <span className="security-tag">RO-ROOTFS · NON-ROOT SANDBOX</span>
          </div>
        </div>
      </div>
    </section>
  );
}
