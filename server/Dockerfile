FROM node:24-bookworm-slim AS runtime

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY migrate.config.mjs ./
COPY migrations/ ./migrations/
COPY src/ ./src/

USER node
EXPOSE 5000
CMD ["node", "src/server.js"]

FROM runtime AS production
USER root
RUN apt-get update && apt-get install -y --no-install-recommends nftables util-linux \
    && rm -rf /var/lib/apt/lists/*
COPY production-entrypoint.sh /usr/local/bin/
USER node

FROM runtime AS local
