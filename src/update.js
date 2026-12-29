// Version und Aktualisierung. Die App selbst installiert nichts: Sie zeigt an, was der Update-Agent auf dem
// Server (deploy/update-agent.sh, root, außerhalb des Containers) ermittelt hat, und legt bei Freigabe mit
// Admin-Token einen Wunsch ab. Der Agent prüft den Wunsch selbst (nur neuere Stände des eigenen GitHub-Zweigs).
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { config } from './config.js';

export const updateDir = () => join(dirname(config.dbPath), 'update');
const readJson = (name) => { try { return JSON.parse(readFileSync(join(updateDir(), name), 'utf8')); } catch { return null; } };
const writeAtomic = (name, text) => {
  mkdirSync(updateDir(), { recursive: true });
  const f = join(updateDir(), name); const tmp = `${f}.${process.pid}.tmp`;
  writeFileSync(tmp, text); renameSync(tmp, f);
};

export const appVersion = () => ({ commit: process.env.APP_COMMIT || 'unknown', date: process.env.APP_COMMIT_DATE || null });

export function updateInfo() {
  const v = appVersion();
  const status = readJson('status.json');
  const avail = readJson('available.json');
  const agent = !!(status || avail);
  // Liste nur verwenden, wenn sie zum laufenden Stand passt (sonst nach einem Update noch die alte Liste)
  const fits = avail && (!avail.installed || avail.installed === v.commit || v.commit === 'unknown');
  return {
    installed: { ...v, subject: v.commit === status?.success_sha ? status.success_subject : null },
    agent,
    lastSuccess: status?.success_at ? { at: status.success_at, sha: status.success_sha, subject: status.success_subject || null } : null,
    lastAttempt: status?.attempt_at ? { at: status.attempt_at, sha: status.attempt_sha || null, ...(status.attempt_result === 'running' && Date.now() - Date.parse(status.attempt_at) >= 30 * 60e3 ? { result: 'failed', message: 'Aktualisierung wurde unterbrochen' } : { result: status.attempt_result, message: status.attempt_message || null }) } : null,
    // „läuft“ länger als 30 min = Agent unterbrochen (z. B. Neustart des Servers) → nicht dauerhaft blockieren
    running: status?.attempt_result === 'running' && Date.now() - Date.parse(status.attempt_at) < 30 * 60e3,
    pending: existsSync(join(updateDir(), 'request.json')),
    available: fits ? { checkedAt: avail.checkedAt, head: avail.head, commits: (avail.commits || []).slice(0, 15), error: avail.error } : null,
  };
}

export function requestUpdate(sha) {
  const info = updateInfo();
  if (!info.agent) throw Object.assign(new Error('Automatische Aktualisierung ist auf dem Server noch nicht eingerichtet'), { status: 409 });
  if (info.running || info.pending) throw Object.assign(new Error('Es läuft bereits eine Aktualisierung'), { status: 409 });
  if (!/^[0-9a-f]{40}$/.test(String(sha || ''))) throw Object.assign(new Error('Ungültige Version'), { status: 400 });
  if (!info.available?.commits.some((c) => c.sha === sha)) throw Object.assign(new Error('Diese Version ist nicht (mehr) verfügbar – bitte neu prüfen'), { status: 409 });
  writeAtomic('request.json', JSON.stringify({ sha, requestedAt: new Date().toISOString() }));
  return { queued: true };
}

export function requestCheck() { writeAtomic('check-request', new Date().toISOString()); return { queued: true }; }

// ---------- Machbarkeitstest eigene Open-Meteo-Instanz (deploy/openmeteo-test.py, vom Agenten gestartet)
export function omTestInfo() {
  const r = readJson('openmeteo-test.json');
  const pending = existsSync(join(updateDir(), 'openmeteo-test-request'));
  // „läuft“ länger als 90 min = abgebrochen (z. B. Neustart des Servers)
  const running = r?.status === 'running' && Date.now() - Date.parse(r.startedAt) < 90 * 60e3;
  return { result: r ? { ...r, ...(r.status === 'running' && !running ? { status: 'failed', error: 'Test wurde unterbrochen' } : {}) } : null, pending, running };
}
export function requestOmTest() {
  if (!updateInfo().agent) throw Object.assign(new Error('Der Update-Agent ist auf dem Server noch nicht eingerichtet'), { status: 409 });
  if (config.openMeteoMode === 'selfhosted') throw Object.assign(new Error('Die eigene Open-Meteo-Instanz läuft bereits dauerhaft'), { status: 409 });
  const t = omTestInfo();
  if (t.running || t.pending) throw Object.assign(new Error('Der Test läuft bereits'), { status: 409 });
  writeAtomic('openmeteo-test-request', new Date().toISOString());
  return { queued: true };
}
