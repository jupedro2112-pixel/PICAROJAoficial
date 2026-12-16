#!/usr/bin/env node
/**
 * test-refund-slow.js — #1179 REEMBOLSO-LENTO (réplica #278 de BUFFALOGIROX): la pantalla de reembolsos muestra la última lectura buena si la
 * plataforma se corta (no $0) y el reclamo (que paga) NUNCA usa esa lectura vieja; al cobrar se espera más.
 * Corre sin node_modules (axios / uuid / logger / giroxSimulator simulados). Uso: node scripts/test-refund-slow.js
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

process.env.GIROX_API_URL = 'https://partner.example.test';
process.env.GIROX_API_KEY = 'master-key-test';
process.env.GIROX_STATS_CACHE_MS = '1'; // que el cache corto no tape la prueba
process.env.GIROX_STATS_CLOSED_CACHE_MS = '1'; // PICAROJA (#1003): ni el de los rangos cerrados

let mode = 'ok';
const calls = [];
function fakeAxios(cfg) {
  calls.push(cfg);
  if (mode === 'timeout') {
    const e = new Error('timeout of ' + cfg.timeout + 'ms exceeded'); e.code = 'ECONNABORTED';
    return Promise.reject(e);
  }
  return Promise.resolve({ status: 200, data: {
    player: { id: 7, username: 'grande1' }, from: 'x', to: 'y',
    totals: { wagered: 900000, netwin: 120000, payout: 780000, bets_count: 5000 },
    categories: { casino: { wagered: 900000, netwin: 120000, payout: 780000, bets_count: 5000 } },
    bonus: { granted: 0, still_locked: 0 }
  } });
}
const silent = { info() {}, warn() {}, error() {}, debug() {} };
const _origLoad = Module._load;
Module._load = function (request) {
  if (request === 'axios') return fakeAxios;
  if (request === 'uuid') return { v4: () => 'uuid-test' };
  if (/utils\/logger$/.test(request)) return silent;
  if (/giroxSimulator$/.test(request)) return { active: () => false, handle: async () => ({ ok: false }) }; // PICAROJA: el simulador #616 carga mongoose
  return _origLoad.apply(this, arguments);
};
const girox = require('../src/services/giroxService');

let ok = 0, bad = 0;
async function t(name, fn) {
  try { await fn(); ok++; console.log('✓ ' + name); } catch (e) { bad++; console.log('✗ ' + name + ' — ' + e.message); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const from = new Date('2026-11-01T03:00:00Z'), to = new Date('2026-12-01T02:59:59Z');

  await t('lectura buena: se devuelve normal (sin `stale`)', async () => {
    mode = 'ok';
    const r = await girox.getPlayerStats('grande1', from, to, 'refund-monthly', { staleOk: true });
    assert.strictEqual(r.success, true); assert.ok(!r.stale); assert.strictEqual(r.casinoNetwin, 120000);
  });
  await sleep(5);

  await t('pantalla con lectura guardada: contesta AL INSTANTE, sin llamar a la plataforma', async () => {
    mode = 'timeout'; calls.length = 0;
    const t0 = Date.now();
    const r = await girox.getPlayerStats('grande1', from, to, 'refund-monthly', { staleOk: true });
    assert.strictEqual(r.success, true); assert.strictEqual(r.casinoNetwin, 120000);
    assert.strictEqual(calls.length, 0, 'no llamó'); assert.ok(Date.now() - t0 < 1000);
  });

  await t('pantalla SIN lectura guardada: UNA lectura larga de fondo (50 s, sin reintentos); dos aperturas no duplican', async () => {
    mode = 'timeout'; calls.length = 0;
    const [r1, r2] = await Promise.all([
      girox.getPlayerStats('nuevo5', from, to, 'refund-monthly', { staleOk: true }),
      girox.getPlayerStats('nuevo5', from, to, 'refund-monthly', { staleOk: true })
    ]);
    assert.strictEqual(r1.success, false); assert.strictEqual(r2.success, false);
    assert.strictEqual(calls.length, 1, 'una sola lectura'); assert.strictEqual(calls[0].timeout, 50000);
  });

  await t('pantalla: la lectura larga que termina deja guardado el valor para la próxima apertura', async () => {
    mode = 'ok'; calls.length = 0;
    const r1 = await girox.getPlayerStats('nuevo6', from, to, 'refund-monthly', { staleOk: true });
    assert.strictEqual(r1.success, true);
    mode = 'timeout'; calls.length = 0;
    const r2 = await girox.getPlayerStats('nuevo6', from, to, 'refund-monthly', { staleOk: true });
    assert.strictEqual(r2.success, true); assert.strictEqual(calls.length, 0);
  });

  await t('reclamo: espera corta en la cola (maxQueueWaitMs llega a la llamada sin romperla)', async () => {
    mode = 'ok'; calls.length = 0;
    const r = await girox.getPlayerStats('grande1', from, to, 'refund-monthly', { fresh: true, retryable: false, timeoutMs: 35000, maxQueueWaitMs: 5000 });
    assert.strictEqual(r.success, true); assert.strictEqual(calls[0].timeout, 35000);
  });

  await t('reclamo con retryable:false: UN solo intento', async () => {
    mode = 'timeout'; calls.length = 0;
    const r = await girox.getPlayerStats('grande1', from, to, 'refund-monthly', { fresh: true, retryable: false, timeoutMs: 50000 });
    assert.strictEqual(r.success, false); assert.strictEqual(calls.length, 1); assert.strictEqual(calls[0].timeout, 50000);
  });

  await t('se corta + fresh (RECLAMO, paga): NUNCA la lectura vieja → fallo', async () => {
    mode = 'timeout';
    const r = await girox.getPlayerStats('grande1', from, to, 'refund-monthly', { fresh: true, staleOk: true, retryable: false });
    assert.strictEqual(r.success, false);
  });

  await t('se corta sin staleOk: fallo como siempre', async () => {
    mode = 'timeout';
    const r = await girox.getPlayerStats('grande1', from, to, 'refund-monthly', { retryable: false });
    assert.strictEqual(r.success, false);
  });

  await t('se corta + staleOk sin lectura previa: fallo (no inventa)', async () => {
    mode = 'timeout';
    const r = await girox.getPlayerStats('otro9', from, to, 'refund-monthly', { staleOk: true, retryable: false });
    assert.strictEqual(r.success, false);
  });

  await t('timeoutMs llega a la llamada; sin él, la espera de siempre', async () => {
    mode = 'ok'; calls.length = 0;
    await girox.getPlayerStats('grande1', from, to, 'refund-monthly', { fresh: true, timeoutMs: 45000 });
    assert.strictEqual(calls[0].timeout, 45000);
    calls.length = 0;
    await girox.getPlayerStats('grande1', from, to, 'refund-monthly', { fresh: true });
    assert.strictEqual(calls[0].timeout, Number(process.env.GIROX_TIMEOUT_MS || 20000));
  });

  const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  await t('server: la pantalla usa staleOk en los 3 períodos (helper `_st`)', async () => {
    assert.ok(/const _st = \(from, to, label\) => \([^\n]*girox\.getPlayerStats\(username, from, to, label, \{ staleOk: true \}\)\)/.test(srv), '_st con staleOk');
    for (const k of ['daily', 'weekly', 'monthly']) assert.ok(new RegExp(`_st\\(${k}From, ${k}To, 'refund-${k}'\\)`).test(srv), k);
  });
  await t('server: los 3 reclamos leen fresh con la espera larga y SIN staleOk', async () => {
    for (const k of ['daily', 'weekly', 'monthly']) {
      assert.ok(new RegExp(`'refund-${k}', \\{ fresh: true, retryable: false, timeoutMs: _REFUND_CLAIM_STATS_TIMEOUT_MS, maxQueueWaitMs: 5000 \\}\\)`).test(srv), k);
    }
    assert.ok(!/fresh: true[^}]*staleOk|staleOk[^}]*fresh: true/.test(srv), 'ningún reclamo mezcla fresh con staleOk');
    assert.ok(/t >= 5000 && t <= 40000 \? t : 35000/.test(srv), 'tope 40 s, default 35 s (lectura + crédito < 60 s de nginx)');
  });

  Module._load = _origLoad;
  console.log(`\n${ok} OK · ${bad} fallas`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
