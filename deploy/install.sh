#!/usr/bin/env bash
# Einrichtung des Winterdienst-Servers (Ubuntu 24.04, Docker). Kann gefahrlos erneut ausgeführt werden:
# vorhandene Daten, Schlüssel und Einstellungen in /opt/winterdienst/.env bleiben erhalten.
set -euo pipefail
APP=/opt/winterdienst
SETTINGS=/root/winterdienst-settings.env
cd "$APP"
[ -f "$SETTINGS" ] && . "$SETTINGS"
if [ -f "$SETTINGS" ] && grep -q "HIER-EINTRAGEN" "$SETTINGS"; then
  echo "Nicht alle Einstellungen eingetragen: $(grep -o '^[A-Z0-9_]*=HIER-EINTRAGEN' "$SETTINGS" | cut -d= -f1 | tr '\n' ' ')" >&2
  echo "Werte in $SETTINGS ergänzen, dann: bash $APP/deploy/install.sh" >&2; exit 1
fi

if [ ! -f .env ]; then
  : "${DOMAIN:?DOMAIN fehlt in $SETTINGS}"
  if ! [[ "${ADMIN_TOKEN:-}" =~ ^[A-Za-z0-9-]{16,}$ ]]; then echo "ADMIN_TOKEN: mind. 16 Zeichen, nur Buchstaben, Ziffern, Bindestriche" >&2; exit 1; fi
  if [ "$ADMIN_TOKEN" = "hier-ein-langes-eigenes-passwort" ]; then echo "ADMIN_TOKEN wurde nicht geändert" >&2; exit 1; fi
fi

# Firewall: nur SSH und Web
ufw allow OpenSSH >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw --force enable >/dev/null
systemctl enable --now docker unattended-upgrades fail2ban cron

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
# Sicherung außer Haus (S3-kompatibel, z. B. Backblaze B2) und eigener healthchecks.io-Check dafür
BACKUP_PING_URL=${BACKUP_PING_URL:-}
BACKUP_S3_ENDPOINT=${BACKUP_S3_ENDPOINT:-}
BACKUP_S3_REGION=${BACKUP_S3_REGION:-}
BACKUP_S3_BUCKET=${BACKUP_S3_BUCKET:-}
BACKUP_S3_KEY_ID=${BACKUP_S3_KEY_ID:-}
BACKUP_S3_SECRET=${BACKUP_S3_SECRET:-}
HTTP_USER_AGENT=winterdienst-wetterzentrale/1.1 (+https://$DOMAIN)
PORT=8080
CONF
  chmod 600 .env
fi

# Bauen und starten; bei vorübergehenden Fehlern (z. B. Download-Begrenzung von Docker Hub) bis zu 3 Versuche
export GIT_COMMIT GIT_DATE
GIT_COMMIT=$(git rev-parse HEAD); GIT_DATE=$(git log -1 --format=%cI)
for i in 1 2 3; do docker compose up -d --build && break; [ "$i" = 3 ] && exit 1; echo "Neuer Versuch in 2 Minuten …"; sleep 120; done

# Straßenkarte für das Radar (einmalig, ca. 150 MB, kostenlos)
if [ ! -f data/map/region.pmtiles ]; then
  sleep 20
  docker compose exec -T winterdienst npm run map:fetch || echo "Karte konnte nicht geladen werden – später: docker compose exec winterdienst npm run map:fetch"
fi

# Tägliche Sicherung: auf dem Server und – sobald BACKUP_S3_* in .env steht – außer Haus (deploy/backup.sh)
cat > /etc/cron.d/winterdienst-backup <<'CRON'
20 12 * * * root bash /opt/winterdienst/deploy/backup.sh >> /var/log/winterdienst-backup.log 2>&1
CRON

# Updates: Freigabe in der App (Einstellungen → Version), Ausführung durch den Update-Agenten (deploy/update-agent.sh)
cat > /etc/cron.d/winterdienst-update <<'CRON'
* * * * * root bash /opt/winterdienst/deploy/update-agent.sh >> /var/log/winterdienst-update.log 2>&1
CRON

# Die Ersteinrichtungs-Datei enthält Geheimnisse und wird nicht mehr gebraucht (alles steht jetzt in .env)
rm -f "$SETTINGS"

echo "Fertig. App: https://$(grep ^DOMAIN= .env | cut -d= -f2)"
