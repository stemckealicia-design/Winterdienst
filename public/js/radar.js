// Radar: Kartenhintergrund aus eigenen OpenStreetMap-Vektordaten (MapLibre + PMTiles, gleiche Herkunft),
// darüber DWD-Radar (gemessen und Nowcast), amtliche Warngebiete und Einsatzgebiete.
// Fehlt der Kartenhintergrund oder WebGL, wird das gleiche Datenbild ohne Straßenkarte gezeigt – nie eine Ersatzgrafik.
import { esc, n1, fHm, when, LV, HZ } from './util.js';
import { mountMap } from './map.js';
import { ui } from './wx.js';

const LVCOL = { dark: { green: '#5fd497', yellow: '#ffd75e', orange: '#ffa94d', red: '#ff6b5e', none: '#8fa2bb' }, light: { green: '#17924f', yellow: '#b98a00', orange: '#d9620f', red: '#d23a2f', none: '#74879e' } };
// Niederschlag (mm/h) – fließende Skala Hellblau → Blau → Violett → Magenta
const STOPS = [[0.1, [130, 200, 255, 0.42]], [0.5, [90, 165, 250, 0.6]], [1, [62, 124, 240, 0.72]], [2, [72, 92, 226, 0.8]], [5, [138, 82, 230, 0.86]], [10, [198, 78, 214, 0.9]], [25, [255, 92, 160, 0.95]]];
function ramp(v) {
  if (v < STOPS[0][0]) return null;
  for (let i = 1; i < STOPS.length; i++) {
    if (v < STOPS[i][0]) {
      const [a, ca] = STOPS[i - 1]; const [b, cb] = STOPS[i]; const t = (Math.log(v) - Math.log(a)) / (Math.log(b) - Math.log(a));
      return ca.map((c, k) => c + (cb[k] - c) * t);
    }
  }
  return STOPS[STOPS.length - 1][1];
}
const DIRS = ['Norden', 'Nordosten', 'Osten', 'Südosten', 'Süden', 'Südwesten', 'Westen', 'Nordwesten'];
const dirName = (deg) => DIRS[Math.round(deg / 45) % 8];
const BBOX = [9.2, 51.55, 11.85, 52.85]; // Ausschnitt der regionalen Kartendaten (siehe scripts/fetch-map.mjs)

// Einfache Altfilter der Grundkarte (["==", k, v], ["in", k, ...]) in Ausdrücke umwandeln
function toExpr(f) {
  if (!Array.isArray(f)) return true;
  if (f[0] === '==' && typeof f[1] === 'string') return ['==', ['get', f[1]], f[2]];
  if (f[0] === 'in' && typeof f[1] === 'string') return ['in', ['get', f[1]], ['literal', f.slice(2)]];
  return f;
}
let libs = null;
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error(`${src} nicht ladbar`)); document.head.appendChild(s); }); }
function loadLibs() {
  if (!libs) {
    libs = (async () => {
      if (!document.querySelector('link[data-ml]')) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '/vendor/maplibre-gl.css'; l.dataset.ml = '1'; document.head.appendChild(l); }
      await loadScript('/vendor/maplibre-gl-csp.js');
      await loadScript('/vendor/pmtiles.js');
      const ml = window.maplibregl;
      ml.setWorkerUrl('/vendor/maplibre-gl-csp-worker.js');
      const proto = new window.pmtiles.Protocol();
      ml.addProtocol('pmtiles', proto.tile);
      return ml;
    })().catch((e) => { libs = null; throw e; });
  }
  return libs;
}
function webgl() { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } }
async function baseMapInstalled() { try { const r = await fetch('/map/region.pmtiles', { method: 'HEAD', cache: 'no-store' }); return r.ok; } catch { return false; } }

