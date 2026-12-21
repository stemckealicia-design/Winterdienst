// Katalog der Wettermodelle und ihrer Modellfamilien.
// Modelle derselben Familie (gleiches Kernmodell / gleiche Datenassimilation)
// gelten NICHT als unabhängige Bestätigung.
export const MODEL_CATALOG = {
  icon_d2: { label: 'ICON-D2', provider: 'DWD', family: 'dwd', res: '2,2 km', range: '48 h', runs: '3-stündlich' },
  icon_eu: { label: 'ICON-EU', provider: 'DWD', family: 'dwd', res: '7 km', range: '120 h', runs: '3-stündlich' },
  ecmwf_ifs025: { label: 'IFS', provider: 'ECMWF', family: 'ecmwf', res: '0,25°', range: '15 d', runs: '6-stündlich' },
  gfs_seamless: { label: 'GFS', provider: 'NOAA', family: 'noaa', res: '0,11–0,25°', range: '16 d', runs: '6-stündlich' },
  meteofrance_seamless: { label: 'AROME/ARPEGE', provider: 'Météo-France', family: 'meteofrance', res: '1,3–25 km', range: '4 d', runs: '3–6-stündlich' },
  knmi_harmonie_arome_europe: { label: 'HARMONIE-AROME', provider: 'KNMI', family: 'ecmwf', res: '5,5 km', range: '60 h', runs: 'stündlich', note: 'Regionalmodell mit IFS-Randwerten – zählt zur ECMWF-Familie' },
  met_norway: { label: 'MET Norway', provider: 'MET Norway', family: 'ecmwf', res: '≈ 9 km', range: '≈ 2,5 d', runs: 'stündlich', note: 'Außerhalb Skandinaviens ECMWF-basiert – zählt zur ECMWF-Familie', free: true },
  ukmo_seamless: { label: 'UKMO', provider: 'UK Met Office', family: 'ukmo', res: '2–10 km', range: '7 d', runs: '6-stündlich' },
};

export const FAMILY_LABEL = {
  dwd: 'DWD ICON',
  mosmix: 'DWD MOSMIX (Statistik)',
  ecmwf: 'ECMWF (IFS, KNMI-HARMONIE)',
  noaa: 'NOAA GFS',
  meteofrance: 'Météo-France',
  ukmo: 'UK Met Office',
  mosmix: 'DWD MOSMIX (Statistik auf ICON+IFS)',
};

// Innerhalb einer Familie wird stündlich das erste Modell der Liste mit Daten verwendet
// (hochaufgelöst zuerst: ICON-D2 vor ICON-EU, HARMONIE vor IFS).
// MOSMIX ist ein statistisches Nachbearbeitungsverfahren auf Basis von ICON und IFS
// und wird daher nicht als eigenständige Modellfamilie in die Übereinstimmung gezählt.
export const DEFAULT_MODELS = ['icon_d2', 'icon_eu', 'knmi_harmonie_arome_europe', 'ecmwf_ifs025', 'gfs_seamless', 'meteofrance_seamless', 'ukmo_seamless'];
