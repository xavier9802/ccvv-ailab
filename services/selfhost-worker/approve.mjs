// Offline review helper: print exact immutable approval record; operator must review image and policy separately.
import {readFile} from 'node:fs/promises';
import {managedSpec} from '../../packages/contracts/selfhost.mjs';
const file=process.argv[2];if(!file)throw Error('Usage: approve.mjs /path/to/reviewed-manifest.json');const {appId,version,manifestDigest,image}=managedSpec(JSON.parse(await readFile(file,'utf8')));console.log(JSON.stringify({appId,version,manifestDigest,image},null,2));
