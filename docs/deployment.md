# Deployment – Schritt für Schritt

Ziel: ein dauerhaft laufender Node.js-Dienst mit persistenter SQLite-Datei, HTTPS, Telegram-Benachrichtigung und einer externen Ausfallüberwachung. Einfach, günstig und wartungsarm.

> **Es werden keine kostenpflichtigen Buchungen ohne ausdrückliche Zustimmung vorgenommen.** Alle Preise unten sind Richtwerte (Stand der Recherche) und vor einer Buchung beim Anbieter zu prüfen.

## 1. Empfehlung

| Option | Kosten/Monat (ca.) | Aufwand | Bewertung |
|---|---|---|---|
| **Hetzner Cloud CX23** (2 vCPU, 4 GB, 40 GB) + Docker Compose + Caddy | 5,49 € + 0,50 € IPv4 ≈ **6 €** | einmalig ca. 45 min, danach `apt upgrade` gelegentlich | **Empfehlung**: Server in Deutschland, volle Kontrolle, SQLite einfach auf lokaler Platte, feste Kosten |
| **Railway** (Hobby-Plan) | 5 $ inkl. 5 $ Nutzung; Volume 0,15 $/GB | ca. 15 min, kein Serverbetrieb | gut, wenn kein eigener Server gewünscht ist. Volume wird als root eingehängt: Variable `RAILWAY_RUN_UID=0` setzen (sonst Schreibfehler, da das Image als Benutzer `node` läuft) |
| Fly.io (shared-cpu-1x, 256 MB) + Volume | ca. 2–3 $ | mittel (CLI, fly.toml) | möglich, Abrechnung nutzungsabhängig |
| Render (Starter + Disk) | ca. 7 $ + 0,25 $/GB | gering | teurer, Disk nur bei bezahlten Instanzen |

Empfohlen wird **Hetzner CX23**: Für einen ständig laufenden Prozess mit lokaler Datenbank ist ein kleiner VPS am einfachsten und vorhersehbarsten. Ein vorhandener Raspberry Pi oder ein NAS mit Docker geht ebenso.

Laufende Gesamtkosten im **kostenlosen Basisbetrieb** (DWD + MET Norway, Telegram, healthchecks.io, UptimeRobot): **ca. 6 €/Monat** (Server) und optional ca. 1 €/Monat für eine Domain. Optionale Erweiterungen: Open-Meteo-API-Abo (Multi-Modell-Vergleich, laut Anbieter ab ca. 29 €/Monat) und die KI-Auswertung der Meldungen (wenige €/Monat).

## 2. Server einrichten (Hetzner, Ubuntu 24.04)

1. Bei Hetzner Cloud ein Projekt anlegen, Server **CX23**, Standort Falkenstein oder Nürnberg, Image Ubuntu 24.04, eigenen SSH-Schlüssel hinterlegen. *(Kostenpflichtig – erst nach eigener Entscheidung buchen.)*
2. Firewall in der Hetzner-Konsole: eingehend nur 22 (SSH), 80 und 443.
3. Anmelden und Docker installieren:
   ```bash
   ssh root@<server-ip>
   apt update && apt -y upgrade && apt -y install docker.io docker-compose-v2 git unattended-upgrades
   ```
4. Optional Domain: A-Record (z. B. `winterdienst.example.de`) auf die Server-IP setzen.
5. Anwendung holen und konfigurieren:
   ```bash
   git clone <repo-url> winterdienst && cd winterdienst
   cp .env.example .env && nano .env      # siehe Abschnitt 4
   nano Caddyfile                          # Domain eintragen
   docker compose up -d --build
   docker compose logs -f winterdienst     # erste Abrufe beobachten
   ```
6. Die SQLite-Datei liegt im Docker-Volume `/data` und übersteht Neustarts und Updates.

**Straßenkarte (einmalig):** `docker compose exec winterdienst npm run map:fetch` lädt die OpenStreetMap-Karte der Region (ca. 150 MB, kostenlos) ins Volume `/data/map`. Dafür braucht der Server einmalig Zugriff auf github.com und build.protomaps.com.

