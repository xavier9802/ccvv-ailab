// Tailwind CSS v4 pure-JS compile; only scan fixed component sources (no native scanner/postcss needed).
import { readFileSync,writeFileSync,copyFileSync } from 'node:fs';
import {createRequire} from 'node:module';
import {compile} from 'tailwindcss';
const require=createRequire(import.meta.url);
const root=new URL('../',import.meta.url);
const theme=readFileSync(require.resolve('tailwindcss/theme.css'),'utf8');
const tokens=`@theme inline { --color-background: var(--background); --color-foreground: var(--foreground); --color-card: var(--card); --color-card-foreground: var(--card-foreground); --color-primary: var(--primary); --color-primary-foreground: var(--primary-foreground); --color-secondary: var(--secondary); --color-secondary-foreground: var(--secondary-foreground); --color-accent: var(--accent); --color-accent-foreground: var(--accent-foreground); --color-muted-foreground: var(--muted-foreground); --color-ring: var(--ring); }`;
const files=['components/ui/card.tsx','components/ui/button.tsx','components/ui/input.tsx'];
const candidates=[...new Set(files.flatMap(f=>[...readFileSync(new URL(f,root),'utf8').matchAll(/'([^'\n]+)'/g)].flatMap(m=>m[1].split(/\s+/))))];
const compiler=await compile(`${theme}\n${tokens}\n@tailwind utilities;`);
writeFileSync(new URL('app/ui.generated.css',root),compiler.build(candidates));

// Serve exact reviewed SDK files, not a separately maintained duplicate.
copyFileSync(new URL('../../sdk/native/cache-handler.cjs',root),new URL('public/developer/native-cache-handler.cjs',root));
copyFileSync(new URL('../../sdk/native/runtime.mjs',root),new URL('public/developer/native-sdk.mjs',root));

copyFileSync(new URL('../../sdk/native/identity.mjs',root),new URL('public/developer/identity-sdk.mjs',root));
