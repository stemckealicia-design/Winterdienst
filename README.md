# Winterdienst – Wetter- und Gefahrenzentrale

Schlanke, selbst gehostete Webanwendung für einen gewerblichen Winterdienst (Schwerpunkt Braunschweig und Umgebung).

**Was sie tut:**
- Sie überwacht rund um die Uhr Wettermodelle, amtliche DWD-Warnungen, Messwerte, Radar und regionale Nachrichten.
- Sie bewertet die Glätte- und Schneelage je Einsatzgebiet nach festen Regeln.
- Sie erkennt Prognoseänderungen.
- Sie benachrichtigt per **Push direkt auf das Smartphone** (iOS und Android), auch wenn die App geschlossen ist. Telegram ist nicht nötig.

> **Entscheidungshilfe – kein Ersatz für Kontrollen vor Ort oder professionelle Einsatzentscheidungen.**

---

## Funktionsumfang

| Bereich | Umsetzung |
|---|---|
| Wettermodelle | **Kostenloser Basisbetrieb (Standard):** DWD MOSMIX_L direkt vom DWD (inkl. 5-cm-Temperatur, gefrierender Regen, Schneewasseräquivalent) und MET Norway. Beide beruhen auf ICON/ECMWF und zählen zusammen als **eine** unabhängige Quelle – die Prognosesicherheit wird deshalb höchstens als „niedrig“ ausgewiesen. **Erweiterter Betrieb (Standard seit 29.12.2026):** eigene Open-Meteo-Instanz auf dem Server (Dienst `openmeteo` in `docker-compose.yml`, kostenlos, Daten CC BY 4.0) mit fünf unabhängigen Modellfamilien (DWD ICON, ECMWF, NOAA GFS, Météo-France, UK Met Office) |
| Messdaten | Nächstgelegene DWD-Station (10 min) und DWD-Radar mit 2-Stunden-Nowcast (5 min) |
| Amtliche Warnungen | DWD-GeoServer-WFS auf Gemeindeebene (alle 5 min). Bright Sky (DWD-CAP) springt automatisch ein, wenn das WFS ausfällt |
| Risikoengine | Regelbasiert und nachvollziehbar. Erkennt Schneefall, Eisregen, überfrierende Nässe, Reifglätte, Bodenfrost, Wiedergefrieren, Temperatursturz und Nulldurchgänge. Jede Stufe ist begründet und nennt Modellübereinstimmung und Sicherheit |
| Änderungserkennung | Jede Bewertung wird gespeichert und mit der vorherigen verglichen. Erkannt werden: neu, Verschärfung, früherer Beginn, mehr Schnee, kälter, Wechsel Regen → Schnee/Eisregen, kurzfristiger Niederschlag, neue oder aufgehobene amtliche Warnungen, Entwarnung |
| Benachrichtigung | Web Push an die installierte App (iOS ab 16.4, Android, Desktop), optional zusätzlich Telegram oder ntfy. Testnachricht in den Einstellungen. Schwellen einstellbar, Duplikatschutz, Bündelung, Ausfallmeldungen. Nachtruhe individuell einstellbar und **standardmäßig aus**; Orange, Rot und Verschiebungen des Einsatzzeitpunkts gehen immer sofort raus |
| Lageberichte | Täglicher Abendbericht (Standard 17:00) und optionaler Morgenbericht (04:00), Zeiten einstellbar: Wetter, Gefahren, Beginn, Unsicherheit, Meldungen, mögliche Vorbereitung |
| Prognosequalität | Rückmeldung zu vergangenen Warnungen (eingetreten, nicht eingetreten, früher, später, nicht erkannt), Auswertung und CSV-Export. Schwellen werden dadurch **nicht** automatisch verändert |
| Dashboard | PWA ohne externe Ressourcen, dunkel und hell, mobil zuerst. Fünf Bereiche: **Wetter** (Temperatur, Gefahr als Überschrift mit Zeitfenster, Handlungsempfehlung, Stundenverlauf mit 0-°C-Linie, Einsatzgebiete), **Prognose** (24/48-h-Zeitleiste, Gefahren mit Begründung, sieben Tage, Modellvergleich auf Wunsch), **Radar** (Vollbild-Karte mit Straßen und Orten, Radarfilm mit Vorhersage, Zugrichtung, amtliche Warngebiete, Ebenenwahl), **Lagebild** (Meldungen), **Warnungen** (amtlich und eigene Bewertung). Verlauf, Datenquellen und Einstellungen liegen im Menü oben rechts |
| Nachrichten | Google-News-Suchen (NDR, Braunschweiger Zeitung, regionalHeute, Region), HAZ, WAZ, Polizei-Presseportal und Autobahn-API. Duplikate werden zusammengefasst, Artikel zur selben DWD-Warnung gebündelt, jede Meldung zeitlich eingeordnet (angekündigt, aktuell, vergangen). Optional fasst Claude die Meldungen zusammen |

