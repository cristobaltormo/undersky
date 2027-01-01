FROM node:26-trixie-slim AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --no-audit --no-fund
COPY src ./src
COPY deploy ./deploy
RUN npx tsc \
 && mkdir /edge \
 && node deploy/edge-modules.mjs | xargs -I{} cp -r --parents {} /edge

FROM node:26-trixie-slim AS edge
WORKDIR /app
COPY --from=build /edge ./
COPY --from=build /app/dist ./dist
COPY package.json LICENSE ./
COPY app ./app
RUN mkdir -m 700 /state && chown node:node /state
USER node
VOLUME /state
EXPOSE 8788
ENTRYPOINT ["node", "--max-old-space-size=96", "dist/src/edge-cli.js"]
CMD ["serve", "--state", "/state", "--host", "0.0.0.0"]

FROM node:26-trixie-slim AS engine
ENV PLAYWRIGHT_BROWSERS_PATH=/browsers
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
 && npx playwright install --with-deps --only-shell chromium \
 && npm cache clean --force \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /config/output \
 && chown -R node:node /config
COPY --from=build /app/dist ./dist
COPY LICENSE ./
COPY app ./app
COPY runner ./runner
COPY scenes ./scenes
USER node
WORKDIR /config
VOLUME /config/output
EXPOSE 8787
HEALTHCHECK --interval=1m --timeout=5s --start-period=20s CMD ["node", "-e", "fetch('http://127.0.0.1:8787/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
ENTRYPOINT ["node", "/app/dist/src/cli.js"]
CMD ["serve", "--host", "0.0.0.0"]
