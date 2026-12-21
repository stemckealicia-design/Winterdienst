# Quellenmatrix und Auswahlentscheidung (Stand: Dezember 2026)

**Wie geprüft wurde.**
- Die Schnittstellen wurden anhand des offiziellen Quellcodes der Anbieter geprüft (Open-Meteo-Server und Website, Bright Sky, der DWD-WFS-Client `dwdwfsapi`), ergänzt durch eine Websuche.
- Live-Abrufe waren in der Entwicklungsumgebung **nicht möglich**, weil das Netzwerk dort gesperrt ist.
- Nach der Installation prüft `npm run check-sources` jede Quelle einmal live (siehe README).
- Einträge mit „unverifiziert“ müssen dabei bestätigt werden.

**Grundsatz Unabhängigkeit.**
- Bewertet wird nach **Modellfamilien**, nicht nach Anbietern.
- Mehrere Dienste, die dasselbe Modell ausliefern, zählen als *eine* Stimme. Beispiele: ICON über DWD, Bright Sky oder Open-Meteo.
- Im Einzelnen:
  - ICON-D2 und ICON-EU bilden eine Familie.
  - KNMI-HARMONIE läuft mit IFS-Randwerten und zählt deshalb zur ECMWF-Familie.
  - MOSMIX ist eine Statistik auf Basis von ICON und IFS. Es gilt nur als Zusatzhinweis, nicht als Stimme.

## 1. Wetterdaten

| Quelle | Zugriff | Aktualisierung | Regionale Genauigkeit | Parameter (winterrelevant) | Nutzungsbedingungen / Kosten | Abhängigkeit | Einsatz V1 |
|---|---|---|---|---|---|---|---|
| **Open-Meteo Forecast-API** | REST/JSON `api.open-meteo.com/v1/forecast`, mehrere Modelle in einem Abruf (`models=`), Variablen mit Modellsuffix | je Modell: ICON-D2 3-stündl., ICON-EU 3-stündl., IFS 6-stündl., GFS 6-stündl., AROME 3-stündl., HARMONIE stündl., UKMO 6-stündl. | ICON-D2 2,2 km, HARMONIE 5,5 km, ICON-EU 7 km, IFS 0,25°, GFS 0,11–0,25° | Temperatur 2 m, Taupunkt, Feuchte, Niederschlag, Regen, Schauer, **Schneefall (cm)**, **Schneehöhe**, Wettercode (inkl. gefrierender Regen 56/57/66/67), Nullgradgrenze, **Bodentemperatur 0 cm** (ICON), **Oberflächentemperatur** (IFS, UKMO), Wind, Bewölkung | Frei **nur nicht-kommerziell** (10 000 Abrufe/Tag). **Gewerblich: API-Abo mit Schlüssel** (`customer-api.open-meteo.com`, Standard-Plan 1 Mio. Abrufe/Monat; Preis laut Drittquelle ca. 29 €/Monat – *unverifiziert*). Daten CC BY 4.0 | Aggregator. Die Modelle stammen von DWD, ECMWF, NOAA, Météo-France, KNMI und UKMO | **Ja – Kern des Modellvergleichs** |
| Open-Meteo Ensemble-API | `ensemble-api.open-meteo.com/v1/ensemble`, z. B. `dwd_icon_d2_eps`, `ecmwf_ifs025_ensemble`, `ncep_gefs025` | 3–12-stündl. | wie Basismodelle | Mitglieder je Variable (`_member01` …) → Wahrscheinlichkeiten | **Gewerblich erst ab Professional-Plan** | wie oben | Nein (V1). Unsicherheit wird über den Vergleich unabhängiger Familien abgebildet. Später als Ausbaustufe sinnvoll |
| **DWD MOSMIX** (über Bright Sky `/weather`) | REST/JSON `api.brightsky.dev/weather`; Rohdaten `opendata.dwd.de/weather/local_forecasts/mos/` | MOSMIX_S stündlich, MOSMIX_L 4×/Tag | Stationsprognose, z. B. 10348 Braunschweig, 10338 Hannover | Temperatur, Taupunkt, Niederschlag, Niederschlagswahrscheinlichkeit, Wetterlage | DWD Open Data, CC BY 4.0 / GeoNutzV, **gewerblich frei** (Quellenvermerk) | Statistik auf ICON + IFS | **Ja – Zusatzhinweis, keine eigene Stimme** |
| **DWD-Stationsmessungen** (über Bright Sky `/current_weather`, `/weather`) | REST/JSON | 10 min (SYNOP/aktuelle Werte) | nächstgelegene Station (Distanz wird angezeigt) | gemessene Temperatur, Taupunkt, Feuchte, Niederschlag 10/30/60 min, Wetterlage | DWD Open Data, gewerblich frei | Messung (unabhängig) | **Ja – „gemessen“** |
| **DWD-Radar RV** (über Bright Sky `/radar`) | REST/JSON, 5-min-Raster inkl. ca. 2 h Vorhersage | 5 min | ca. 1 km | Niederschlag 0,01 mm/5 min | DWD Open Data, gewerblich frei | Radar (unabhängig) | **Ja – Nowcast „kurzfristig eintreffender Niederschlag“** |
| ECMWF Open Data direkt | GRIB2 auf `data.ecmwf.int` | 6-stündl. | 0,25° | alle Felder | CC BY 4.0 | – | Nein: über Open-Meteo eingebunden, keine GRIB-Verarbeitung nötig |
| NOAA GFS direkt | GRIB2 (NOMADS/AWS) | 6-stündl. | 0,25° | alle Felder | Public Domain | – | Nein: über Open-Meteo eingebunden |
| DWD ICON-D2/-EU direkt | GRIB2 auf `opendata.dwd.de/weather/nwp/` | 3-stündl. | 2,2 / 7 km | alle Felder | CC BY 4.0 | – | Nein: GRIB-Verarbeitung zu aufwendig für den schlanken Betrieb. Gleiche Daten wie über Open-Meteo |

