# The FixThisPlz hub (spec §12). Build from the repository root, the context holding the workspace:
#   docker build -f packages/hub/Dockerfile -t fixthisplz-hub .

# Build: the hub with its workspace dependencies (schema, widget), then its production files alone.
FROM node:24.21.0-alpine3.24 AS build
# better-sqlite3 downloads its native module, or compiles it with these when no prebuilt one matches.
RUN apk add --no-cache python3 make g++ && corepack enable
WORKDIR /src
COPY . .
RUN corepack prepare --activate \
	&& pnpm install --frozen-lockfile --filter "@fixthisplz/hub..." --filter fixthisplz \
	&& pnpm --filter "@fixthisplz/hub..." build \
	&& pnpm deploy --filter @fixthisplz/hub --prod --legacy /out \
	&& node packages/hub/scripts/prune-deploy.mjs /out

# Run: the built hub as the node user, its data in /data only, so it also runs with --read-only.
FROM node:24.21.0-alpine3.24
RUN apk add --no-cache dumb-init && mkdir /data && chown node:node /data
WORKDIR /app
COPY --from=build --chown=root:root /out .
ENV NODE_ENV=production FIXTHISPLZ_DATA_DIR=/data PORT=3000
VOLUME /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
	CMD wget -qO /dev/null "http://127.0.0.1:${PORT}/health/ready" || exit 1
# dumb-init passes SIGTERM on to the hub, which stops in up to 10 seconds: give `docker stop` 30 (--stop-timeout 30).
ENTRYPOINT ["/usr/bin/dumb-init", "--"]
CMD ["node", "--enable-source-maps", "dist/server/main.js"]
