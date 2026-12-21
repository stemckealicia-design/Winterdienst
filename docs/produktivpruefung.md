# Produktivprüfung aller Quellen

## Ablauf

Auf dem Server (nicht in der Entwicklungsumgebung) ausführen:

```bash
npm run check-sources                  # alle Quellen, ohne Telegram-Nachricht
npm run check-sources -- --send-test   # zusätzlich Testnachricht an Telegram
npm run check-sources -- --all         # Open-Meteo auch im kostenlosen Betrieb prüfen
```

Je Quelle und Einsatzgebiet werden geprüft:

| Prüfpunkt | Wie |
|---|---|
| Erreichbarkeit | HTTP-Status, Zeitüberschreitung, Wiederholung |
| Format | erwartete Felder vorhanden, Parser liefert Werte |
| Geo-Zuordnung | Stations- bzw. Gitterabstand zum Ort; Radarbild per `latlon_position` gegengeprüft |
| Zeitzonen | Zeitstempel in UTC, Stundenraster ausgerichtet |
| Einheiten | Kelvin → °C (MOSMIX), mm, cm, Plausibilitätsbereiche |
| Aktualität | Alter des letzten Laufs bzw. der letzten Messung |
| Fehlende Parameter | Anteil leerer Werte je Parameter und Modell |
| Modellverfügbarkeit | jedes Open-Meteo-Modell einzeln für die Region (nur mit Schlüssel bzw. `--all`) |
| Modellunabhängigkeit | Ausgabe, wie viele unabhängige Familien tatsächlich aktiv sind |
| Nachrichten | jeder Feed einzeln |
| Telegram | `getMe`, optional Testnachricht |

Ergebnis: Tabelle auf der Konsole, Datei `data/source-check.json` (im Dashboard unter *Quellen* sichtbar). Exit-Code 1, wenn eine kritische Quelle nicht verfügbar ist.

Jede Quelle erhält einen von drei Zuständen: **live verifiziert**, **noch nicht verifiziert**, **nicht verfügbar**. Zusätzlich zeigt das Dashboard denselben Zustand aus dem laufenden Betrieb (erfolgreicher Abruf und Verarbeitung).

## Neustart und Ausfall

Automatisiert getestet (`npm test`):
- Neustart: Datenbank schließen und neu öffnen, Jobs erneut ausführen → keine doppelten Meldungen (`test/free.test.js`).
- Ausfall der Hauptprognose → Ausfallmeldung, Stufe bleibt erhalten, keine Entwarnung (`test/free.test.js`, `test/e2e.test.js`).
- Ausfall optionaler Quellen (MET Norway) → kein Ausfallalarm.

## Aktueller Stand

| Quelle | Status |
|---|---|
| DWD-GeoServer WFS (Warnungen Gemeinde und Landkreise) | noch nicht verifiziert |
| Bright Sky (Warnungen, Messung, Radar, MOSMIX) | noch nicht verifiziert |
| DWD MOSMIX_L KMZ direkt | noch nicht verifiziert |
| MET Norway | noch nicht verifiziert |
| Open-Meteo (optional) | noch nicht verifiziert |
| Nachrichten-Feeds, Autobahn-API | noch nicht verifiziert |
| Telegram | noch nicht verifiziert |

Grund: Die Entwicklungsumgebung lässt keine Verbindungen zu diesen Diensten zu; ein Probelauf dort meldete alle Quellen als „nicht verfügbar (fetch failed)“. Die Parser sind mit Beispieldaten in den Tests abgesichert. **Die Live-Verifikation muss nach der Inbetriebnahme auf dem Server erfolgen** (Abschnitt „Ablauf“).
