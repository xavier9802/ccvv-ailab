// Marketplace descriptors are reviewed metadata, NOT a trust grant.
// Format 1 requires signed NPKG packages; Format 2 supports admin-reviewed
// team Plugin ZIP 2.0 (.zip) releases verified by exact SHA-256 and manifestDigest.
import { configurationSchema } from './app-config.mjs';
import { MAX_PACKAGE } from './npkg2.mjs';
import { canonicalEqual } from './selfhost.mjs';

const fail = (c) => {
  throw Error(c);
};
const str = (v, re, max) => typeof v === 'string' && v.length <= max && re.test(v);

export const repoValid = (v) =>
  str(v, /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/, 140) &&
  !v.split('/').some((x) => x.endsWith('.') || x.includes('..'));

export const versionValid = (v) => str(v, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/, 32);

export function compareVersions(a, b) {
  if (!versionValid(a) || !versionValid(b)) fail('MARKET_VERSION_INVALID');
  const x = a.split('.').map(BigInt);
  const y = b.split('.').map(BigInt);
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  }
  return 0;
}

export function releaseDescriptor(d) {
  const fields = 'appId,asset,configuration,description,format,keyId,kind,manifestDigest,name,repository,sha256,size,tag,version';
  if (
    !d ||
    typeof d !== 'object' ||
    Array.isArray(d) ||
    Object.keys(d).sort().join(',') !== fields ||
    ![1, 2].includes(d.format) ||
    !repoValid(d.repository) ||
    !versionValid(d.version) ||
    d.tag !== 'v' + d.version ||
    d.asset?.includes('..') ||
    !str(d.appId, /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*){2,}$/, 100) ||
    !str(d.keyId, /^[A-Za-z0-9_-]+$/, 64) ||
    !str(d.sha256, /^[a-f0-9]{64}$/, 64) ||
    !str(d.manifestDigest, /^[a-f0-9]{64}$/, 64) ||
    !['native', 'static'].includes(d.kind) ||
    !Number.isSafeInteger(d.size) ||
    d.size < 16 ||
    d.size > (d.kind === 'static' ? 50 * 1024 ** 2 : MAX_PACKAGE) ||
    typeof d.name !== 'string' ||
    !d.name.trim() ||
    d.name.length > 80 ||
    typeof d.description !== 'string' ||
    d.description.length > 500
  ) {
    fail('MARKET_DESCRIPTOR_INVALID');
  }

  if (d.format === 1) {
    if (!str(d.asset, /^[A-Za-z0-9][A-Za-z0-9._-]*\.npkg$/, 128)) {
      fail('MARKET_DESCRIPTOR_INVALID');
    }
  } else {
    if (!str(d.asset, /^[A-Za-z0-9][A-Za-z0-9._-]*\.zip$/, 128) || d.kind !== 'native' || d.keyId !== 'admin-upload') {
      fail('MARKET_DESCRIPTOR_INVALID');
    }
  }

  const configuration = configurationSchema(d.configuration);
  if (d.kind === 'static' && configuration.length) fail('MARKET_DESCRIPTOR_INVALID');

  return {
    format: d.format,
    repository: d.repository,
    tag: d.tag,
    asset: d.asset,
    appId: d.appId,
    version: d.version,
    name: d.name,
    description: d.description,
    kind: d.kind,
    keyId: d.keyId,
    sha256: d.sha256,
    manifestDigest: d.manifestDigest,
    size: d.size,
    configuration,
  };
}

export function releaseUrl(d) {
  d = releaseDescriptor(d);
  return 'https://github.com/' + d.repository + '/releases/download/' + d.tag + '/' + d.asset;
}

export function checkReleaseBinding(d, info) {
  d = releaseDescriptor(d);
  const m = info.index.manifest;
  const expectedManifestDigest = d.format === 2 ? info.manifestDigest : info.packageDigest;
  if (d.format === 1 && info.unsigned) fail('MARKET_SIGNED_INDEX_MISMATCH');
  if (d.format === 2 && (!info.unsigned || info.formatVersion !== 2 || d.sha256 !== info.packageDigest)) {
    fail('MARKET_SIGNED_INDEX_MISMATCH');
  }
  if (
    d.appId !== m.id ||
    d.version !== m.version ||
    d.name !== m.name ||
    d.description !== m.description ||
    d.kind !== m.kind ||
    d.keyId !== info.keyId ||
    d.manifestDigest !== expectedManifestDigest ||
    JSON.stringify(d.configuration) !== JSON.stringify(configurationSchema(m.configuration ?? []))
  ) {
    fail('MARKET_SIGNED_INDEX_MISMATCH');
  }
  return true;
}

export function marketPlan(s, d) {
  d = releaseDescriptor(d);
  const a = s.apps.find((x) => x.id === d.appId);
  if (!a) return { operation: 'install' };
  if (
    !a.installer ||
    a.managed?.status !== 'RUNNING' ||
    !a.releaseArchive ||
    a.installer.kind !== d.kind ||
    a.installer.keyId !== d.keyId ||
    (a.installer.database && !(a.installer.dbSchema?.dataVersion || a.installer.dbDataVersion)) ||
    (a.installer.storage && !a.installer.storage.dataVersion)
  ) {
    return { operation: null, reason: 'MARKET_BASELINE_UNSUPPORTED' };
  }
  if (compareVersions(d.version, a.version) <= 0) return { operation: null, reason: 'MARKET_NOT_NEWER' };
  return {
    operation: 'upgrade',
    appId: a.id,
    baselineDigest: a.installer.manifestDigest,
    baselineVersion: a.version,
  };
}

export function verifyMarketJob(s, j) {
  const d = releaseDescriptor(j.marketRelease);
  const row = (s.marketplace ?? []).find((r) => r.id === j.marketId && r.enabled === true);
  if (!row || !canonicalEqual(releaseDescriptor(row.release), d)) {
    fail('MARKET_RELEASE_WITHDRAWN');
  }
  const plan = marketPlan(s, d);
  if (
    plan.operation !== j.operation ||
    plan.appId !== j.appId ||
    plan.baselineDigest !== j.baselineDigest ||
    plan.baselineVersion !== j.baselineVersion
  ) {
    fail('MARKET_BASELINE_CHANGED');
  }
  return d;
}
