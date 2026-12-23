# Inbetriebnahme – Schritt für Schritt

Ziel: eine dauerhaft erreichbare App mit echten Wetterdaten, Push-Benachrichtigungen aufs Smartphone und einer vom Server unabhängigen Ausfallüberwachung. Günstig, zuverlässig und wartungsarm.

> **Es werden keine kostenpflichtigen Buchungen ohne ausdrückliche Zustimmung vorgenommen.** Preise sind Richtwerte (Stand Dezember 2026) und vor einer Buchung beim Anbieter zu prüfen.

## Überblick

| Baustein | Anbieter | Kosten |
|---|---|---|
| Server (läuft rund um die Uhr, ruft Daten ab, versendet Push) | **Hetzner Cloud CX23** (2 vCPU, 4 GB RAM, 40 GB, Standort Deutschland) | ca. 5,49 € + 0,50 € IPv4 = **ca. 6 € netto (ca. 7,10 € brutto) im Monat**, stundengenau abgerechnet, monatlich kündbar |
| Adresse + HTTPS (Pflicht für Push) | **DuckDNS** (kostenlos) oder eigene Domain | 0 € bzw. ca. 1 €/Monat |
| Push-Benachrichtigung | Web Push über Apple/Google/Mozilla | 0 € |
| Ausfallüberwachung | **healthchecks.io** (+ optional UptimeRobot) | 0 € |
| Wetterdaten | DWD, Bright Sky, MET Norway | 0 € |

Warum dieser Weg: Ein kleiner Server mit lokaler Datenbank ist für einen Dienst, der rund um die Uhr Daten abruft, am einfachsten und am berechenbarsten. Angebote mit „Schlafmodus“ (z. B. kostenlose Render-Instanzen) sind ungeeignet, weil die Überwachung dort pausiert. Ist der CX23 nicht bestellbar, passt auch der **CAX11** (ARM, ca. 6,49 € netto inkl. IPv4); die Einrichtung ist identisch.

Wartung: Sicherheitsupdates installiert der Server selbst (Neustart bei Bedarf um 13:10 Uhr, ca. 1 Minute). Die Datenbank wird täglich gesichert (7 Tage). Neue App-Versionen spielt ein einziger Befehl ein (siehe unten).

---

## Schritt 1 – Ausfallüberwachung anlegen (healthchecks.io, kostenlos)

1. Auf **healthchecks.io** ein kostenloses Konto anlegen.
2. Den vorhandenen Check umbenennen in „Winterdienst“. **Period: 5 minutes, Grace: 15 minutes.**
3. Unter *Integrations* die E-Mail-Benachrichtigung aktiv lassen (optional zusätzlich die healthchecks.io-App oder SMS).
4. Die **Ping-URL** kopieren (`https://hc-ping.com/…`). Sie wird in Schritt 3 gebraucht.

So entstehen zwei unabhängige Warnwege:
- Fällt der **Server** aus, bleibt der Ping aus → healthchecks.io meldet sich nach spätestens 20 Minuten.
- Sind **Wetterdaten** einer kritischen Quelle veraltet (Warnungen, Messung, Hauptprognose), sendet der Server „fail“ mit der Quelle → sofortige Meldung. Zusätzlich kommt eine Push-Meldung „Ausfall: …“ aufs Handy.

## Schritt 2 – Adresse festlegen

Push auf dem iPhone funktioniert nur über HTTPS mit einer festen Adresse.

**Kostenlos mit DuckDNS:** Auf **duckdns.org** anmelden (z. B. mit einem Google- oder GitHub-Konto), einen Namen wählen, z. B. `mein-winterdienst` → Adresse `mein-winterdienst.duckdns.org`. Die IP wird in Schritt 4 eingetragen.

**Oder eigene Domain** (ca. 1 €/Monat, unabhängig von einem Gratisdienst): einen Eintrag wie `winterdienst.meinefirma.de` vorsehen; der A-Record folgt in Schritt 4.

Wichtig: Die Adresse später nicht mehr wechseln – sonst muss die App auf jedem Gerät neu installiert und Push neu aktiviert werden.

## Schritt 3 – Server anlegen (Hetzner, kostenpflichtig)

1. Konto bei **Hetzner Cloud** anlegen und ein Projekt „Winterdienst“ erstellen.
2. *Server hinzufügen*:
   - **Standort:** Nürnberg oder Falkenstein
   - **Image:** Ubuntu 24.04
   - **Typ:** Shared vCPU · x86 · **CX23** (falls nicht verfügbar: Arm64 · CAX11)
   - **Netzwerk:** öffentliche IPv4 und IPv6 aktiviert lassen
   - **SSH-Key:** optional. Ohne Schlüssel kommt das root-Passwort per E-Mail; es wird nur für eine Fehlersuche gebraucht.
   - **Backups:** optional (+20 % ≈ 1,10 €/Monat). Die App sichert ihre Datenbank ohnehin täglich auf dem Server.
   - **Cloud config:** den Inhalt von [`deploy/cloud-init.yaml`](../deploy/cloud-init.yaml) einfügen und darin **drei Werte** ändern:
     - `DOMAIN=` die Adresse aus Schritt 2 (ohne `https://`)
     - `ADMIN_TOKEN=` ein eigenes, langes Passwort (mind. 16 Zeichen, nur Buchstaben, Ziffern, Bindestriche). Gut notieren – es wird für die Anmeldung der Geräte gebraucht.
     - `HEALTHCHECK_PING_URL=` die Ping-URL aus Schritt 1
   - **Name:** `winterdienst`
