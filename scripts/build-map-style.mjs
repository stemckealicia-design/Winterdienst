// Erzeugt die Kartenstile (dunkel/hell) für den lokalen OpenStreetMap-Kartenhintergrund.
// Einmalig bei Stiländerungen ausführen: npm run map:style  (benötigt die devDependency @protomaps/basemaps)
// Ergebnis: public/map/style-dark.json, public/map/style-light.json – ohne externe URLs; Quelle und Glyphen
// werden im Browser auf den eigenen Server gesetzt (CSP: default-src 'self').
import { writeFileSync } from 'node:fs';
import { layers, namedFlavor } from '@protomaps/basemaps';

// Grauwerte des Grundstils in die ruhige Mitternachts- bzw. Eis-Farbwelt der App übertragen
function hexToHsl(hex) {
  const n = parseInt(hex.slice(1), 16); const r = (n >> 16) / 255; const g = ((n >> 8) & 255) / 255; const b = (n & 255) / 255;
  const mx = Math.max(r, g, b); const mn = Math.min(r, g, b); const l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn; const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
const hsl = (h, s, l) => `hsl(${Math.round(h)}, ${Math.round(s * 100)}%, ${Math.round(l * 1000) / 10}%)`;
function tintAll(flavor, fn) {
  const out = {};
  for (const [k, v] of Object.entries(flavor)) {
    if (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)) out[k] = fn(k, v);
    else if (v && typeof v === 'object') out[k] = tintAll(v, fn);
    else out[k] = v;
  }
  return out;
}

const dark = tintAll(namedFlavor('dark'), (k, v) => { const [, , l] = hexToHsl(v); return hsl(218, 0.28, Math.min(0.62, l * 1.05 + 0.02)); });
Object.assign(dark, {
  background: '#0a1322', earth: '#0c1627', water: '#0b2240', buildings: '#0f1b2e',
  park_a: '#0e1d26', park_b: '#0e2028', wood_a: '#0d1b25', wood_b: '#0d1b25',
  landcover: { grassland: '#0e1b26', barren: '#0f1826', urban_area: '#101a2b', farmland: '#0d1826', glacier: '#162033', scrub: '#0e1b26', forest: '#0d1d27' },
  highway: '#3b4c66', major: '#2c3b52', minor_a: '#223047', minor_b: '#1d293d', link: '#2c3b52', other: '#1d293d', minor_service: '#1b2639',
  bridges_highway: '#3b4c66', bridges_major: '#2c3b52', railway: '#26344a', boundaries: '#4c5d79',
  city_label: '#c4d1e3', city_label_halo: '#0a1322', subplace_label: '#8fa0b9', subplace_label_halo: '#0a1322',
  roads_label_major: '#8494ad', roads_label_major_halo: '#0a1322', roads_label_minor: '#6f7f98', roads_label_minor_halo: '#0a1322',
  state_label: '#5f708c', state_label_halo: '#0a1322', country_label: '#8494ad', ocean_label: '#6f8db5',
});

const light = tintAll(namedFlavor('light'), (k, v) => { const [, , l] = hexToHsl(v); return hsl(214, 0.22, l); });
Object.assign(light, {
  background: '#e9eef5', earth: '#eef2f7', water: '#bcd3ea', buildings: '#dde4ee',
  city_label: '#1d2a3d', city_label_halo: '#eef2f7', subplace_label: '#4a5a72', roads_label_major: '#4a5a72',
});

const DROP = new Set(['pois', 'roads_shields', 'roads_oneway', 'address_label']); // ohne Symbol-Sprites
function style(flavor, name) {
  return {
    version: 8,
    name: `Winterdienst ${name}`,
    glyphs: '/map/fonts/{fontstack}/{range}.pbf',
    sources: {
      protomaps: { type: 'vector', url: 'pmtiles:///map/region.pmtiles', attribution: '© <a href="https://openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> · Protomaps' },
    },
    layers: layers('protomaps', flavor, { lang: 'de' }).filter((l) => !DROP.has(l.id)).map((l) => {
      if (!l.layout?.['icon-image']) return l;
      const { 'icon-image': _i, 'icon-size': _s, ...layout } = l.layout; // keine Sprites: nur Beschriftung
      return { ...l, layout };
    }),
  };
}
writeFileSync('public/map/style-dark.json', JSON.stringify(style(dark, 'dunkel')));
writeFileSync('public/map/style-light.json', JSON.stringify(style(light, 'hell')));
console.log('Kartenstile geschrieben: public/map/style-dark.json, public/map/style-light.json');
