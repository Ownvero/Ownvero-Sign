FROM node:22.23.4-bookworm-slim@sha256:5ec23b7c622b00547753bc6ffd78085dd868a68aeb41c8e0a1418f033e13d96d AS base
WORKDIR /app
COPY --chown=node:node package.json package-lock.json ./

FROM base AS build
RUN --mount=type=secret,id=proxy_ca \
    if [ -f /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi && npm ci --include=dev --no-fund --no-audit
COPY . .
RUN npm run build && test -s dist/web/index.html && test -s dist/server/index.js

FROM base AS dependencies
RUN --mount=type=secret,id=proxy_ca \
    if [ -f /run/secrets/proxy_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/proxy_ca; fi && npm ci --omit=dev --no-fund --no-audit

RUN mkdir -p /app/run

# No shell, npm, compilers, or package-manager caches in either service.
FROM gcr.io/distroless/nodejs24-debian13:nonroot@sha256:5fdb66b60fd1637afb585b529db7d4a3c58df77d6deecae93e6fb918844497fe AS runtime
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4317
COPY --from=dependencies --chown=1000:1000 /app/run ./run
COPY --from=build --chown=1000:1000 /app/dist ./dist
COPY --chown=1000:1000 package.json LICENSE THIRD_PARTY_NOTICES.md ./
COPY --chown=1000:1000 assets/ ./assets/
COPY --chown=1000:1000 server/schema.sql server/mailboxes.sql server/oidc.sql ./server/
COPY --from=dependencies /app/node_modules ./node_modules
USER 1000:1000
EXPOSE 4317
HEALTHCHECK --interval=20s --timeout=5s --start-period=15s --retries=3 \
  CMD ["/nodejs/bin/node","-e","fetch('http://127.0.0.1:4317/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["dist/server/index.js"]
