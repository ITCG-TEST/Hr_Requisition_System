#!/bin/sh
# Container start: database changes and system lists (both safe to repeat), then the API.
# RUN_MIGRATIONS=false skips the first two (e.g. when IT applies them by hand).
set -e
cd /app/apps/api
if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  echo '[start] Applying database changes (prisma migrate deploy)'
  ./node_modules/.bin/prisma migrate deploy
  echo '[start] Roles, lists and email templates (never overwrites; no test users in production)'
  ./node_modules/.bin/tsx prisma/seed.ts
fi
exec node --enable-source-maps dist/index.js
