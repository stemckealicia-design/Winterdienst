// Versandkanäle. Web Push = Hauptkanal: direkt an die installierte App, auch wenn sie geschlossen ist (kostenlos).
// Telegram und ntfy sind optionale Zusatzkanäle.
import { config } from '../config.js';
import { fetchWithRetry } from '../http.js';
import * as db from '../db.js';
import { sendPush } from './webpush.js';

export const pushEnabled = () => !!(config.vapidPublicKey && config.vapidPrivateKey);

// An alle angemeldeten Geräte. Abgemeldete Geräte (404/410) werden entfernt.
export async function sendPushAll({ title, body, level = 'yellow', url = '/', tag }, { endpointCheck = true } = {}) {
  if (!pushEnabled()) return { skipped: true };
  const subs = db.listPushSubscriptions();
  if (!subs.length) return { skipped: true };
  const payload = JSON.stringify({ title: String(title).slice(0, 120), body: String(body).slice(0, 1500), level, url, tag: tag || `wd-${level}`, ts: Date.now() });
  const vapid = { publicKey: config.vapidPublicKey, privateKey: config.vapidPrivateKey, subject: config.vapidSubject };
  const urgent = ['orange', 'red'].includes(level);
  let sent = 0; const errors = [];
  await Promise.all(subs.map(async (s) => {
    const r = await sendPush(s, payload, vapid, { urgency: urgent ? 'high' : 'normal', ttl: urgent ? 6 * 3600 : 24 * 3600, endpointCheck });
    if (r.ok) { sent++; db.markPush(s.id, true); return; }
    if (r.gone) { db.deletePushSubscription({ id: s.id }); return; }
    db.markPush(s.id, false, r.error); errors.push(`${s.label || `Gerät ${s.id}`}: ${r.error}`);
  }));
  if (!sent) throw new Error(errors.join('; ') || 'kein Gerät erreichbar');
  return { sent, errors };
}

const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function sendTelegram(html, { critical = false } = {}) {
  if (!config.telegramToken || !config.telegramChatIds.length) return { skipped: true };
  const results = [];
  for (const chatId of config.telegramChatIds) {
    await fetchWithRetry(`https://api.telegram.org/bot${config.telegramToken}/sendMessage`, {
      method: 'POST', retries: 3, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: html, parse_mode: 'HTML', disable_web_page_preview: true, disable_notification: false, protect_content: false }),
    });
    results.push(chatId);
  }
  return { sent: results.length, critical };
}

export async function sendNtfy(title, text, { level = 'yellow', click } = {}) {
  if (!config.ntfyUrl) return { skipped: true };
  // JSON-Veröffentlichung an die Server-Wurzel (unterstützt UTF-8 in Titel und Text)
  const u = new URL(config.ntfyUrl);
  const topic = u.pathname.replace(/^\/+|\/+$/g, '');
  const priority = { red: 5, orange: 4, yellow: 3, green: 2 }[level] || 3;
  const headers = { 'Content-Type': 'application/json' };
  if (config.ntfyToken) headers.Authorization = `Bearer ${config.ntfyToken}`;
  await fetchWithRetry(`${u.origin}/`, {
    method: 'POST', retries: 3, headers,
    body: JSON.stringify({ topic, title, message: text.slice(0, 3900), priority, tags: [level === 'red' ? 'rotating_light' : 'snowflake'], click }),
  });
  return { sent: 1 };
}

export function channelsConfigured() {
  let devices = 0; try { devices = pushEnabled() ? db.pushDevices().length : 0; } catch { /* DB noch nicht offen */ }
  return {
    push: pushEnabled() && devices > 0, pushReady: pushEnabled(), pushDevices: devices,
    telegram: !!(config.telegramToken && config.telegramChatIds.length),
    ntfy: !!config.ntfyUrl,
  };
}

export { escapeHtml };
