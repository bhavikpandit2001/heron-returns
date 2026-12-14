# syntax=docker/dockerfile:1
# Test image: every workspace with dev dependencies. Build context: repository root.
FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
ENV NODE_ENV=test
# Builds shared, then runs the api and web suites. Integration tests run because
# DB_HOST and friends are set by Compose.
CMD ["npm", "test"]
