---
name: ailab-app-builder
description: Build, modify, test and package deployable Next.js plugin applications for CCVV AILAB V0.8.0. Use when the user describes an app idea, asks to create an AILAB plugin/app, or wants an existing AILAB app changed and packaged. Default to Plugin ZIP 2.0 (ailab.json) via scripts/ailab.mjs (supports macOS, Windows, and Linux; stateless and host-policy-approved stateful apps); use signed NPKG3 for public marketplace publishing.
---

# AILAB App Builder Skill — V0.8.0 (Plugin ZIP 2.0)

## Goal

Turn the user's plain-language product request into a working Next.js application and a verified AILAB package. The user should not need to write code or understand ZIP/NPKG details. The agent owns implementation, tests, packaging and clear delivery reporting.

## Read first

1. docs/APP-DEVELOPMENT-STANDARD-V0.7.0.md
2. docs/APP-ZIP-1.0.md
3. apps/platform-web/public/developer/app-zip-guide.md
4. apps/platform-web/public/developer/native-builder-guide.md
5. sdk/native/README.md
6. docs/QUALITY_STANDARD.md

If working in an existing app, inspect its README, package manifest, lockfile, routes, data model and tests before editing. Preserve existing IDs, data, routing, working features and design language.

## 1. Understand the request

Translate the user's description into:
- purpose and target users;
- main user journeys and pages;
- roles and authorization;
- data to create/read/update/delete;
- whether data is local-only or must be shared across devices/users;
- external APIs and required credentials;
- mobile/PWA expectations;
- expected performance and deployment constraints.

Do not ask the user to fill a long form. Make safe, reversible assumptions and state them briefly. Ask one direct question only when a missing answer changes the architecture.

**Critical architecture question:** if persistence is not clear, ask whether records must be shared across devices or users. If no, default to App ZIP and local-only preferences/drafts where appropriate. If yes, explain that server-side database or persistent file storage requires the signed NPKG3 route and approved platform capabilities. Never fake persistence with container files, memory, or a browser-only store while implying cross-device sync.

## 2. Choose the package profile

### Default: Plugin ZIP 2.0 (`ailab.json`, Discuz!-style simple plugin)

Use for administrator-managed Next.js standalone plugins (both stateless and, when host policy enables `allowAdminUnsignedStateful`, stateful database/storage apps):
- Create with `node scripts/ailab.mjs init <slug>` (add `--with-db`, `--with-storage`, `--with-pwa` as needed);
- Only `slug`, `name`, and `version` are required in `ailab.json`; the host automatically binds the approved immutable Node.js 22 runtime (never ask the user for `runtimeDigest`);
- `basePath` is `/apps/<slug>`; PWA (`manifest.webmanifest` + `sw.js`), `sbom.spdx.json`, and `licenses/` are optional (validated automatically if present);
- Package on macOS, Windows, or Linux with `node scripts/ailab.mjs pack <dir>` (append `--docker` if native `.node` addons are used);
- Upload `dist/<slug>-<version>.zip` in the AILAB admin installer UI, review capability badges, enter encrypted config values, confirm consent, and deploy.

ZIP is unsigned (admin-admitted). Do not publish unsigned ZIPs through public marketplace workflows.

### Escalate to signed NPKG3 only when required

Use signed NPKG3 when distributing through the public curated Application Marketplace or when the target host keeps `allowAdminUnsignedStateful` disabled for stateful apps. Never create, request, store or invent a production private key.

Never confuse app packaging with platform OTA. ailab-deploy / Direct Deploy updates AILAB Core and Worker; App ZIP installs a business application.

## 3. Plan and implement

Before coding, produce a short plan in the conversation: app identity, selected package profile, routes, data approach, key dependencies, risks and tests.

For a new app:
- create a clean Next.js project or use the repository's approved starter if one exists;
- use the existing package manager and pinned versions; never mix lockfiles;
- configure output: standalone and basePath: /apps/<slug>;
- configure outputFileTracingRoot correctly for a monorepo;
- use Node.js server runtime; do not assume Edge runtime support;
- prefer Server Components, use Client Components only for interactive islands;
- validate every server action/API input and enforce app-level authentication/authorization;
- implement responsive UI, empty/loading/error states, accessible keyboard behavior and a coherent design system;
- implement PWA by default, with all scope and caches confined to the app path;
- implement /api/health using sdk/native/runtime.mjs healthResponse() where possible;
- never fabricate successful backend operations or persistent storage.

For an existing app, preserve behavior and data; add regression tests before changing risky flows.

## 4. Security and configuration

