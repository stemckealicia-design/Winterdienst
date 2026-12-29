# Technische Bewertung: nächste Ausbaustufen (Stand 25.12.2026)

Grundlage: Live-Betrieb seit 24.12.2026 (Hetzner CAX11), Auswertung der ersten Datensicherung, Recherche der Datenquellen.
**Stand der Umsetzung (25.12.2026):** Punkt 0, 1 und 4 umgesetzt; Punkt 3 – Prognose- und Messarchiv laufen, automatische Auswertung im Verlauf (Lufttemperatur, Frostnächte; Glätte selbst nur per Rückmeldung); 2a – Abdeckungsprüfung SWSMOS läuft (Einbindung folgt nach Prüfung); Machbarkeitstest eigene Open-Meteo-Instanz vorbereitet (Start in der App unter Datenquellen, siehe Punkt 2). Alle Kostenangaben sind Richtwerte und vor einer Buchung zu prüfen.

## Übersicht

| # | Vorhaben | Nutzen | Aufwand | Laufende Kosten | Empfehlung |
|---|---|---|---|---|---|
| 0 | Datenwachstum begrenzen (Befund aus dem Betrieb) | Stabilität, Sicherung bleibt im Gratisumfang | klein (2–3 h) | 0 € | **zuerst**, zusammen mit 1 |
| 1 | Update-Prozess über GitHub | hoch – Voraussetzung für alles Weitere | mittel (½–1 Tag) + **einmalig** ein Befehl in der Konsole | 0 € | **zuerst** |
| 2 | Freie Wettermodelle / Modellvergleich | mittel–hoch | mittel bis hoch (je nach Weg) | 0 € (ggf. Zusatzspeicher) | erst Machbarkeitstest |
| 2a | SWSMOS (Straßenwetter-Prognose) | **hoch** für Glätte | mittel (½–1 Tag) | 0 € | früh, nach Abdeckungsprüfung |
| 3 | Automatische Prognoseauswertung | hoch, wächst mit der Zeit | mittel (1–1½ Tage) | 0 € | früh starten (Daten sammeln) |
| 4 | Nachrichten geografisch filtern | mittel | klein (2–4 h) | 0 € | jederzeit |

---

## 0. Befund: Die Datenbank wächst zu schnell

Die App speichert bei **jeder** neuen Datenlieferung (Radar, Messung, Warnungen …) eine vollständige Bewertung – etwa alle 1–2 Minuten je Ort, je ca. 14 KB. Hochgerechnet: rund 40 MB pro Tag bei drei Orten, nach 30 Tagen (Aufbewahrungsfrist) **ca. 1,3 GB**.

Folgen: Die tägliche Sicherung wird groß (7 Tages- + 12 Monatsstände ≈ 25 GB bei Backblaze → über den 10 GB Gratisumfang, Kosten dann wenige Cent im Monat), lokale Sicherungen belegen ca. 9 GB der 40 GB Platte.

Abhilfe (klein): Bewertung nur speichern, wenn sich etwas Relevantes geändert hat, sonst höchstens alle 15 Minuten; Verlauf für die Auswertung in schlanken eigenen Tabellen (siehe 3). Erwartete Größe danach: deutlich unter 100 MB.

## 1. Update-Prozess über GitHub

**Ziel:** Neue Versionen ohne Konsole einspielen – mit Sicherung vorher, Funktionsprüfung und automatischer Rückkehr zur alten Version.

**Empfohlener Aufbau (Server holt Updates selbst, „Pull“):**
1. Ein eigener Zweig `release` im Repository ist der freigegebene Stand. Entwicklung läuft weiter auf dem Arbeitszweig; **in `release` kommt nur, was du freigibst** (in der GitHub-Weboberfläche per „Pull Request → Merge“, geht auch auf dem iPhone).
2. Auf dem Server prüft ein Zeitgeber alle 10 Minuten, ob `release` einen neuen Stand hat. Nur dann:
   1. **Sicherung** der Datenbank (lokal + Backblaze), wie die tägliche Sicherung.
   2. Neues Programmabbild bauen und mit der Versionskennung versehen; das bisherige Abbild bleibt erhalten.
   3. Umschalten und **Funktionsprüfung**: Startseite und Schnittstelle antworten, Datenbank lesbar, innerhalb von 3 Minuten.
   4. Schlägt die Prüfung fehl: **automatisch zurück** auf das vorherige Abbild (und bei Bedarf die Sicherung zurückspielen). Meldung an healthchecks.io (E-Mail).
