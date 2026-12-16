#!/usr/bin/env node
/**
 * test-vip-partial.js — #1178 VIP-PARCIAL (réplica #277 de BUFFALOGIROX): un grupo de publicista que se corta en el batch de stats
 * ya no tira los datos de los demás jugadores de la tanda (el progreso VIP quedaba congelado días).
 *
 * Corre sin node_modules: se simulan axios, uuid y el logger. Uso: node scripts/test-vip-partial.js
 */
'use strict';
const assert = require('assert');
const Module = require('module');

process.env.GIROX_API_URL = 'https://partner.example.test';
process.env.GIROX_API_KEY = 'master-key-test';

// axios simulado: la key 'pub-lenta' siempre se corta (timeout); el resto contesta.
const calls = [];
function fakeAxios(cfg) {
  calls.push(cfg);
  const key = cfg.headers && cfg.headers['X-Api-Key'];
  if (key === 'pub-lenta') {
    const e = new Error('timeout of ' + cfg.timeout + 'ms exceeded'); e.code = 'ECONNABORTED';
    return Promise.reject(e);
  }
  const names = (cfg.data && cfg.data.usernames) || [];
  return Promise.resolve({ status: 200, data: { players: names.map((u, i) => ({
    id: 1000 + i, username: u, totals: { wagered: 500, netwin: -100, payout: 400, bets_count: 3 },
    categories: { casino: { wagered: 500, netwin: -100, payout: 400, bets_count: 3 } }
  })), not_found: [] } });
}
const silent = { info() {}, warn() {}, error() {}, debug() {} };
const _origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'axios') return fakeAxios;
  if (request === 'uuid') return { v4: () => 'uuid-test' };
  if (/utils\/logger$/.test(request)) return silent;
  if (/giroxSimulator$/.test(request)) return { active: () => false, handle: async () => ({ ok: false }) }; // PICAROJA: el simulador #616 carga mongoose
  return _origLoad.apply(this, arguments);
};

const girox = require('../src/services/giroxService');
const vip = require('../src/services/vipLevelService');

let ok = 0, bad = 0;
async function t(name, fn) {
  try { await fn(); ok++; console.log('✓ ' + name); }
  catch (e) { bad++; console.log('✗ ' + name + ' — ' + e.message); }
}