- No production secrets, signing keys, database URLs, user data or tokens in source, browser bundles, build arguments, logs, SBOM or ZIP.
- Declare only configuration names in the manifest. The administrator enters values through the encrypted AILAB configuration ingress.
- Do not use NEXT_PUBLIC_* for secrets.
- Do not add arbitrary Docker options, host paths, ports, shell hooks, commands, images, capabilities or networks.
- Do not cache authenticated responses, user data, health endpoints or API mutations in the Service Worker.
- A shared origin is not a strong security boundary. Do not install untrusted third-party code on the same origin.

## 5. Test and prepare evidence

Run the app's actual test suite and relevant gates:
- lint/typecheck where the project defines them;
- unit/integration tests for core flows;
- production build;
- API and /api/health tests;
- deep-link refresh and static asset tests under the exact basePath;
- PWA manifest, icon, service-worker scope, offline fallback and cache-boundary tests;
- authorization, validation, CSRF and secret-leak checks;
- performance and resource checks under docs/QUALITY_STANDARD.md.

Do not report a fixture as a real SBOM, browser test, Docker test or production acceptance. The root AILAB package does not define a universal quality:check script; run it only if the selected Starter/DevKit actually provides it.

Generate a real SPDX 2.2/2.3 SBOM from the resolved dependency tree and review license notices. native-builder checks that the SBOM is non-empty and structurally plausible; it does not generate or approve it. If the SBOM or license review is missing, packaging is BLOCKED.

## 6. Build and package App ZIP

The official builder tools are in the AILAB repository. Run them on a disposable, non-root Linux AMD64 environment with Node.js 22. The builder is not a sandbox: prepare --build executes project build scripts. Only build reviewed source, and never expose production credentials, platform OTA keys or Docker Socket.

Assume:
- WORKSPACE: absolute workspace root;
- PROJECT: app path relative to workspace, or . for a standalone project;
- NPKG3_MANIFEST: app's Native Builder input manifest (platform: 0.5.x);
- REVIEWED_SBOM: real reviewed SPDX file;
- OUT: a new output directory that does not already exist.

Run from the AILAB tools repository root:

~~~bash
node scripts/native-builder.mjs doctor "$WORKSPACE" "$PROJECT" "$NPKG3_MANIFEST"

node scripts/native-builder.mjs prepare \
  "$WORKSPACE" "$PROJECT" "$NPKG3_MANIFEST" \
  "$REVIEWED_SBOM" "$OUT" --build --install

node scripts/app-zip.mjs pack \
  "$OUT/stage" "$OUT/manifest.json" "$OUT/app.zip"

node scripts/app-zip.mjs inspect "$OUT/app.zip"
sha256sum "$OUT/app.zip"
~~~

Notes:
- doctor is read-only preflight; it does not prove a build will succeed.
- prepare requires Linux AMD64, Node 22, non-root; --install requires --build. npm uses npm ci; pnpm uses pnpm install --frozen-lockfile.
- The output directory must be fresh and outside the source workspace.
- The approved runtime digest must come from the actual platform trust policy. Never copy the all-zero example or invent a digest.
- Inspect review.json, the staged payload, licenses/, sbom.spdx.json and the final ZIP. Record both package SHA-256 and manifest SHA-256.
- app-zip inspect must report App ZIP 1.0, unsigned: true, the expected app identity, package digest and manifest digest.

If the required external build environment, approved runtime digest or real SBOM is unavailable, stop and report the exact blocker. Do not produce a package labelled deployable.

## 7. Admin installation and updates

Give the user the verified ZIP and concise installation steps:
1. AILAB Admin → 应用安装与发行中心.
2. Select the ZIP, review app identity/version/config declarations.
3. Review source, dependencies, SBOM and licenses; explicitly accept the administrator trust prompt.
4. Enter required configuration values in the admin UI, never into the package.
5. Wait for server validation, runtime digest, capacity, extraction, health, PWA and public route checks.

For upgrades, preserve the same app ID, slug, basePath and kind; increment the strict three-part version. App ZIP updates are for stateless apps and cause brief downtime. Verify the update and rollback paths when available. Do not retry blindly if a job enters NEEDS_ATTENTION.

## 8. Delivery report

Return:
- app purpose and implemented journeys;
- source location/commit;
- app ID, slug, version and basePath;
- selected package profile and why;
- ZIP link only if the exact artifact exists;
- package SHA-256 and manifest SHA-256;
- SBOM/license review status;
- tests with explicit PASS, FAIL, BLOCKED or NOT_RUN;
- installation/update/rollback instructions;
- limitations and remaining manual checks.

Never say deployed successfully unless the target AILAB host actually installed the package and passed its health check. Never claim the agent has created or used a production signing key.
