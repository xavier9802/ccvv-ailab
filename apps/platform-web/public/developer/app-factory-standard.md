# AILAB Developer Standard 6.0 / App Factory 1.0

Compatibility baseline: CCVV AILAB 0.6.0, source f285ea992b0db6a72f198a1cd5dc280957e729c4. This standard does not change the runtime ABI or enable Fleet pilot. Professional developers and agents use the same contracts.

## 1. Architecture and scope

Choose static export for browser-only tools; choose Next.js standalone for server APIs, AI or server rendering; add approved database/storage/config profiles only when needed. Registered external apps retain their independent deployment. Only trusted first-party applications may share the platform origin. Cookie paths do not isolate untrusted scripts. No shared AI gateway, arbitrary Docker, automatic ORM migration, cross-node state migration or HA is promised.

Use Node.js 22, Linux AMD64, locked npm v2/v3 or exact pnpm, Next.js standalone for Native, app-specific basePath. TypeScript, App Router, shadcn/ui and Tailwind are recommended rather than installer requirements. Keep build and signing off production. Pin tools and review licenses.

## 2. Contract reference

Canonical validator: packages/contracts/npkg2.mjs (validateIndex), app-pwa.mjs, app-config.mjs, app-storage.mjs, app-db-schema.mjs and native-layout.mjs. Do not confuse the legacy registration manifest, NPKG manifest and browser Web Manifest.

- ID: reverse-domain, at least three lowercase segments, max 100 chars; slug 2–40 ASCII chars starting with letter, lowercase letters/digits/hyphens. Stable numeric SemVer only. Name 1–80 chars, description max 500. basePath exactly /apps/<slug>.
- NPKG3 platform remains 0.5.x; Native runtime ailab-node22-v1, nonzero 64-hex approved registry digest, linux/amd64, memory 128–320 MiB, CPU 0.1–0.5. Entry relative server.js or supported nested standalone path. Never invent an approved digest. Static omits runtime fields.
- Native stateless:true omits database; stateless:false requires database:postgresql. File storage can be declared separately: quotaMiB 64–1024, cache boolean, optional dataVersion. Remote pilot rejects database/storage/config and is not a production target.
- Configuration: up to 32 named declarations {name,required,secret}; APP_* (except reserved names) or supported named model API keys. No values or secrets in Manifest. Permissions must be approved by installer publisher policy.
- dbSchema: signed additive migrations, consecutive revision, createTable or addColumn (nullable only); no arbitrary package SQL. Stateful upgrades require reviewed dataVersion compatibility and backup/restore. See canonical contracts.
- PWA required for 0.5.x NPKG3: manifest and serviceWorker exact app paths. Web Manifest scope/id /apps/<slug>/, start_url inside scope, standalone display, local 192/512 icons. Scope fetch handlers too; never cache auth/API/private SSR or user data. See docs/QUALITY_STANDARD.md.
- Package limits: 200 MiB compressed, 384 MiB raw, 96 MiB/file, 4 MiB header, 12,000 files. Host limits can be stricter. Include reviewed licenses and real SPDX SBOM. No production credentials, host hooks or arbitrary mounts.

## 3. Application development

Design business journey, data/permissions and performance budget first; default Static First and PWA First. Establish ID, slug, version and approved resource profile. Native Next config output:standalone and fixed basePath; use traced root for monorepos. Preserve all app URLs including fetch, static assets and SW registration. Use server-only runtime SDK for healthResponse(), databaseUrl() and dataDirectory(). Implement actual DB readiness when enabled. Use identity SDK only for explicitly granted roles; business authorization stays in app. For caches see guide.md; no distributed cache guarantee.

## 4. Release lifecycle

Use Native Builder 3.0 doctor -> prepare -> independently reviewed reviewSha256 -> seal. The trusted signer checks app-specific publisher and permissions, digest and full extraction. Build runner must not see signing key, production secret or platform OTA key. See native-builder-guide.md for exact commands. A signing capability is not proof of quality; require functional, security, PWA, resource and migration evidence. Candidate/test keys cannot be silently trusted by production.

Install via Applications Installer with signed .npkg; optional marketplace descriptor from scripts/app-release.mjs. Public GitHub stable tag vX.Y.Z and exact package/ailab-release.json, administrator review, no mutable same-version assets. Private apps can use upload. Platform ailab-deploy.zip and stable.json are NOT application artifacts.

## 5. Version and acceptance

Keep app identity/slug/kind/publisher; increase numeric SemVer. Preserve previous signed archive, document downtime and data compatibility. Test upgrade and rollback on isolated host, actual HTTPS/PWA, API, DB permission and resource budget. Never clear uncertain task locks or delete business data automatically. Record PASS/FAIL/BLOCKED/NOT_RUN with actual evidence; only passed scope may be called ready.

## 6. App Factory pilot

Source entry: scripts/app-factory.mjs and skills/ailab-app-builder/SKILL.md (when delivered together in the App Factory development branch). CLI is a developer/agent wrapper, not a hosted build service. A starter is not a complete business product. Initial native starter does not ship a ready lockfile or SBOM; resolve and review actual dependencies before building. No private key generation/trust change on behalf of users. Signing requires a separately provisioned, trusted operator environment; actual unattended signing integration and production acceptance are separate gates.