(async () => {
  // Jugadores: a1/a2 de la master, p1/p2 del publicista "lento" y q1 de otro publicista que anda.
  const owner = { p1: 'pub-lenta', p2: 'pub-lenta', q1: 'pub-ok' };
  girox.setKeyResolver(async (u) => owner[u] || null);
  const from = new Date('2026-12-01T03:00:00Z'), to = new Date('2026-12-15T03:00:00Z');

  await t('sin `partial`: un grupo cortado tira la tanda entera (contrato de siempre para reembolsos / sorteos / referidos)', async () => {
    calls.length = 0;
    const r = await girox.getPlayersStatsBatch(['a1', 'p1', 'q1'], from, to, 'test', { retryable: false });
    assert.strictEqual(r.success, false);
    assert.ok(!r.players);
  });

  await t('con `partial`: devuelve los que contestaron y marca los cortados', async () => {
    calls.length = 0;
    const r = await girox.getPlayersStatsBatch(['a1', 'p1', 'a2', 'p2', 'q1'], from, to, 'test', { retryable: false, partial: true, timeoutMs: 35000 });
    assert.strictEqual(r.success, true);
    assert.strictEqual(r.partial, true);
    assert.deepStrictEqual(Object.keys(r.players).sort(), ['a1', 'a2', 'q1']);
    assert.deepStrictEqual(r.failed.sort(), ['p1', 'p2']);
    assert.ok(calls.every((c) => c.timeout === 35000), 'la espera pedida llega a la llamada');
  });

  await t('con `partial` y TODOS cortados: fallo común', async () => {
    const r = await girox.getPlayersStatsBatch(['p1', 'p2'], from, to, 'test', { retryable: false, partial: true });
    assert.strictEqual(r.success, false);
    assert.deepStrictEqual(r.failed.sort(), ['p1', 'p2']);
  });

  await t('sin `timeoutMs`: la espera de siempre', async () => {
    calls.length = 0;
    await girox.getPlayersStatsBatch(['a1'], from, to, 'test', { retryable: false });
    assert.strictEqual(calls[0].timeout, Number(process.env.GIROX_TIMEOUT_MS || 20000));
  });

  // ---- motor VIP con modelos en memoria
  const users = [
    { id: 'u-a1', username: 'a1', vipLevel: 0, createdAt: new Date('2026-08-01'), role: 'user', lastLogin: new Date() },
    { id: 'u-p1', username: 'p1', vipLevel: 0, createdAt: new Date('2026-08-01'), role: 'user', lastLogin: new Date() },
    { id: 'u-q1', username: 'q1', vipLevel: 0, createdAt: new Date('2026-08-01'), role: 'user', lastLogin: new Date() }
  ];
  const buckets = new Map();
  const lean = (v) => ({ lean: async () => v, select() { return this; } });
  const models = {
    Config: { findOne: () => lean(null) },
    User: {
      find: () => ({ select: () => ({ lean: async () => users }) }),
      updateOne: async () => ({}),
    },
    VipWagerMonth: {
      updateOne: async (q, u) => { buckets.set(q.userId + '|' + q.monthKey, u.$set.wagered); return {}; },
      find: () => ({ select: () => ({ lean: async () => [] }) }),
      aggregate: async () => {
        const tot = new Map();
        for (const [k, w] of buckets) { const id = k.split('|')[0]; tot.set(id, (tot.get(id) || 0) + w); }
        return [...tot].map(([_id, total]) => ({ _id, total }));
      }
    },
    Transaction: { create: async () => ({}) }
  };
  const vipLevels = { getVipLevel: () => ({ levelIndex: 0 }), getLevel: () => null };
  const girox2 = Object.assign(Object.create(girox), {
    getPlayersStatsBatch: (u, f, to2, label, opts) => girox.getPlayersStatsBatch(u, f, to2, label, Object.assign({}, opts, { retryable: false }))
  });

  await t('motor VIP: el publicista cortado NO congela a los demás (se guardan a1 y q1)', async () => {
    const r = await vip.runSync({ mode: 'tick', girox: girox2, vipLevels, logger: silent, models });
    assert.ok(buckets.has('u-a1|' + vip.monthKeyAR(new Date())), 'a1 guardado');
    assert.ok(buckets.has('u-q1|' + vip.monthKeyAR(new Date())), 'q1 guardado');
    assert.ok(!buckets.has('u-p1|' + vip.monthKeyAR(new Date())), 'p1 queda para el próximo tick');
    assert.strictEqual(r.errors, 1, 'la tanda parcial cuenta como error en el resumen');
  });

  await t('motor VIP: la lectura del VIP va SIN reintentos y con espera de 35 s (el próximo tick es el reintento)', async () => {
    const o = require('fs').readFileSync(require('path').join(__dirname, '../src/services/vipLevelService.js'), 'utf8');
    assert.ok(/return \{ partial: true, retryable: false, timeoutMs: Number\.isFinite\(t\) && t >= 5000 \? t : 35000 \};/.test(o));
    assert.strictEqual((o.match(/getPlayersStatsBatch\(.*_statsOpts\(\)\);/g) || []).length, 2, 'mes corriente y meses pasados');
  });

  await t('motor VIP (sweep): el cortado conserva su valor y su mes pasado NO queda cerrado; los demás sí', async () => {
    buckets.clear();
    const prevKey = '2026-11';
    buckets.set('u-p1|' + prevKey, 7777); // valor viejo de p1 (sin cerrar)
    const closed = new Map();
    const VWM = models.VipWagerMonth;
    const m2 = Object.assign({}, models, { VipWagerMonth: Object.assign({}, VWM, {
      updateOne: async (q, u) => { buckets.set(q.userId + '|' + q.monthKey, u.$set.wagered); closed.set(q.userId + '|' + q.monthKey, u.$set.closed); return {}; }
    }) });
    const old = process.env.VIP_WAGER_EPOCH; process.env.VIP_WAGER_EPOCH = prevKey;
    try {
      await vip.runSync({ mode: 'sweep', girox: girox2, vipLevels, logger: silent, models: m2 });
    } finally { if (old === undefined) delete process.env.VIP_WAGER_EPOCH; else process.env.VIP_WAGER_EPOCH = old; }
    if (vip.monthKeyAR(new Date()) !== prevKey) {
      assert.strictEqual(buckets.get('u-p1|' + prevKey), 7777, 'p1 conserva lo que tenía');
      assert.ok(!closed.has('u-p1|' + prevKey), 'p1 no queda cerrado');
      assert.strictEqual(closed.get('u-a1|' + prevKey), true, 'a1 cerrado');
      assert.strictEqual(closed.get('u-q1|' + prevKey), true, 'q1 cerrado');
    }
  });

  Module._load = _origLoad;
  console.log(`\n${ok} OK · ${bad} fallas`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
