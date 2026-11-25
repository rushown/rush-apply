# Build context is the REPO ROOT (see docker-compose.yml) so the workspace
# package-lock.json pins every dependency version: `docker build -f backend/Dockerfile .`

# ── Build stage ───────────────────────────────────────────────────────────────
FROM node:22-alpine AS builder
WORKDIR /app
# Toolchain for better-sqlite3 in case no prebuilt binary matches
RUN apk add --no-cache python3 make g++

COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --workspace=backend --no-audit --no-fund

COPY backend/tsconfig.json backend/schema.sql backend/
COPY backend/src backend/src
RUN npm run build --workspace=backend \
 && npm prune --omit=dev --workspace=backend

# ── Production stage ──────────────────────────────────────────────────────────
FROM node:22-alpine AS runner
WORKDIR /app/backend
ENV NODE_ENV=production \
    DATABASE_URL=/app/data/jobs.db \
    PORT=8080

COPY --from=builder --chown=node:node /app/node_modules /app/node_modules
COPY --from=builder --chown=node:node /app/backend/dist ./dist
COPY --chown=node:node backend/package.json backend/schema.sql ./

RUN mkdir -p /app/data && chown node:node /app/data
USER node
VOLUME ["/app/data"]

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1
CMD ["node", "dist/index.js"]
