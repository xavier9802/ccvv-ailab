export const operations = Object.freeze(['install','enable','disable','uninstall']);
export const terminal = new Set(['SUCCEEDED','FAILED','NEEDS_ATTENTION']);
export const desiredFor = Object.freeze({install:'ENABLED',enable:'ENABLED',disable:'DISABLED',uninstall:'UNINSTALLED'});
