import { test } from 'node:test';
import assert from 'node:assert/strict';
import { corners } from '../src/sources/regionRadar.js';
import { latestMeasured } from '../src/monitor.js';

const pts = [[9.9046, 52.7], [11.3, 52.7], [11.3, 51.8], [9.9046, 51.8], [9.9046, 52.7]];

test('Regionsradar: Geometrie als Polygon und als einfache Punktliste', () => {
  for (const coordinates of [[pts], pts]) {
    const c = corners({ type: 'Polygon', coordinates });
    assert.deepEqual(c.nw, { lat: 52.7, lon: 9.9046 });
    assert.deepEqual(c.se, { lat: 51.8, lon: 11.3 });
  }
  assert.equal(corners({ coordinates: [] }), null);
});

test('Radar: Datenstand ist das jüngste gemessene Bild, nicht der Beginn der Bildfolge', () => {
  const frames = [
    { time: '2026-12-24T20:55:00.000Z', source: 'RADARCOMP::RV::2026-12-24T20:55:00+00:00' },
    { time: '2026-12-24T21:55:00.000Z', source: 'RADARCOMP::RV::2026-12-24T21:55:00+00:00' },
    { time: '2026-12-24T22:55:00.000Z', source: 'RADARCOMP::RV::2026-12-24T21:55:00+00:00' },
  ];
  assert.equal(latestMeasured(frames), '2026-12-24T21:55:00.000Z');
});