export function mountRadar(host, data, { locations = [], selected = null, onSelect = () => {}, menuBtn = '', theme = 'dark', offline = false } = {}) {
  const radar = data?.radar; const warns = data?.warnings?.list || [];
  const frames = (radar?.frames || []).map((f) => { const bin = atob(f.data); const arr = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i); return { time: f.time, arr }; });
  const nowMs = Date.now();
  let frame = Math.max(0, frames.reduce((best, f, i) => (Date.parse(f.time) <= nowMs + 150e3 ? i : best), 0));
  let playing = false; let timer = 0; let map = null; let fallback = null; let destroyed = false;
  const vis = { radar: true, warn: true, locs: true, base: true };
  const col = LVCOL[theme === 'light' ? 'light' : 'dark'];

  const status = !data ? 'Kartendaten nicht verfügbar' : !radar ? 'Radar: keine Daten' : radar.stale ? `Radar veraltet · ${fHm(radar.fetchedAt)}` : offline ? 'Server nicht erreichbar – letzter Stand' : `DWD-Radar · ${frames.length ? `${frames.length} Bilder` : 'kein Bild'}`;
  const bad = !data || !radar || radar.stale || offline;
  host.innerHTML = `<div class="mapbox" id="mapbox" role="region" aria-label="Karte mit Niederschlagsradar, Warngebieten und Einsatzgebieten"></div>
    <div class="overlay-top">
      <div class="ttl glass"><b>Radar</b><span class="${bad ? 'bad' : ''}">${esc(status)}</span></div>
      <div class="tbtns"><button class="iconbtn glass" type="button" id="lb" aria-expanded="false" aria-controls="layers" aria-label="Kartenebenen">${ui('layers', 24)}</button><span class="glass opt-menu">${menuBtn}</span></div>
    </div>
    <div class="layers glass" id="layers" hidden>
      <h3>Ebenen</h3>
      <label><input type="checkbox" data-l="radar" checked${frames.length ? '' : ' disabled'}><span>Niederschlag<small>${frames.length ? 'DWD-Radar und 2-h-Vorhersage' : 'keine Radardaten'}</small></span></label>
      <label><input type="checkbox" data-l="warn" checked${data?.warnings ? '' : ' disabled'}><span>Amtliche Warnungen<small>${data?.warnings ? `${warns.length} Warngebiet${warns.length === 1 ? '' : 'e'} (Kreisebene)${data.warnings.stale ? ' · veraltet' : ''}` : 'keine Daten'}</small></span></label>
      <label><input type="checkbox" data-l="locs" checked><span>Einsatzgebiete<small>Farbe = Warnstufe</small></span></label>
      <label id="lbase"><input type="checkbox" data-l="base" checked><span>Straßenkarte<small>OpenStreetMap</small></span></label>
    </div>
    <div class="notice glass" id="notice" hidden></div>
    <div class="player glass" id="player"></div>`;
  const box = host.querySelector('#mapbox'); const notice = host.querySelector('#notice');
  const layersEl = host.querySelector('#layers'); const lb = host.querySelector('#lb');
  lb.addEventListener('click', () => { const open = layersEl.hidden; layersEl.hidden = !open; lb.setAttribute('aria-expanded', String(open)); });

  // Radarbild als Canvas (Zeilen ggf. gespiegelt)
  const rc = document.createElement('canvas');
  if (radar) { rc.width = radar.width; rc.height = radar.height; }
  function paintFrame() {
    if (!frames.length || !radar) return;
    const ctx = rc.getContext('2d'); const id = ctx.createImageData(radar.width, radar.height); const f = frames[frame];
    for (let y = 0; y < radar.height; y++) {
      const sy = radar.flip ? radar.height - 1 - y : y;
      for (let x = 0; x < radar.width; x++) {
        const c = ramp(f.arr[sy * radar.width + x] * 0.12); if (!c) continue;
        const o = (y * radar.width + x) * 4; id.data[o] = c[0]; id.data[o + 1] = c[1]; id.data[o + 2] = c[2]; id.data[o + 3] = Math.round(c[3] * 255);
      }
    }
    ctx.clearRect(0, 0, rc.width, rc.height); ctx.putImageData(id, 0, 0);
  }

  // Bedienleiste: Zeit, Film, Zugrichtung, Skala
  const player = host.querySelector('#player');
  const rampCss = STOPS.map(([, c]) => `<i style="background:rgba(${c.map((v, k) => (k < 3 ? Math.round(v) : v)).join(',')})"></i>`).join('');
  if (frames.length) {
    player.innerHTML = `<div class="r1"><button class="play" type="button" id="pp" aria-label="Radarfilm abspielen">${ui('play', 20)}</button>
      <div><div class="time" id="pt"></div><div class="kind" id="pk"></div></div>
      ${radar.motion ? `<div class="mv"><b>Zug nach ${dirName(radar.motion.towardsDeg)}</b>ca. ${radar.motion.speedKmh} km/h</div>` : ''}</div>
      <input type="range" id="pr" min="0" max="${frames.length - 1}" value="${frame}" aria-label="Radarzeitpunkt">
      <div class="ramp"><span>schwach</span><span class="bar">${rampCss}</span><span>stark</span></div>`;
  } else {
    player.innerHTML = '<div class="kind">Kein Radarbild verfügbar – Niederschlag wird nicht dargestellt (keine Ersatzgrafik).</div>';
  }
  const pt = player.querySelector('#pt'); const pk = player.querySelector('#pk'); const pr = player.querySelector('#pr'); const pp = player.querySelector('#pp');
  function setFrame(i) {
    frame = i; if (!frames.length) return;
    const t = Date.parse(frames[frame].time); const d = Math.round((t - Date.now()) / 60e3);
    pt.textContent = fHm(frames[frame].time);
    pk.textContent = d > 3 ? `Vorhersage · in ${d} min` : d < -3 ? `gemessen · vor ${-d} min` : 'gemessen · jetzt';
    pk.classList.toggle('fc', d > 3);
    if (pr) pr.value = frame;
    paintFrame();
    if (map?.getSource('radar')) { map.getSource('radar').play(); requestAnimationFrame(() => map?.getSource('radar')?.pause()); }
    fallback?.frame?.(frame);
  }
  pr?.addEventListener('input', () => setFrame(Number(pr.value)));
  pp?.addEventListener('click', () => {
    playing = !playing; pp.innerHTML = ui(playing ? 'pause' : 'play', 20); pp.setAttribute('aria-label', playing ? 'Radarfilm anhalten' : 'Radarfilm abspielen');
    clearInterval(timer);
    if (playing) timer = setInterval(() => setFrame((frame + 1) % frames.length), 550);
  });

  const geoLocs = { type: 'FeatureCollection', features: locations.map((l) => ({ type: 'Feature', id: l.id, geometry: { type: 'Point', coordinates: [l.lon, l.lat] }, properties: { id: l.id, name: l.name, level: l.level || 'none', sel: l.id === selected ? 1 : 0, inc: l.complete && l.level ? 0 : 1 } })) };
  const geoWarn = { type: 'FeatureCollection', features: warns.flatMap((w, i) => (w.rings || []).map((r, k) => ({ type: 'Feature', id: i * 100 + k, geometry: { type: 'Polygon', coordinates: [r] }, properties: { level: w.winter ? w.level : 'none', event: w.event, area: w.area || '', onset: w.onset || '', expires: w.expires || '', winter: w.winter ? 1 : 0 } }))) };
  const lvExpr = (prop) => ['match', ['get', prop], 'green', col.green, 'yellow', col.yellow, 'orange', col.orange, 'red', col.red, col.none];

  function useFallback(msg) {
    if (destroyed) return;
    host.querySelector('#lbase').classList.add('na');
    host.querySelector('#lbase input').disabled = true; host.querySelector('#lbase small').textContent = 'nicht verfügbar';
    if (msg) { notice.hidden = false; notice.innerHTML = msg; }
    player.hidden = true; box.classList.add('map-wrap', 'fb');
    const m = mountMap(box, data || { locations: [], radar: null, warnings: null }, { places: locations, selected, onSelect, compact: true });
    fallback = { destroy: m.destroy, frame: () => {} };
  }

  (async () => {
    if (!data) { useFallback('<b>Keine Kartendaten.</b> Der Server ist nicht erreichbar.'); return; }
    if (!webgl()) { useFallback('<b>Ohne Straßenkarte:</b> Dieses Gerät unterstützt kein WebGL. Radar und Gebiete werden vereinfacht gezeigt.'); return; }
    const hasBase = await baseMapInstalled();
    let ml;
    try { ml = await loadLibs(); } catch { useFallback('<b>Ohne Straßenkarte:</b> Kartenbibliothek nicht ladbar.'); return; }
    if (destroyed) return;
    let style;
    if (hasBase) {
      try { style = await (await fetch(`/map/style-${theme === 'light' ? 'light' : 'dark'}.json`)).json(); } catch { style = null; }
    }
    if (!style) {
      style = { version: 8, glyphs: '/map/fonts/{fontstack}/{range}.pbf', sources: {}, layers: [{ id: 'background', type: 'background', paint: { 'background-color': theme === 'light' ? '#e9eef5' : '#0a1322' } }] };
      host.querySelector('#lbase').classList.add('na'); host.querySelector('#lbase input').disabled = true; host.querySelector('#lbase small').textContent = 'nicht installiert';
      notice.hidden = false;
      notice.innerHTML = '<b>Straßenkarte noch nicht installiert.</b> Radar, Warn- und Einsatzgebiete sind vollständig; die Ortsorientierung fehlt. Auf dem Server einmalig <code>npm run map:fetch</code> ausführen.';
    }
    const c = radar?.center || { lat: 52.25, lon: 10.5 };
    map = new ml.Map({
      container: box, style, center: [c.lon, c.lat], zoom: 8.2, minZoom: 6.5, maxZoom: 14.5,
      maxBounds: hasBase ? [[BBOX[0], BBOX[1]], [BBOX[2], BBOX[3]]] : undefined,
      attributionControl: { compact: true }, dragRotate: false, pitchWithRotate: false, cooperativeGestures: false, fadeDuration: 0,
    });
    map.touchZoomRotate.disableRotation();
    map.addControl(new ml.NavigationControl({ showCompass: false }), 'bottom-right');
    map.on('error', () => {}); // Einzelne fehlende Kacheln nicht als Absturz behandeln
    map.on('load', () => {
      if (destroyed) return;
      const labelLayer = style.layers.find((l) => l.type === 'symbol')?.id;
      // Ortsnamen der Grundkarte ausblenden, wo ein Einsatzgebiet mit eigenem Namen liegt
      const names = [...new Set(locations.flatMap((l) => [l.name, l.name.split(' (')[0]]))];
      for (const l of style.layers) {
        if (l.type === 'symbol' && l.id.startsWith('places_')) map.setFilter(l.id, ['all', toExpr(l.filter), ['!', ['in', ['coalesce', ['get', 'name:de'], ['get', 'name']], ['literal', names]]]]);
      }
      if (frames.length && radar?.corners) {
        paintFrame();
        const k = radar.corners;
        map.addSource('radar', { type: 'canvas', canvas: rc, animate: false, coordinates: [[k.nw.lon, k.nw.lat], [k.ne.lon, k.ne.lat], [k.se.lon, k.se.lat], [k.sw.lon, k.sw.lat]] });
        map.addLayer({ id: 'radar', type: 'raster', source: 'radar', paint: { 'raster-opacity': 0.88, 'raster-resampling': 'linear', 'raster-fade-duration': 0 } }, labelLayer);
      }
      map.addSource('warn', { type: 'geojson', data: geoWarn });
      map.addLayer({ id: 'warn-fill', type: 'fill', source: 'warn', paint: { 'fill-color': lvExpr('level'), 'fill-opacity': 0.12 } }, labelLayer);
      map.addLayer({ id: 'warn-line', type: 'line', source: 'warn', paint: { 'line-color': lvExpr('level'), 'line-width': 2, 'line-opacity': 0.9, 'line-dasharray': ['case', ['==', ['get', 'winter'], 1], ['literal', [1, 0]], ['literal', [3, 2]]] } }, labelLayer);
      map.addSource('locs', { type: 'geojson', data: geoLocs });
      map.addLayer({ id: 'locs-sel', type: 'circle', source: 'locs', filter: ['==', ['get', 'sel'], 1], paint: { 'circle-radius': 16, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-width': 2.5, 'circle-stroke-color': theme === 'light' ? '#0c1a2c' : '#f4f7fb' } });
      map.addLayer({ id: 'locs', type: 'circle', source: 'locs', paint: { 'circle-radius': 9, 'circle-color': ['case', ['==', ['get', 'inc'], 1], theme === 'light' ? '#ffffff' : '#0a1322', lvExpr('level')], 'circle-stroke-width': ['case', ['==', ['get', 'inc'], 1], 3, 2.5], 'circle-stroke-color': ['case', ['==', ['get', 'inc'], 1], lvExpr('level'), theme === 'light' ? '#ffffff' : '#0a1322'] } });
      map.addLayer({ id: 'locs-label', type: 'symbol', source: 'locs', layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Medium'], 'text-size': 14, 'text-offset': [0, 1.35], 'text-anchor': 'top', 'text-allow-overlap': false }, paint: { 'text-color': theme === 'light' ? '#0c1a2c' : '#f4f7fb', 'text-halo-color': theme === 'light' ? 'rgba(255,255,255,.9)' : 'rgba(7,13,26,.9)', 'text-halo-width': 1.6 } });
      // Ausschnitt: alle Einsatzgebiete
      if (locations.length) {
        const lons = locations.map((l) => l.lon); const lats = locations.map((l) => l.lat);
        map.resize();
        const mobile = host.clientWidth < 720;
        map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: { top: mobile ? 110 : 90, bottom: mobile ? 190 : 150, left: 50, right: mobile ? 50 : 300 }, maxZoom: 10.5, duration: 0 });
      }
      // Antippen: Einsatzgebiet oder Warngebiet
      map.on('click', (ev) => {
        const f = map.queryRenderedFeatures(ev.point, { layers: ['locs'] })[0];
        if (f) {
          const l = locations.find((x) => x.id === f.properties.id); if (!l) return;
          const hz = (l.hazards || []).filter((h) => h.level !== 'green').slice(0, 2);
          const el = document.createElement('div');
          el.innerHTML = `<b style="font-size:17px">${esc(l.name)}</b><div style="color:var(--ink-3);margin:2px 0 8px">${esc(LV[l.level || 'none'].name)}${l.temp !== null && l.temp !== undefined ? ` · ${n1(l.temp).replace('-', '−')} °C` : ''}${l.complete ? '' : ' · Daten unvollständig'}</div>${hz.map((h) => `<div>${esc(HZ[h.hazard] || h.label)} · ${esc(when(h.start))}</div>`).join('')}<button class="btn small" type="button" style="margin-top:10px">Wetter anzeigen</button>`;
          el.querySelector('button').addEventListener('click', () => { onSelect(l.id); location.hash = '#wetter'; });
          new ml.Popup({ closeButton: true, maxWidth: '280px', offset: 14 }).setLngLat(f.geometry.coordinates).setDOMContent(el).addTo(map);
          return;
        }
        const w = map.queryRenderedFeatures(ev.point, { layers: ['warn-fill'] })[0];
        if (w && vis.warn) {
          const p = w.properties; const el = document.createElement('div');
          el.innerHTML = `<b>${esc(p.event)}</b><div style="color:var(--ink-3)">${esc(p.area)}</div><div style="margin-top:4px">${p.onset ? esc(when(p.onset)) : ''}${p.expires ? ` bis ${esc(when(p.expires))}` : ' · ohne Endzeit'}</div><div style="color:var(--ink-3);font-size:13px;margin-top:4px">Amtliche Warnung des DWD</div>`;
          new ml.Popup({ closeButton: true, maxWidth: '280px' }).setLngLat(ev.lngLat).setDOMContent(el).addTo(map);
        }
      });
      map.on('mousemove', (ev) => { map.getCanvas().style.cursor = map.queryRenderedFeatures(ev.point, { layers: ['locs'] }).length ? 'pointer' : ''; });
      applyVis();
    });
  })();

  function applyVis() {
    if (!map?.isStyleLoaded()) return;
    const set = (id, on) => { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none'); };
    set('radar', vis.radar); set('warn-fill', vis.warn); set('warn-line', vis.warn);
    set('locs', vis.locs); set('locs-sel', vis.locs); set('locs-label', vis.locs);
    for (const l of map.getStyle().layers) if (l.source === 'protomaps') set(l.id, vis.base);
  }
  host.querySelectorAll('[data-l]').forEach((cb) => cb.addEventListener('change', () => { vis[cb.dataset.l] = cb.checked; applyVis(); }));
  setFrame(frame);

  return {
    destroy() {
      destroyed = true; clearInterval(timer);
      try { map?.remove(); } catch { /* ignorieren */ }
      fallback?.destroy?.();
    },
  };
}