3. *Kostenpflichtig erstellen*. Die Einrichtung läuft danach automatisch (Docker, Firewall, App, Push-Schlüssel, Straßenkarte, tägliche Sicherung).

## Schritt 4 – Adresse auf den Server zeigen lassen

Die **IPv4-Adresse** des neuen Servers aus der Hetzner-Übersicht kopieren und eintragen:
- DuckDNS: im Feld „current ip“ neben dem Namen eintragen → *update ip*.
- Eigene Domain: A-Record auf diese IP setzen.

Nach ca. 10 Minuten ist die App unter `https://<adresse>` erreichbar. Das HTTPS-Zertifikat holt sich der Server selbst.

## Schritt 5 – App aufs Smartphone und Push aktivieren

**iPhone/iPad (ab iOS 16.4):**
1. `https://<adresse>` in **Safari** öffnen → *Teilen* → **Zum Home-Bildschirm**.
2. Die App **vom Home-Bildschirm** öffnen (nicht in Safari).
3. Oben rechts *Menü* → **Einstellungen** → Admin-Token eintragen → *Speichern*.
4. **Push auf diesem Gerät aktivieren** → Mitteilungen *Erlauben*.
5. **Testnachricht senden** – die Mitteilung erscheint nach wenigen Sekunden.

**Android:** In Chrome öffnen → Menü → *App installieren* (empfohlen) → dann wie oben ab Punkt 3.

Weitere Geräte genauso anmelden. Ein Gerät abmelden: dort *Push hier abmelden*.

**Nachts zuverlässig:** In *Einstellungen → Fokus → Nicht stören* (iPhone) bzw. *Nicht stören → Apps* (Android) die Winterdienst-App als Ausnahme zulassen. Web-Apps können den Stumm-Modus nicht mit „kritischen Hinweisen“ durchbrechen.

## Schritt 6 – Abnahme

1. In der App unter *Menü → Datenquellen* prüfen, dass alle Quellen „aktuell“ sind (erste Abrufe dauern bis zu 30 Minuten).
2. Auf healthchecks.io muss der Check nach einigen Minuten grün („up“) sein.
3. Optional: **UptimeRobot** (kostenlos) mit einem HTTP-Monitor auf `https://<adresse>/healthz` (5 min). Er prüft zusätzlich die Erreichbarkeit von außen (HTTPS, Zertifikat).

---

## Betrieb und Wartung

Anmelden per SSH (`ssh root@<server-ip>`) oder über die *Konsole* in der Hetzner-Oberfläche.

| Aufgabe | Befehl |
|---|---|
| Neue Version einspielen | `cd /opt/winterdienst && bash deploy/update.sh` |
| Protokoll ansehen | `cd /opt/winterdienst && docker compose logs --tail 100 winterdienst` |
| Protokoll der Ersteinrichtung | `cat /var/log/winterdienst-install.log` |
| Live-Prüfung aller Quellen | `cd /opt/winterdienst && docker compose exec winterdienst npm run check-sources` |
| Einstellungen ändern (z. B. Ping-URL) | `nano /opt/winterdienst/.env`, danach `docker compose up -d` |
| Straßenkarte nachladen/aktualisieren | `docker compose exec winterdienst npm run map:fetch` |
| Sicherungen | `/opt/winterdienst/data/backup/` (eine Datei je Wochentag) |

Die Push-Schlüssel liegen nur in `/opt/winterdienst/.env` auf dem Server. Werden sie neu erzeugt, müssen alle Geräte Push erneut aktivieren.

## Umgebungsvariablen

| Variable | Pflicht | Zweck |
|---|---|---|
| `DOMAIN`, `BASE_URL` | ja | Adresse der App (HTTPS) |
| `ADMIN_TOKEN` | ja | ≥ 16 Zeichen, schützt Verwaltung und Geräteanmeldung |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | ja (für Push) | automatisch erzeugt; manuell mit `npm run push:keys` |
| `HEALTHCHECK_PING_URL` | empfohlen | Totmann-Schalter |
| `HTTP_USER_AGENT` | empfohlen | MET Norway verlangt eine Kennung mit Kontakt (Standard: App-Adresse) |
| `DASHBOARD_PASSWORD` | optional | Passwort für das ganze Dashboard. Auf dem iPhone kann die Home-Bildschirm-App dann wiederholt nachfragen; Verwaltung ist ohnehin per Admin-Token geschützt |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_IDS`, `NTFY_URL` | optional | zusätzliche Kanäle, nicht erforderlich |
| `OPEN_METEO_API_KEY` | optional, kostenpflichtig | Multi-Modell-Vergleich (höhere Prognosesicherheit) |
| `ANTHROPIC_API_KEY` | optional, kostenpflichtig | KI-Zusammenfassung der Meldungen |

Geheimnisse gehören nur in `.env` auf dem Server (Rechte 600), nie ins Repository.

## Spätere Erweiterung: SWSMOS

Die Straßenwetter-Prognose des DWD (SWSMOS) ist zurückgestellt. Die Recherche steht in [`strassenwetter.md`](strassenwetter.md). Die Risikoengine nimmt zusätzliche Quellen als eigene Zeitreihe auf (`src/sources/`, Eintrag in `monitor.js`); am Server ändert sich dafür nichts.
