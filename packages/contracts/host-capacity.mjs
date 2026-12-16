// Shared host capacity profiles and memory info helpers used by both Core and Selfhost Worker.
import { readFile } from 'node:fs/promises';

export const HOST_PROFILES = {
  'lite-2c2g': {
    profile: 'lite-2c2g',
    label: 'Lite 2C2G（轻量单机）',
    maxApps: 0,
    maxMemoryMiB: 2048,
    maxCpu: 2.4,
    minFreeMiB: 192,
    maxAppMemoryMiB: 512,
    maxAppCpu: 1.0,
    maxInstalled: 0,
    pluginSwapMiB: 128,
  },
  'standard-4c8g': {
    profile: 'standard-4c8g',
    label: 'Standard 4C8G（标准团队）',
    maxApps: 0,
    maxMemoryMiB: 5120,
    maxCpu: 3.2,
    minFreeMiB: 384,
    maxAppMemoryMiB: 2048,
    maxAppCpu: 2.0,
    maxInstalled: 0,
    pluginSwapMiB: 128,
  },
  'pro-8c16g': {
    profile: 'pro-8c16g',
    label: 'Pro 8C16G（高配单机）',
    maxApps: 0,
    maxMemoryMiB: 12288,
    maxCpu: 6.4,
    minFreeMiB: 512,
    maxAppMemoryMiB: 2048,
    maxAppCpu: 4.0,
    maxInstalled: 0,
    pluginSwapMiB: 0,
  },
};

export function liteCapacityLimits(env = process.env) {
  const profileKey =
    typeof env?.NP_HOST_PROFILE === 'string' && Object.hasOwn(HOST_PROFILES, env.NP_HOST_PROFILE.trim())
      ? env.NP_HOST_PROFILE.trim()
      : 'lite-2c2g';
  const base = HOST_PROFILES[profileKey];
  const posInt = (v, def, min, max) => {
    if (v === undefined || v === null || String(v).trim() === '') return def;
    const n = Number(v);
    return Number.isInteger(n) && n >= min && n <= max ? n : def;
  };
  const posNum = (v, def, min, max) => {
    if (v === undefined || v === null || String(v).trim() === '') return def;
    const n = Number(v);
    return Number.isFinite(n) && n >= min && n <= max ? n : def;
  };
  const maxMemoryMiB = posInt(env?.NP_LITE_MAX_MEMORY_MIB, base.maxMemoryMiB, 256, 32768);
  const maxCpu = posNum(env?.NP_LITE_MAX_CPU, base.maxCpu, 0.5, 32);
  return {
    profile: base.profile,
    label: base.label,
    maxApps: posInt(env?.NP_LITE_MAX_APPS, base.maxApps, 0, 64),
    maxMemoryMiB,
    maxCpu,
    minFreeMiB: posInt(env?.NP_HOST_MIN_FREE_MIB, base.minFreeMiB, 128, 2048),
    maxAppMemoryMiB: Math.min(posInt(env?.NP_MAX_APP_MEMORY_MIB, base.maxAppMemoryMiB, 128, 2048), maxMemoryMiB),
    maxAppCpu: Math.min(posNum(env?.NP_MAX_APP_CPU, base.maxAppCpu, 0.1, 4.0), maxCpu),
    maxInstalled: posInt(env?.NP_MAX_INSTALLED_APPS, base.maxInstalled, 0, 256),
    pluginSwapMiB: posInt(env?.NP_PLUGIN_SWAP_MIB, base.pluginSwapMiB, 0, 512),
  };
}

export const hostCapacityLimits = liteCapacityLimits;

export function parseMemInfo(rawText) {
  if (typeof rawText !== 'string' || !rawText) return null;
  const totalKb = Number(rawText.match(/^MemTotal:\s+(\d+)/m)?.[1]);
  const availKb = Number(rawText.match(/^MemAvailable:\s+(\d+)/m)?.[1]);
  const swapTotalKb = Number(rawText.match(/^SwapTotal:\s+(\d+)/m)?.[1]);
  const swapFreeKb = Number(rawText.match(/^SwapFree:\s+(\d+)/m)?.[1]);
  if (!Number.isFinite(availKb)) return null;
  return {
    memTotalMiB: Number.isFinite(totalKb) ? Math.round(totalKb / 1024) : null,
    memAvailableMiB: Math.round(availKb / 1024),
    swapTotalMiB: Number.isFinite(swapTotalKb) ? Math.round(swapTotalKb / 1024) : 0,
    swapFreeMiB: Number.isFinite(swapFreeKb) ? Math.round(swapFreeKb / 1024) : 0,
  };
}

export async function readHostMemInfo() {
  try {
    return parseMemInfo(await readFile('/proc/meminfo', 'utf8'));
  } catch {
    return null;
  }
}
