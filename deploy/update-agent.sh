#!/usr/bin/env bash
# Update-Agent auf dem Server (läuft als root per cron jede Minute, tut nur etwas, wenn es nötig ist).
#
#  - prüft alle 15 Minuten (oder auf Anforderung aus der App), ob es auf GitHub neue Versionen gibt,
#    und legt die Liste in data/update/available.json ab (die App zeigt sie in den Einstellungen an)
#  - installiert eine Version NUR, wenn sie in der App mit dem Admin-Token freigegeben wurde
#    (data/update/request.json). Ablauf: Sicherung → Bauen → Umschalten → Funktionsprüfung →
#    bei Fehler automatisch zurück zur vorherigen Version (notfalls inkl. Datenbank aus der Sicherung).
#
# Die App im Container hat keinen Zugriff auf Docker; sie kann nur einen Wunsch ablegen. Was installiert
# wird, kommt ausschließlich aus dem GitHub-Zweig dieses Servers und muss ein Nachfolger der laufenden
# Version sein (kein Zurückspringen, keine fremden Stände).
#
# Aufrufe:  bash deploy/update-agent.sh          automatisch (cron)
#           bash deploy/update-agent.sh setup    einmalige Einrichtung (cron + Versionskennung)
#           bash deploy/update-agent.sh now      neueste Version sofort installieren (Konsole)
#  Außerdem startet er auf Anforderung aus der App den Machbarkeitstest Open-Meteo (deploy/openmeteo-test.py).
#
# Alles steckt in main(): bash liest die Funktion vollständig ein, bevor sie läuft – das Skript darf
# sich deshalb während eines Updates selbst ersetzen.

main() {
  set -uo pipefail
  APP=/opt/winterdienst
  cd "$APP" || exit 1
  U=data/update
  mkdir -p "$U" data/backup
  chown 1000:1000 "$U" 2>/dev/null || true
  exec 9>/run/winterdienst-update.lock
  flock -n 9 || exit 0
  BRANCH=$(git rev-parse --abbrev-ref HEAD)
  DOMAIN=$(grep -E '^DOMAIN=' .env 2>/dev/null | tail -1 | cut -d= -f2-)

  case "${1:-auto}" in
    setup)
      cat > /etc/cron.d/winterdienst-update <<'CRON'
* * * * * root bash /opt/winterdienst/deploy/update-agent.sh >> /var/log/winterdienst-update.log 2>&1
CRON
      git config --global --add safe.directory "$APP" 2>/dev/null || true
      # Bisheriges Abbild (vor Einführung der Versionskennung) als Rückfall merken
      if ! docker image inspect winterdienst:current >/dev/null 2>&1; then
        legacy=$(docker compose images -q winterdienst 2>/dev/null | head -1)
        [ -n "$legacy" ] && docker tag "$legacy" winterdienst:current
      fi
      old=$(git rev-parse -q --verify ORIG_HEAD 2>/dev/null || git rev-parse HEAD)
      git merge-base --is-ancestor "$old" HEAD 2>/dev/null || old=$(git rev-parse HEAD)
      check_available
      install_version "$old" "$(git rev-parse HEAD)" "Einrichtung"
      ;;
    now)
      git fetch -q origin "$BRANCH" || { echo "GitHub nicht erreichbar"; exit 1; }
      install_version "$(git rev-parse HEAD)" "$(git rev-parse "origin/$BRANCH")" "Konsole"
      check_available
      ;;
    auto|*)
      if [ -f "$U/request.json" ]; then
        sha=$(python3 -c 'import json,re,sys; s=str(json.load(open(sys.argv[1])).get("sha","")); print(s if re.fullmatch(r"[0-9a-f]{40}", s) else "")' "$U/request.json" 2>/dev/null)
        rm -f "$U/request.json"
        if [ -n "$sha" ]; then
          git fetch -q origin "$BRANCH" || true
          install_version "$(git rev-parse HEAD)" "$sha" "Freigabe in der App"
        else
          set_status attempt_result failed attempt_message "Ungültige Anforderung verworfen"
        fi
        check_available
      elif [ -f "$U/openmeteo-test-request" ]; then
        # Machbarkeitstest eigene Open-Meteo-Instanz (einmalig, ca. 30 min) – läuft eigenständig im
        # Hintergrund mit eigener Sperre, damit Updates und Prüfungen nicht blockiert werden
        rm -f "$U/openmeteo-test-request"
        if flock -n /run/winterdienst-omtest.lock true; then
          setsid flock -n /run/winterdienst-omtest.lock nice -n 10 python3 "$APP/deploy/openmeteo-test.py" \
            >> /var/log/winterdienst-omtest.log 2>&1 9>&- < /dev/null &
          log "Machbarkeitstest Open-Meteo gestartet"
        fi
      elif [ -f "$U/check-request" ] || [ ! -f "$U/available.json" ] || [ -n "$(find "$U/available.json" -mmin +14 2>/dev/null)" ]; then
        rm -f "$U/check-request"
        check_available
      fi
      ;;
  esac
}

