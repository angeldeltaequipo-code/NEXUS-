# NEXUS-LPR — Servidor (API + Centro de Comando)
FROM node:25-bookworm-slim

ENV NODE_ENV=production \
    DATA_DIR=/app/data \
    PORT=3000 \
    NODE_OPTIONS=--disable-proto=delete

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

COPY server.js ./
COPY lib ./lib
COPY scripts ./scripts
COPY public ./public

# El código queda de solo lectura para el proceso; solo /app/data es escribible
RUN mkdir -p /app/data && chown -R node:node /app/data && chmod 700 /app/data
USER node

EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/salud').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
