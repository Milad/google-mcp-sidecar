# ── builder stage ────────────────────────────────────────────────────────────
FROM node:24-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src/ ./src/

RUN npm run build

# ── runtime stage ────────────────────────────────────────────────────────────
FROM node:24-alpine AS runtime

# Install CA certs
RUN apk add --no-cache ca-certificates

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist

# Default non-root user. Operators can override it at deployment time with
# docker run --user or compose user:.
RUN addgroup -S sidecar && adduser -S -D -H -G sidecar sidecar
USER sidecar

ENV NODE_ENV=production

EXPOSE 8080

ENTRYPOINT ["node", "dist/index.js"]
