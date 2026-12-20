# One image for the application and the worker (MVP-I5). The application starts with `next start`, the worker with
# `src/worker.ts`, each run by node itself; the release runs migrations with `npx prisma migrate deploy`. The worker and
# the migrations need tools of the dev dependencies, tsx and prisma, so the image keeps all of them.
# Built for linux/arm64, as the Fargate tasks run on ARM.

FROM node:26.15.1-bookworm-slim AS build
# Prisma looks for OpenSSL to pick its engines; bookworm-slim has none, so it would warn and guess.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# The packages first, without their scripts: this layer stays cached until package-lock.json changes, so a release that
# changes only code installs nothing again.
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
# Now the scripts that were skipped. First those of the packages that need one, as package-lock.json marks them; optional
# ones are left out, as `npm ci` lets them fail (cpu-features needs a compiler). Then postinstall, which generates the
# Prisma client and the GraphQL types from the schema and the operations of the pages.
RUN npm rebuild $(node -e 'const { packages } = require("./package-lock.json"); console.log(Object.entries(packages).filter(([, p]) => p.hasInstallScript && !p.optional).map(([path]) => path.replace(/^.*node_modules\//, "")).join(" "))') \
  && npm run postinstall
# Types are checked by `npm run check` in CI before a release; see next.config.ts. The cache of the build is not needed
# to run it, so it stays out of the image.
RUN BUILD_SKIP_TYPECHECK=1 npm run build && rm -rf .next/cache

FROM node:26.15.1-bookworm-slim
# Prisma looks for OpenSSL to pick its engines; bookworm-slim has none, so it would warn and guess.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
# The version in error reports (src/platform/error-reporter). The release passes the Git commit.
ARG APP_VERSION=unknown
ENV APP_VERSION=$APP_VERSION
COPY --from=build --chown=node:node /app /app
USER node
EXPOSE 3000
# Builds the database addresses from the values that ECS gives online; see docker/entrypoint.sh.
ENTRYPOINT ["/app/docker/entrypoint.sh"]
# Node itself, not `npm start`: npm would take the SIGTERM of ECS and end Next.js by the signal, before it closes its
# server (#399).
CMD ["node", "node_modules/next/dist/bin/next", "start"]
