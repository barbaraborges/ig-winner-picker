# Node 24 runs the TypeScript sources directly (type stripping), and the tool
# has no runtime dependencies, so there is no build step and no npm install.
FROM node:24-alpine

ENV NODE_ENV=production \
    DATA_DIR=/data \
    BRAND_DIR=/brand \
    PORT=8080

WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public

RUN mkdir -p /data /brand && chown node:node /data
USER node

EXPOSE 8080
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + '/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/main.ts"]
