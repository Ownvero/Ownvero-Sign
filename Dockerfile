FROM node:22.23.4-bookworm-slim@sha256:5ec23b7c622b00547753bc6ffd78085dd868a68aeb41c8e0a1418f033e13d96d AS base
WORKDIR /app
COPY package.json package-lock.json ./

FROM base AS build
RUN npm ci --include=dev --no-fund --no-audit
COPY . .
RUN npm run build && test -s dist/web/index.html && test -s dist/server/index.js

FROM base AS dependencies
RUN npm ci --omit=dev --no-fund --no-audit

FROM base AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4317
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY assets/ ./assets/
COPY server/schema.sql server/mailboxes.sql server/oidc.sql ./server/
COPY LICENSE THIRD_PARTY_NOTICES.md ./
USER node
EXPOSE 4317
HEALTHCHECK --interval=20s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node","-e","fetch('http://127.0.0.1:4317/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node", "dist/server/index.js"]
