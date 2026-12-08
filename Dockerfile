FROM node:22-bookworm-slim AS builder
WORKDIR /repo
RUN corepack enable && corepack prepare pnpm@10.11.0 --activate
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/platform-web/package.json apps/platform-web/package.json
COPY apps/notes/package.json apps/notes/package.json
COPY services/deployment-worker/package.json services/deployment-worker/package.json
COPY packages/providers/package.json packages/providers/package.json
COPY services/selfhost-worker/package.json services/selfhost-worker/package.json
RUN pnpm --filter @next-platform/web... install --frozen-lockfile
COPY apps/platform-web apps/platform-web
COPY packages/contracts packages/contracts
COPY sdk/native sdk/native
ENV NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @next-platform/web build
FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0 NP_STORAGE=cloudbase
COPY --from=builder --chown=node:node /repo/apps/platform-web/.next/standalone ./
COPY --from=builder --chown=node:node /repo/apps/platform-web/.next/static ./apps/platform-web/.next/static
COPY --from=builder --chown=node:node /repo/apps/platform-web/public ./apps/platform-web/public
USER node
EXPOSE 3000
CMD ["node", "apps/platform-web/server.js"]
