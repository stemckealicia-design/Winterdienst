FROM node:22-alpine
WORKDIR /app
# bzip2: Entpacken der DWD-SWSMOS-Dateien (Rückfall: bunzip2 aus BusyBox)
RUN apk add --no-cache bzip2 || true
ENV NODE_ENV=production DB_PATH=/data/winterdienst.db TZ=Europe/Berlin
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
COPY public ./public
COPY scripts ./scripts
# Versionskennung (vom Update-Agenten gesetzt) – erscheint in den Einstellungen und in /livez
ARG GIT_COMMIT=unknown
ARG GIT_DATE=
ENV APP_COMMIT=$GIT_COMMIT APP_COMMIT_DATE=$GIT_DATE
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=5m --timeout=10s CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "src/index.js"]
