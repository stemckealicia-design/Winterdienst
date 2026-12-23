import { test } from 'node:test';
import assert from 'node:assert/strict';
import { config } from '../src/config.js';
import { adminAuth, clientIp } from '../src/server.js';

const req = (ip, token, xff) => ({ socket: { remoteAddress: ip }, headers: { authorization: token ? `Bearer ${token}` : '', ...(xff ? { 'x-forwarded-for': xff } : {}) } });

test('Admin: Absender hinter dem eigenen Proxy wird aus X-Forwarded-For bestimmt, von außen nicht fälschbar', () => {
  assert.equal(clientIp(req('172.18.0.3', '', '203.0.113.7')), '203.0.113.7');
  assert.equal(clientIp(req('203.0.113.9', '', '10.0.0.1')), '203.0.113.9');
});

test('Admin: Fehlversuche sperren nur den Angreifer, nicht den Betreiber; Gesamtbremse greift', () => {
  config.adminToken = 'richtiges-token-1234567890';
  const t0 = Date.parse('2026-12-01T12:00:00Z');
  for (let i = 0; i < 5; i++) assert.equal(adminAuth(req('172.18.0.3', 'falsch', '198.51.100.1'), t0).status, 401);
  assert.equal(adminAuth(req('172.18.0.3', 'richtiges-token-1234567890', '198.51.100.1'), t0).status, 429);
  assert.equal(adminAuth(req('172.18.0.3', 'richtiges-token-1234567890', '192.0.2.50'), t0).ok, true);
  // viele wechselnde Adressen: nach 30 Fehlversuchen je Stunde ist Raten gesperrt
  for (let i = 0; i < 40; i++) adminAuth(req('172.18.0.3', 'falsch', `198.51.100.${10 + i}`), t0 + 1000);
  assert.equal(adminAuth(req('172.18.0.3', 'richtiges-token-1234567890', '192.0.2.60'), t0 + 2000).status, 429);
  assert.equal(adminAuth(req('172.18.0.3', 'richtiges-token-1234567890', '192.0.2.60'), t0 + 2 * 3600e3).ok, true);
  config.adminToken = '';
});