3. Die App zeigt in *Datenquellen* die laufende Version und das Ergebnis des letzten Updates.
4. Optional: festes Update-Zeitfenster (z. B. 11–15 Uhr, geringstes Glätterisiko) statt jederzeit.

**Sicherheit:** Der Server braucht keinen Zugang von außen und keine Schlüssel bei GitHub; er liest nur das öffentliche Repository. Es liegen keine Geheimnisse in GitHub. Risiko: Wer in `release` schreiben kann, bestimmt den Code auf dem Server → Zweig in GitHub schützen (nur du darfst zusammenführen). Datenbankänderungen sind bisher nur Ergänzungen (neue Tabellen/Spalten), eine Rückkehr zur alten Version bleibt damit möglich.

**Alternative (nicht empfohlen):** GitHub Actions meldet sich per SSH am Server an („Push“). Nachteile: SSH-Schlüssel des Servers liegt bei GitHub, SSH muss von außen offen sein, mehr Angriffsfläche.

**Einmaliger Schritt:** Die Update-Funktion muss einmal auf den Server – entweder ein Befehl in der Hetzner-Konsole oder ein neu angelegter Server mit aktualisiertem Einrichtungsskript (Daten vorher per Sicherung übernehmen). Danach nie wieder Konsole für Updates.

**Aufwand:** ½–1 Tag inkl. Test der Rückfallfunktion. **Kosten:** 0 €.

## 2. Kostenlose Wetterdaten für einen aussagekräftigeren Modellvergleich

**Ausgangslage:** Im kostenlosen Betrieb nutzt die App DWD MOSMIX und MET Norway. Beide beruhen auf ICON (DWD) und IFS (ECMWF) → zählen als **eine** unabhängige Quelle; Prognosesicherheit daher höchstens „niedrig“. Open-Meteos öffentliche Schnittstelle ist kostenlos nur für nicht-gewerbliche Nutzung.

| Quelle | Gewerbliche Nutzung | Unabhängig von ICON/IFS? | Auflösung / Horizont | Wichtige Parameter | Technik |
|---|---|---|---|---|---|
| **DWD ICON-D2** (+ D2-EPS, 20 Läufe) | ja, CC BY 4.0 (Quellenangabe „Deutscher Wetterdienst“) | nein (DWD-Familie), aber Rohmodell statt Statistik; Ensemble liefert Wahrscheinlichkeiten | 2,2 km, 48 h, alle 3 h | Temperatur, Taupunkt, Niederschlag nach Art (Regen/Schnee/Graupel), Schneehöhe | GRIB2-Dateien je Parameter und Stunde; Dekodierung nötig (eccodes), großes Datenvolumen |
| **DWD ICON-EU** (+ EU-EPS) | ja, CC BY 4.0 | nein (DWD-Familie) | 6,5 km, 120 h | wie oben | wie oben |
| **NOAA GFS** | ja (NOAA Open Data, Quellenangabe, keine Behauptung einer Billigung durch NOAA) | **ja** – eigenes Modell und eigene Datenassimilation | ca. 25 km (0,25°), 16 Tage, 4×/Tag | Temperatur, Taupunkt, Niederschlag, gefrierender Regen/Schnee-Kategorien | GRIB2; Ausschnitt-Download nach Region/Parameter möglich (kleine Dateien) |
| **NOAA GEFS** (31 Läufe) | ja (wie GFS) | **ja** | 0,25°/0,5°, 16 Tage | wie GFS, als Ensemble | GRIB2, größeres Volumen |
| **ECMWF IFS / AIFS Open Data** (+ ENS 51 Läufe) | ja, seit 01.10.2025 CC BY 4.0 | IFS: nein (steckt schon in MOSMIX/MET Norway); AIFS: anderes Verfahren (KI), gleiche Ausgangsdaten | 0,25° (0,1° für IFS laut ECMWF seit Okt. 2026 angekündigt, nicht verifiziert) | Temperatur, Niederschlag, Schnee | GRIB2 |