log() { echo "$(date -Is) $*"; }

# status.json zusammenführen (Werte als Schlüssel/Wert-Paare). Inhalte gehen nur als Argumente an Python.
set_status() {
  python3 - "$U/status.json" "$@" <<'PY'
import json, os, sys, tempfile
f = sys.argv[1]; kv = sys.argv[2:]
try: d = json.load(open(f))
except Exception: d = {}
for k, v in zip(kv[0::2], kv[1::2]): d[k] = v
fd, tmp = tempfile.mkstemp(dir=os.path.dirname(f)); os.write(fd, json.dumps(d, ensure_ascii=False, indent=1).encode()); os.close(fd)
os.chmod(tmp, 0o644); os.replace(tmp, f)
PY
}

commit_info() { git log -1 --format='%H%x1f%cI%x1f%s' "$1" 2>/dev/null; }

# Neue Versionen auf GitHub ermitteln → available.json
check_available() {
  local err="" head
  git fetch -q origin "$BRANCH" 2>/dev/null || err="GitHub nicht erreichbar"
  head=$(git rev-parse -q --verify "origin/$BRANCH" 2>/dev/null || true)
  local list; list=$(mktemp)
  git log --format='%H%x1f%cI%x1f%s' -n 30 "HEAD..origin/$BRANCH" > "$list" 2>/dev/null
  python3 - "$U/available.json" "$BRANCH" "$err" "$(git rev-parse HEAD)" "$head" "$list" <<'PY'
import json, os, sys, tempfile, datetime
f, branch, err, installed, head, listfile = sys.argv[1:7]
commits = []
for line in open(listfile, encoding='utf-8', errors='replace').read().splitlines():
    p = line.split('\x1f')
    if len(p) == 3: commits.append({'sha': p[0], 'date': p[1], 'subject': p[2][:200]})
d = {'checkedAt': datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds'), 'branch': branch,
     'installed': installed, 'head': head or None, 'commits': commits, 'error': err or None}
fd, tmp = tempfile.mkstemp(dir=os.path.dirname(f)); os.write(fd, json.dumps(d, ensure_ascii=False, indent=1).encode()); os.close(fd)
os.chmod(tmp, 0o644); os.replace(tmp, f)
PY
  rm -f "$list"
}

