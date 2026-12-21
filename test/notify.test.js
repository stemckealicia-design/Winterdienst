import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isNotifiable, allowedAtNight, inQuietHours, dedupeKey, formatMessage } from '../src/notify/notifier.js';
import { classifyWarning } from '../src/sources/warnings.js';
import { settings } from './helpers.js';

test('Schwellen: Orange meldet, Gelb nur für ausgewählte Gefahren', () => {
  assert.equal(isNotifiable({ kind: 'new', hazard: 'hoarfrost', level: 'orange' }, settings), true);
  assert.equal(isNotifiable({ kind: 'new', hazard: 'ground_frost', level: 'yellow' }, settings), false);
  assert.equal(isNotifiable({ kind: 'new', hazard: 'snow', level: 'yellow' }, settings), true);
  assert.equal(isNotifiable({ kind: 'all_clear', hazard: 'snow', level: 'green' }, settings), true);
  assert.equal(isNotifiable({ kind: 'all_clear_unconfirmed', hazard: 'snow', level: 'green', silent: true }, settings), false);
});

test('Nachtruhe ist standardmäßig aus; wenn aktiv, gehen Orange/Rot und Beginn-Verschiebungen trotzdem sofort raus', () => {
  const night = Date.parse('2026-01-15T01:30:00Z'); // 02:30 Berlin
  const day = Date.parse('2026-01-15T09:00:00Z');
  assert.equal(settings.quietHours.enabled, false);
  assert.equal(inQuietHours(settings, night), false);
  const q = { ...settings, quietHours: { enabled: true, start: 22, end: 6 } };
  assert.equal(inQuietHours(q, night), true);
  assert.equal(inQuietHours(q, day), false);
  assert.equal(allowedAtNight({ kind: 'new', level: 'orange' }, q), true);
  assert.equal(allowedAtNight({ kind: 'earlier', level: 'orange' }, q), true);
  assert.equal(allowedAtNight({ kind: 'new', level: 'red' }, q), true);
  assert.equal(allowedAtNight({ kind: 'new', level: 'yellow' }, q), false);
  // Auch eine höher eingestellte Nachtschwelle unterdrückt Orange nicht
  assert.equal(allowedAtNight({ kind: 'escalation', level: 'orange' }, { ...q, nightMinLevel: 'red' }), true);
});

test('Duplikatschlüssel stabil innerhalb 6-h-Fenster, neu bei höherer Stufe', () => {
  const a = dedupeKey(1, { kind: 'new', hazard: 'snow', level: 'orange', start: '2026-01-15T13:00:00Z' });
  const b = dedupeKey(1, { kind: 'new', hazard: 'snow', level: 'orange', start: '2026-01-15T14:00:00Z' });
  const c = dedupeKey(1, { kind: 'new', hazard: 'snow', level: 'red', start: '2026-01-15T14:00:00Z' });
  assert.equal(a, b); assert.notEqual(b, c);
});

test('Nachricht enthält alle Pflichtangaben', () => {
  const msg = formatMessage({ id: 1, name: 'Braunschweig' }, { level: 'orange', complete: true, dataIssues: [], families: [{ label: 'DWD ICON' }, { label: 'ECMWF' }] }, [{
    kind: 'new', hazard: 'snow', level: 'orange', title: 'Neu: Schneefall', start: '2026-01-15T18:00:00Z', end: '2026-01-16T00:00:00Z',
    detail: 'ca. 2 cm', reason: '0,5 cm/h bei −1 °C', agreement: { detect: 2, available: 2, families: ['DWD ICON', 'ECMWF'] }, confidence: 'mittel', delta: 'In der vorherigen Prognose nicht enthalten.',
  }]);
  for (const s of ['Braunschweig', 'Schneefall', 'Beginn', 'Dauer', 'Orange', 'Begründung', 'Änderung', 'Quellen', 'Dashboard']) assert.match(msg.html, new RegExp(s));
});

test('DWD-Warnungen werden korrekt eingestuft', () => {
  assert.equal(classifyWarning({ event: 'GLATTEIS', severity: 'severe' }).level, 'red');
  assert.equal(classifyWarning({ event: 'GLÄTTE', severity: 'minor' }).level, 'orange');
  assert.equal(classifyWarning({ event: 'LEICHTER SCHNEEFALL', severity: 'minor' }).level, 'orange');
  assert.equal(classifyWarning({ event: 'SCHNEEFALL', severity: 'moderate' }).level, 'red');
  assert.equal(classifyWarning({ event: 'FROST', severity: 'minor' }).level, 'yellow');
  const sturm = classifyWarning({ event: 'STURMBÖEN', severity: 'moderate' });
  assert.equal(sturm.winter, false);
  assert.equal(classifyWarning({ event: 'VORABINFORMATION GLATTEIS', severity: 'severe' }).level, 'orange');
});
