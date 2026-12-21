import { config } from './config.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// HTTP-Abruf mit Timeout und Wiederholungsversuchen (exponentielles Backoff).
// 4xx (außer 408/429) wird nicht wiederholt.
export async function fetchWithRetry(url, { retries = 2, timeoutMs = 20000, headers = {}, method = 'GET', body } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method, body, signal: ctrl.signal,
        headers: { 'User-Agent': config.userAgent, ...headers },
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        const err = new Error(`HTTP ${res.status} ${res.statusText} – ${text.slice(0, 200)}`);
        err.status = res.status;
        if (res.status < 500 && res.status !== 408 && res.status !== 429) throw Object.assign(err, { fatal: true });
        throw err;
      }
      return res;
    } catch (e) {
      lastErr = e.name === 'AbortError' ? new Error(`Timeout nach ${timeoutMs} ms`) : e;
      if (e.fatal || attempt === retries) break;
      await sleep(1000 * 2 ** attempt + Math.random() * 500);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

export async function fetchJson(url, opts) {
  const res = await fetchWithRetry(url, { ...opts, headers: { Accept: 'application/json', ...(opts?.headers || {}) } });
  return res.json();
}

export async function fetchText(url, opts) {
  const res = await fetchWithRetry(url, opts);
  return res.text();
}