**Bewertung:**
- Echte Unabhängigkeit bringt nur **GFS/GEFS**. Damit stiege die Zahl unabhängiger Quellen auf 2 → Prognosesicherheit bis „mittel“. GFS ist für Braunschweig aber grob (≈ 25 km).
- Aussagekräftiger als die Zahl der Modellfamilien ist ein **Ensemble** (GEFS, ECMWF ENS, ICON-D2-EPS): Es liefert direkt Wahrscheinlichkeiten, z. B. „70 % der Läufe < 0 °C ab 03 Uhr“.
- Eigene GRIB-Verarbeitung (Dekodieren, Ausschneiden, Zeitreihen bilden) ist aufwendig und rechen-/speicherintensiv für den kleinen Server.

**Machbarkeitstest (vorbereitet, 29.12.2026):** In der App unter *Datenquellen → Machbarkeitstest* startbar (Admin-Token). Der Update-Agent führt `deploy/openmeteo-test.py` einmalig aus (ca. 35 min): Open-Meteo-Abbild laden, Instanz begrenzt auf 1 CPU / 1,5 GB RAM nur lokal starten, Daten direkt aus dem offenen Bestand auf AWS lesen (2 GB Zwischenspeicher, kein Komplett-Download), sieben Runden mit genau der Abfrage der App. Gemessen: Antwortzeit, Vollständigkeit je Modell, Arbeitsspeicher, CPU, Datenverkehr, Speicherplatz, Verhalten der App. Danach wird alles entfernt. Bewertung „geeignet“: keine Fehler, Antwort Ø ≤ 10 s, ≤ 1,2 GB RAM, App unbeeinträchtigt, ≥ 3 Modellfamilien vollständig. Lizenz: Daten CC BY 4.0 (Quellenangabe Open-Meteo), Programm AGPL-3.0 (unverändert und nur intern genutzt).

**Ergebnis 29.12.2026 (Server CAX11) und Entscheidung:** geeignet – 7 von 7 Runden, Antwort Ø 0,8 s (erste Abfrage nach dem Start 53 s, dabei ein Zeitablauf), Spitze 51 MB RAM, CPU Ø 2,5 %, Programm 205 MB + 2,2 GB Zwischenspeicher, ca. 12 GB Datenverkehr/Tag (im Tarif enthalten), App unbeeinträchtigt. Alle 7 Modelle 94–100 % vollständig (ICON-D2 endet nach 48 h). Auf Zustimmung des Betreibers dauerhaft eingebunden: Dienst `openmeteo` in `docker-compose.yml`, `OPEN_METEO_URL=http://openmeteo:8080` (Betriebsart `selfhosted`). MOSMIX bleibt Hauptquelle für Vollständigkeit und Ausfallmeldungen; fällt die Instanz aus, rechnet die App mit MOSMIX + MET Norway weiter und zeigt die Datenbasis ehrlich als eingeschränkt. Abfragen an die Instanz mit 90 s Zeitlimit und zwei Wiederholungen (Kaltstart). Das Abbild wird bei jedem App-Update mit aktualisiert.

**Abkürzung – eigene Open-Meteo-Instanz (empfohlener Prüfpfad):**
Open-Meteo veröffentlicht seine aufbereiteten Modelldaten offen auf AWS (Bucket `openmeteo`, Lizenz CC BY 4.0, stündlich aktualisiert) und bietet das Programm als Docker-Abbild an, das nur ausgewählte Modelle/Parameter herunterlädt („sync“). Darin enthalten sind u. a. ICON-D2/EU, GFS und ECMWF IFS/AIFS. Die App hat die Open-Meteo-Anbindung (Multi-Modell-Vergleich) bereits – sie müsste nur auf die eigene Instanz zeigen.
- Vorteile: geringster Entwicklungsaufwand, viele Modelle inkl. unabhängigem GFS, gewerblich nutzbar (Quellenangaben DWD/NOAA/ECMWF bleiben Pflicht).
- Offene Punkte (**Machbarkeitstest nötig**): Speicherbedarf und Download-Volumen für unsere Auswahl, Last auf dem CAX11 (40 GB Platte, 4 GB RAM). Reicht der Platz nicht, wäre Zusatzspeicher (Hetzner Volume) oder ein größerer Server nötig – **kostenpflichtig, nur nach deiner Zustimmung**.
- Aufwand: Test ½ Tag; Umsetzung ½–1 Tag, wenn der Test positiv ist.