Die Quellenrecherche mit Matrix und Begründung steht in [`docs/quellenmatrix.md`](docs/quellenmatrix.md).

---

## Warnstufen

| Stufe | Bedeutung | Typische Auslöser |
|---|---|---|
| 🟢 Grün | Kein relevantes Risiko erkannt | – |
| 🟡 Gelb | Beobachten | Bodenfrost, Nulldurchgänge, Ereignis > 72 h voraus, geringe Schneemengen |
| 🟠 Orange | Bereitschaft prüfen | Schnee ≥ 1 cm/24 h (≤ 48 h), überfrierende Nässe ≤ 24 h, Reifglätte ≥ 2 h, DWD-Glätte- oder Schneewarnung |
| 🔴 Rot | Akute Gefahr, Einsatzentscheidung erforderlich | Eisregen ≤ 12 h, Schnee ≥ 3 cm/12 h, überfrierende Nässe ≤ 6 h, gemessener Schneefall oder Niederschlag bei ≤ 0,5 °C, Radar-Niederschlag bei Frost, DWD-Glatteis |

### Regeln der Risikoengine (`src/engine/risk.js`)

Die Regeln werden stündlich je Modellfamilie geprüft.

| Gefahr | Bedingung (vereinfacht) |
|---|---|
| Schneefall | Neuschnee ≥ 0,1 cm/h oder Schnee-Wettercode |
| Eisregen | Wettercode „gefrierender Regen“, Regen bei T ≤ 0 °C oder Regen auf Boden ≤ 0 °C (Luft ≤ 2 °C) |
| Überfrierende Nässe | ≥ 0,3 mm Regen in 6 h bei Plusgraden, danach trocken, Luft ≤ 0,5 °C oder Boden ≤ 0 °C |
| Reifglätte | trocken, T ≤ 2 °C, Taupunkt ≤ 0 °C, Spreizung ≤ 1,5 K bzw. rF ≥ 92 %, Oberfläche ≤ 0 °C, schwacher Wind |
| Bodenfrost | Boden-/Oberflächentemperatur ≤ 0 °C (ohne Bodenwert: Luft ≤ 0,5 °C) |
| Wiedergefrieren | Schneedecke bzw. Neuschnee, danach Tauwetter ≥ 1 °C, dann wieder ≤ 0 °C ohne Niederschlag |
| Temperatursturz | ≥ 5 K Abfall in 6 h auf ≤ 1 °C |
| Wechsel um 0 °C | ≥ 2 Nulldurchgänge in 24 h bei Niederschlag |

**So wird über die Modelle hinweg zusammengeführt:**
- Beginn = Median der Familien.
- Sicherheit = Anteil der Familien mit Signal: **hoch** ab ≥ 3 Familien und ≥ 75 %, **mittel** ab ≥ 2 Familien und ≥ 50 %, sonst **niedrig**.
- Liefert nur eine von mehreren Familien ein Signal, wird die Stufe um eins herabgesetzt.
- Ereignisse mehr als 72 h voraus werden höchstens Gelb.
- Das Dashboard trennt die Ebenen sichtbar: **gemessen**, **Modellprognose**, **abgeleitet** und **amtlich**.

