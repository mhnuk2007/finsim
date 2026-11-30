# Multi-stage static build (linux/amd64 and linux/arm64 compatible — ready for Oracle Cloud Ampere A1)
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci || npm install

COPY . .
ARG NEXT_PUBLIC_COCKPIT_URL=""
ARG NEXT_PUBLIC_SITE_URL="https://finsim.dev"
ENV NEXT_PUBLIC_COCKPIT_URL=${NEXT_PUBLIC_COCKPIT_URL}
ENV NEXT_PUBLIC_SITE_URL=${NEXT_PUBLIC_SITE_URL}
RUN npm run build

FROM caddy:2-alpine AS runtime
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=builder /app/out /srv

EXPOSE 80
HEALTHCHECK --interval=10s --timeout=3s --retries=3 CMD wget -qO- http://127.0.0.1/healthz || exit 1
