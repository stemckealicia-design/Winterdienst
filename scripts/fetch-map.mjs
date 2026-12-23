// Lädt den Kartenhintergrund (OpenStreetMap-Vektordaten, Protomaps-Build) einmalig für die Region herunter.
// Aufruf auf dem Server: npm run map:fetch
// Ergebnis: <Datenordner>/map/region.pmtiles neben der Datenbank (DB_PATH) (wird von der App selbst ausgeliefert, keine Kachel-Anbieter zur Laufzeit).
// Optional: PMTILES_BIN=/pfad/zu/pmtiles (vorhandenes go-pmtiles statt Download), MAP_BBOX="west,süd,ost,nord" (Standard: Raum Braunschweig mit Hannover, Wolfsburg, Goslar), MAP_MAXZOOM (Standard 14).
// Benötigt Zugriff auf api.github.com/github.com (Werkzeug go-pmtiles) und build.protomaps.com (Kartendaten).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { arch, platform, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const DB = process.env.DB_PATH && process.env.DB_PATH !== ':memory:' ? process.env.DB_PATH : 'data/winterdienst.db';
const OUT_DIR = join(dirname(resolve(DB)), 'map');
const OUT = join(OUT_DIR, 'region.pmtiles');
const BBOX = process.env.MAP_BBOX || '9.2,51.55,11.85,52.85';
const MAXZOOM = process.env.MAP_MAXZOOM || '14';
const UA = { 'User-Agent': 'winterdienst-wetterzentrale (map setup)' };

if (!/^-?\d+(\.\d+)?(,-?\d+(\.\d+)?){3}$/.test(BBOX)) throw new Error('MAP_BBOX muss "west,süd,ost,nord" sein');
if (!/^\d{1,2}$/.test(MAXZOOM)) throw new Error('MAP_MAXZOOM muss eine Zahl sein');

async function tool() {
  if (process.env.PMTILES_BIN) return { exe: process.env.PMTILES_BIN, dir: null };
  const bin = join(tmpdir(), `pmtiles-${process.pid}`);
  const os = { linux: 'Linux', darwin: 'Darwin' }[platform()];
  const cpu = { x64: 'x86_64', arm64: 'arm64' }[arch()];
  if (!os || !cpu) throw new Error(`Plattform ${platform()}/${arch()} nicht unterstützt – go-pmtiles manuell installieren`);
  const rel = await (await fetch('https://api.github.com/repos/protomaps/go-pmtiles/releases/latest', { headers: UA })).json();
  const asset = rel.assets?.find((a) => a.name.includes(`_${os}_${cpu}`) && /\.(tar\.gz|zip)$/.test(a.name));
  if (!asset) throw new Error('go-pmtiles: passende Datei im Release nicht gefunden');
  const arc = `${bin}.${asset.name.endsWith('.zip') ? 'zip' : 'tar.gz'}`;
  writeFileSync(arc, Buffer.from(await (await fetch(asset.browser_download_url, { headers: UA })).arrayBuffer()));
  mkdirSync(bin, { recursive: true });
  if (arc.endsWith('.zip')) execFileSync('unzip', ['-o', arc, '-d', bin]); else execFileSync('tar', ['-xzf', arc, '-C', bin]);
  rmSync(arc);
  console.log(`Werkzeug: go-pmtiles ${rel.tag_name}`);
  return { exe: join(bin, 'pmtiles'), dir: bin };
}

async function latestBuild() {
  // Tägliche Builds heißen YYYYMMDD.pmtiles und werden einige Tage vorgehalten
  for (let i = 0; i < 14; i++) {
    const d = new Date(Date.now() - i * 86400e3).toISOString().slice(0, 10).replace(/-/g, '');
    const url = `https://build.protomaps.com/${d}.pmtiles`;
    const r = await fetch(url, { method: 'HEAD', headers: UA }).catch(() => null);
    if (r?.ok) return url;
  }
  throw new Error('Kein aktueller Protomaps-Build erreichbar (build.protomaps.com)');
}

const { exe, dir } = await tool();
try {
  const src = await latestBuild();
  console.log(`Quelle: ${src}\nAusschnitt: ${BBOX}, Zoom bis ${MAXZOOM}`);
  mkdirSync(OUT_DIR, { recursive: true });
  const tmp = `${OUT}.part`;
  execFileSync(exe, ['extract', src, tmp, `--bbox=${BBOX}`, `--maxzoom=${MAXZOOM}`], { stdio: 'inherit' });
  renameSync(tmp, OUT);
  console.log(`Fertig: ${OUT} (${(statSync(OUT).size / 1e6).toFixed(1)} MB). Kartendaten © OpenStreetMap-Mitwirkende (ODbL).`);
} finally {
  if (dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
}
