#!/usr/bin/env bash
# Einrichtung des Winterdienst-Servers (Ubuntu 24.04, Docker). Kann gefahrlos erneut ausgeführt werden:
# vorhandene Daten, Schlüssel und Einstellungen in /opt/winterdienst/.env bleiben erhalten.
set -euo pipefail
APP=/opt/winterdienst
SETTINGS=/root/winterdienst-settings.env
cd "$APP"
[ -f "$SETTINGS" ] && . "$SETTINGS"

if [ ! -f .env ]; then
  : "${DOMAIN:?DOMAIN fehlt in $SETTINGS}"
  if ! [[ "${ADMIN_TOKEN:-}" =~ ^[A-Za-z0-9-]{16,}$ ]]; then echo "ADMIN_TOKEN: mind. 16 Zeichen, nur Buchstaben, Ziffern, Bindestriche" >&2; exit 1; fi
  if [ "$ADMIN_TOKEN" = "hier-ein-langes-eigenes-passwort" ]; then echo "ADMIN_TOKEN wurde nicht geändert" >&2; exit 1; fi
fi

# Firewall: nur SSH und Web
ufw allow OpenSSH >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw --force enable >/dev/null
systemctl enable --now docker unattended-upgrades

# Datenordner gehört dem App-Benutzer im Container (uid 1000)
mkdir -p data/backup && chown -R 1000:1000 data

# Konfiguration einmalig anlegen; Push-Schlüssel werden auf dem Server erzeugt und verlassen ihn nie
if [ ! -f .env ]; then
  KEYS=$(docker run --rm -v "$APP":/app:ro -w /app node:22-alpine node scripts/push-keys.mjs)
  umask 077
  cat > .env <<CONF
DOMAIN=$DOMAIN
BASE_URL=https://$DOMAIN
ADMIN_TOKEN=$ADMIN_TOKEN
$KEYS
HEALTHCHECK_PING_URL=${HEALTHCHECK_PING_URL:-}
HTTP_USER_AGENT=winterdienst-wetterzentrale/1.1 (+https://$DOMAIN)
PORT=8080
CONF
  chmod 600 .env
fi

docker compose up -d --build

# Straßenkarte für das Radar (einmalig, ca. 150 MB, kostenlos)
if [ ! -f data/map/region.pmtiles ]; then
  sleep 20
  docker compose exec -T winterdienst npm run map:fetch || echo "Karte konnte nicht geladen werden – später: docker compose exec winterdienst npm run map:fetch"
fi

# Tägliche Sicherung der Datenbank (7 Tage, im Datenordner)
cat > /etc/cron.d/winterdienst-backup <<'CRON'
20 12 * * * root cd /opt/winterdienst && docker compose exec -T winterdienst node --disable-warning=ExperimentalWarning scripts/backup.mjs >> /var/log/winterdienst-backup.log 2>&1
CRON

echo "Fertig. App: https://$(grep ^DOMAIN= .env | cut -d= -f2)"
