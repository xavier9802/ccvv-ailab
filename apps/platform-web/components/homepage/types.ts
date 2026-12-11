export interface PublicApp {
  id: string;
  name: string;
  description: string;
  category: string;
  url: string;
  version: string;
  icon?: string;
}

export type AppCategory =
  | '全部'
  | '办公效率'
  | '知识管理'
  | '内容运营'
  | '开发工具'
  | '其他';

export type AppViewMode = 'grid' | 'list';

export type ControlPlaneTab = 'apps' | 'sso' | 'data' | 'logs' | 'update';

export type TopologyNodeId =
  | 'traefik'
  | 'core'
  | 'installer'
  | 'sandbox'
  | 'storage';

export type TerminalTokenTone =
  | 'plain'
  | 'dim'
  | 'ok'
  | 'blue'
  | 'amber'
  | 'redact';

export interface TerminalToken {
  text: string;
  tone?: TerminalTokenTone;
}

export type TerminalLine = readonly TerminalToken[];

export interface DeveloperStep {
  stepNumber: string;
  shortTitle: string;
  shortCmd: string;
  kicker: string;
  heading: string;
  desc: string;
  checks: readonly string[];
  termTitle: string;
  copyCmd: string;
  outputLines: readonly TerminalLine[];
}

export interface DeveloperResource {
  type: string;
  title: string;
  path: string;
  href: string;
}

export interface TopologyNodeSpec {
  id: TopologyNodeId;
  pillLabel: string;
  ariaLabel: string;
  kicker: string;
  name: string;
  desc: string;
  m1: string;
  m2: string;
  m3: string;
}
