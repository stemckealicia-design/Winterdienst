// Tests der Risikoengine mit SIMULIERTEN Wetterszenarien (keine echten Messdaten!).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assess, buildFamilySeries } from '../src/engine/risk.js';
import { simSeries, NOW, settings, FAMILY_MODELS, loc, health } from './helpers.js';

const run = (series, extra = {}) => assess({ location: loc, modelSeries: series, settings, now: NOW, health, ...extra });
const hz = (a, name) => a.hazards.find((h) => h.hazard === name);

test('SIMULIERT: milde, trockene Lage → Grün', () => {
  const a = run(FAMILY_MODELS.map((m) => simSeries(m, () => ({ temp: 8, dew: 2, soil0: 7 }))));
  assert.equal(a.level, 'green');
  assert.equal(a.hazards.length, 0);
  assert.equal(a.complete, true);
});

test('SIMULIERT: Schneefall 0,6 cm/h in 6 h, alle Modelle einig → Rot, hohe Sicherheit', () => {
  const a = run(FAMILY_MODELS.map((m) => simSeries(m, (h) => (h >= 6 && h < 12 ? { temp: -1, dew: -2, snow: 0.6, code: 73, soil0: -0.5 } : { temp: 0.5, dew: -1, soil0: 1 }))));
  const s = hz(a, 'snow');
  assert.ok(s, 'Schneefall erkannt');
  assert.equal(s.level, 'red');
  assert.equal(s.confidence, 'hoch');
  assert.equal(s.agreement.detect, 4);
  assert.ok(s.snow.median24 >= 3.5 && s.snow.median24 <= 3.7);
  assert.equal(a.level, 'red');
  assert.equal(new Date(a.dangerStart).toISOString(), new Date(NOW + 6 * 3600e3).toISOString());
});

test('SIMULIERT: wenig Schnee (0,4 cm) in 30 h → Gelb (beobachten)', () => {
  const a = run(FAMILY_MODELS.map((m) => simSeries(m, (h) => (h === 30 || h === 31 ? { temp: -0.5, snow: 0.2, code: 71 } : { temp: 2, soil0: 3 }))));
  assert.equal(hz(a, 'snow').level, 'yellow');
});

test('SIMULIERT: Eisregen in 8 h (Code 66, −1 °C) → Rot', () => {
  const a = run(FAMILY_MODELS.slice(0, 3).map((m) => simSeries(m, (h) => (h >= 8 && h < 11 ? { temp: -1, dew: -1.5, rain: 0.5, code: 66, soil0: -1 } : { temp: 1, soil0: 0.5 }))));
  const f = hz(a, 'freezing_rain');
  assert.ok(f);
  assert.equal(f.level, 'red');
});

test('SIMULIERT: Regen auf gefrorenen Boden (Luft +1 °C, Boden −2 °C) → Eisregen erkannt', () => {
  const a = run(FAMILY_MODELS.map((m) => simSeries(m, (h) => (h >= 20 && h < 23 ? { temp: 1, dew: 0.5, rain: 0.4, code: 61, soil0: -2 } : { temp: -1, dew: -3, soil0: -2 }))));
  const f = hz(a, 'freezing_rain');
  assert.ok(f);
  assert.equal(f.level, 'orange'); // 20 h Vorlauf
  assert.match(f.reason, /gefrorenen Boden/);
});

test('SIMULIERT: Regen bis +3 h, dann Aufklaren und Frost → Überfrierende Nässe', () => {
  const a = run(FAMILY_MODELS.map((m) => simSeries(m, (h) => {
    if (h <= 2) return { temp: 3, dew: 2.5, rain: 0.8, code: 61, soil0: 3 };
    return { temp: Math.max(-3, 3 - (h - 2) * 0.8), dew: -1, soil0: Math.max(-2, 3 - (h - 2) * 0.9), cloud: 10 };
  })));
  const f = hz(a, 'freezing_wet');
  assert.ok(f, 'Überfrierende Nässe erkannt');
  assert.ok(['orange', 'red'].includes(f.level));
  assert.ok(f.hoursAhead <= 8);
});

test('SIMULIERT: Strahlungsnacht, Taupunkt ≈ Temperatur, Oberfläche −2 °C → Reifglätte', () => {
  const a = run(FAMILY_MODELS.map((m) => simSeries(m, (h) => (h >= 10 && h <= 16 ? { temp: 0.5, dew: -0.3, rh: 95, soil0: -2, wind: 5, cloud: 5 } : { temp: 4, dew: -2, soil0: 3 }))));
  const r = hz(a, 'hoarfrost');
  assert.ok(r, 'Reifglätte erkannt');
  assert.equal(r.level, 'orange');
});

test('SIMULIERT: Schnee nur in einem Modell (GFS) → herabgestuft, Sicherheit niedrig', () => {
  const series = FAMILY_MODELS.map((m) => simSeries(m, (h) => (m === 'gfs_seamless' && h >= 5 && h < 10 ? { temp: -1, snow: 1, code: 75 } : { temp: 2, soil0: 3 })));
  const s = hz(run(series), 'snow');
  assert.equal(s.agreement.detect, 1);
  assert.equal(s.confidence, 'niedrig');
  assert.equal(s.level, 'orange'); // Rot → eine Stufe herab
  assert.ok(s.notes.some((n) => /eine Modellfamilie/.test(n)));
});

