# Build context is the REPO ROOT (see docker-compose.yml) so the workspace
# package-lock.json pins every dependency version: `docker build -f frontend/Dockerfile .`

# ── Build stage ───────────────────────────────────────────────────────────────
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --workspace=frontend --no-audit --no-fund

COPY frontend frontend
# Empty = same-origin: nginx proxies /api to the backend container
ARG VITE_API_URL=""
ENV VITE_API_URL=$VITE_API_URL
RUN npm run build --workspace=frontend

# ── Serve with nginx ──────────────────────────────────────────────────────────
FROM nginx:1.27-alpine AS runner
COPY frontend/docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/frontend/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
CMD ["nginx", "-g", "daemon off;"]