### Schutz vor falscher Entwarnung
- Eine Entwarnung wird nur bei vollständiger und aktueller Datenlage ausgesprochen. Die Gefahr muss außerdem in **zwei aufeinanderfolgenden Modellläufen** fehlen.
- Amtliche Warnungen werden nur nach einem **erfolgreichen** Abruf als beendet markiert.
- Fehlen Modelldaten, werden die letzten Gefahren übernommen und gekennzeichnet.
- Veraltete oder fehlende Quellen erscheinen im Dashboard als deutlicher Hinweis.
- Fällt eine kritische Quelle aus (Warnungen, Modelle, Messung), kommt eine Push-Meldung „Ausfall: …“ und nach der Behebung „Wiederhergestellt“.
- **Handlungsempfehlungen richten sich nach der tatsächlichen Prognosesicherheit.** Messung und amtliche DWD-Warnung gelten als belastbar. Sonst zählen die Modellsicherheit und die Zahl unabhängiger Quellen:

  | Lage | hohe Sicherheit | mittlere | niedrige (z. B. nur eine unabhängige Quelle) | Daten veraltet/lückenhaft |
  |---|---|---|---|---|
  | Rot | „Jetzt streuen“ / „Einsatz ab …“ | „… wahrscheinlich“ | „Einsatz ab … möglich – vor Ort bestätigen“ | „Lage vor Ort prüfen“ |
  | Grün | „Derzeit kein Einsatz nötig“ | „Kein Einsatz erkennbar – keine sichere Entwarnung“ | ebenso | „Lage vor Ort prüfen“ |

  Benachrichtigungen und Lageberichte tragen denselben Hinweis. Im kostenlosen Basisbetrieb gibt es deshalb nie eine „sichere“ Entwarnung.

---

## Benachrichtigungen

### Kanäle

| Kanal | Einrichtung | Zuverlässigkeit | Kosten | Nachts / Nicht stören |
|---|---|---|---|---|
| **Web Push an die App** ✅ | Server: automatisch (VAPID-Schlüssel). Gerät: App öffnen → Einstellungen → „Push auf diesem Gerät aktivieren“ | hoch: Zustellung über Apple, Google bzw. Mozilla, App muss nicht offen sein | 0 € | App in „Nicht stören“/Fokus als Ausnahme zulassen |
| Telegram (optional) | Bot anlegen, Chat-ID | hoch | 0 € | Chat als Ausnahme zulassen |
| ntfy (optional) | Topic anlegen | hoch | 0 € | Android: Priorität „max“ kann „Nicht stören“ umgehen |

**Entscheidung:** Web Push ist der Hauptkanal; Telegram und ntfy sind nicht erforderlich.

- **iPhone/iPad:** Push funktioniert ab iOS 16.4 nur für die **zum Home-Bildschirm hinzugefügte** App (Safari → Teilen → „Zum Home-Bildschirm“) und nur über HTTPS.
- **Android:** Chrome, Edge oder Firefox; „App installieren“ wird empfohlen, ist aber nicht zwingend.
- Ein Gerät wird nur mit dem Admin-Token angemeldet. Abgemeldete oder ungültige Geräte entfernt der Server selbst.
- Verschlüsselung (RFC 8291) und Server-Signatur (VAPID, RFC 8292) übernimmt die etablierte Bibliothek **web-push**; der Server prüft zusätzlich, dass nur echte Push-Dienste (Apple, Google, Mozilla, Microsoft) als Empfänger gespeichert werden.
- ⚠️ „Nicht stören“, Fokus-Modi und Energiesparfunktionen können Mitteilungen unterdrücken. Für nächtliche Warnungen die App als **Ausnahme** zulassen. Web-Apps dürfen auf iOS keine „kritischen Hinweise“ auslösen, die den Stumm-Modus durchbrechen.

### Wann wird gemeldet? (Standard, im Dashboard einstellbar)
- Neue Gefahr, Verschärfung, früherer Beginn (≥ 2 h), mehr Schnee (≥ 1 cm) ab **Orange**. Schnee, Eisregen und überfrierende Nässe auch schon bei **Gelb**.
- Neue amtliche DWD-Winterwarnung, Aufhebung einer Warnung, kurzfristige Glättegefahr per Radar, gemessene Gefahr.
- Entwarnung einer Gefahr, die mindestens Orange war.
- Ausfall und Wiederherstellung der Überwachung.
- **Nachtruhe:** standardmäßig aus. Wird sie aktiviert (Zeiten frei wählbar), gehen nachts trotzdem sofort raus: Orange und Rot, Verschiebungen des möglichen Einsatzzeitpunkts, neue amtliche Warnungen ab Orange und Ausfälle. Alles andere kommt morgens gebündelt.
- **Duplikatschutz:** Die gleiche Meldung kommt frühestens nach 6 h erneut, es sei denn, die Stufe steigt. Mehrere Änderungen eines Orts werden zu einer Nachricht zusammengefasst.
- Lagebericht täglich um 17:00 Uhr, optional zusätzlich um 04:00 Uhr.