### 2a. SWSMOS (Straßenwetter)

**Ergebnis: frei verfügbar** auf DWD Open Data (seit Januar 2022, ohne Anmeldung, CSV je Modelllauf, Stationskatalog `swsKatalog.csv.bz2`). Punktprognosen für rund 1.700 Straßenwetterstationen, stündlich bis 167 Stunden: Lufttemperatur, Taupunkt, **Fahrbahntemperatur**, Niederschlag und -wahrscheinlichkeit, **Fahrbahnzustand** (Fahrbahnwerte aus dem Straßenwettermodell METRo). Interpolierte „X-Stationen“ gibt es seit 09/2023 nicht mehr – es zählen nur echte Stationsstandorte.
- Nutzen: hoch, weil Glätte von der Fahrbahn- und nicht der Lufttemperatur abhängt (Reif, überfrierende Nässe).
- Unabhängigkeit: nein (MOS auf ICON/IFS) – ergänzt die Gefahrenart, nicht die Modellvielfalt.
- **Offen:** Welche Stationen liegen in unseren Einsatzgebieten (Autobahnen A2/A39/A391, Bundesstraßen)? Der Katalog konnte aus der Entwicklungsumgebung nicht abgerufen werden; die Prüfung erfolgt direkt auf dem Server, sobald Updates einfach möglich sind.
- Ergänzend: **Messwerte der Straßenwetterstationen** (15-Minuten-Takt, Fahrbahntemperatur) sind ebenfalls offen verfügbar, allerdings im BUFR-Format (Dekodierung mit eccodes, höherer Aufwand). Sie wären die beste Grundlage, um Fahrbahnprognosen automatisch zu überprüfen.
- Aufwand SWSMOS: ½–1 Tag. Kosten: 0 €.

### Stationsabdeckung (Messwerte)

Aus dem Betrieb: Braunschweig misst an einer Station in 6 km Entfernung, Wolfenbüttel über Börßum (12 km), Wolfsburg über Oebisfelde (20 km, Sachsen-Anhalt). Bright Sky ergänzt fehlende Werte aus Nachbarstationen – deshalb zeigen Braunschweig und Wolfenbüttel teils identische Temperatur/Sichtweite. Verbesserung: Stationen gezielt aus den DWD-10-Minuten-Daten wählen und die tatsächliche Herkunft je Messgröße anzeigen; Straßenwetterstationen als zusätzliche Messpunkte.

## 3. Automatische Prognoseauswertung

**Stand:** Bewertungen werden 30 Tage gespeichert (zu häufig, siehe 0), Rohdaten der Messungen nur 3 Tage. Für eine Langzeitauswertung ungeeignet.

**Vorschlag:**
- **Prognosearchiv** (schlank): je Ort und Quelle einmal pro neuem Modelllauf die stündlichen Werte der nächsten 48 h (Temperatur, Taupunkt, Niederschlag, Schnee) sowie die abgeleiteten Gefahrenfenster mit Stufe und Prognosesicherheit. Wenige MB pro Monat, unbegrenzt aufbewahrbar.
- **Messarchiv**: stündliche Messwerte je Ort (Bright Sky liefert auch rückwirkend, Lücken lassen sich nachladen); später Fahrbahntemperatur der Straßenwetterstationen.
- **Auswertung** (täglich automatisch, Ansicht als einfache Tabelle in *Datenquellen* oder im Lagebild – keine neue Gestaltung):

| Automatisch überprüfbar (Messwerte) | Kennzahl |
|---|---|
| Temperatur | mittlerer Fehler und Verzerrung je Vorlauf (0–6, 6–12, 12–24, 24–48 h) |
| Niederschlag ja/nein | Trefferquote, Fehlalarmquote |
| Frostbeginn (erste Stunde ≤ 0 °C) | zeitliche Abweichung in Stunden |
| Gefahrenfenster | Anteil der Fenster, in denen **glättegünstige Bedingungen gemessen** wurden (z. B. ≤ +1 °C bei Nässe, Niederschlag bei ≤ 0 °C, Taupunkt über Fahrbahntemperatur) |
| Fahrbahntemperatur (nach 2a) | Fehler der SWSMOS-Prognose gegen Straßenwetterstation |

