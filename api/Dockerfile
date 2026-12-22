# syntax=docker/dockerfile:1
# Image for the API and its release step (migrations), from api/:
#   docker build -t commerce-ai-assistant .
#   docker run --rm -e DATABASE_URL=… commerce-ai-assistant node dist/database/migrate.js
#   docker run -p 3000:3000 -e DATABASE_URL=… commerce-ai-assistant
# Same major as .nvmrc.
ARG NODE_IMAGE=node:26-slim

FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# Production dependencies only: no drizzle-kit, vitest, nest CLI in the image.
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM ${NODE_IMAGE}
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# Read at runtime by dist/database/migrate.js (api/drizzle beside dist/).
COPY drizzle ./drizzle
COPY package.json ./
# The official image's unprivileged user: a code-exec bug can't write the app.
USER node
EXPOSE 3000
# Plain node, not npm: SIGTERM reaches the app, shutdown hooks run.
CMD ["node", "dist/main.js"]
