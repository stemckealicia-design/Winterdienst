# Inbetriebnahme – Schritt für Schritt

Ziel: eine dauerhaft erreichbare App mit echten Wetterdaten, Push-Benachrichtigungen aufs Smartphone und einer vom Server unabhängigen Ausfallüberwachung. Günstig, zuverlässig und wartungsarm.

> **Es werden keine kostenpflichtigen Buchungen ohne ausdrückliche Zustimmung vorgenommen.** Preise sind Richtwerte (Stand Dezember 2026) und vor einer Buchung beim Anbieter zu prüfen.

## Überblick

| Baustein | Anbieter | Kosten |
|---|---|---|
| Server (läuft rund um die Uhr, ruft Daten ab, versendet Push) | **Hetzner Cloud CX23** (x86, 2 vCPU, 4 GB RAM, 40 GB, Standort Deutschland) | ca. 5,49 € + 0,50 € IPv4 = **ca. 6 € netto (ca. 7,10 € brutto) im Monat**, stundengenau abgerechnet, monatlich kündbar |
| Adresse + HTTPS (Pflicht für Push) | **DuckDNS** (kostenlos) oder eigene Domain | 0 € bzw. ca. 1 €/Monat |
| Push-Benachrichtigung (später, optional) | Web Push über Apple/Google/Mozilla | 0 € |
| Ausfallüberwachung | **healthchecks.io** (E-Mail; Handy-Alarm per ntfy später möglich) | 0 € |
| Sicherung außer Haus | **Backblaze B2**, Rechenzentrum EU (bis 10 GB kostenlos, ohne Kreditkarte) | 0 € |
| Wetterdaten | DWD, Bright Sky, MET Norway | 0 € |

Summe: **ca. 7,10 € brutto im Monat** (mit eigener Domain ca. 8 €).

Warum dieser Weg: Ein kleiner Server mit lokaler Datenbank ist für einen Dienst, der rund um die Uhr Daten abruft, am einfachsten und am berechenbarsten. Angebote mit „Schlafmodus“ (z. B. kostenlose Render-Instanzen) sind ungeeignet, weil die Überwachung dort pausiert. Ist der CX23 nicht bestellbar, passt auch der **CAX11** (ARM, ca. 6,49 € netto inkl. IPv4); alle Bausteine (Node, Caddy, rclone, Kartenwerkzeug) gibt es auch für ARM, die Einrichtung ist identisch.

Wartung: Sicherheitsupdates installiert der Server selbst (Neustart bei Bedarf um 13:10 Uhr, ca. 1 Minute). Die Datenbank wird täglich gesichert – auf dem Server (7 Tage) und außer Haus (7 Tage + 12 Monatsstände). Neue App-Versionen werden in der App freigegeben (*Einstellungen → Version und Aktualisierung*) – auch vom iPhone, ohne Konsole (siehe unten).

---

## Schritt 1 – Ausfallüberwachung (healthchecks.io, kostenlos)

Ein vom Server **unabhängiger** Dienst meldet per E-Mail, wenn der Server ausfällt, Wetterdaten veralten oder die Sicherung ausbleibt.

1. Auf **healthchecks.io** ein kostenloses Konto anlegen.
2. Den vorhandenen Check umbenennen in **„Winterdienst“**: *Period* **5 minutes**, *Grace* **15 minutes**. Die **Ping-URL** (`https://hc-ping.com/…`) notieren.
3. Einen zweiten Check **„Winterdienst Sicherung“** anlegen: *Period* **1 day**, *Grace* **2 hours**. Auch diese Ping-URL notieren.
4. Die E-Mail-Benachrichtigung aktiv lassen (*Integrations*). Ein Alarm aufs Handy (ntfy) kann später ergänzt werden, siehe „Später: Benachrichtigungen“.

Gemeldet wird:
- **Server oder Internetanbindung ausgefallen:** Ping bleibt aus → Meldung nach spätestens 20 Minuten.
- **Wetterdaten veraltet** (Warnungen, Messung oder Hauptprognose): sofortige Meldung mit Nennung der Quelle.
- **Sicherung fehlgeschlagen oder ausgeblieben:** Meldung über den zweiten Check.

## Schritt 2 – Adresse festlegen (kostenlos)

Push auf dem iPhone funktioniert nur über HTTPS mit einer festen Adresse.

**Kostenlos mit DuckDNS:** Auf **duckdns.org** anmelden (z. B. mit einem Google- oder GitHub-Konto), einen Namen wählen, z. B. `mein-winterdienst` → Adresse `mein-winterdienst.duckdns.org`. Die IP wird in Schritt 5 eingetragen.

