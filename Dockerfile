# One image: the API serves the built web app (docs/DEPLOYMENT.md, "Docker / Portainer").
# Build:  docker build -t hr-recruitment --build-arg VITE_ENTRA_TENANT_ID=... .
# VITE_* values are written into the web app HERE (build time): change one, build again.
# Everything else (database, secrets, WEB_ORIGIN, ...) is given when the container runs.

FROM node:22-bookworm-slim AS base
# openssl: Prisma's migration engine; ca-certificates: HTTPS to Microsoft.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
WORKDIR /app

# ---------- build ----------
FROM base AS build
# Package lists first, so the install step is cached until a dependency changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/prisma.config.ts apps/api/
COPY apps/api/prisma/schema.prisma apps/api/prisma/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
# Optional: a network that inspects HTTPS (antivirus, company proxy) needs its certificate:
#   docker build --secret id=extra_ca,src=<certificate.pem> ...   (not stored in the image)
RUN --mount=type=secret,id=extra_ca,required=false \
    if [ -f /run/secrets/extra_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/extra_ca; fi; \
    pnpm install --frozen-lockfile

COPY . .
ARG VITE_API_BASE_URL=/api/v1
ARG VITE_ENTRA_TENANT_ID
ARG VITE_ENTRA_SPA_CLIENT_ID
ARG VITE_ENTRA_API_SCOPE
ARG VITE_ENTRA_REDIRECT_URI
ARG VITE_SUPPORT_EMAIL
RUN test -n "$VITE_ENTRA_TENANT_ID" && test -n "$VITE_ENTRA_SPA_CLIENT_ID" && test -n "$VITE_ENTRA_API_SCOPE" \
 || (echo 'Build args VITE_ENTRA_TENANT_ID, VITE_ENTRA_SPA_CLIENT_ID and VITE_ENTRA_API_SCOPE are required' && exit 1)
RUN pnpm --filter @hr/api db:generate \
 && pnpm --filter @hr/web build \
 && pnpm --filter @hr/api build

# ---------- run ----------
FROM base AS run
ENV NODE_ENV=production API_PORT=4100 WEB_DIST_DIR=../web/dist
COPY --from=build --chown=node:node /app /app
RUN chmod +x /app/docker-entrypoint.sh
USER node
WORKDIR /app/apps/api
EXPOSE 4100
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.API_PORT||4100)+'/api/v1/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/app/docker-entrypoint.sh"]
