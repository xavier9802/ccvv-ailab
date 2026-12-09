import { randomBytes } from 'node:crypto';
import { initial, passwordHash } from '../lib/catalog.mjs';

const action = process.argv[2];
if (action === 'credentials') {
  const p = process.env.NP_BOOTSTRAP_PASSWORD;
  if (!p) throw Error('Set NP_BOOTSTRAP_PASSWORD privately; minimum 12 characters.');
  console.log('NP_ADMIN_PASSWORD_HASH=' + passwordHash(p));
  console.log('NP_SESSION_SECRET=' + randomBytes(48).toString('hex'));
} else if (action === 'seed-json') {
  console.log(JSON.stringify({ _id: 'platform', catalog: initial() }, null, 2));
} else {
  throw Error('Usage: setup.mjs credentials | seed-json');
}