## 2. Amtliche Warnungen

| Quelle | Zugriff | Aktualisierung | Genauigkeit | Bedingungen | Einsatz V1 |
|---|---|---|---|---|---|
| **DWD GeoServer WFS** `maps.dwd.de/geoserver/dwd/ows`, Layer `dwd:Warnungen_Gemeinden` | WFS 2.0, GeoJSON, Abfrage per Bounding-Box um den Ort | nahezu Echtzeit (Abruf alle 5 min) | Gemeindeebene | DWD Open Data, gewerblich frei | **Ja – Primärquelle** |
| **Bright Sky `/alerts`** | REST/JSON per Koordinate (CAP `COMMUNEUNION_DWD_STAT`) | nahezu Echtzeit | Gemeinde-Warnzelle | frei; Hobbyprojekt ohne SLA | **Ja – automatischer Ersatz** bei WFS-Ausfall |
| DWD CAP-Dateien `opendata.dwd.de/weather/alerts/cap/` | ZIP mit CAP-1.2-XML | Minuten | Gemeinde | frei | Nein (V1). Dateinamen und Takt *unverifiziert*, wird über WFS/Bright Sky abgedeckt |
| DWD `warnings.json` (WarnWetter-App) | JSONP, undokumentiert | Minuten | Kreis | undokumentiert | **Nein**: inoffizielle Schnittstelle |

## 3. Straßenwetter / Straßenoberflächentemperatur

| Quelle | Befund | Einsatz V1 |
|---|---|---|
| DWD SWIS / GBG SWISinfo | geschlossene Nutzergruppe für Straßenbaulastträger | nicht zugänglich |
| **DWD SWSMOS** (MOS-Prognosen für ca. 1 700 Straßenwetterstationen inkl. Fahrbahntemperatur) | laut DWD-Seite als Open Data (bz2-CSV); genauer Pfad und Format *unverifiziert* | **Nächste Ausbaustufe**: nach Live-Prüfung des Verzeichnisses `opendata.dwd.de/weather/local_forecasts/` integrieren |
| Glättemeldeanlagen Niedersachsen (z. B. über wetterkontor.de) | Anzeige ja, **keine offene API, Nutzungsbedingungen unklar** | nein (kein Scraping) |
| Mobilithek / NLStBV | keine passenden offenen Feeds gefunden | nein |
| **Ersatz in V1** | Modell-**Bodentemperatur 0 cm** (ICON) bzw. **Oberflächen-/Skin-Temperatur** (IFS, UKMO) – als „Modell“ gekennzeichnet, **nicht** als gemessene Fahrbahntemperatur | ja |

## 4. Regionale Nachrichten und Verkehr