# Funktionsprüfung: App antwortet mit der erwarteten Version, Datenbank lesbar, HTTPS über Caddy erreichbar
healthy() {
  local want=$1 i body
  # Ältere Stände (vor Einführung von /livez) werden nur auf Erreichbarkeit geprüft
  if ! git show "$want:src/server.js" 2>/dev/null | grep -q livez; then
    for i in $(seq 1 36); do sleep 5; curl -fsS -m 5 -o /dev/null http://127.0.0.1:8080/ 2>/dev/null && return 0; done
    return 1
  fi
  for i in $(seq 1 36); do
    sleep 5
    body=$(curl -fsS -m 5 http://127.0.0.1:8080/livez 2>/dev/null) || continue
    echo "$body" | grep -q "\"commit\":\"$want\"" || continue
    echo "$body" | grep -q '"ok":true' || continue
    [ -z "$DOMAIN" ] && return 0
    curl -fsS -m 10 -o /dev/null --resolve "$DOMAIN:443:127.0.0.1" "https://$DOMAIN/livez" 2>/dev/null && return 0
  done
  return 1
}

start_version() { # $1 = Commit; startet das Abbild winterdienst:current mit dieser Kennung
  GIT_COMMIT=$1 docker compose up -d --no-build --force-recreate winterdienst >/dev/null 2>&1
}

install_version() {
  local old=$1 target=$2 how=$3 now subj backup_file out
  now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  if ! git cat-file -e "$target^{commit}" 2>/dev/null; then
    set_status attempt_at "$now" attempt_result failed attempt_message "Version nicht gefunden"; return 1; fi
  if ! git merge-base --is-ancestor "$target" "origin/$BRANCH" 2>/dev/null && [ "$how" != "Einrichtung" ]; then
    set_status attempt_at "$now" attempt_result failed attempt_message "Version gehört nicht zum freigegebenen Zweig"; return 1; fi
  if ! git merge-base --is-ancestor "$old" "$target"; then
    set_status attempt_at "$now" attempt_result failed attempt_message "Nur neuere Versionen können installiert werden"; return 1; fi
  if [ "$old" = "$target" ] && [ "$how" != "Einrichtung" ]; then
    set_status attempt_at "$now" attempt_result ok attempt_message "Bereits aktuell"; return 0; fi
  subj=$(git log -1 --format=%s "$target")
  log "Update ${old:0:7} → ${target:0:7} ($how)"
  set_status attempt_at "$now" attempt_sha "$target" attempt_subject "$subj" attempt_result running attempt_message "Sicherung der Datenbank …"

  # 1) Sicherung (lokal; außer Haus, wenn eingerichtet). Ohne lokale Sicherung kein Update.
  out=$(bash deploy/backup.sh 2>&1); echo "$out" | tail -3
  backup_file=$(echo "$out" | sed -n 's#.*Sicherung: /data/backup/##p' | tail -1)
  if [ -z "$backup_file" ] || [ ! -s "data/backup/$backup_file" ]; then
    if docker compose ps --status running -q winterdienst | grep -q .; then
      set_status attempt_result failed attempt_message "Sicherung fehlgeschlagen – Update nicht durchgeführt"; log "Abbruch: keine Sicherung"; return 1
    fi
    backup_file="" # App lief nicht (z. B. Einrichtung nach Ausfall) – ohne laufende App gibt es nichts zu sichern
  fi
  local offsite="außer Haus gesichert"
  echo "$out" | grep -q "außer Haus gespeichert" || offsite="nur auf dem Server gesichert"
  if [ -n "$backup_file" ]; then
    cp -f "data/backup/$backup_file" "data/backup/vor-update-${old:0:7}.db"
    ls -1t data/backup/vor-update-*.db 2>/dev/null | tail -n +4 | xargs -r rm -f   # die letzten 3 behalten
  fi

  # 2) Bisheriges Abbild als Rückfall merken, neuen Stand holen und bauen (alte Version läuft dabei weiter)
  docker image inspect winterdienst:current >/dev/null 2>&1 && docker tag winterdienst:current winterdienst:previous
  set_status attempt_message "Neue Version wird gebaut …"
  if [ "$(git rev-parse HEAD)" != "$target" ]; then git merge -q --ff-only "$target" || { set_status attempt_result failed attempt_message "Stand konnte nicht übernommen werden"; return 1; }; fi
  export GIT_COMMIT=$target GIT_DATE
  GIT_DATE=$(git log -1 --format=%cI "$target")
  local built=0
  for i in 1 2; do docker compose build -q winterdienst && { built=1; break; }; sleep 60; done
  if [ "$built" != 1 ]; then
    git reset -q --hard "$old"
    docker image inspect winterdienst:previous >/dev/null 2>&1 && docker tag winterdienst:previous winterdienst:current
    set_status attempt_result failed attempt_message "Bauen fehlgeschlagen – bisherige Version läuft unverändert weiter"; log "Bauen fehlgeschlagen"; return 1
  fi

  # 3) Umschalten und prüfen
  set_status attempt_message "Neue Version startet, Funktionsprüfung …"
  docker compose up -d winterdienst caddy >/dev/null 2>&1
  git diff --quiet "$old" "$target" -- Caddyfile || docker compose restart caddy >/dev/null 2>&1
  if healthy "$target"; then
    # Eigene Open-Meteo-Instanz (falls im Stand vorhanden) aktualisieren – ein Fehler hier betrifft die App nicht
    if docker compose config --services 2>/dev/null | grep -qx openmeteo; then
      set_status attempt_message "Wettermodell-Dienst wird aktualisiert …"
      { docker compose pull -q openmeteo && docker compose up -d openmeteo; } >/dev/null 2>&1 \
        && log "Open-Meteo-Instanz aktuell" || log "Open-Meteo-Instanz konnte nicht gestartet werden – App nutzt MOSMIX/MET Norway"
    fi
    set_status attempt_result ok attempt_message "Installiert ($offsite)" success_at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" success_sha "$target" success_subject "$subj" previous_sha "$old"
    docker image prune -f >/dev/null 2>&1
    log "Update erfolgreich"
    return 0
  fi

  # 4) Rückfall auf die vorherige Version
  log "Funktionsprüfung fehlgeschlagen – Rückfall auf ${old:0:7}"
  set_status attempt_message "Funktionsprüfung fehlgeschlagen – Rückfall …"
  docker compose logs --tail 40 winterdienst > "$U/failed-update.log" 2>&1; chmod 644 "$U/failed-update.log"
  git reset -q --hard "$old"
  if docker image inspect winterdienst:previous >/dev/null 2>&1; then docker tag winterdienst:previous winterdienst:current; fi
  start_version "$old"
  git diff --quiet "$old" "$target" -- Caddyfile || docker compose restart caddy >/dev/null 2>&1
  if healthy "$old"; then
    set_status attempt_result rolled_back attempt_message "Neue Version bestand die Funktionsprüfung nicht – bisherige Version läuft wieder (Daten unverändert)"
    log "Rückfall erfolgreich"; return 1
  fi
  # 5) Letzte Stufe: Datenbank aus der Sicherung vor dem Update zurückspielen
  if [ -n "$backup_file" ]; then
    log "Rückfall mit Datenbank aus der Sicherung"
    docker compose stop winterdienst >/dev/null 2>&1
    mv -f data/winterdienst.db "data/backup/defekt-$(date +%Y%m%d%H%M).db" 2>/dev/null
    rm -f data/winterdienst.db-wal data/winterdienst.db-shm
    cp -f "data/backup/vor-update-${old:0:7}.db" data/winterdienst.db && chown 1000:1000 data/winterdienst.db
    start_version "$old"
    if healthy "$old"; then
      set_status attempt_result rolled_back attempt_message "Rückfall auf die bisherige Version inkl. Datenbank-Sicherung von $(date -r "data/backup/vor-update-${old:0:7}.db" '+%d.%m. %H:%M')"
      return 1
    fi
  fi
  set_status attempt_result failed attempt_message "Rückfall fehlgeschlagen – bitte melden (Server-Konsole: bash deploy/update-agent.sh now)"
  log "Rückfall fehlgeschlagen"
  return 1
}

main "$@"
exit $?