Jede Nachricht enthält:
- Region und Art der Gefahr
- Beginn und Dauer
- Risikostufe
- Begründung und Modellübereinstimmung
- Änderung gegenüber der Vorprognose
- Quellen und Dashboard-Link

---

## Einrichtung

Ausführliche Schritt-für-Schritt-Anleitung (Hosting, Domain, Push, Ausfallüberwachung): [`docs/deployment.md`](docs/deployment.md). Die Ersteinrichtung eines Servers erledigt [`deploy/cloud-init.yaml`](deploy/cloud-init.yaml) automatisch. Kurzfassung für eine manuelle Einrichtung:

### 1. Push-Schlüssel erzeugen
`npm run push:keys` und die beiden Zeilen in `.env` eintragen (oder automatisch durch `deploy/install.sh`).

### 2. Server (empfohlen: kleiner VPS mit Docker)
```bash
git clone <repo> winterdienst && cd winterdienst
cp .env.example .env    # Werte eintragen (siehe unten)
# Caddyfile: Domain eintragen (DNS-A-Record auf den Server)
docker compose up -d --build
docker compose exec winterdienst npm run check-sources   # Live-Prüfung aller Quellen
```
Ohne Docker genügt Node.js ≥ 22.5:
```bash
npm ci --omit=dev && npm start
```

**Straßenkarte für das Radar (einmalig, kostenlos):**
```bash
docker compose exec winterdienst npm run map:fetch    # ohne Docker: npm run map:fetch
```
- Lädt einen Ausschnitt der OpenStreetMap-Vektorkarte (Protomaps-Build, Raum Hannover–Magdeburg–Harz, ca. 150 MB) in den Datenordner neben die Datenbank.
- Die App liefert die Karte danach selbst aus: zur Laufzeit gibt es keine Anfragen an Kartenanbieter und keine Kosten.
- Ohne diesen Schritt funktioniert das Radar weiterhin (Radar, Warngebiete, Einsatzgebiete), nur ohne Straßen und Ortsnamen. Ein Hinweis in der Karte erinnert daran.
- Aktualisieren: Befehl gelegentlich erneut ausführen. Ausschnitt ändern: `MAP_BBOX=west,süd,ost,nord`.

