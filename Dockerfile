# syntax=docker/dockerfile:1
# Kiran API image. Build from the repo root:  docker build -t kiran-api .
# The API runs compiled JS (apps/api/dist) and applies apps/api/drizzle migrations on startup.

# ---- build: install all workspaces, compile shared -> tally-xml -> api ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages ./packages
COPY apps ./apps
COPY services ./services
COPY tsconfig.base.json ./
COPY config/application.yaml config/application-production.yaml ./config/
RUN npm ci
# Admin is built before pruning because vite is a devDependency; its output is static files.
RUN npm run build \
 && npm run build:admin \
 && npm prune --omit=dev

# ---- runtime: only production node_modules, compiled output, and migrations ----
FROM node:22-alpine AS runtime
ENV NODE_ENV=production \
    PORT=4000 \
    HOST=0.0.0.0
WORKDIR /app

COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=build /app/packages/shared/dist ./packages/shared/dist
COPY --from=build /app/packages/tally-xml/package.json ./packages/tally-xml/package.json
COPY --from=build /app/packages/tally-xml/dist ./packages/tally-xml/dist
COPY --from=build /app/services/knowledge/package.json ./services/knowledge/package.json
COPY --from=build /app/services/knowledge/dist ./services/knowledge/dist
COPY --from=build /app/apps/api/package.json ./apps/api/package.json
COPY --from=build /app/apps/api/dist ./apps/api/dist
# Migrations are read at startup (postgres-repository.ts resolves ../../drizzle).
COPY --from=build /app/apps/api/drizzle ./apps/api/drizzle
# Server settings (ADR 0005). Never application-local*.yaml: that is a developer's own file.
COPY --from=build /app/config/application.yaml ./config/application.yaml
COPY --from=build /app/config/application-production.yaml ./config/application-production.yaml
# Admin web app, served at /admin from apps/api/dist/../../admin/dist (server.ts DEFAULT_ADMIN_DIST).
COPY --from=build /app/apps/admin/package.json ./apps/admin/package.json
COPY --from=build /app/apps/admin/dist ./apps/admin/dist

USER node
WORKDIR /app/apps/api
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT:-4000}/health" || exit 1

CMD ["node", "dist/index.js"]
