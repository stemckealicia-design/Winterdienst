// Änderungserkennung mit SIMULIERTEN Prognosepaaren
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assess } from '../src/engine/risk.js';
import { detectChanges } from '../src/engine/changes.js';
import { simSeries, NOW, settings, FAMILY_MODELS, loc, health } from './helpers.js';

const run = (fn, extra = {}) => assess({ location: loc, modelSeries: FAMILY_MODELS.map((m) => simSeries(m, fn)), settings, now: NOW, health, ...extra });
const dry = () => ({ temp: 3, soil0: 4 });
const snowAt = (start, rate = 0.5, len = 6) => (h) => (h >= start && h < start + len ? { temp: -1, snow: rate, code: 73 } : { temp: 1, soil0: 2 });
const kinds = (c) => c.map((x) => x.kind).sort();

test('Neu angekündigter Schneefall wird erkannt', () => {
  const c = detectChanges(run(dry), run(snowAt(20)), settings);
  assert.ok(c.some((x) => x.kind === 'new' && x.hazard === 'snow'));
});

test('Wechsel von Regen zu Schnee wird als solcher benannt', () => {
  const rain = (h) => (h >= 20 && h < 26 ? { temp: 2, rain: 0.6, code: 61, soil0: 3 } : { temp: 3, soil0: 4 });
  const c = detectChanges(run(rain), run(snowAt(20)), settings);
  assert.ok(c.some((x) => x.kind === 'phase_change' && x.hazard === 'snow'), JSON.stringify(kinds(c)));
});

test('Vorgezogener Gefahrenbeginn (−6 h) wird erkannt', () => {
  const c = detectChanges(run(snowAt(30)), run(snowAt(24)), settings);
  assert.ok(c.some((x) => x.kind === 'earlier'));
});

test('Zunehmende Schneemenge wird erkannt', () => {
  const c = detectChanges(run(snowAt(30, 0.2)), run(snowAt(30, 0.8)), settings);
  assert.ok(c.some((x) => x.kind === 'more_snow'));
});

test('Verschärfung Gelb → Orange wird erkannt', () => {
  const c = detectChanges(run(snowAt(30, 0.15, 4)), run(snowAt(30, 0.5)), settings);
  assert.ok(c.some((x) => x.kind === 'escalation'), JSON.stringify(kinds(c)));
});

test('Sinkende Temperaturen gegenüber Vorprognose', () => {
  const c = detectChanges(run(() => ({ temp: 3, soil0: 4 })), run((h) => ({ temp: h > 10 && h < 20 ? -2 : 3, soil0: 4 })), settings);
  assert.ok(c.some((x) => x.kind === 'colder'));
});

test('Entwarnung nur bei vollständiger Datenlage', () => {
  const prev = run(snowAt(10));
  const ok = detectChanges(prev, run(dry), settings).find((x) => x.hazard === 'snow');
  assert.equal(ok.kind, 'all_clear');
  const incomplete = run(dry, { health: { warnings: { stale: true }, models: { stale: false } } });
  const bad = detectChanges(prev, incomplete, settings).find((x) => x.hazard === 'snow');
  assert.equal(bad.kind, 'all_clear_unconfirmed');
  assert.equal(bad.silent, true);
});

test('Neue amtliche Warnung / Aktualisierung / Aufhebung', () => {
  const w = (id, level = 'orange', event = 'GLÄTTE') => ({ id, event, headline: event, onset: new Date(NOW + 3600e3).toISOString(), expires: new Date(NOW + 8 * 3600e3).toISOString(), hazard: 'icy', level, winter: true });
  const a0 = run(dry); const a1 = run(dry, { warnings: [w('A')] });
  assert.ok(detectChanges(a0, a1, settings).some((x) => x.kind === 'official_new'));
  const a2 = run(dry, { warnings: [w('B')] }); // DWD ersetzt ID bei Aktualisierung
  const c2 = detectChanges(a1, a2, settings);
  assert.deepEqual(kinds(c2), ['official_update']);
  const a3 = run(dry, { warnings: [w('C', 'red', 'GLATTEIS')] });
  a3.official[0].hazard = 'icy';
  assert.ok(detectChanges(a2, a3, settings).some((x) => x.kind === 'official_new' && /verschärft/.test(x.title)));
  const c4 = detectChanges(a2, { ...run(dry), warningsFresh: true }, settings);
  assert.ok(c4.some((x) => x.kind === 'official_end'));
  const c5 = detectChanges(a2, { ...run(dry), warningsFresh: false }, settings);
  assert.ok(!c5.some((x) => x.kind === 'official_end'), 'bei Ausfall keine Aufhebung');
});

test('Gleichbleibende Lage erzeugt keine Änderungen', () => {
  assert.deepEqual(detectChanges(run(snowAt(20)), run(snowAt(20)), settings), []);
});