| Nicht automatisch überprüfbar | Weg |
|---|---|
| Tatsächliche Glätte auf der Straße | Bestätigung vor Ort über die vorhandene Rückmeldung („eingetreten / nicht eingetreten / früher / später“); die Auswertung trennt „Bedingungen gemessen“ und „Glätte bestätigt“ strikt |

- Aussagekraft wächst mit der Zahl der Frostereignisse – je früher das Archiv startet, desto eher gibt es belastbare Zahlen (ein Winter liefert erfahrungsgemäß nur einige Dutzend relevante Nächte).
- Aufwand: 1–1½ Tage. Kosten: 0 €.

## 4. Nachrichtenqualität

**Befund:** Von 4 Treffern war 1 überregional („Glättewarnung für Ingolstadt“); er kam über eine Suche, die nur Wetterbegriffe, aber keinen Ortsbezug im Treffer verlangte.

**Vorschlag:**
- Eine Meldung erscheint nur, wenn **Titel oder Anrisstext** einen Ort aus den aktiven Einsatzgebieten nennt (Ortsliste je Gebiet inkl. Gemeinden der Landkreise BS, WF, SZ, WOB, PE, GF, HE sowie A2/A39/A391 mit Ortsbezug).
- Meldungen, die andere Städte/Kreise nennen, aber keinen unserer Orte, werden verworfen. Reine „Niedersachsen“-Meldungen nur mit zusätzlichem Ortsbezug.
- Ergebnis prüfbar über ein kleines Protokoll „verworfen wegen …“ in *Datenquellen*.
- Risiko: Einzelne relevante Meldungen ohne Ortsnennung fallen weg – vertretbar, weil Nachrichten ohnehin nur ergänzen.
- Aufwand: 2–4 h. Kosten: 0 €.

## Empfohlene Reihenfolge

1. **Update-Prozess + Datenwachstum begrenzen** (ein Paket, einmalige Konsolen-Aktion).
2. **Prognosearchiv starten** (sammelt ab sofort Daten für die Auswertung), Auswertungsansicht kann folgen.
3. **SWSMOS-Abdeckung prüfen**, bei ausreichender Abdeckung einbinden.
4. **Nachrichtenfilter**.
5. **Machbarkeitstest eigene Open-Meteo-Instanz** (Speicher/Last); danach Entscheidung über Modellvergleich.

Laufende Kosten aller Punkte: **0 €**, solange Speicher und Last auf dem CAX11 reichen. Mögliche Zusatzkosten (Speicher, größerer Server) werden vor einer Buchung vorgelegt.

## Quellen

- DWD Open Data: [README](https://opendata.dwd.de/README.txt), [Nutzungsbedingungen (CC BY 4.0, Stand Mai 2024)](https://opendata.dwd.de/climate_environment/CDC/Nutzungsbedingungen_German.pdf), [SWSMOS – Vorhersage für Straßenwetterstationen](https://www.dwd.de/DE/leistungen/swis_swsmos/swis_swsmos.html), [Open-Data-Neuigkeiten Jan. 2022](https://www.dwd.de/DE/leistungen/opendata/neuigkeiten/opendata_jan2022_01.html), [Mai 2023](https://www.dwd.de/DE/leistungen/opendata/neuigkeiten/opendata_mai2023_1.html), [wetterdienst: SWSMOS](https://wetterdienst.readthedocs.io/en/latest/data/provider/dwd/swsmos/index.html), [wetterdienst: Straßenwetterstationen](https://wetterdienst.readthedocs.io/en/latest/data/provider/dwd/road/index.html)
- ECMWF: [Open Data](https://ecmwf.int/en/forecasts/datasets/open-data), [Vollständig offene Daten 2025](https://www.ecmwf.int/node/29328), [AIFS](https://ecmwf.int/en/forecasts/dataset/aifs-machine-learning-data)
- NOAA: [GFS auf AWS](https://docs.opendata.aws/noaa-gfs-pds/readme.html), [GEFS (NCEI)](https://ncei.noaa.gov/products/weather-climate-models/global-ensemble-forecast), [GFS (NCEI)](https://www.ncei.noaa.gov/products/weather-climate-models/global-forecast)
- Open-Meteo: [Open Data auf AWS](https://registry.opendata.aws/open-meteo/), [GitHub README](https://github.com/open-meteo/open-meteo/blob/main/README.md), [Lizenz/Datenquellen](https://open-meteo.com/en/license)