**Oder eigene Domain** (ca. 1 €/Monat, unabhängig von einem Gratisdienst): einen Eintrag wie `winterdienst.meinefirma.de` vorsehen; der A-Record folgt in Schritt 5.

Wichtig: Die Adresse später nicht mehr wechseln – sonst muss die App auf jedem Gerät neu installiert und Push neu aktiviert werden.

## Schritt 3 – Speicher für die Sicherung außer Haus (Backblaze B2, kostenlos)

Fällt der Server vollständig aus oder wird er gelöscht, bleiben so Einsatzgebiete, Einstellungen, Verlauf und Rückmeldungen erhalten.

1. Auf **backblaze.com** ein Konto für **B2 Cloud Storage** anlegen und dabei als Region **EU Central** wählen (lässt sich später nicht ändern). Keine Kreditkarte nötig; bis 10 GB kostenlos (die Sicherung braucht wenige MB).
2. *Buckets* → **Create a Bucket**: eindeutiger Name, z. B. `winterdienst-sicherung-` + Zufallszahl, **Private**. Den angezeigten **Endpoint** notieren (z. B. `s3.eu-central-003.backblazeb2.com`).
3. *Application Keys* → **Add a New Application Key**: Zugriff nur auf diesen Bucket, *Read and Write*. **keyID** und **applicationKey** notieren (der Key wird nur einmal angezeigt).

## Schritt 4 – Server anlegen (Hetzner, kostenpflichtig)

1. Konto bei **Hetzner Cloud** anlegen und ein Projekt „Winterdienst“ erstellen.
2. *Server hinzufügen*:
   - **Standort:** Nürnberg oder Falkenstein
   - **Image:** Ubuntu 24.04
   - **Typ:** Shared vCPU · x86 · **CX23** (falls nicht verfügbar: Arm64 · CAX11)
   - **Netzwerk:** öffentliche IPv4 und IPv6 aktiviert lassen
   - **SSH-Key:** erforderlich (die Anmeldung per Passwort ist abgeschaltet). Auf dem eigenen Rechner `ssh-keygen -t ed25519 -C winterdienst` ausführen, den Inhalt der Datei `~/.ssh/id_ed25519.pub` bei Hetzner unter *SSH-Key hinzufügen* einfügen. Die Datei ohne `.pub` (privater Schlüssel) bleibt auf dem Rechner und wird nie weitergegeben.
   - **Backups:** nicht nötig (die Sicherung außer Haus aus Schritt 3 deckt einen Totalausfall ab).
   - **Cloud config:** den Inhalt von [`deploy/user-data.sh`](../deploy/user-data.sh) einfügen (ohne Einrückungen, unempfindlich beim Kopieren über Smartphone/Notizen; Alternative für den Rechner: [`deploy/cloud-init.yaml`](../deploy/cloud-init.yaml)) und darin **jede Stelle `HIER-EINTRAGEN`** ersetzen (fehlt ein Wert, bricht die Einrichtung mit einem Hinweis im Protokoll ab):
     - `DOMAIN=` die Adresse aus Schritt 2 (ohne `https://`)
     - `ADMIN_TOKEN=` ein eigenes, langes Passwort (mind. 16 Zeichen, nur Buchstaben, Ziffern, Bindestriche). Im Passwort-Manager notieren – es wird für die Anmeldung der Geräte gebraucht.
     - `HEALTHCHECK_PING_URL=` Ping-URL des Checks „Winterdienst“
     - `BACKUP_PING_URL=` Ping-URL des Checks „Winterdienst Sicherung“
     - `BACKUP_S3_ENDPOINT=` `https://` + Endpoint aus Schritt 3
     - `BACKUP_S3_REGION=` der mittlere Teil des Endpoints, z. B. `eu-central-003`
     - `BACKUP_S3_BUCKET=`, `BACKUP_S3_KEY_ID=`, `BACKUP_S3_SECRET=` aus Schritt 3
   - **Name:** `winterdienst`
3. *Kostenpflichtig erstellen*. Die Einrichtung läuft danach automatisch (Docker, Firewall, Schutz gegen Passwort-Raten, App, Push-Schlüssel, Straßenkarte, tägliche Sicherung).

## Schritt 5 – Adresse auf den Server zeigen lassen

Die **IPv4-Adresse** des neuen Servers aus der Hetzner-Übersicht kopieren und eintragen:
- DuckDNS: im Feld „current ip“ neben dem Namen eintragen → *update ip*.
- Eigene Domain: A-Record auf diese IP setzen.

Nach ca. 10 Minuten ist die App unter `https://<adresse>` erreichbar. Das HTTPS-Zertifikat holt sich der Server selbst.

