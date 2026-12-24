FROM node:24-bookworm-slim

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
