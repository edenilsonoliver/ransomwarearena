# Servico unico: API Fastify + build estatica do React na mesma origem.
# Build e runtime usam a MESMA imagem base por causa dos componentes nativos
# (better-sqlite3, @node-rs/argon2) — ver research.md, secao 8.
ARG NODE_IMAGE=node:22-bookworm-slim

FROM ${NODE_IMAGE} AS build
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json* tsconfig.base.json ./
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci || npm install
COPY . .
RUN npm run build

FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    ACME_DB_PATH=/data/arena.sqlite \
    ACME_WEB_DIST=/app/apps/web/dist \
    PORT=3000
COPY --from=build /app/node_modules ./node_modules
# node_modules/@acme/contracts e um link do workspace para ../../packages/contracts:
# sem esta pasta a API cai ao iniciar (ERR_MODULE_NOT_FOUND '@acme/contracts').
COPY --from=build /app/packages/contracts/package.json ./packages/contracts/package.json
COPY --from=build /app/packages/contracts/dist ./packages/contracts/dist
COPY --from=build /app/apps/api/package.json ./apps/api/package.json
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/web/dist ./apps/web/dist
COPY --from=build /app/db ./db
RUN mkdir -p /data && chown -R node:node /data
USER node
VOLUME ["/data"]
EXPOSE 3000
CMD ["node", "apps/api/dist/server.js"]
