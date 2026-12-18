# One image for the application and the worker (MVP-I5). The application starts with `npm start`, the worker with
# `npm run worker`, and the release runs migrations with `npx prisma migrate deploy`. The worker and the migrations
# need tools of the dev dependencies, tsx and prisma, so the image keeps all of them.
# Built for linux/arm64, as the Fargate tasks run on ARM.

FROM node:26.15.1-bookworm-slim AS build
# Prisma looks for OpenSSL to pick its engines; bookworm-slim has none, so it would warn and guess.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
# postinstall generates the Prisma client and the GraphQL types, which need the schema and the operations of the pages.
COPY . .
RUN npm ci
# Types are checked by `npm run check` in CI before a release; see next.config.ts.
RUN BUILD_SKIP_TYPECHECK=1 npm run build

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
CMD ["npm", "start"]