## Schritt 6 – Abnahme

1. In der App unter *Menü → Datenquellen* prüfen, dass alle Quellen „aktuell“ sind (erste Abrufe dauern bis zu 30 Minuten).
2. Auf healthchecks.io muss „Winterdienst“ nach einigen Minuten grün („up“) sein.
3. Sicherung einmal von Hand auslösen: `bash /opt/winterdienst/deploy/backup.sh` (in der Hetzner-*Konsole*). Danach ist „Winterdienst Sicherung“ grün und im B2-Bucket liegt `winterdienst/taeglich/…db`.
4. In der App unter *Einstellungen* einmal das Admin-Token eintragen, dann *Sicherung herunterladen* und die Datei am PC aufbewahren (gelegentlich wiederholen).
5. Optional: **UptimeRobot** (kostenlos) mit einem HTTP-Monitor auf `https://<adresse>/healthz` (5 min). Er prüft zusätzlich die Erreichbarkeit von außen (HTTPS, Zertifikat).

---

## Später: Benachrichtigungen (optional)

Der Code für Push, ntfy und Telegram ist vorhanden; ohne angemeldetes Gerät bzw. Kanal sendet die App einfach nichts und die Überwachung bleibt grün.

**App aufs Smartphone und Push aktivieren**

**iPhone/iPad (ab iOS 16.4):**
1. `https://<adresse>` in **Safari** öffnen → *Teilen* → **Zum Home-Bildschirm**.
2. Die App **vom Home-Bildschirm** öffnen (nicht in Safari).
3. Oben rechts *Menü* → **Einstellungen** → Admin-Token eintragen → *Speichern*.
4. **Push auf diesem Gerät aktivieren** → Mitteilungen *Erlauben*.
5. **Testnachricht senden** – die Mitteilung erscheint nach wenigen Sekunden.

**Android:** In Chrome öffnen → Menü → *App installieren* (empfohlen) → dann wie oben ab Punkt 3.

Weitere Geräte genauso anmelden. Ein Gerät abmelden: dort *Push hier abmelden*.

**Nachts zuverlässig:** In *Einstellungen → Fokus → Nicht stören* (iPhone) bzw. *Nicht stören → Apps* (Android) die Winterdienst-App als Ausnahme zulassen. Web-Apps können den Stumm-Modus nicht mit „kritischen Hinweisen“ durchbrechen. Die App-eigene Nachtruhe ist ab Werk aus; Orange und Rot werden immer sofort gesendet.

**Handy-Alarm bei Serverausfall (ntfy):** App **ntfy** installieren; in healthchecks.io unter *Integrations* → **ntfy** (Server `https://ntfy.sh`, langes zufälliges Topic, Priorität bei „down“ **urgent**); dasselbe Topic in der App abonnieren und als Ausnahme von „Nicht stören“ zulassen.

---

## Updates über die App

Neue Versionen erscheinen in der App unter *Einstellungen → Version und Aktualisierung* (geprüft alle 15 Minuten oder mit *Jetzt prüfen*). *Update installieren* (Admin-Token nötig) startet auf dem Server innerhalb einer Minute:

1. Sicherung der Datenbank (auf dem Server als `data/backup/vor-update-<version>.db`, die letzten 3 bleiben; außer Haus wie die tägliche Sicherung)
2. Bauen der neuen Version – die bisherige läuft dabei weiter; scheitert das Bauen, bleibt alles unverändert
3. Umschalten und Funktionsprüfung (App antwortet mit der neuen Version, Datenbank lesbar, HTTPS erreichbar)
4. Bei Fehlschlag automatisch zurück zur bisherigen Version; besteht auch diese die Prüfung nicht, wird zusätzlich die Datenbank aus der Sicherung von Schritt 1 zurückgespielt

Ergebnis, installierte Version und letztes erfolgreiches Update stehen in den Einstellungen. Installiert werden nur neuere Stände des GitHub-Zweigs, den der Server verfolgt; die App selbst hat keinen Zugriff auf Docker, sie legt nur den Wunsch ab (`data/update/`), den der Update-Agent (`deploy/update-agent.sh`, cron, root) prüft und ausführt.

**Einmalig auf einem bestehenden Server einrichten** (Server, die mit dem aktuellen Einrichtungsskript angelegt werden, haben den Agenten bereits) – in der Hetzner-Konsole:

```bash
cd /opt/winterdienst && git pull && bash deploy/update-agent.sh setup
```

## Betrieb und Wartung

Anmelden per SSH (`ssh root@<server-ip>`) oder über die *Konsole* in der Hetzner-Oberfläche.