### 3. Pflicht-Umgebungsvariablen (`.env`)
| Variable | Zweck |
|---|---|
| `BASE_URL` | öffentliche Adresse, wird in Nachrichten verlinkt |
| `ADMIN_TOKEN` | ≥ 16 Zeichen, schützt Verwaltung und Einstellungen (`openssl rand -hex 24`) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Push an die App (`npm run push:keys`) |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_IDS` | optional: Telegram |
| `DASHBOARD_PASSWORD` | **empfohlen**: HTTP-Basic-Auth für das ganze Dashboard |
| `HTTP_USER_AGENT` | empfohlen: Kennung mit Kontakt für MET Norway |
| `OPEN_METEO_API_KEY` | optional: Multi-Modell-Vergleich (gewerblich nur mit Abo zulässig) |
| `HEALTHCHECK_PING_URL` | externer Totmann-Schalter, siehe unten |

### 4. Totmann-Schalter (Ausfall des ganzen Servers)
Fällt der Server komplett aus, kann er selbst nichts mehr melden. Deshalb:
1. Kostenlosen Check bei z. B. **healthchecks.io** anlegen (Periode 5 min, Karenz 15 min). Die Ping-URL als `HEALTHCHECK_PING_URL` eintragen.
2. healthchecks.io meldet über einen **eigenen** Weg: die kostenlose **ntfy**-App (Priorität „urgent“, als Ausnahme von „Nicht stören“) und zusätzlich E-Mail – unabhängig vom eigenen Server.

Die App pingt alle 5 Minuten. Sie sendet einen `/fail`-Ping mit Begründung, wenn Daten einer kritischen Quelle (Warnungen, Messung, Hauptprognose) veraltet sind oder wenn Push-Meldungen kein Gerät erreichen können. Alternativ kann ein Uptime-Monitor `GET /healthz` abfragen: Er antwortet mit 200 bzw. 503, wenn Warnungen oder Modelle veraltet sind.

### 5. Orte verwalten
- Im Dashboard unter **Einstellungen** einmalig das Admin-Token eingeben. Es wird nur lokal im Browser gespeichert.
- Orte lassen sich per Name, PLZ (Geokodierung über OpenStreetMap Nominatim, mit Schlüssel über Open-Meteo) oder Koordinaten hinzufügen.
- Vorbelegt sind:
  - aktiv: Braunschweig, Wolfenbüttel, Salzgitter
  - vorbereitet, aber deaktiviert: Wolfsburg, Peine, Gifhorn, Hannover, Goslar (Harz)
- Jedes Gebiet wird separat bewertet.

---

## Hosting und laufende Kosten

| Posten | Anbieter (Beispiel) | Kosten |
|---|---|---|
| Server | Hetzner Cloud CX23 (Empfehlung) oder vorhandener Raspberry Pi bzw. NAS mit Docker | ca. 6 € netto (ca. 7,10 € brutto)/Monat – Preis vor Buchung prüfen |
| Adresse + HTTPS | kostenloser DuckDNS-Name oder eigene Domain; Zertifikat automatisch über Caddy/Let's Encrypt | 0 € bzw. ca. 1 €/Monat |
| DWD (WFS, MOSMIX, Bright Sky), MET Norway | Open Data | 0 € |
| Web Push, healthchecks.io, ntfy, UptimeRobot | kostenlos | 0 € |
| Sicherung außer Haus | Backblaze B2 (EU), bis 10 GB kostenlos | 0 € |
| **Summe Basisbetrieb** | | **ca. 7,10 € brutto/Monat** |
| Optional: Open-Meteo-API-Abo | Multi-Modell-Vergleich | laut Anbieter ab ca. 29 €/Monat – vor Abschluss prüfen |
| Optional: KI-Auswertung der Meldungen | Anthropic Claude API, ein gebündelter Aufruf nur bei neuen relevanten Meldungen | im Winter etwa 3–10 €/Monat |

**Ressourcen:** ein Node-Prozess (ca. 80 MB RAM), SQLite-Datei mit wenigen MB. Die Datenbank bereinigt sich selbst und behält Snapshots 3 Tage, Bewertungen 30 Tage, Änderungen und Benachrichtigungen 180 Tage.

---

## Sicherheit
- **Geheimnisse** (Tokens, Chat-IDs, API-Schlüssel) liegen ausschließlich in Umgebungsvariablen. Sie werden nie an den Browser ausgeliefert und nie gespeichert.
- **Verwaltung:**
  - Admin-API nur mit `Authorization: Bearer <ADMIN_TOKEN>`, verglichen in konstanter Zeit.
  - Sperre nach 5 Fehlversuchen je Absender (15 min) und höchstens 30 Fehlversuche je Stunde insgesamt; der Absender wird hinter dem eigenen Proxy korrekt erkannt.
  - Geräteanmeldung für Push, Testnachricht, Sicherungs-Download und alle Änderungen nur mit Token.
  - Ohne Token ist die Verwaltung deaktiviert.
- **Dashboard:** optional HTTP-Basic-Auth (`DASHBOARD_PASSWORD`), im Betrieb **empfohlen**.
- **Browser-Schutz:**
  - Strikte Content-Security-Policy, keine externen Skripte oder Schriften.
  - Alle Fremdinhalte (Nachrichten, Warntexte) werden HTML-maskiert.
- **Nachrichteninhalte** gelten als externe Daten.
  - Die KI-Auswertung erhält sie als JSON-Daten mit der Anweisung, darin enthaltene Anweisungen zu ignorieren.
  - Das Ergebnis ist strukturiert (JSON-Schema) und beeinflusst die Warnstufe nie.
- Der Server lauscht im Docker-Setup nur lokal; öffentlich ist er ausschließlich über HTTPS (Caddy, mit HSTS) erreichbar. Firewall nur für SSH/HTTP/HTTPS, fail2ban gegen SSH-Passwortraten.
- **Sicherung:** täglich auf dem Server (7 Tage) und außer Haus in einem privaten S3-Bucket (7 Tage + 12 Monatsstände), überwacht durch einen eigenen healthchecks.io-Check. Zusätzlich Download in den Einstellungen.

---

## Entwicklung

```bash
npm install
npm test              # 72 Tests: Risikoengine (SIMULIERTE Szenarien), Änderungen, Benachrichtigung, Nachtruhe, Berichte, Rückmeldungen, Parser, Neustart, Ende-zu-Ende
npm run demo          # Dashboard mit SIMULIERTEN Daten (DEMO-Banner), ohne Internet
DEMO_SCENARIO=ice npm run demo   # Szenarien: calm, snow, ice, night, outage; DEMO_FREE=1 = kostenloser Betrieb
npm run check-sources # Live-Prüfung aller Quellen (siehe docs/produktivpruefung.md)
```

**Hinweise zu den Tests:**
- Alle Testszenarien sind **simuliert** und als solche gekennzeichnet.
- Echte historische Lagen konnten in der Entwicklungsumgebung nicht abgerufen werden, weil das Netzwerk gesperrt war.
- Empfehlung: nach der Inbetriebnahme gemeldete Ereignisse mit der tatsächlichen Lage abgleichen und die Schwellen im Dashboard nachjustieren.

### Struktur
```
src/
  config.js          Konfiguration, Intervalle, Standard-Schwellen
  db.js              SQLite (node:sqlite), Schema, Zugriffe
  http.js            Abruf mit Timeout und Wiederholung (Backoff)
  monitor.js         Scheduler, Jobs, Neubewertung, Ausfallüberwachung
  server.js          HTTP-Server, API, Admin-Schutz, statische Dateien
  sources/           openmeteo, brightsky, mosmixKmz, metno, warnings (DWD-WFS), regionRadar, geocode, news, newsAi, models
  report.js          Lageberichte (Abend/Morgen)
  engine/risk.js     Risikoengine
  engine/changes.js  Änderungserkennung
  notify/            Kanäle (Web Push, Telegram, ntfy) und Meldelogik
