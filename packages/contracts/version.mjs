// Single source of truth for platform/release metadata.
export const PLATFORM_VERSION = '0.4.0-alpha';
export const RELEASE_CHANNEL = 'alpha';

export function releaseVersion() {
  return PLATFORM_VERSION;
}