**Update:** `git pull && docker compose up -d --build`. **Sicherung:** `docker compose exec winterdienst sh -c 'cp /data/winterdienst.db /data/backup.db'` und die Datei regelmäßig herunterladen (sie ist klein). Hetzner-Snapshots sind kostenpflichtig.

## 3. Telegram-Bot

1. In Telegram **@BotFather** öffnen → `/newbot` → Namen und Benutzernamen vergeben. Den **Token** notieren (geheim halten).
2. Dem Bot eine Nachricht schreiben (bei Gruppen: Bot zur Gruppe hinzufügen und dort etwas schreiben).
3. Chat-ID ermitteln: `https://api.telegram.org/bot<TOKEN>/getUpdates` öffnen → `"chat":{"id": …}`. Gruppen-IDs sind negativ.
4. In `.env`: `TELEGRAM_BOT_TOKEN=…`, `TELEGRAM_CHAT_IDS=…` (mehrere mit Komma).
5. Testen: `docker compose exec winterdienst npm run check-sources -- --send-test` oder im Dashboard unter *Einstellungen → Testnachricht senden*.
6. Auf dem Telefon den Chat als **Ausnahme von „Nicht stören“** zulassen, eigener lauter Ton. Orange- und Rot-Warnungen werden auch nachts sofort zugestellt.

## 4. Umgebungsvariablen

| Variable | Pflicht | Zweck |
|---|---|---|
| `BASE_URL` | ja | öffentliche Adresse, wird in Nachrichten verlinkt und im User-Agent genannt |
| `ADMIN_TOKEN` | ja | ≥ 16 Zeichen (`openssl rand -hex 24`), schützt Verwaltung |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_IDS` | ja | Benachrichtigung |
| `DASHBOARD_PASSWORD` | empfohlen | HTTP-Basic-Auth für das ganze Dashboard |
| `HTTP_USER_AGENT` | empfohlen | MET Norway verlangt einen User-Agent mit Kontakt, z. B. `winterdienst/1.1 (+https://ihre-domain.de; betrieb@ihre-firma.de)` |
| `HEALTHCHECK_PING_URL` | empfohlen | Totmann-Schalter (Abschnitt 5) |
| `OPEN_METEO_API_KEY` | optional | schaltet den Multi-Modell-Vergleich (kostenpflichtiges Abo) frei |
| `ENABLE_MET_NORWAY` | optional | `0` schaltet MET Norway ab (Standard: an) |
| `ANTHROPIC_API_KEY` | optional | KI-Zusammenfassung der Meldungen |

Geheimnisse gehören nur in `.env` auf dem Server (Rechte `chmod 600 .env`), nie ins Repository.

## 5. Externe Ausfallüberwachung

Fällt der ganze Server aus, kann er selbst nichts melden. Darum zwei unabhängige, kostenlose Wächter:

1. **healthchecks.io** (Totmann-Schalter, kostenlos bis 20 Checks): Check anlegen, Periode 5 min, Karenz 15 min, Benachrichtigung per Telegram-Integration oder E-Mail. Ping-URL als `HEALTHCHECK_PING_URL` eintragen. Die App pingt alle 5 min; liefert eine kritische Quelle (Warnungen, Hauptprognose) keine Daten mehr, sendet sie `/fail`.
2. **UptimeRobot** (kostenlos bis 50 Monitore, gewerbliche Nutzung erlaubt): HTTP-Monitor auf `https://<domain>/healthz`, Intervall 5 min. `/healthz` antwortet 503, wenn Warnungen oder die Hauptprognose veraltet sind. Ist `DASHBOARD_PASSWORD` gesetzt, bleibt `/healthz` trotzdem ohne Passwort erreichbar.

## 6. Abnahme nach der Inbetriebnahme

```bash
docker compose exec winterdienst npm run check-sources -- --send-test
```
Das Skript prüft alle Quellen live (Erreichbarkeit, Format, Zuordnung, Zeitzonen, Einheiten, Aktualität, fehlende Parameter, Telegram) und schreibt das Ergebnis nach `data/source-check.json`; es erscheint im Dashboard unter *Quellen*. Details: [`produktivpruefung.md`](produktivpruefung.md).

Danach im Dashboard prüfen: *Quellen* zeigt alle aktiven Quellen als „live verifiziert“, die Kopfzeile meldet keine eingeschränkte Datenlage.
