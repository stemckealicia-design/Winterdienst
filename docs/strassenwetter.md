# Recherche: Straßenwetterdaten

Stand der Recherche: Dezember 2026. Die Angaben stammen aus der Dokumentation des DWD-Open-Data-Servers und aus Quellcode und Doku von Bright Sky. **Sie sind aus der Entwicklungsumgebung nicht live verifiziert** (Netzwerk gesperrt). Vor einer Integration auf dem Server prüfen.

## DWD SWSMOS (Straßenwetter-MOS)

| Punkt | Ergebnis |
|---|---|
| Zugang | frei, ohne Anmeldung: `https://opendata.dwd.de/weather/local_forecasts/swsmos/` |
| Format | bz2-komprimierte CSV-Dateien je Termin; Stationskatalog `swsKatalog.csv.bz2` |
| Abdeckung | ca. 1 800 Straßenwetterstationen der Länder und der Autobahn GmbH, Deutschland. Ob Stationen in Braunschweig, Wolfenbüttel, Salzgitter usw. enthalten sind, muss anhand des Katalogs geprüft werden |
| Takt, Reichweite | stündlich, bis +167 h |
| Parameter | TL Lufttemperatur (°C), TD Taupunkt (°C), **TS Fahrbahnoberflächentemperatur (°C)**, RRL1c Niederschlag 1 h, RR6, WWL6 Wetter 6 h, R650 Niederschlagswahrscheinlichkeit, **RC Fahrbahnzustand (Klassen 1–6: trocken, feucht, nass, Reif, Schnee/Eis …)** |
| Nicht enthalten | Schneemenge, gefrierender Regen als eigener Parameter |
| Lizenz | DWD Open Data, Namensnennung (CC BY 4.0-kompatibel), gewerbliche Nutzung erlaubt |
| Bewertung | wertvollste Ergänzung für Glätte: echte Fahrbahntemperatur und Fahrbahnzustand statt Näherung über 5-cm-Bodentemperatur. Für die Integration wird ein bz2-Entpacker benötigt (npm-Paket oder `bzip2` im Container) |

## Weitere Quellen

| Quelle | Zugang | Ergebnis |
|---|---|---|
| Straßenwetterstationen, **Messwerte** | `opendata.dwd.de/weather/weather_reports/road_weather_stations/` | BUFR-Format, benötigt eccodes oder einen BUFR-Decoder. Aufwand hoch; liefert gemessene Fahrbahntemperatur |
| Textvorhersage Straßenwetter Niedersachsen | DWD-PDF `wst04-VHDL20_DWHG_…pdf` | nur Text/PDF, nicht maschinell auswertbar, als Link geeignet |
| Bright Sky | brightsky.dev | stellt MOSMIX bereit, aber **ohne** TG, T5cm, wwS, wwF, RRS1c. Deshalb lädt die App MOSMIX zusätzlich direkt als KMZ vom DWD |
| DWD MOSMIX_L (direkt) | `opendata.dwd.de/weather/local_forecasts/mos/MOSMIX_L/single_stations/<ID>/kml/` | **integriert**: T5cm (Boden), TG, gefrierender Regen (wwF), Schneewasseräquivalent (RRS1c) |
| MET Norway Locationforecast | api.met.no, CC BY 4.0 | **integriert**; in Deutschland ECMWF-basiert, daher nicht unabhängig |
| DMI HARMONIE (DINI) | opendataapi.dmi.dk (EDR) | schlüsselfrei, Deutschland teilweise abgedeckt; Rate-Limits und Stabilität unklar – nicht integriert |
| NLStBV / Autobahn GmbH | Autobahn-API (integriert für Meldungen) | keine öffentlichen Straßenwetter-Messwerte gefunden |
| Kommerzielle Anbieter (z. B. Glättemeldeanlagen, Straßenwetterdienste) | Vertrag | genaue Fahrbahnprognosen, kostenpflichtig – nur nach Zustimmung |

## Empfehlung

1. SWSMOS als nächste Ausbaustufe integrieren, sobald auf dem Server geprüft ist, welche Stationen im Einsatzgebiet liegen (Katalog laden, nächste Station je Ort, Abstand < 15 km).
2. TS und RC als **zusätzliche** Hinweise in die Risikoengine aufnehmen (z. B. RC = Reif/Schnee/Eis bestätigt eine Gefahr, TS ≤ 0 °C ersetzt die Bodennäherung). Sie bleiben vom DWD abhängig und zählen nicht als unabhängige Modellfamilie.
3. Messwerte der Straßenwetterstationen (BUFR) erst, wenn der Nutzen den Decoder-Aufwand rechtfertigt.
