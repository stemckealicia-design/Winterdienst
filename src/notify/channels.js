// Versandkanäle. Telegram = primärer Kanal (kostenlos, zuverlässig, Server-Push, auch bei geschlossener App).
// ntfy = optionaler Zweitkanal mit Prioritätsstufen (Android: "max" kann Nicht-Stören umgehen, wenn erlaubt).
import { config } from '../config.js';
import { fetchWithRetry } from '../http.js';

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
  return {
    telegram: !!(config.telegramToken && config.telegramChatIds.length),
    ntfy: !!config.ntfyUrl,
  };
}

export { escapeHtml };