| Quelle | Zugriff | Status | Einsatz V1 |
|---|---|---|---|
| **Google-News-RSS-Suche** (`news.google.com/rss/search?q=…&hl=de&gl=DE&ceid=DE:de`) | RSS. Gezielte Suchen nach Winterbegriffen und Orten sowie `site:`-Filter für NDR, Braunschweiger Zeitung und regionalHeute | verbreitet, aber nicht offiziell dokumentiert | **Ja**. Nur Überschrift, Quelle, Datum und Link; keine Volltexte, keine Umgehung von Bezahlschranken |
| NDR Niedersachsen | kein eigener Regional-RSS gefunden | – | über Google-News-Suche `site:ndr.de` |
| Braunschweiger Zeitung, regionalHeute | kein RSS gefunden | – | über Google-News-Suche `site:` |
| HAZ `haz.de/arc/outboundfeeds/rss/` | RSS | in Verzeichnissen gelistet, *unverifiziert* | ja (Fehler werden im Quellenstatus angezeigt) |
| Wolfsburger Allgemeine `waz-online.de/arc/outboundfeeds/rss/` | RSS (gleiche Plattform wie HAZ) | *unverifiziert* | ja |
| Polizeidirektion Braunschweig (Presseportal, Dienststelle 11554) | RSS `presseportal.de/rss/dienststelle_11554.rss2` | ID gefunden, Feed *unverifiziert* | ja |
| Autobahn GmbH `verkehr.autobahn.de/o/autobahn/{A2,A39,A391,A7}/services/warning` | JSON, ohne Schlüssel | inoffiziell dokumentiert, Feldschema *unverifiziert* | ja (Verkehrswarnungen mit Winterbezug) |
| VMZ Niedersachsen | keine offene Schnittstelle gefunden | – | nein |

Weitere Feeds (z. B. kommunale Pressemitteilungen) lassen sich über die Einstellung `extraFeeds` ergänzen.

## 5. Entscheidung für Version 1

1. **Modellvergleich.**
   - Quelle: Open-Meteo mit fünf unabhängigen Familien.
     - DWD ICON (D2 → EU)
     - ECMWF (HARMONIE → IFS)
     - NOAA GFS
     - Météo-France (AROME/ARPEGE)
     - UK Met Office
   - Ein Abruf pro Ort alle 30 Minuten.
2. **DWD-Daten über Bright Sky.**
   - Inhalte: Messung (10 min), Radar-Nowcast (5 min), MOSMIX (60 min).
   - Bright Sky ist kostenlos, und die Daten sind gewerblich frei nutzbar.
3. **Amtliche Warnungen.**
   - Abruf alle 5 Minuten über das DWD-WFS.
   - Bei Ausfall springt automatisch Bright Sky ein.
4. **Nachrichten.**
   - Abruf alle 30 Minuten aus Google-News-Suchen, RSS-Feeds und der Autobahn-API.
   - Nachrichten haben **keinen Einfluss** auf die Warnstufe.
5. **Bewusst nicht in V1.**
   - Direkte GRIB-Verarbeitung (zu aufwendig).
   - Ensemble-API (kostenpflichtiger Plan).
   - SWSMOS-Fahrbahntemperatur (Pfad muss erst live verifiziert werden).
   - Scraping jeglicher Art.

## Nachtrag: kostenloser Basisbetrieb

| Quelle | Lizenz | Familie | Rolle |
|---|---|---|---|
| DWD MOSMIX_L (KMZ direkt vom DWD) | DWD Open Data, gewerblich frei | MOSMIX (statistisch aus ICON + IFS) | Hauptprognose ohne Open-Meteo-Schlüssel; liefert T5cm, TG, wwF, RRS1c |
| MET Norway Locationforecast 2.0 | CC BY 4.0, gewerblich frei, User-Agent mit Kontakt Pflicht | ECMWF (in Deutschland IFS-basiert) | Zweitprognose, **nicht unabhängig** von MOSMIX |
| Bright Sky Radar (Region, `format=plain`) | DWD Open Data | Messung/Nowcast | Kartenradar und Zugrichtung |
| DWD-WFS `Warnungen_Landkreise` | DWD Open Data | amtlich | Warngebiete auf der Karte (Layer live zu prüfen) |
| OpenStreetMap Nominatim | ODbL, max. 1 Anfrage/s | – | Ortssuche ohne Open-Meteo |

Weil MOSMIX und MET Norway auf denselben Globalmodellen beruhen, zählt die Engine im Basisbetrieb höchstens eine unabhängige Familie. Die Prognosesicherheit wird dann als „niedrig“ und die Datenbasis als „stark eingeschränkt“ angezeigt; die Warnstufe wird dadurch nicht abgesenkt (keine falsche Entwarnung). Straßenwetter: siehe [`strassenwetter.md`](strassenwetter.md).
