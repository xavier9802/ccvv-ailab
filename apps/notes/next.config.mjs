import {basePath} from '../../packages/contracts/routing.mjs';
import { fileURLToPath } from 'node:url';
const path=basePath(process.env.APP_BASE_PATH||'');if(path&&path!=='/apps/notes')throw Error('BUILD_MANIFEST_PATH_MISMATCH');
export default {
  output: 'standalone',
  basePath: path,
  env: { NEXT_PUBLIC_APP_BASE_PATH: path },
  outputFileTracingRoot: fileURLToPath(new URL('../..', import.meta.url)),
  poweredByHeader: false
};
