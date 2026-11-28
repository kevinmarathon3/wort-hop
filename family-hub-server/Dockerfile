FROM node:22-bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git openssh-client \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY family-hub-server/auth.mjs family-hub-server/git-store.mjs family-hub-server/server.mjs family-hub-server/known_hosts ./family-hub-server/
COPY dist/family-hub/github.mjs dist/family-hub/model.mjs ./dist/family-hub/
USER node
CMD ["node", "family-hub-server/server.mjs"]