| Aufgabe | Befehl |
|---|---|
| Neue Version sofort einspielen (ohne App) | `bash /opt/winterdienst/deploy/update.sh` |
| Protokoll der Updates | `tail -50 /var/log/winterdienst-update.log` |
| Protokoll Machbarkeitstest Open-Meteo | `tail -50 /var/log/winterdienst-omtest.log` |
| Eigene Open-Meteo-Instanz: Zustand / Protokoll | `docker compose ps openmeteo` / `docker compose logs --tail 40 openmeteo` |
| Eigene Open-Meteo-Instanz abschalten | in `.env` `OPEN_METEO_URL=` (leer) eintragen, dann `docker compose up -d` und `docker compose stop openmeteo` |
| Protokoll ansehen | `cd /opt/winterdienst && docker compose logs --tail 100 winterdienst` |
| Protokoll der Ersteinrichtung | `cat /var/log/winterdienst-install.log` |
| Live-Prüfung aller Quellen | `cd /opt/winterdienst && docker compose exec winterdienst npm run check-sources` |
| Einstellungen ändern (z. B. Ping-URL) | `nano /opt/winterdienst/.env`, danach `docker compose up -d` |
| Straßenkarte nachladen/aktualisieren | `docker compose exec winterdienst npm run map:fetch` |
| Sicherungen | `/opt/winterdienst/data/backup/` (eine Datei je Wochentag) und im B2-Bucket unter `winterdienst/` |
| Sicherung sofort auslösen | `bash /opt/winterdienst/deploy/backup.sh` |
| Protokoll der Sicherung | `tail /var/log/winterdienst-backup.log` |

Die Push-Schlüssel liegen nur in `/opt/winterdienst/.env` auf dem Server. Werden sie neu erzeugt, müssen alle Geräte Push erneut aktivieren.

**Wiederherstellung nach Totalausfall:** neuen Server wie in Schritt 4 anlegen (gleiche Werte), IP wie in Schritt 5 eintragen. Dann in der Konsole die letzte Sicherung zurückspielen:

```bash
cd /opt/winterdienst && docker compose stop winterdienst
# Datei aus dem B2-Bucket (Weboberfläche → Download) z. B. per scp nach data/restore.db kopieren, dann:
cp data/restore.db data/winterdienst.db && chown 1000:1000 data/winterdienst.db && docker compose start winterdienst
```

Die Geräte melden Push danach einmal neu an (neue Push-Schlüssel).

## Umgebungsvariablen

| Variable | Pflicht | Zweck |
|---|---|---|
| `DOMAIN`, `BASE_URL` | ja | Adresse der App (HTTPS) |
| `ADMIN_TOKEN` | ja | ≥ 16 Zeichen, schützt Verwaltung und Geräteanmeldung |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | ja (für Push) | automatisch erzeugt; manuell mit `npm run push:keys` |
| `HEALTHCHECK_PING_URL` | empfohlen | Totmann-Schalter (Server, Datenaktualität, Push-Zustellung) |
| `BACKUP_PING_URL`, `BACKUP_S3_*` | empfohlen | Sicherung außer Haus und deren Überwachung |
| `HTTP_USER_AGENT` | empfohlen | MET Norway verlangt eine Kennung mit Kontakt (Standard: App-Adresse) |
| `DASHBOARD_PASSWORD` | optional | Passwort für das ganze Dashboard. Auf dem iPhone kann die Home-Bildschirm-App dann wiederholt nachfragen; Verwaltung ist ohnehin per Admin-Token geschützt |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_IDS`, `NTFY_URL` | optional | zusätzliche Kanäle, nicht erforderlich |
| `OPEN_METEO_API_KEY` | optional, kostenpflichtig | Multi-Modell-Vergleich (höhere Prognosesicherheit) |
| `ANTHROPIC_API_KEY` | optional, kostenpflichtig | KI-Zusammenfassung der Meldungen |

Geheimnisse gehören nur in `.env` auf dem Server (Rechte 600), nie ins Repository.

## Straßenwetter (SWSMOS)

Stufe 1 ist aktiv: Die App prüft täglich, welche Straßenwetterstationen des DWD im Umkreis von 30 km um jedes Einsatzgebiet liegen und ob der neueste Prognoselauf Werte für sie enthält (*Datenquellen → Stationen je Einsatzgebiet*). Dabei werden kurze Formatproben gespeichert. Fahrbahntemperatur und Fahrbahnzustand fließen erst in Stufe 2 in Anzeige und Bewertung ein – nach Prüfung der tatsächlichen Abdeckung und des Dateiformats. Recherche: [`strassenwetter.md`](strassenwetter.md).
