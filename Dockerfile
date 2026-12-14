# ---- Builder ----
FROM node:22-alpine AS builder
WORKDIR /app
COPY package*.json .npmrc ./
RUN --mount=type=cache,target=/root/.npm npm ci --ignore-scripts
COPY . .
RUN npm run build

# ---- Production ----
FROM node:22-alpine
ENV NODE_ENV=production
RUN apk add --no-cache mysql-client curl
WORKDIR /app
COPY package*.json .npmrc ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --ignore-scripts
COPY --from=builder /app/dist ./dist
COPY migrations ./migrations
COPY knexfile.js ./
COPY scripts/migrate-all.js ./scripts/migrate-all.js
RUN mkdir -p logs
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=10s --start-period=120s --retries=3 \
  CMD curl -f http://localhost:3001/health || exit 1
# migrate:up:all applies migrations before serving (Flomiz pattern)
CMD ["sh", "-c", "npm run migrate:up:all && node dist/index.js"]