test('ICON-D2 und ICON-EU zählen als EINE Familie (keine Scheinbestätigung)', () => {
  const series = ['icon_d2', 'icon_eu', 'ecmwf_ifs025'].map((m) => simSeries(m, (h) => (m.startsWith('icon') && h >= 5 && h < 10 ? { temp: -1, snow: 1, code: 75 } : { temp: 2 })));
  const fam = buildFamilySeries(series);
  assert.equal(fam.length, 2);
  const s = hz(run(series), 'snow');
  assert.equal(s.agreement.detect, 1);
  assert.equal(s.agreement.available, 2);
});

test('SIMULIERT: Ereignis > 72 h voraus → höchstens Gelb', () => {
  const a = run(FAMILY_MODELS.map((m) => simSeries(m, (h) => (h >= 80 && h < 90 ? { temp: -2, snow: 1, code: 75 } : { temp: 3 }), { to: 120 })));
  assert.equal(hz(a, 'snow').level, 'yellow');
});

test('SIMULIERT: Station misst Schneefall → gemessene Gefahr Rot', () => {
  const a = run(FAMILY_MODELS.map((m) => simSeries(m, () => ({ temp: 2 }))), { current: { temp: -0.5, dew: -1, precip60: 0.4, condition: 'snow', station: 'Braunschweig' } });
  assert.equal(a.level, 'red');
  assert.equal(a.measured[0].hazard, 'snow');
});

test('SIMULIERT: Radar zeigt Niederschlag in 40 min bei gemessenen 0 °C → Kurzfristwarnung Rot', () => {
  const frames = Array.from({ length: 25 }, (_, i) => ({ time: new Date(NOW + (i * 5 - 10) * 60e3).toISOString(), maxMm5: i >= 10 ? 0.1 : 0, meanMm5: i >= 10 ? 0.05 : 0, atPointMm5: i >= 10 ? 0.08 : 0 }));
  const a = run(FAMILY_MODELS.map((m) => simSeries(m, () => ({ temp: 2 }))), { current: { temp: 0, dew: -2, precip60: 0, condition: 'dry', station: 'BS' }, radar: { frames, radiusKm: 15 } });
  const n = a.measured.find((m) => m.hazard === 'nowcast');
  assert.ok(n);
  assert.equal(n.level, 'red');
  assert.equal(a.nowcast.minutes, 40);
});

test('Fehlende Modelldaten → unvollständig gekennzeichnet, keine Grün-Entwarnung behauptet', () => {
  const a = run([], { health: { warnings: { stale: true, label: 'DWD-Warnungen' }, models: { stale: true, label: 'Modelle' } } });
  assert.equal(a.complete, false);
  assert.ok(a.dataIssues.length >= 2);
  assert.match(a.summary, /unvollständig/);
});

test('Amtliche Warnung hebt die Stufe an, auch ohne Modellsignal', () => {
  const a = run(FAMILY_MODELS.map((m) => simSeries(m, () => ({ temp: 3 }))), {
    warnings: [{ id: 'w1', event: 'GLÄTTE', severity: 'minor', onset: new Date(NOW + 2 * 3600e3).toISOString(), expires: new Date(NOW + 10 * 3600e3).toISOString(), hazard: 'icy', level: 'orange', winter: true }],
  });
  assert.equal(a.level, 'orange');
});

test('Stündliche 48-h-Reihe und 7-Tage-Ausblick werden erzeugt', () => {
  const a = run(FAMILY_MODELS.map((m) => simSeries(m, (h) => ({ temp: 2 + Math.sin(h / 4) * 3 }), { to: 168 })));
  assert.equal(a.hourly.length, 48);
  assert.ok(a.daily.length >= 7);
  assert.equal(a.models.length, 4);
});

test('SIMULIERT: Schnee, danach Tauwetter (+3 °C), nachts −2 °C → Wiedergefrieren; während des Schneefalls nicht', () => {
  const a = run(FAMILY_MODELS.map((m) => simSeries(m, (h) => {
    if (h >= -10 && h < -4) return { temp: -0.5, snow: 0.5, code: 73, snowDepth: 0.03 };
    if (h >= -4 && h < 6) return { temp: 3, snowDepth: 0.02, soil0: 1 };
    return { temp: -2, dew: -4, snowDepth: 0.015, soil0: -1 };
  })));
  const r = hz(a, 'refreeze');
  assert.ok(r);
  assert.ok(r.hoursAhead >= 5 && r.hoursAhead <= 7);
  const during = run(FAMILY_MODELS.map((m) => simSeries(m, (h) => (h >= 2 && h < 8 ? { temp: -1, snow: 0.6, code: 73 } : { temp: 3 }))));
  assert.equal(hz(during, 'refreeze'), undefined);
});

test('Zeitreihe ohne einzelne Parameter (wie MOSMIX) führt nicht zum Absturz', () => {
  const s = simSeries('icon_eu', () => ({ temp: -1, snow: 0.5, code: 73 }));
  delete s.surf; delete s.soil0; delete s.wind;
  const mos = { ...s, model: 'mosmix', family: 'mosmix' };
  const a = run(FAMILY_MODELS.map((m) => simSeries(m, () => ({ temp: 2 }))), { mosmix: mos });
  assert.ok(a.level);
});
