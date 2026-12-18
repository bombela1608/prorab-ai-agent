#!/bin/sh
# Entry of the image (Dockerfile). Online, ECS gives the database address and each password as separate values
# (infra/stack.ts), while the application and Prisma read whole addresses. This builds them, then runs the command.
# Locally DATABASE_URL is set and nothing changes.
set -eu

# The passwords of RDS and of infra/stack.ts contain no characters that an address must escape.
# RDS takes only encrypted connections. They are not checked against the certificate of RDS, whose authority Node
# does not know; the database is reached only inside the network. node-postgres reads sslmode=require so with
# uselibpqcompat=true, the Prisma CLI with sslaccept=accept_invalid_certs; each ignores the other's parameter.
database_url() {
  echo "postgresql://$1:$2@${DATABASE_HOST}:${DATABASE_PORT}/${DATABASE_NAME}?sslmode=require&uselibpqcompat=true&sslaccept=accept_invalid_certs"
}

if [ -z "${DATABASE_URL:-}" ] && [ -n "${DATABASE_HOST:-}" ]; then
  DATABASE_URL="$(database_url "$DATABASE_APP_USER" "$DATABASE_APP_PASSWORD")"
  export DATABASE_URL
  # Only the release task has the owner's password: it runs the migrations and makes the login of the application.
  if [ -n "${DATABASE_OWNER_PASSWORD:-}" ]; then
    MIGRATION_DATABASE_URL="$(database_url "$DATABASE_OWNER_USER" "$DATABASE_OWNER_PASSWORD")"
    export MIGRATION_DATABASE_URL
  fi
  # Only the release task has the password of the purge job (npm run company:purge).
  if [ -n "${DATABASE_PURGE_PASSWORD:-}" ]; then
    PURGE_DATABASE_URL="$(database_url "$DATABASE_PURGE_USER" "$DATABASE_PURGE_PASSWORD")"
    export PURGE_DATABASE_URL
  fi
fi

exec "$@"