public/              Dashboard (PWA): app.js steuert; js/ wx (Texte, Icons), radar (MapLibre), tech (Verlauf, Quellen, Einstellungen), timeline, models, map (Ersatzkarte), util
  vendor/            MapLibre GL und PMTiles (BSD-3), lokal ausgeliefert
  map/               Kartenstile und Schriften (Noto Sans, OFL)
scripts/             demo, check-sources, map:fetch (Kartendaten), map:style (Kartenstil), push:keys (VAPID), backup
deploy/              user-data.sh/cloud-init.yaml (Ersteinrichtung), install.sh, update-agent.sh (Updates mit Sicherung und Rückfall), backup.sh (Sicherung inkl. außer Haus)
docs/                Quellenmatrix, Deployment, Straßenwetter, Produktivprüfung
test/                Tests
```

**Weitere Quellen ergänzen:**
- Ein neues Modul in `src/sources/` liefert eine Zeitreihe im Format von `normalize()` (`times`, `temp`, `dew`, `precip`, `snow` …).
- Es wird in `monitor.js` als Job eingetragen.
- Die Risikoengine verarbeitet jede Reihe mit `family`-Angabe automatisch.

### Lizenzen eingebundener Bestandteile
MapLibre GL JS und PMTiles (BSD-3-Clause, `public/vendor/`), Schriften Inter Tight und Noto Sans (SIL OFL 1.1), Kartendaten © OpenStreetMap-Mitwirkende (ODbL) über Protomaps-Builds, Wetterdaten DWD (CC BY 4.0) und MET Norway (CC BY 4.0). Die Nachweise stehen auch in der Fußzeile des Dashboards.

### Nächste Ausbaustufen
1. DWD **SWSMOS**-Fahrbahntemperatur und Fahrbahnzustand (Recherche: [`docs/strassenwetter.md`](docs/strassenwetter.md)).
2. Ensemble-Wahrscheinlichkeiten (Open-Meteo Professional oder DWD ICON-EPS direkt).
3. Bewusste Kalibrierung der Schwellen anhand der gesammelten Rückmeldungen (nicht automatisch).
