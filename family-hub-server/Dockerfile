FROM node:22-bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git openssh-client \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY family-hub-server/package.json family-hub-server/package-lock.json ./family-hub-server/
RUN npm ci --prefix family-hub-server --omit=dev --ignore-scripts --no-audit --no-fund
COPY family-hub-server/auth.mjs family-hub-server/git-store.mjs family-hub-server/server.mjs family-hub-server/push.mjs family-hub-server/known_hosts ./family-hub-server/
COPY family-hub-server/calendar.mjs family-hub-server/cloud-json.mjs ./family-hub-server/
COPY dist/family-hub/github.mjs dist/family-hub/model.mjs ./dist/family-hub/
USER node
CMD ["node", "family-hub-server/server.mjs"]
