# job-radar app: the Node server (TypeScript run directly by Node's type stripping) and the built web UI.
# The local LLM runs in its own container (see docker-compose.yml) or anywhere with an OpenAI-compatible API.
# Personal data never goes into the image: data/, private/ and .env are mounted at run time.

ARG NODE_VERSION=24

# ---- web UI build -----------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim AS web
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
# --ignore-scripts: skips husky (git hooks), not needed in an image
RUN npm ci --ignore-scripts
COPY shared shared
COPY assets assets
COPY apps/web apps/web
RUN npm run build -w apps/web

# ---- runtime ----------------------------------------------------------------------------
FROM node:${NODE_VERSION}-bookworm-slim
# pdftotext reads the Perugia bus timetables (npm run transit:import); the CVs are read with pdf.js (pdf.ts)
RUN apt-get update \
  && apt-get install -y --no-install-recommends poppler-utils \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev --ignore-scripts -w apps/server && npm cache clean --force
COPY shared shared
COPY apps/server/src apps/server/src
COPY --from=web /app/apps/web/dist apps/web/dist
COPY LICENSE ./
# Mount points for the personal data, owned by the unprivileged user
RUN mkdir -p data private models && chown node:node data private models

ARG APP_VERSION=dev
LABEL org.opencontainers.image.title="job-radar" \
      org.opencontainers.image.description="Annunci di lavoro valutati con un'AI locale, avvisi su Telegram" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.source="https://github.com/m-bonanno/job-radar" \
      org.opencontainers.image.version="${APP_VERSION}"
# TZ: the daily summary, reminders and times on screen are in Italian time unless set otherwise. JOB_RADAR_PACKAGE: how
# this copy is updated (Stato → «Aggiornamenti»; docker-compose.image.yml says a ready-made image)
ENV APP_VERSION=${APP_VERSION} NODE_ENV=production NPM_CONFIG_UPDATE_NOTIFIER=false TZ=Europe/Rome JOB_RADAR_PACKAGE=docker
USER node
# Docker marks the container unhealthy when the app stops answering (scripts/start.sh waits with the same check)
HEALTHCHECK --interval=1m --timeout=15s --start-period=1m --retries=3 \
  CMD ["node", "--disable-warning=ExperimentalWarning", "apps/server/src/healthcheck.ts"]
CMD ["node", "--disable-warning=ExperimentalWarning", "apps/server/src/index.ts"]
