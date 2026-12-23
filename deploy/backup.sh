#!/usr/bin/env bash
# Tägliche Sicherung (per cron): 1) Datenbank-Kopie auf dem Server (7 Tage, eine Datei je Wochentag)
# 2) Kopie außer Haus in einen S3-kompatiblen Speicher (z. B. Backblaze B2, Hetzner Object Storage, Storage Box via S3)
#    mit rclone, falls BACKUP_S3_* in .env gesetzt ist: je Wochentag eine Datei (7 Tage) + eine je Monat (12 Monate).
# 3) Ergebnis an BACKUP_PING_URL (eigener healthchecks.io-Check) → bleibt eine Sicherung aus oder scheitert, kommt eine Meldung.
set -uo pipefail
cd /opt/winterdienst
env_get() { grep -E "^$1=" .env | tail -1 | cut -d= -f2-; }
PING=$(env_get BACKUP_PING_URL)
ping_hc() { [ -n "$PING" ] && curl -fsS -m 15 --retry 3 -o /dev/null --data-raw "$2" "$PING$1" || true; }
fail() { echo "$(date -Is) FEHLER: $1"; ping_hc /fail "$1"; exit 1; }

out=$(docker compose exec -T winterdienst node --disable-warning=ExperimentalWarning scripts/backup.mjs 2>&1) || fail "Lokale Sicherung: $out"
echo "$out"
file=$(echo "$out" | sed -n 's#.*Sicherung: /data/backup/##p' | tail -1)
[ -n "$file" ] && [ -s "data/backup/$file" ] || fail "Sicherungsdatei fehlt"

BUCKET=$(env_get BACKUP_S3_BUCKET)
if [ -n "$BUCKET" ]; then
  conf=$(mktemp); chmod 600 "$conf"; trap 'rm -f "$conf"' EXIT
  {
    echo "RCLONE_CONFIG_OFFSITE_TYPE=s3"
    echo "RCLONE_CONFIG_OFFSITE_PROVIDER=Other"
    echo "RCLONE_CONFIG_OFFSITE_ENDPOINT=$(env_get BACKUP_S3_ENDPOINT)"
    echo "RCLONE_CONFIG_OFFSITE_REGION=$(env_get BACKUP_S3_REGION)"
    echo "RCLONE_CONFIG_OFFSITE_ACCESS_KEY_ID=$(env_get BACKUP_S3_KEY_ID)"
    echo "RCLONE_CONFIG_OFFSITE_SECRET_ACCESS_KEY=$(env_get BACKUP_S3_SECRET)"
    echo "RCLONE_CONFIG_OFFSITE_NO_CHECK_BUCKET=true"
  } > "$conf"
  rc() { docker run --rm --env-file "$conf" -v "$PWD/data/backup:/backup:ro" rclone/rclone:1 "$@"; }
  rc copyto "/backup/$file" "offsite:$BUCKET/winterdienst/taeglich/$file" --retries 3 || fail "Upload außer Haus fehlgeschlagen"
  rc copyto "/backup/$file" "offsite:$BUCKET/winterdienst/monatlich/winterdienst-$(date +%m).db" --retries 3 || fail "Upload (Monatskopie) fehlgeschlagen"
  # Gegenprobe: liegt die Datei mit gleicher Größe im Speicher?
  remote=$(rc size --json "offsite:$BUCKET/winterdienst/taeglich/$file" 2>/dev/null | sed -n 's/.*"bytes":\([0-9]*\).*/\1/p')
  [ "$remote" = "$(stat -c %s "data/backup/$file")" ] || fail "Kopie außer Haus unvollständig"
  echo "$(date -Is) außer Haus gespeichert: $BUCKET/winterdienst/taeglich/$file"
  ping_hc "" "OK $file (außer Haus)"
else
  echo "$(date -Is) Hinweis: keine Kopie außer Haus eingerichtet (BACKUP_S3_* in .env)"
  ping_hc /fail "Nur lokale Sicherung – Kopie außer Haus nicht eingerichtet"
fi
