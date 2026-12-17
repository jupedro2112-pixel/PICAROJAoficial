// #1181 (réplica #251 de AUTOREEMBOLSOS) Registro compartido de transferencias entre apps. Corre el código REAL de server.js (bloque del
// registro, auto-carga, carga a mano, "Confirmar" de Cargas pendientes y carga ADELANTADA) y el servicio REAL, con DOS apps simuladas
// sobre una misma base común de mentira. Sin red ni base. Uso: node scripts/test-shared-ledger.js
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const root = path.join(__dirname, '..');
const srv = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
let ok = 0, fail = 0;
const t = (n, c, extra) => { if (c) { ok++; console.log('✓ ' + n); } else { fail++; console.log('✗ ' + n + (extra !== undefined ? ' → ' + JSON.stringify(extra) : '')); } };
const cut = (a, b, inc) => { const i = srv.indexOf(a), j = srv.indexOf(b, i); if (i < 0 || j < 0) throw new Error('no encontré ' + a); return srv.slice(i, j) + (inc ? b : ''); };
const fnSrc = (head) => cut(head, '\n}\n', true);

// ── mini Mongo ──
const V = (x) => (x instanceof Date ? x.getTime() : x);
const get = (d, k) => k.split('.').reduce((o, p) => (o == null ? undefined : o[p]), d);
const hit = (d, q) => Object.keys(q || {}).every((k) => {
  if (k === '$or') return q.$or.some((s) => hit(d, s));
  const c = q[k], v = get(d, k);
  if (c === null || c === undefined) return v == null;
  if (c instanceof RegExp) return typeof v === 'string' && c.test(v);
  if (typeof c !== 'object' || c instanceof Date) return V(v) === V(c);
  return Object.keys(c).every((o) => { const x = c[o];
    if (o === '$in') return x.some((y) => (y === null ? v == null : V(y) === V(v)) || (Array.isArray(v) && v.includes(y)));
    if (o === '$nin') return !x.some((y) => (y === null ? v == null : V(y) === V(v)));
    if (o === '$ne') return x === null ? v != null : V(v) !== V(x);
    if (o === '$not') return !(x instanceof RegExp ? typeof v === 'string' && x.test(v) : hit({ z: v }, { z: x }));
    if (o === '$exists') return (v !== undefined) === x;
    if (v == null) return false;
    if (o === '$gte') return V(v) >= V(x); if (o === '$gt') return V(v) > V(x); if (o === '$lte') return V(v) <= V(x); if (o === '$lt') return V(v) < V(x);
    throw new Error('operador ' + o); });
});
const setp = (d, k, v) => { const p = k.split('.'); let o = d; while (p.length > 1) { const a = p.shift(); o = o[a] = o[a] || {}; } o[p[0]] = v; };
const apply = (d, u, ins) => { for (const k in (u.$set || {})) setp(d, k, u.$set[k]); for (const k in (u.$unset || {})) { const p = k.split('.'), l = p.pop(), o = p.length ? get(d, p.join('.')) : d; if (o) delete o[l]; } for (const k in (u.$inc || {})) d[k] = (d[k] || 0) + u.$inc[k]; if (ins) for (const k in (u.$setOnInsert || {})) setp(d, k, u.$setOnInsert[k]); };
const dupErr = () => Object.assign(new Error('E11000'), { code: 11000 });
const cursor = (get0) => { const s = { sort(o) { s.o = o; return s; }, limit(n) { s.n = n; return s; }, select() { return s; }, lean() { return s; }, toArray: () => Promise.resolve(s.run()),
  run() { let r = get0(); if (Array.isArray(r)) { if (s.o) { const [k, dir] = Object.entries(s.o)[0]; r = r.slice().sort((a, b) => dir * ((V(a[k]) || 0) - (V(b[k]) || 0))); } if (s.n) r = r.slice(0, s.n); return r.map((x) => structuredClone(x)); } return r ? structuredClone(r) : null; },
  then(a, b) { return Promise.resolve().then(() => s.run()).then(a, b); } }; return s; };
function coll(uniq, rows) {
  rows = rows || [];
  const upd = (q, u, o) => { const d = rows.find((r) => hit(r, q)); if (d) { apply(d, u); if (d.matchStatus) d.updatedAt = new Date(); return { d, modifiedCount: 1, matchedCount: 1 }; }
    if (o && o.upsert) { if (q[uniq] != null && rows.some((r) => r[uniq] === q[uniq])) throw dupErr(); const n = {}; for (const k in q) if (typeof q[k] !== 'object') n[k] = q[k]; apply(n, u, true); rows.push(n); return { d: n, modifiedCount: 0, matchedCount: 0 }; } return { d: null, modifiedCount: 0, matchedCount: 0 }; };
  const c = { rows, find: (q) => cursor(() => rows.filter((r) => hit(r, q))), findOne: (q) => cursor(() => rows.find((r) => hit(r, q)) || null),
    insertOne: async (d) => { if (uniq && d[uniq] != null && rows.some((r) => r[uniq] === d[uniq])) throw dupErr(); rows.push({ ...d }); return {}; }, create: async (d) => { await c.insertOne(d); return d; },
    updateOne: async (q, u, o) => upd(q, u, o), findOneAndUpdate: (q, u, o) => { const b = rows.find((r) => hit(r, q)), prev = b && structuredClone(b); const r = upd(q, u, o); const out = o && o.new === false ? prev : (r.d && structuredClone(r.d)); const p = Promise.resolve(out || null); p.lean = () => p; return p; },
    deleteOne: async (q) => { const i = rows.findIndex((r) => hit(r, q)); if (i >= 0) rows.splice(i, 1); return { deletedCount: i >= 0 ? 1 : 0 }; },
    deleteMany: async (q) => { let n = 0; for (let i = rows.length - 1; i >= 0; i--) if (hit(rows[i], q)) { rows.splice(i, 1); n++; } return { deletedCount: n }; },
    exists: async (q) => !!rows.find((r) => hit(r, q)), distinct: async (f, q) => [...new Set(rows.filter((r) => hit(r, q)).map((r) => get(r, f)))],
    updateMany: async (q, u) => { let n = 0; for (const d of rows) if (hit(d, q)) { apply(d, u); n++; } return { modifiedCount: n }; },
    countDocuments: async (q) => rows.filter((r) => hit(r, q)).length, bulkWrite: async (ops) => { for (const o of ops) upd(o.updateOne.filter, o.updateOne.update, { upsert: o.updateOne.upsert }); }, createIndex: async () => {} };
  return c;
}
const GOLDEN = [
  {"m": {"movementId": "8f1c2d3e-0001", "provider": "hgcash", "coelsaCode": "xj8g7v957g41ymxdnempyr", "fromName": "Peña, José  María", "fromCBU": "0000003100012345678901", "fromCUIT": "20-30111222-3"}, "keys": ["c:XJ8G7V957G41YMXDNEMPYR", "m:hgcash:8f1c2d3e-0001"], "name": "434df1c1e872b23cbb6a7c839c1308865f3fb2faa25d17b569e7c25dbe02df65", "people": ["434df1c1e872b23cbb6a7c839c1308865f3fb2faa25d17b569e7c25dbe02df65", "9fd66ab97a51196fca2cc948f35e3345c393a9f627185c5db97106259ce88a8b", "ab4f5ef89e11d880c26fbd597267d0ca0b81cf6e0a99256a9d110dd56e1d0ee0"]},
  {"m": {"movementId": "12345", "coelsaCode": null, "fromName": "ANA LU", "fromCBU": "123", "fromCUIT": ""}, "keys": ["m:hgcash:12345"], "name": null, "people": []},
  {"m": {"movementId": "fp:ABC123", "provider": "finpro", "coelsaCode": "LMNK8O9Z5E7Q1R2V9XY4WP", "fromName": "GOMEZ*JUAN CARLOS", "fromCBU": "0000013000099999999999", "fromCUIT": "27111222334"}, "keys": ["c:LMNK8O9Z5E7Q1R2V9XY4WP", "m:finpro:fp:ABC123"], "name": "65895fc699ee7fd4693a393831c8d49ef2db1905f6238d1ae1f4c1a5a9fdfd80", "people": ["65895fc699ee7fd4693a393831c8d49ef2db1905f6238d1ae1f4c1a5a9fdfd80", "598ef56efb10e9601d7ecb5e2ef696eb73be74260b64d52a461b38c40c57b66b", "02219551db62bce5d7acc91d3320987929f1c5d9382b131cf81a3158130fd306"]}
];
// GOLDEN: lo que da el código REAL del origen (AUTOREEMBOLSOS 18dc8af: transferKeys, _bankFromKey/_normName, _sharedPeople) para estos avisos.
const SERVICE_SHA = '8e8b36a09d02bb82e6012a9e0dff243c53bfe6810f76a34074437f0cea2446a0'; // sharedLedger.js: copia EXACTA del origen

// Todo lo que el código use y acá no esté definido es una función que contesta null (y cualquier propiedad suya, también).
const stub = () => new Proxy(function () { return Promise.resolve(null); }, { get: (f, k) => (k === 'then' || typeof k === 'symbol' ? undefined : stub()) });
let shared, sharedDown = false;
const freshShared = () => { const cs = {}; shared = { cs, collection: (n) => { if (sharedDown) throw new Error('mongodb+srv://u:CLAVE@x/y caída'); return cs[n] || (cs[n] = coll('_id')); } }; };
const CODE = [
  fnSrc('function _normName(s) {'), fnSrc('function _nameMatch(a, b) {'), cut('function _siteUrlEnv() {', '\n', true),
  cut('// ===== #251 REGISTRO COMPARTIDO =====', '// ===== fin #251'), cut('// ===== #1182 INTENTO SIN RESPUESTA =====', '// ===== fin #1182'),
  fnSrc('async function _advanceCredit('), fnSrc('async function _advanceFinish('), fnSrc('async function _advanceVerify('),
  fnSrc('async function hgcashHandleChargeFailure('), fnSrc('async function _hgcashManualCandidate('), fnSrc('async function hgcashConsumeOnManualDeposit('),
  fnSrc('async function _depositWithBonus('), fnSrc('async function _hgcashCreditToPlatform('), fnSrc('async function _agentDepositHandler('), fnSrc('async function _refundBelowMinMovement('), fnSrc('async function _advanceReject('), fnSrc('async function _advanceReconcile('), fnSrc('async function _advanceTick('), fnSrc('async function hgcashAutoCarga(')
].join('\n');
const ROUTES = cut("app.post('/api/admin/deposit', ", '\n});\n', true) + cut("app.post('/api/admin/deposit-reviews/:id/confirm'", '\n});\n', true) + cut("app.get('/api/admin/api-failures', ", '\n});\n', true) + cut("app.post('/api/admin/hgcash/movements/:movementId/refund'", '\n});\n', true);
const COELSA = 'XJ8G7V957G41YMXDNEMPYR', COELSA2 = 'XJ8G7V957G41YMXDNEMPYQ';
const mk = (id, o) => Object.assign({ movementId: id, provider: 'hgcash', direction: 'Inbound', matchStatus: 'claiming', status: 'done', amount: 5000, fromName: 'JUAN PEREZ', coelsaCode: COELSA, createdAt: new Date(Date.now() - 2 * 60000) }, o);
const rc = (o) => Object.assign({ id: 'c1', userId: 'u1', username: 'juan1', amount: 5000, originHolder: 'Juan Perez', coelsaId: null, operationNumber: null, isComprobante: true, reviewStatus: 'pending', bankMatchStatus: 'none', matchedMovementId: null, advance: null, createdAt: new Date() }, o);
const YES = { success: true, data: { transfer_id: 'T1' } };
const NO = { success: false, error: 'usuario inexistente', code: 'not_found', httpStatus: 404 }; // rechazo claro
const LOST = { success: false, error: 'timeout of 15000ms exceeded', code: 'ECONNABORTED', httpStatus: null }; // sin respuesta
function mkApp(name) {
  delete require.cache[require.resolve('../src/services/sharedLedger')];
  const ledger = require('../src/services/sharedLedger'); ledger._reset(async () => { if (sharedDown) throw new Error('mongodb+srv://u:CLAVE@x/y caída'); return shared; });
  const W = { name, cfg: { sharedledger: { enabled: true, mode: 'block' } }, env: { BANK_SHARED_APP: name }, notes: [], paid: [], refs: [], alerts: [], logs: [], reverts: 0, routes: {}, ledger, hg: { enabled: true, mode: 'auto', duplicateGuardMinutes: 0 }, plat: async () => YES, autoBonus: 0, cfgReads: 0,
    mov: coll('movementId'), comp: coll('id'), tx: coll('id'), charge: coll('chargeKey'), user: coll('id', [{ id: 'u1', username: 'juan1', role: 'user' }, { id: 'u2', username: 'otro2', role: 'user' }]) };
  const adapter = { id: 'girox', isConnected: () => true, depositToUser: async (u, a, d, ref) => { W.refs.push(ref); const r = await W.plat(W.refs.length, ref); if (r && r.success) W.paid.push([u, a, ref]); return { ...r }; }, getUserBalanceWithRetry: async () => ({ success: false }), claimPendingBonus: async () => ({ success: true }) };
  const log = (m) => { W.logs.push(String(m)); };
  const env = { process: { env: W.env }, console: { log, error: log, warn: log }, Date, Math, Number, String, Object, Array, Set, Map, Promise, JSON, Error, isNaN, parseInt, parseFloat, RegExp, URL, Boolean, encodeURIComponent, undefined, io: { to: () => ({ emit() {} }) }, notifyAdmins() {}, connectedUsers: new Map(), connectedAdmins: new Map(),
    sharedLedger: ledger, BankMovement: W.mov, Comprobante: W.comp, Transaction: W.tx, HgcashCharge: W.charge, User: W.user, Message: coll('id'), Command: coll('name'),
    _cfgStrict: async (k) => { W.cfgReads++; if (W.cfgDown) throw new Error('base'); return k in W.cfg ? W.cfg[k] : null; }, getConfig: async (k, d) => (k in W.cfg ? W.cfg[k] : d), setConfig: async (k, v) => { W.cfg[k] = v; return true; },
    _emitAdminOnlyChatNote: async (id, u, c) => { W.notes.push(c); }, logger: { info: log, warn: log, error: log }, bankAlert: { isEnabled: () => true, esc: (x) => x, send: async (m) => { W.alerts.push(m); } },
    _digits: (s) => String(s || '').replace(/\D/g, ''), _amountsEqual: (a, b) => Math.abs(Number(a) - Number(b)) < 0.01, _bankLabel: () => 'hgcash', _isFlagged: () => false, _hgAccountByKey: () => null, _autoBonusNoteText: () => 'bono', _amtStr: (a) => ' $' + a,
    getHgcashConfig: async () => W.hg, getFinproConfig: async () => ({ enabled: false }), HGCASH_MAX_CHARGE_ATTEMPTS: 3, MIN_DEPOSIT_ARS_DEFAULT: 5000, _hgChargeLockOrphan: async () => false, _hgActiveKey: null,
    girox: adapter, platforms: { DEFAULT_ID: 'girox', normalizeId: (x) => x || null, getAdapter: () => adapter, labelOf: (x) => x, resolveDefaultFor: async () => 'girox' },
    _depositRolloverXFor: async () => 3, _bonusMultiplierFor: async () => 5, _capGift: async (x) => x, _agentDepositDupGuard: async () => true,
    resolveAutoBonus: async () => { if (W.bonusThrows) throw new Error('base'); return { pct: 10, bonus: W.autoBonus, mult: 5, source: W.autoBonus ? 'lote' : null, label: 'lote', claimed: W.autoBonus > 0, rule: '', revert: async () => { W.reverts++; } }; },
    uuidv4: () => 'id' + crypto.randomBytes(5).toString('hex'), setInterval() {}, setTimeout() {}, _isPanelOwner: (r) => r.user.username === 'dueno', authMiddleware: 0, adminMiddleware: 0, depositorMiddleware: 0, _bankAccountForCbu: async () => null, _apiFailCache: new Map(),
    app: { get: (p, ...h) => { W.routes['GET ' + p] = h[h.length - 1]; }, post: (p, ...h) => { W.routes['POST ' + p] = h[h.length - 1]; } } };
  const scope = new Proxy(env, { has: (o, k) => k !== 'arguments' && typeof k === 'string', get: (o, k) => (k === Symbol.unscopables ? undefined : (k in o ? o[k] : (o[k] = stub()))) });
  W.F = new Function('S', 'with (S) { ' + CODE + '\n' + ROUTES + '\nreturn { _sharedApp, _sharedMode, _sharedClaim, _sharedSyncTick, _sharedReceiptCheck, _sharedNameHash, _sharedPeople, _sharedNotCharged, _advanceCredit, _advanceFinish, _advanceVerify, _advanceReconcile, _advanceTick, hgcashConsumeOnManualDeposit, _refundBelowMinMovement, hgcashAutoCarga, _sharedCashOutRejected, _hgcashCreditToPlatform, _expireMode: () => { _sharedModeCache.at = 0; } }; }')(scope); W.scope = env;
  W.call = async (route, body, o) => { const out = { code: 200 }; const res = { status(c) { out.code = c; return res; }, json(j) { out.j = j; return res; } }; await W.routes[route]({ body: body || {}, query: {}, params: (o && o.params) || {}, user: { role: (o && o.role) || 'admin', username: (o && o.as) || 'dueno', userId: 'a' } }, res); await tick(); return out; };
  // la auto-carga entra con el movimiento ya reservado ('claiming'), como la llama hgcashAutoCarga
  W.load = async (id, o, c) => { let m = W.m(id); if (!m) { m = mk(id, o); W.mov.rows.push(m); } let cc = W.comp.rows.find((x) => x.id === (c || 'c1')); if (!cc) { cc = rc({ id: c || 'c1' }); W.comp.rows.push(cc); } m.matchStatus = 'claiming'; m.matchedUserId = 'u1'; await W.F._hgcashCreditToPlatform({ movement: { ...m }, comprobante: { ...cc }, user: { ...W.user.rows[0] }, platformId: 'girox' }); await tick(); return W.m(id); };
  W.m = (id) => W.mov.rows.find((x) => x.movementId === id); W.c = (id) => W.comp.rows.find((x) => x.id === (id || 'c1'));
  W.adv = async (o) => { W.comp.rows.push(rc(Object.assign({ id: 'adv1' }, o))); const r = await W.F._advanceCredit(W.c('adv1'), { user: W.user.rows[0], platform: 'girox' }, { why: 'banco caído' }); await tick(); return r; };
  W.has = (re) => W.notes.filter((n) => re.test(n)).length;
  return W;
}
const tick = () => new Promise((r) => setTimeout(r, 8));
const pair = (mode) => { sharedDown = false; freshShared(); const a = mkApp('a.com'), b = mkApp('b.com'); for (const x of [a, b]) x.cfg.sharedledger = mode === 'off' ? null : { enabled: true, mode: mode || 'block' }; return [a, b]; };
const rowsT = () => (shared.cs.transfers ? shared.cs.transfers.rows : []);

(async () => {
  process.env.BANK_SHARED_URI = 'mongodb+srv://u:CLAVE@x/y';
  let a, b, r;

  // ── compatibilidad con el origen ──
  const svc = fs.readFileSync(path.join(root, 'src/services/sharedLedger.js'));
  t('el servicio es copia EXACTA del origen', crypto.createHash('sha256').update(svc).digest('hex') === SERVICE_SHA);
  [a, b] = pair();
  t('mismo aviso del banco ⇒ MISMAS claves, titular y personas que el origen', GOLDEN.every((g) => JSON.stringify(a.ledger.transferKeys(g.m)) === JSON.stringify(g.keys) && a.F._sharedNameHash(g.m.fromName) === g.name && JSON.stringify(a.F._sharedPeople(g.m)) === JSON.stringify(g.people)), GOLDEN.map((g) => [a.ledger.transferKeys(g.m), a.F._sharedNameHash(g.m.fromName)]));
  t('los avisos se guardan con el mismo id que el origen (hgcash: p.id · Finpro: fp:)', /movementId: String\(p\.id\),/.test(srv) && /movementId: 'fp:' \+ key, provider: 'finpro'/.test(srv));

  // ── nombre de la app ──
  const nm = (e) => { const x = mkApp('z'); delete x.env.BANK_SHARED_APP; Object.assign(x.env, e); return x.F._sharedApp(); };
  t('nombre: BANK_SHARED_APP > SITE_URL > PUBLIC_BASE_URL, sin www; sin nada ⇒ null (nunca un dominio fijo)', nm({ BANK_SHARED_APP: 'x', SITE_URL: 'https://b.com' }) === 'x' && nm({ SITE_URL: 'https://rapido.com', PUBLIC_BASE_URL: 'https://www.pica.com' }) === 'rapido.com' && nm({ PUBLIC_BASE_URL: 'https://www.pica.com/' }) === 'pica.com' && nm({}) === null);

  // ── carga automática en dos apps ──
  [a, b] = pair(); await Promise.all([a.load('m1'), b.load('m1')]);
  t('FRENAR: la misma transferencia en dos apps a la vez ⇒ se paga UNA', a.paid.length + b.paid.length === 1, [a.paid, b.paid]);
  [a, b] = pair(); b.autoBonus = 500; await a.load('m1'); await a.F._sharedSyncTick(); r = await b.load('otro-id');
  t('FRENAR: mismo COELSA con otro id ⇒ tampoco; queda "duplicada" con la app', b.paid.length === 0 && b.refs.length === 0 && r.matchStatus === 'duplicate' && r.sharedTakenBy === 'a.com' && b.c().bankMatchStatus === 'duplicate' && b.c().matchedMovementId === 'otro-id', r);
  t('FRENAR: deja nota con la app y el usuario, suelta el candado local y no gasta el bono ni cuenta un intento', b.has(/YA SE CARGÓ.*a\.com \(@juan1\)/) === 1 && b.charge.rows.length === 0 && b.reverts === 0 && !r.chargeAttempts);
  t('las cargas automáticas marcadas "ya cargada en…" no las revive la recuperación (solo mira "duplicado: coelsa")', !/^duplicado: coelsa/.test(r.chargeError) && /matchStatus: 'duplicate', chargeError: \/\^duplicado: coelsa\//.test(srv));
  [a, b] = pair('warn'); await a.load('m1'); await a.F._sharedSyncTick(); await b.load('m1');
  t('MODO AVISO: carga igual y avisa una vez', b.paid.length === 1 && b.has(/MODO AVISO/) === 1);
  await b.F._sharedSyncTick(); await b.F._sharedSyncTick();
  t('…y la carga doble se alerta UNA vez (chat + alerta del panel)', b.has(/POSIBLE CARGA DOBLE/) === 1 && b.alerts.length === 1 && b.m('m1').sharedSync === 'conflict');
  [a, b] = pair('off'); await a.load('m1'); await a.F._sharedSyncTick(); await a.call('POST /api/admin/deposit', { userId: 'u2', amount: 700 }); await a.adv({ coelsaId: COELSA, userId: 'u2' }); await a.F._sharedReceiptCheck({ imageHash: 'h', userId: 'u1' });
  t('APAGADO: carga sola, a mano, adelantada y comprobante no tocan la base común ni dejan marcas', a.paid.length === 3 && Object.keys(shared.cs).length === 0 && !('shSent' in a.c('adv1').advance) && !('sharedSync' in a.m('m1')), [a.paid, Object.keys(shared.cs), a.logs]);
  t('APAGADO: el modo se lee como mucho una vez cada 30 s', a.cfgReads === 1, a.cfgReads);
  [a, b] = pair(); await a.F._sharedMode(); a.cfgDown = true; a.F._expireMode(); t('si la base propia falla al leer el modo vale el último ("frenar" no baja)', (await a.F._sharedMode()) === 'block');

  // ── sin base común ──
  [a] = pair(); sharedDown = true; r = await a.load('m1');
  t('FRENAR + base caída: la automática va a revisión con nota, sin candado colgado', a.paid.length === 0 && r.matchStatus === 'needs_review' && a.c().bankMatchStatus === 'needs_review' && a.has(/no se pudo consultar/) === 1 && a.charge.rows.length === 0);
  t('la dirección de la base (con la clave) nunca sale en un log, una nota ni el estado', !/CLAVE/.test(JSON.stringify([a.logs, a.notes, a.ledger.status()])), a.logs);
  [a] = pair('warn'); sharedDown = true; await a.load('m1'); t('MODO AVISO + base caída: carga normal', a.paid.length === 1);

  // ── resultado de la plataforma ──
  [a, b] = pair(); a.plat = async () => NO; a.autoBonus = 0; await a.load('m1');
  t('rechazo claro ⇒ se suelta (y reintenta como siempre)', rowsT().length === 0 && a.m('m1').matchStatus === 'pending' && a.m('m1').chargeAttempts === 1);
  await b.load('m1'); t('…y la otra app puede cargarla', b.paid.length === 1);
  for (const [n, f] of [['sin respuesta (timeout)', async () => LOST], ['error 500 de la plataforma', async () => ({ success: false, error: 'HTTP 502', httpStatus: 502 })], ['límite de pedidos (puede venir después de un timeout)', async () => ({ success: false, error: 'saturada', code: 'rate_limited_local', httpStatus: null })], ['excepción en medio', async () => { throw new Error('corte'); }]]) {
    [a, b] = pair(); a.plat = f; await a.load('m1'); r = await b.load('m1');
    t(`${n} ⇒ queda tomada: la otra NO carga (a revisión, no "duplicada")`, b.paid.length === 0 && r.matchStatus === 'needs_review' && /^tomada \(sin terminar\) en a\.com/.test(r.chargeError), r);
  }
  a.plat = async () => YES; await a.load('m1'); t('…y la que la tenía la termina con la MISMA reference', a.paid.length === 1 && a.refs.length === 2 && a.refs[0] === a.refs[1]);
  [a, b] = pair(); a.bonusThrows = true; await a.load('m1'); t('excepción ANTES de la plataforma ⇒ se suelta', rowsT().length === 0 && a.refs.length === 0 && a.m('m1').matchStatus === 'pending');
  [a, b] = pair(); { const claim = a.ledger.claim; let n = 0; a.scope.sharedLedger = Object.assign({}, a.ledger, { claim: (...x) => { n++; return claim(...x); } }); a.plat = async (i) => (i < 3 ? { success: false, error: 'multiplier', code: 'invalid_rollover', httpStatus: 422 } : YES); await a.load('m1');
    t('varias llamadas a la plataforma en una sola carga (422 de rollover) ⇒ UN reclamo y la misma reference', a.paid.length === 1 && a.refs.length === 3 && new Set(a.refs).size === 1 && n === 1, [a.refs, n]); }
  t('qué es un rechazo claro', a.F._sharedNotCharged(NO) && a.F._sharedNotCharged({ success: false, code: 'invalid_amount' }) && ![LOST, { success: false }, null, YES, { success: false, httpStatus: 401 }, { success: false, httpStatus: 409 }, { success: false, httpStatus: 429 }, { success: false, httpStatus: 500 }].some((x) => a.F._sharedNotCharged(x)));

  // ── sincronización ──
  [a, b] = pair(); await a.load('m1'); await a.F._sharedSyncTick(); b.mov.rows.push(mk('m1', { matchStatus: 'pending' }), mk('m9', { coelsaCode: null, matchStatus: 'error', chargeError: 'timeout of 15000ms exceeded' }), mk('m8', { coelsaCode: null, matchStatus: 'pending' }));
  await a.ledger.markCharged('a.com', ['m:hgcash:m9'], {}); await b.ledger.claim('b.com', ['m:hgcash:m8'], {}); await a.ledger.markCharged('a.com', ['m:hgcash:m8'], {}); await b.F._sharedSyncTick();
  t('lo pendiente que ya cargó otra app sale de la bandeja', b.m('m1').matchStatus === 'duplicate' && /^ya cargada en a\.com/.test(b.m('m1').chargeError));
  t('una carga propia en duda NO se cierra sola (sin respuesta, o un reclamo nuestro que la otra pisó)', b.m('m9').matchStatus === 'error' && b.m('m9').sharedTakenBy === 'a.com' && b.m('m8').matchStatus === 'pending' && b.m('m8').sharedTakenBy === 'a.com');
  t('la base común no guarda nombres en claro', !/JUAN PEREZ/i.test(JSON.stringify(rowsT().concat(shared.cs.people.rows))));
  await a.F._sharedReceiptCheck({ imageHash: 'h1', userId: 'u1', username: 'juan1' }); await b.F._sharedReceiptCheck({ imageHash: 'h1', userId: 'u2', username: 'otro2' });
  await a.F._sharedReceiptCheck({ operationNumber: 'AAAAAAAAAAAAAAAAAAAAA1', userId: 'u1', username: 'juan1' }); await b.F._sharedReceiptCheck({ coelsaId: 'aaaaaaaaaaaaaaaaaaaaa1', userId: 'u2', username: 'otro2' });
  t('el mismo comprobante (imagen o COELSA, aunque uno lo lea como N° de operación) en otra app ⇒ aviso', b.has(/MISMO comprobante.*a\.com/) === 2, b.notes);
  a.mov.rows.push(mk('viejo', { matchStatus: 'auto_charged', coelsaCode: null, chargedAt: new Date(Date.now() - 5 * 86400000), createdAt: new Date(Date.now() - 1 * 86400000) })); await a.F._sharedSyncTick();
  t('la transferencia de una adelantada verificada días después también se anota', a.m('viejo').sharedSync === 'ok' && rowsT().some((x) => x._id === 'm:hgcash:viejo' && x.state === 'charged'));

  // ── carga a mano ──
  const D = 'POST /api/admin/deposit', pend = (o) => mk('m1', Object.assign({ matchStatus: 'needs_review', matchedUserId: 'u1' }, o));
  const charged = async () => { [a, b] = pair(); await a.load('m1'); await a.F._sharedSyncTick(); };
  await charged(); b.mov.rows.push(pend()); b.autoBonus = 500; r = await b.call(D, { userId: 'u1', amount: 5000 });
  t('a mano con una transferencia pendiente que ya cargó otra app ⇒ 409, se puede forzar, sin tocar el bono', r.code === 409 && r.j.code === 'SHARED_TAKEN' && r.j.canForce === true && b.refs.length === 0 && b.reverts === 0 && b.m('m1').matchStatus === 'duplicate' && b.m('m1').sharedTakenBy === 'a.com', r);
  r = await b.call(D, { userId: 'u1', amount: 5000, sharedForce: true }); t('…forzada ⇒ carga y NO consume la de la otra app; queda anotada como carga sin transferencia', b.paid.length === 1 && b.m('m1').matchStatus === 'duplicate', r);
  [a, b] = pair(); a.plat = async () => LOST; await a.load('m1'); b.mov.rows.push(pend(), mk('m2', { matchStatus: 'pending', matchedUserId: 'u1', coelsaCode: null, createdAt: new Date(Date.now() - 60 * 60000) }));
  r = await b.call(D, { userId: 'u1', amount: 5000 }); t('a mano, tomada SIN terminar en otra app ⇒ 409 y sigue en la bandeja con el motivo', r.code === 409 && b.m('m1').matchStatus === 'needs_review' && /^tomada \(sin terminar\)/.test(b.m('m1').chargeError));
  r = await b.call(D, { userId: 'u1', amount: 5000, sharedForce: true }); t('…forzada ⇒ no consume ésa: reclama y consume la OTRA igual que había', b.paid.length === 1 && b.m('m1').matchStatus === 'needs_review' && b.m('m2').matchStatus === 'manual_charged' && rowsT().some((x) => x._id === 'm:hgcash:m2' && x.app === 'b.com'), [r, b.m('m2')]);
  [a, b] = pair(); a.plat = async () => LOST; await a.load('m1'); b.mov.rows.push(pend()); r = await b.call(D, { userId: 'u1', amount: 5000, sharedForce: true }); t('…y si era la única, forzada ⇒ carga y ésa NO queda consumida', b.paid.length === 1 && b.m('m1').matchStatus === 'needs_review', b.m('m1'));
  await charged(); b.comp.rows.push(rc({ coelsaId: COELSA })); r = await b.call(D, { userId: 'u1', amount: 5000 });
  t('a mano sin transferencia: el COELSA del comprobante ya está en otra app ⇒ 409, se puede forzar', r.code === 409 && r.j.canForce === true && b.refs.length === 0 && /a\.com \(@juan1\)/.test(r.j.error), r);
  await charged(); b.comp.rows.push(rc()); r = await b.call(D, { userId: 'u1', amount: 5000 }); t('a mano sin COELSA: mismo titular y monto en 24 h ⇒ 409, se puede forzar', r.code === 409 && /mismo titular/.test(r.j.error) && r.j.canForce === true, r);
  [a] = pair(); sharedDown = true; a.mov.rows.push(pend()); r = await a.call(D, { userId: 'u1', amount: 5000 }); t('a mano con la base caída ⇒ carga con advertencia', a.paid.length === 1 && a.has(/SIN poder consultar/) === 1 && r.code === 200);
  [a, b] = pair(); a.plat = async () => NO; a.mov.rows.push(pend()); await a.call(D, { userId: 'u1', amount: 5000 }); t('a mano rechazada ⇒ se suelta', rowsT().length === 0 && a.m('m1').matchStatus === 'needs_review');
  [a, b] = pair(); a.plat = async () => LOST; a.mov.rows.push(pend()); r = await a.call(D, { userId: 'u1', amount: 5000 }); t('a mano sin respuesta clara ⇒ queda tomada', rowsT().length === 2 && r.code === 400);
  [a, b] = pair(); a.bonusThrows = true; a.mov.rows.push(pend()); r = await a.call(D, { userId: 'u1', amount: 5000 }); t('a mano, excepción antes de la plataforma ⇒ se suelta', r.code === 500 && rowsT().length === 0);
  [a, b] = pair(); a.comp.rows.push(rc()); await a.call(D, { userId: 'u1', amount: 5000 }); await b.load('m1'); t('a mano sin transferencia ⇒ la otra app avisa al cargar la de ese titular (no frena)', b.paid.length === 1 && b.has(/carga A MANO sin transferencia/) === 1, b.notes);
  [a, b] = pair(); await a.call(D, { userId: 'u1', amount: 5000, _testDeposit: true, _movementId: 'x', _reference: 'y' }); t('los campos internos no los puede mandar el agente', a.refs[0] !== 'y');

  // ── Confirmar de Cargas pendientes ──
  const C = 'POST /api/admin/deposit-reviews/:id/confirm', conf = (x, body) => x.call(C, body || {}, { params: { id: 'c1' } });
  await charged(); b.mov.rows.push(pend({ matchStatus: 'error' })); b.comp.rows.push(rc({ matchedMovementId: 'm1' }));
  r = await conf(b, { sharedForce: true, force: true }); t('Confirmar el comprobante de una transferencia que cargó otra app ⇒ nunca, ni forzando; vuelve a pendiente', r.code === 409 && r.j.code === 'SHARED_TAKEN' && r.j.canForce === false && b.refs.length === 0 && b.c().reviewStatus === 'pending', r);
  await charged(); b.comp.rows.push(rc({ coelsaId: COELSA })); r = await conf(b); t('Confirmar un comprobante sin transferencia cuyo COELSA está en otra app ⇒ 409 forzable', r.code === 409 && r.j.canForce === true && b.refs.length === 0, r);
  r = await conf(b, { sharedForce: true }); t('…forzado ⇒ carga', r.code === 200 && b.paid.length === 1, r);
  [a, b] = pair(); a.mov.rows.push(pend({ matchStatus: 'error' })); a.comp.rows.push(rc({ matchedMovementId: 'm1' })); r = await conf(a); t('Confirmar lo propio ⇒ misma reference que la automática, transferencia consumida y reclamada', r.code === 200 && a.refs[0] === 'vip-hg-' + COELSA && a.m('m1').matchStatus === 'manual_charged' && rowsT().every((x) => x.app === 'a.com') && rowsT().length === 2, [r, a.m('m1')]);
  [a, b] = pair(); a.mov.rows.push(pend({ matchStatus: 'duplicate' })); a.comp.rows.push(rc({ matchedMovementId: 'm1' })); r = await conf(a); t('Confirmada pero la transferencia no quedó consumible ⇒ igual figura CARGADA en el registro (no se puede "soltar")', r.code === 200 && rowsT().length === 2 && rowsT().every((x) => x.state === 'charged'));

  // ── carga ADELANTADA (banco caído) ──
  [a, b] = pair(); r = await a.adv({ coelsaId: COELSA }); t('adelantada ⇒ reclama por el COELSA del comprobante y queda anotada como cargada', r === true && a.paid.length === 1 && rowsT().length === 1 && rowsT()[0]._id === 'c:' + COELSA && rowsT()[0].state === 'charged' && a.c('adv1').advance.status === 'unverified', [r, rowsT(), a.logs]);
  r = await b.load('m1'); t('…la transferencia que entra después en la otra app NO se carga', b.paid.length === 0 && r.matchStatus === 'duplicate' && r.sharedTakenBy === 'a.com');
  a.mov.rows.push(mk('m1', { matchStatus: 'pending' })); r = await a.F._advanceVerify(structuredClone(a.c('adv1')), { by: 'banco', movement: { ...a.m('m1') } }); await a.F._sharedSyncTick();
  t('…y acá verifica la adelantada sin cargar de nuevo', r === true && a.paid.length === 1 && a.m('m1').matchStatus === 'auto_charged' && a.c('adv1').advance.status === 'verified' && a.m('m1').sharedSync === 'ok');
  await charged(); b.autoBonus = 500; r = await b.adv({ coelsaId: COELSA }); t('ya cargada en otra app ⇒ no se adelanta; el comprobante vuelve al camino normal, bono intacto', r === false && b.refs.length === 0 && b.reverts === 0 && b.c('adv1').autoCharged === false && b.c('adv1').advance.status === 'skipped' && b.c('adv1').reviewStatus === 'pending', b.c('adv1'));
  await charged(); r = await b.adv(); t('sin COELSA: mismo titular y monto en otra app (24 h) ⇒ no se adelanta', r === false && b.refs.length === 0 && b.has(/No se ADELANTÓ/) === 1);
  await charged(); b.cfg.sharedledger.mode = 'warn'; r = await b.adv({ coelsaId: COELSA }); t('MODO AVISO ⇒ adelanta igual y avisa', r === true && b.paid.length === 1 && b.has(/MODO AVISO/) === 1);
  [a, b] = pair(); await a.adv(); await b.load('m1'); t('adelantada sin COELSA ⇒ la otra app recibe el aviso de carga sin transferencia', a.paid.length === 1 && b.has(/carga A MANO sin transferencia/) === 1);
  [a, b] = pair(); sharedDown = true; r = await a.adv({ coelsaId: COELSA }); t('FRENAR + base caída ⇒ no se adelanta y queda para la próxima pasada, sin nota', r === null && a.refs.length === 0 && a.c('adv1').advance === null && a.c('adv1').autoCharged === false && a.notes.length === 0);
  [a, b] = pair(); a.plat = async () => LOST; await a.adv({ coelsaId: COELSA }); t('adelantada sin respuesta ⇒ queda tomada y marcada "pudo salir"', rowsT().length === 1 && a.c('adv1').advance.shSent === true && a.c('adv1').advance.status === 'claiming');
  sharedDown = true; a.plat = async () => YES; r = await a.F._advanceFinish(structuredClone(a.c('adv1')), a.user.rows[0], false); t('…el reintento NUNCA se frena (misma reference), ni con la base caída', r === true && a.refs.length === 2 && a.refs[0] === a.refs[1] && a.paid.length === 1);
  [a, b] = pair(); a.plat = async () => LOST; await a.adv({ coelsaId: COELSA }); a.plat = async () => NO; await a.F._advanceFinish(structuredClone(a.c('adv1')), a.user.rows[0], false); t('sin respuesta y después rechazo ⇒ el primer intento pudo entrar: sigue tomada y "pudo salir"', rowsT().length === 1 && a.c('adv1').advance.shSent === true);
  [a, b] = pair(); a.plat = async () => NO; await a.adv({ coelsaId: COELSA }); t('adelantada rechazada ⇒ se suelta y sigue "seguro no salió"', rowsT().length === 0 && a.c('adv1').advance.shSent === false);
  a.c('adv1').advance.bonusPlan = { bonus: 500, label: 'lote' }; sharedDown = true; await a.F._advanceFinish(structuredClone(a.c('adv1')), a.user.rows[0], false); t('…con un bono ya reservado y la base caída no se pierde el plan: se retoma', a.c('adv1').advance.status === 'claiming' && a.c('adv1').advance.bonusPlan.bonus === 500 && a.refs.length === 1);
  // la transferencia de una adelantada que acá se acreditó sin COELSA ya la cargó otra app
  [a, b] = pair(); await b.adv(); await a.load('m1'); await a.F._sharedSyncTick(); b.mov.rows.push(mk('m1', { matchStatus: 'pending' })); const n0 = b.paid.length;
  r = await b.F._advanceVerify(structuredClone(b.c('adv1')), { by: 'banco', movement: { ...b.m('m1') } });
  t('verificación: la transferencia ya se cargó en otra app ⇒ no se verifica, alerta de prioridad alta, no carga nada', r === false && b.paid.length === n0 && b.m('m1').matchStatus === 'duplicate' && b.m('m1').sharedTakenBy === 'a.com' && b.c('adv1').advance.status === 'unverified' && b.c('adv1').advance.movementId === null && b.has(/PRIORIDAD ALTA — POSIBLE CARGA DOBLE/) === 1, [r, b.notes]);
  [a, b] = pair(); await b.adv(); await a.load('m1'); await a.F._sharedSyncTick(); b.mov.rows.push(mk('m1', { matchStatus: 'pending' })); await b.F._sharedSyncTick();
  t('…igual si la cierra primero la sincronización', b.m('m1').matchStatus === 'duplicate' && b.has(/PRIORIDAD ALTA — POSIBLE CARGA DOBLE/) === 1, b.notes);
  [a, b] = pair(); await b.adv(); b.mov.rows.push(mk('m1', { matchStatus: 'pending' })); sharedDown = true; r = await b.F._advanceVerify(structuredClone(b.c('adv1')), { by: 'banco', movement: { ...b.m('m1') } }); t('verificación con la base común caída ⇒ verifica igual (no acredita nada nuevo)', r === true && b.m('m1').matchStatus === 'auto_charged');

  // ══ #1181b: correcciones de la auditoría ══
  const CBU = '0000003100012345678901', HOUR = 3600000;
  const bank = (x, f) => { const outs = []; Object.assign(x.scope, { hgcashPay: { isEnabled: () => true, createCashOut: async (o) => { outs.push(o); return f ? f(outs.length) : { ok: true, data: { id: 'H1' } }; } }, _hgAccounts: [], resolveHgcashAccountId: async () => 'acc', getPublicBaseUrl: () => 'x' }); return outs; };
  const small = (x, o) => { const m = mk('m1', Object.assign({ amount: 3000, matchStatus: 'needs_review', matchedUserId: 'u1', matchedUsername: 'juan1', fromCBU: CBU }, o)); x.mov.rows.push(m); return m; };
  const refund = async (x) => { const q = await x.F._refundBelowMinMovement({ ...x.m('m1') }, { by: 'auto', amount: 3000, minDep: 5000, toCBU: CBU }); await tick(); return q; };
  // A1
  for (const mode of ['block', 'warn']) {
    [a, b] = pair(mode); await a.load('m1', { amount: 3000 }); const outs = bank(b); small(b); r = await refund(b);
    t(`A1 (${mode}): menor al mínimo ya CARGADA en otra app ⇒ no se devuelve, a revisión con aviso`, r.ok === false && r.shared === true && outs.length === 0 && b.m('m1').matchStatus === 'needs_review' && /^ya cargada en a\.com/.test(b.m('m1').chargeError) && b.has(/NO se devolvió/) === 1 && b.has(/Se cargó igual/) === 0, [r, b.m('m1'), b.notes]);
  }
  for (const [mode, n] of [['block', 0], ['warn', 1]]) {
    [a, b] = pair(mode); await a.ledger.claim('a.com', ['c:' + COELSA], { username: 'juan1' }); let outs = bank(b); small(b); r = await refund(b);
    t(`A1 (${mode}): solo tomada en otra app ⇒ ${n ? 'sigue y avisa' : 'a revisión'}`, outs.length === n && b.m('m1').matchStatus === (n ? 'refunded' : 'needs_review') && b.has(n ? /MODO AVISO — se devolvió/ : /la tiene tomada/) === 1, [r, b.notes]);
    [b] = pair(mode); outs = bank(b); small(b); sharedDown = true; r = await refund(b);
    t(`A1 (${mode}): base común caída ⇒ ${n ? 'sigue' : 'a revisión con aviso'}`, outs.length === n && b.m('m1').matchStatus === (n ? 'refunded' : 'needs_review') && b.has(/no se pudo consultar/) === (n ? 0 : 1), [r, b.notes]);
  }
  [a, b] = pair(); bank(b); small(b); await refund(b); t('A1: devuelta ⇒ queda CARGADA por "devolución" sin esperar la sincronización', rowsT().length === 2 && rowsT().every((x) => x.state === 'charged' && x.via === 'devolución' && x.app === 'b.com'), rowsT());
  await a.load('m1', { amount: 3000 }); t('A1: …y otra app ya no la carga', a.paid.length === 0 && a.m('m1').matchStatus === 'duplicate');
  [b] = pair(); bank(b, () => ({ ok: false, error: 'HTTP 409 duplicate externalID', httpStatus: 409 })); small(b); r = await refund(b); t('A1: el banco contesta "duplicate" ⇒ también cargada', r.ok === true && rowsT().length === 2 && rowsT().every((x) => x.state === 'charged'));
  [b] = pair(); bank(b, () => ({ ok: false, error: 'HTTP 422 cbu inexistente', httpStatus: 422 })); small(b); r = await refund(b); t('A1: rechazo claro ⇒ se suelta y vuelve a la bandeja', r.ok === false && rowsT().length === 0 && b.m('m1').matchStatus === 'needs_review' && !b.m('m1').sharedDoubt);
  [a, b] = pair(); bank(b, (i) => (i === 1 ? { ok: false, error: 'timeout of 30000ms exceeded' } : { ok: false, error: 'HTTP 422', httpStatus: 422 })); small(b); await refund(b); const n1 = rowsT().length; await refund(b);
  t('A1: sin respuesta del banco ⇒ sigue tomada, aunque el reintento se rechace', n1 === 2 && rowsT().length === 2 && b.m('m1').sharedDoubt === true); await a.load('m1', { amount: 3000 }); t('A1: …y otra app no la carga', a.paid.length === 0);
  t('A1: qué es un rechazo claro del banco', [{ error: 'Falta accountId de la cuenta hgcash' }, { httpStatus: 400 }, { httpStatus: 403 }].every((x) => b.F._sharedCashOutRejected(x)) && ![{ error: 'timeout of 30000ms exceeded' }, { error: 'socket hang up' }, { httpStatus: 409 }, { httpStatus: 429 }, { httpStatus: 502 }, {}].some((x) => b.F._sharedCashOutRejected(x)));
  [b] = pair('off'); { const outs = bank(b); small(b); r = await refund(b); t('A1 APAGADO: devuelve igual que hoy y no toca la base común ni deja marcas', r.ok === true && outs.length === 1 && Object.keys(shared.cs).length === 0 && !('sharedDoubt' in b.m('m1'))); }
  for (const other of [true, false]) { // camino automático: hgcashAutoCarga
    [a, b] = pair(); if (other) await a.load('m1', { amount: 3000 }); else await a.ledger.claim('a.com', ['c:' + COELSA], { username: 'juan1' }); const outs = bank(b), sent = []; Object.assign(b.scope, { _hgMovementAutoOff: () => null, getMinDepositArs: async () => 5000, renderSystemCommand: async () => 'menor al mínimo', BELOW_MIN_DEFAULT: 'x', _sendUserSystemMessage: async (u, x) => { sent.push(x); } });
    const m = small(b, { matchStatus: 'pending' }); b.comp.rows.push(rc({ amount: 3000 })); await b.F.hgcashAutoCarga({ movement: { ...m }, comprobante: { ...b.c() }, mode: 'auto' }); await tick();
    t(`A1 automática: ${other ? 'cargada en otra app ⇒ ni devuelve, ni carga, ni le escribe al cliente' : 'tomada ⇒ avisa al cliente como siempre'}; el motivo no se pisa`, outs.length === 0 && b.paid.length === 0 && sent.length === (other ? 0 : 1) && b.m('m1').matchStatus === 'needs_review' && (other ? /^ya cargada en a/ : /^tomada \(sin terminar\) en a/).test(b.m('m1').chargeError), [b.m('m1'), sent, b.logs]);
  }
  // M1
  const REAL = [['está demorada', { success: false, error: 'La plataforma está demorada. Reintentá en un momento.', httpStatus: null }], ['no se pudo conectar', { success: false, error: 'No se pudo conectar con la plataforma. Reintentá en un momento.', httpStatus: null }], ['mantenimiento', { success: false, error: 'La plataforma está en mantenimiento. Reintentá en unos minutos.', httpStatus: 503 }], ['credenciales', { success: false, error: 'La plataforma rechazó nuestras credenciales. Avisale al soporte.', httpStatus: 401 }], ['un texto que nadie previó', { success: false, error: 'algo raro', httpStatus: null }]];
  t('M1: los textos de la prueba son los REALES de giroxService', REAL.slice(0, 4).every(([, x]) => fs.readFileSync(path.join(root, 'src/services/giroxService.js'), 'utf8').includes(x.error)));
  for (const [n, res] of REAL) {
    const out = []; for (const how of ['ciclo', 'reintento', 'a mano']) {
      [a, b] = pair(); a.plat = async () => res; await a.load('m1'); for (const x of rowsT()) x.at = new Date(Date.now() - HOUR); await b.call('POST /api/admin/shared-ledger/release', { movementId: 'm1' }); b.mov.rows.push(mk('m1', { matchStatus: 'pending' })); await b.call('POST /api/admin/shared-ledger/release', { movementId: 'm1' }); await b.load('m1');
      if (how === 'ciclo') await a.F._sharedSyncTick(); else if (how === 'reintento') await a.load('m1'); else await a.call('POST /api/admin/deposit', { userId: 'u1', amount: 5000, doubtForce: ['m1'] });
      out.push(b.paid.length === 1 && a.paid.length === 0 && a.m('m1').matchStatus !== 'duplicate' && a.m('m1').sharedDoubt === true && a.m('m1').sharedTakenBy === 'b.com');
    }
    t(`M1: "${n}" y después la cargó otra app ⇒ la de acá no se cierra como repetida (ciclo, reintento, a mano)`, out.every(Boolean), [out, a.m('m1')]);
  }
  [a] = pair(); a.plat = async () => LOST; await a.load('m1'); a.plat = async () => NO; await a.load('m1'); t('M1: sin respuesta y después rechazo claro ⇒ sigue tomada y en duda', rowsT().length === 2 && a.m('m1').sharedDoubt === true);
  // M2
  for (const [mode, n] of [['warn', 0], ['block', 1]]) for (const how of ['modal', 'confirmar']) {
    [a] = pair(mode); if (how === 'modal') a.scope.getHgcashConfig = async () => { throw new Error('base'); }; else { a.comp.rows.push(rc({ matchedMovementId: 'm1' })); a.mov.rows.push(mk('m1', { matchStatus: 'error', matchedUserId: 'u1' })); const f0 = a.mov.findOne; a.mov.findOne = (q) => { if (/_sharedManualGate/.test(new Error().stack)) throw new Error('base'); return f0(q); }; }
    r = how === 'modal' ? await a.call('POST /api/admin/deposit', { userId: 'u1', amount: 5000 }) : await a.call('POST /api/admin/deposit-reviews/:id/confirm', {}, { params: { id: 'c1' } });
    t(`M2 (${mode}, ${how}): un error al leer la transferencia no corta la carga a mano${n ? ' (avisa como con la base común caída)' : ''}`, r.code === 200 && a.paid.length === 1 && a.has(/SIN poder consultar/) === n, [r, a.notes, a.logs]);
  }
  // M3
  for (const [n, o] of [['sin COELSA', {}], ['con COELSA mal leído', { coelsaId: COELSA2 }]]) {
    [a, b] = pair(); await a.adv(o); r = await b.adv(); t(`M3 (frenar): otra app la adelantó ${n} ⇒ acá no se adelanta`, a.paid.length === 1 && r === false && b.paid.length === 0 && b.has(/No se ADELANTÓ/) === 1, b.notes);
    [a, b] = pair('warn'); await a.adv(o); r = await b.adv(); t(`M3 (aviso): otra app la adelantó ${n} ⇒ adelanta y avisa`, r === true && b.paid.length === 1 && b.has(/MODO AVISO — se ADELANTÓ/) === 1, b.notes);
    [a, b] = pair(); await a.adv(o); await b.load('m1'); t(`M3: adelantada ${n} ⇒ la otra app avisa al cargar la transferencia real`, b.has(/sin transferencia \(o ADELANTADA\)/) === 1, b.notes);
  }
  // M4
  const REL = 'POST /api/admin/shared-ledger/release', old = (x, h) => { x.c('adv1').advance.creditedAt = new Date(Date.now() - h * HOUR); x.c('adv1').createdAt = new Date(Date.now() - h * HOUR); }, rec = async (x) => { Object.assign(x.scope, { _advanceRepair: async () => {}, _knownSendersOf: async () => ({}), _advanceMovementFits: () => true }); await x.F._advanceReconcile({}); await tick(); };
  const verify = (x) => x.F._advanceVerify(structuredClone(x.c('adv1')), { by: 'banco', movement: { ...x.m('m1') } });
  for (const state of ['charged', 'claimed']) {
    [a, b] = pair(); await b.adv(); if (state === 'charged') await a.load('m1'); else await a.ledger.claim('a.com', ['c:' + COELSA], { username: 'juan1' }); b.mov.rows.push(mk('m1', { matchStatus: 'pending' })); await verify(b); const st = b.c('adv1').advance.sharedTaken;
    old(b, 100); await rec(b); r = await b.call('GET /api/admin/api-failures'); const it = (r.j.items || []).find((x) => x.id === 'adv1');
    t(`M4: transferencia ${state === 'charged' ? 'cargada' : 'tomada'} en otra app ⇒ marca con app y estado, en la lista, y NO se rechaza sola a las 96 h`, st && st.app === 'a.com' && st.state === state && st.movementId === 'm1' && b.c('adv1').advance.status === 'unverified' && !b.user.rows[0].fraudReview && it && it.pending === true && it.advShared.app === 'a.com' && it.advShared.state === state, [st, b.c('adv1').advance, r.j]);
  }
  for (const x of rowsT()) x.at = new Date(Date.now() - HOUR); r = await b.call(REL, { movementId: 'm1' }); t('M4: al Soltar, la transferencia vuelve a "pending" para la adelantada que la espera', b.m('m1').matchStatus === 'pending' && b.m('m1').chargeError === null && b.c('adv1').advance.sharedTaken.state === 'released', [r, b.m('m1')]);
  b.mov.rows[0].createdAt = new Date(Date.now() - 99 * HOUR); await rec(b); t('M4: …y se verifica sola en la pasada siguiente (aunque tenga más de 4 días), sin rechazarla', b.c('adv1').advance.status === 'verified' && b.c('adv1').advance.sharedTaken === null && b.m('m1').matchStatus === 'auto_charged' && !b.user.rows[0].fraudReview && b.paid.length === 1, b.c('adv1').advance);
  [a, b] = pair(); await b.adv(); await a.ledger.claim('a.com', ['c:' + COELSA], {}); b.mov.rows.push(mk('m1', { matchStatus: 'pending' })); await verify(b); rowsT().length = 0; r = await b.call(REL, { movementId: 'm1' }); t('M4: si la otra app ya la había soltado sola, Soltar también la destraba', r.j.free === true && b.m('m1').matchStatus === 'pending', r);
  [a, b] = pair(); await b.adv(); await a.load('m1'); b.mov.rows.push(mk('m1', { matchStatus: 'pending' })); await b.F._sharedSyncTick(); old(b, 100); await rec(b); t('M4: cerrada por la sincronización ⇒ misma marca, tampoco se rechaza sola', b.c('adv1').advance.sharedTaken.state === 'charged' && b.c('adv1').advance.status === 'unverified');
  [a, b] = pair(); await b.adv({ originHolder: null }); await a.load('m1'); b.mov.rows.push(mk('m1', { matchStatus: 'pending', createdAt: new Date(Date.now() - 99 * HOUR) })); await b.F._sharedSyncTick(); b.m('m1').matchStatus = 'duplicate'; b.m('m1').sharedTakenBy = 'a.com'; old(b, 100); await rec(b); await rec(b); t('M4: sin marca (titular no leído) pero con una transferencia de ese monto frenada por el registro ⇒ la decide una persona, con un aviso', b.c('adv1').advance.status === 'unverified' && b.c('adv1').advance.sharedTaken.app === 'a.com' && b.has(/NO se rechazó sola/) === 1 && !b.user.rows[0].fraudReview, b.notes);
  for (const mode of ['off', 'block']) { [a] = pair(mode); await a.adv(); old(a, 100); await rec(a); t(`M4 (${mode}): sin nada del registro, a los 4 días se rechaza como siempre`, a.c('adv1').advance.status === 'rejected' && a.user.rows[0].fraudReview.status === 'watch'); }
  // M5
  [a, b] = pair(); await a.load('m1'); t('M5: la automática queda CARGADA apenas la plataforma confirma (sin esperar el ciclo)', rowsT().length === 2 && rowsT().every((x) => x.state === 'charged'));
  [a, b] = pair(); a.mov.rows.push(mk('m1', { matchStatus: 'pending', matchedUserId: 'u1' })); await a.call('POST /api/admin/deposit', { userId: 'u1', amount: 5000 }); t('M5: la manual también', rowsT().length === 2 && rowsT().every((x) => x.state === 'charged' && x.via === 'a mano'));
  [a] = pair(); a.scope.sharedLedger = Object.assign({}, a.ledger, { markCharged: () => new Promise(() => {}) }); await a.load('m1'); t('M5: anotar no demora la carga (base común colgada)', a.paid.length === 1 && a.m('m1').matchStatus === 'auto_charged');
  a.scope.sharedLedger = Object.assign({}, a.ledger, { markCharged: () => { throw new Error('x'); } }); await a.load('m2', { coelsaCode: null }, 'c2'); t('M5: …ni la hace fallar', a.paid.length === 2 && a.m('m2').matchStatus === 'auto_charged');
  [a, b] = pair(); for (let i = 0; i < 450; i++) a.mov.rows.push(mk('v' + i, { coelsaCode: null, matchStatus: 'auto_charged', chargedAt: new Date(Date.now() - 2 * 24 * HOUR - i) })); a.mov.rows.push(mk('m1', { matchStatus: 'auto_charged', chargedAt: new Date() })); await a.F._sharedSyncTick(); t('M5: con 450 cargas atrasadas, la más nueva se anota en la primera pasada', a.m('m1').sharedSync === 'ok' && rowsT().some((x) => x._id === 'c:' + COELSA && x.state === 'charged'));
  [a, b] = pair('warn'); await a.ledger.claim('a.com', ['c:' + COELSA], { username: 'juan1' }); await b.load('m1'); await b.F._sharedSyncTick(); t('M5: pisar una que otra app tenía tomada se alerta UNA vez (la sincronización ya la vería propia)', b.has(/🚨 POSIBLE CARGA DOBLE/) === 1 && b.m('m1').sharedSync === 'conflict', b.notes);
  // M6
  const DEP = 'POST /api/admin/deposit', auto = async (n, want) => { const p = await b.load('m1'); t('M6: ' + n, b.paid.length === (want ? 1 : 0) && (want || p.matchStatus === 'duplicate'), [p, rowsT()]); };
  [a, b] = pair(); a.comp.rows.push(rc({ coelsaId: COELSA, amount: 4000 })); r = await a.call('POST /api/admin/deposit-reviews/:id/confirm', { amount: 5000 }, { params: { id: 'c1' } }); await auto('Confirmar un comprobante con COELSA antes del aviso del banco ⇒ la otra app ya no carga esa transferencia', false);
  [a, b] = pair(); a.comp.rows.push(rc({ coelsaId: COELSA })); await a.call(DEP, { userId: 'u1', amount: 5000 }); await auto('modal: un único comprobante reciente de ese monto con COELSA ⇒ tampoco', false);
  [a, b] = pair(); a.comp.rows.push(rc({ coelsaId: COELSA }), rc({ id: 'c9', coelsaId: COELSA2 })); await a.call(DEP, { userId: 'u1', amount: 5000 }); await auto('modal: dos comprobantes posibles ⇒ no se adivina (solo el aviso)', true); t('M6: …y la otra app recibe el aviso', b.has(/carga A MANO sin transferencia/) === 1);
  [a, b] = pair(); a.comp.rows.push(rc({ coelsaId: COELSA }), rc({ id: 'c9' })); await a.call(DEP, { userId: 'u1', amount: 5000 }); await auto('modal: otro comprobante del mismo monto sin COELSA ⇒ tampoco se adivina', true);
  [a, b] = pair(); a.comp.rows.push(rc({ coelsaId: COELSA, amount: 4000 })); await a.call(DEP, { userId: 'u1', amount: 5000 }); await auto('modal: el comprobante es de otro monto ⇒ no se anota', true);
  [a, b] = pair('warn'); await b.load('m1'); a.comp.rows.push(rc({ coelsaId: COELSA })); await a.call(DEP, { userId: 'u1', amount: 5000 }); t('M6 (aviso): a mano con un comprobante ya cargado en otra app ⇒ carga y alerta carga doble', a.paid.length === 1 && a.has(/POSIBLE CARGA DOBLE/) === 1, a.notes);
  // ══ #1181d: segunda auditoría ══
  const btn = (m) => m.matchStatus === 'needs_review' && /menor al m/i.test(String(m.chargeError || '')); // condición del panel para "↩ Devolver"
  t('B1: la condición del botón sigue siendo ésa en admin.js', fs.readFileSync(path.join(root, 'public/adminprivado2026/admin.js'), 'utf8').includes("m.matchStatus === 'needs_review' && /menor al m/i.test(String(m.chargeError || ''))"));
  [a, b] = pair(); b.scope.getMinDepositArs = async () => 5000; await a.ledger.claim('a.com', ['c:' + COELSA], { username: 'juan1' });
  { const outs = bank(b); small(b); await refund(b); const e1 = b.m('m1').chargeError, b1 = btn(b.m('m1'));
    for (const x of rowsT()) x.at = new Date(Date.now() - HOUR); await b.call(REL, { movementId: 'm1' }); const b2 = btn(b.m('m1')), e2 = b.m('m1').chargeError; await refund(b);
    t('B1: devolución frenada ⇒ el motivo termina en "menor al mínimo" (botón visible), también después de Soltar, y ahí se devuelve', /^tomada \(sin terminar\) en a\.com.* · menor al mínimo$/.test(e1) && b1 && b2 && outs.length === 1 && b.m('m1').matchStatus === 'refunded', [e1, e2, b.m('m1')]); }
  [b] = pair(); bank(b); small(b); sharedDown = true; await refund(b); t('B1: igual con la base común caída', btn(b.m('m1')));
  [a, b] = pair('warn'); await a.ledger.claim('a.com', ['c:' + COELSA], { username: 'juan1' }); bank(b); small(b); await refund(b); t('B2: una devolución que choca con otra app se alerta como "se DEVOLVIÓ" (chat y aviso externo)', b.has(/POSIBLE CARGA DOBLE.*se DEVOLVIÓ acá/) === 1 && b.has(/se cargó acá/) === 0 && b.alerts.length === 1 && /acá se DEVOLVIÓ/.test(b.alerts[0]), [b.notes, b.alerts]);
  [a, b] = pair(); await b.adv(); b.mov.rows.push(mk('m0', { matchStatus: 'pending', coelsaCode: null, createdAt: new Date(Date.now() - 5 * 60000) }), mk('m1', { matchStatus: 'pending' })); b.c('adv1').advance.sharedTaken = { app: 'a.com', state: 'released', movementId: 'm1' }; await rec(b);
  t('B3: soltada, con otra transferencia igual pendiente ⇒ toma la suya', b.c('adv1').advance.status === 'verified' && b.c('adv1').advance.movementId === 'm1' && b.m('m0').matchStatus === 'pending', b.c('adv1').advance);
  [b] = pair(); await b.adv(); b.mov.rows.push(mk('m0', { matchStatus: 'pending', coelsaCode: null }), mk('m1', { matchStatus: 'pending' })); await rec(b); t('B3: …sin esa marca, dos iguales no se adivinan (como siempre)', b.c('adv1').advance.status === 'unverified');
  for (const mode of ['block', 'off']) { // B4: nota al agente
    [a, b] = pair(mode); if (mode === 'block') await a.ledger.claim('a.com', ['c:' + COELSA], {}); bank(b, () => ({ ok: false, error: 'HTTP 422', httpStatus: 422 })); Object.assign(b.scope, { _hgMovementAutoOff: () => null, getMinDepositArs: async () => 5000 });
    const m = small(b, { matchStatus: 'pending' }); b.comp.rows.push(rc({ amount: 3000 })); await b.F.hgcashAutoCarga({ movement: { ...m }, comprobante: { ...b.c() }, mode: 'auto' }); await tick();
    t(`B4 (${mode}): ${mode === 'block' ? 'frenada por el registro ⇒ no se pide cargar la suma a mano' : 'la nota de siempre no cambia'}`, b.has(/PERO el monto es menor/) === 1 && b.has(/Pedile al cliente que envíe la diferencia/) === (mode === 'off' ? 1 : 0) && b.has(/No la cargues a mano/) === (mode === 'off' ? 0 : 1) && btn(b.m('m1')), [b.notes, b.m('m1')]);
  }
  // ══ #1182: devolución / carga SIN RESPUESTA (siempre: registro apagado salvo donde se dice) ══
  const RF = 'POST /api/admin/hgcash/movements/:movementId/refund', devolver = (x, body) => x.call(RF, body, { params: { movementId: 'm1' }, as: 'caja1', role: 'depositor' }), CF = 'POST /api/admin/deposit-reviews/:id/confirm', confirmar = (x, body) => x.call(CF, body || {}, { params: { id: 'c1' }, as: 'caja1' });
  const BANKLOST = { ok: false, error: 'timeout of 30000ms exceeded' }, BANKNO = { ok: false, error: 'HTTP 422', httpStatus: 422 }, carga = (x, body) => x.call(DEP, Object.assign({ userId: 'u1', amount: 3000 }, body), { as: 'caja1' });
  const one = (mode) => { const x = pair(mode || 'off')[0]; x.scope.getMinDepositArs = async () => 5000; x.scope._hgMovementAutoOff = () => null; return x; };
  // normal: no deja marca ni cambia nada
  a = one(); await a.load('m1'); t('1182: carga automática normal ⇒ sin marca', a.paid.length === 1 && !a.m('m1').opDoubt && a.m('m1').matchStatus === 'auto_charged');
  a = one(); bank(a); small(a); r = await devolver(a); t('1182: devolución normal ⇒ sin marca, sin preguntas', r.code === 200 && a.m('m1').matchStatus === 'refunded' && !a.m('m1').opDoubt && a.has(/CONFIRMÓ/) === 0, r);
  a = one(); small(a, { amount: 5000 }); r = await carga(a, { amount: 5000 }); t('1182: carga a mano normal ⇒ sin marca, sin preguntas', r.code === 200 && a.m('m1').matchStatus === 'manual_charged' && !a.m('m1').opDoubt && a.has(/CONFIRMÓ/) === 0, a.m('m1'));
  // la marca va ANTES de llamar
  a = one(); let seen = null; bank(a, () => { seen = structuredClone(a.m('m1').opDoubt); return { ok: true, data: {} }; }); small(a); await devolver(a); t('1182: la marca (tipo, fecha, quién) se escribe ANTES de llamar al banco', seen && seen.refund.by === 'caja1' && seen.refund.at instanceof Date);
  a = one(); a.plat = async () => { seen = structuredClone(a.m('m1').opDoubt); return YES; }; await a.load('m1'); t('1182: …y antes de llamar a la plataforma', seen.charge.by === 'automática');
  // devolución dudosa ⇒ cargar a mano pregunta
  for (const how of ['modal', 'Confirmar', 'Confirmar con otro monto']) {
    a = one(); bank(a, () => BANKLOST); small(a); a.comp.rows.push(rc({ amount: 3000, matchedMovementId: 'm1' })); await devolver(a); const go = (body) => (how === 'modal' ? carga(a, body) : confirmar(a, Object.assign(how === 'Confirmar' ? {} : { amount: 6000 }, body)));
    r = await go(); t(`1182 devolución sin respuesta + ${how} ⇒ 409 propio, no carga`, r.code === 409 && r.j.code === 'REFUND_UNCERTAIN' && r.j.canForce === true && /^Se intentó DEVOLVER \$3\.000 y el banco no contestó\. Mirá en el banco si salió antes de cargar\./.test(r.j.error) && a.refs.length === 0 && a.c().reviewStatus === 'pending', r);
    r = await go({ doubtForce: ['m1'] }); t(`1182 …confirmando (${how}) ⇒ carga, limpia la duda y queda quién confirmó`, r.code === 200 && a.paid.length === 1 && (how === 'Confirmar con otro monto' ? a.m('m1').opDoubt.charge.used && !a.m('m1').opDoubt.refund : !a.m('m1').opDoubt) && a.has(/caja1 CONFIRMÓ cargar/) === 1 && a.has(/ENTRÓ\. La devolución que había quedado sin respuesta la dio por NO salida caja1/) === 1, [r, a.notes, a.m('m1')]);
  }
  a = one(); small(a, { matchStatus: 'refunding', opDoubt: { refund: { at: new Date(), by: 'auto' } } }); r = await carga(a); t('1182: devolución a medias (proceso cortado) ⇒ la carga a mano también pregunta', r.code === 409 && r.j.code === 'REFUND_UNCERTAIN', r);
  a = one(); bank(a, () => BANKNO); small(a); await devolver(a); r = await carga(a); t('1182: devolución con rechazo CLARO ⇒ sin marca, se carga sin preguntar', r.code === 200 && a.paid.length === 1);
  a = one(); bank(a, (i) => (i === 1 ? BANKLOST : BANKNO)); small(a); await devolver(a); await devolver(a); t('1182: sin respuesta y después rechazo claro ⇒ la marca queda', !!a.m('m1').opDoubt.refund);
  { a = one(); const outs = bank(a, (i) => (i === 1 ? BANKLOST : { ok: false, error: 'HTTP 409 duplicate', httpStatus: 409 })); small(a); await devolver(a); r = await devolver(a); t('1182: reintentar la MISMA devolución no pregunta, usa el mismo externalID y limpia al confirmar', r.code === 200 && outs.length === 2 && outs[0].externalID === outs[1].externalID && a.m('m1').matchStatus === 'refunded' && !a.m('m1').opDoubt, [r, outs]); }
  // carga dudosa ⇒ devolver pregunta
  for (const how of ['automática', 'a mano']) {
    a = one(); const outs = bank(a); a.plat = async () => LOST; if (how === 'automática') { await a.load('m1', { amount: 3000, fromCBU: CBU, matchedUsername: 'juan1' }); a.m('m1').matchStatus = 'needs_review'; } else { small(a); await carga(a); }
    r = await devolver(a); t(`1182 carga ${how} sin respuesta + Devolver ⇒ 409 propio, no sale plata`, r.code === 409 && r.j.code === 'CHARGE_UNCERTAIN' && r.j.canForce === true && /^Se intentó CARGAR \$3\.000 y la plataforma no contestó\. Mirá el saldo del cliente antes de devolver\./.test(r.j.error) && outs.length === 0 && a.m('m1').matchStatus === 'needs_review', [r, a.m('m1')]);
    r = await devolver(a, { doubtForce: ['m1'] }); t(`1182 …confirmando ⇒ devuelve, limpia la marca y queda quién confirmó (${how})`, r.code === 200 && outs.length === 1 && a.m('m1').matchStatus === 'refunded' && !a.m('m1').opDoubt && a.has(/caja1 CONFIRMÓ devolver/) === 1 && a.has(/la dio por NO entrada caja1/) === 1, [r, a.notes]);
  }
  a = one(); a.plat = async () => NO; await a.load('m1'); t('1182: carga con rechazo claro ⇒ sin marca', !(a.m('m1').opDoubt || {}).charge);
  a = one(); a.plat = async () => LOST; await a.load('m1'); a.plat = async () => YES; await a.load('m1'); t('1182: reintentar la MISMA carga sigue como siempre (misma reference) y limpia la marca', a.paid.length === 1 && a.refs[0] === a.refs[1] && !a.m('m1').opDoubt);
  // automáticos: nunca cruzan
  a = one(); await a.load('m1', { opDoubt: { refund: { at: new Date(), by: 'auto' } } }); t('1182 automático: con una devolución sin respuesta NO se carga sola; a revisión con nota', a.refs.length === 0 && a.m('m1').matchStatus === 'needs_review' && a.c().bankMatchStatus === 'needs_review' && a.has(/NO se cargó sola/) === 1 && a.charge.rows.length === 0, a.m('m1'));
  { a = one(); const outs = bank(a); const m = small(a, { matchStatus: 'pending', opDoubt: { charge: { at: new Date(), by: 'automática' } } }); a.comp.rows.push(rc({ amount: 3000 })); await a.F.hgcashAutoCarga({ movement: { ...m }, comprobante: { ...a.c() }, mode: 'auto' }); await tick();
    t('1182 automático: con una carga sin respuesta NO se devuelve sola; a revisión con nota y con el botón', outs.length === 0 && a.refs.length === 0 && btn(a.m('m1')) && a.has(/NO se devolvió sola/) === 1 && a.has(/PERO el monto es menor/) === 0, [a.m('m1'), a.notes]); }
  a = one(); await a.adv(); a.mov.rows.push(mk('m1', { matchStatus: 'pending', opDoubt: { refund: { at: new Date(), by: 'auto' } } })); r = await verify(a); t('1182 automático: tampoco verifica sola una adelantada', r === false && a.m('m1').matchStatus === 'needs_review' && a.c('adv1').advance.status === 'unverified' && a.c('adv1').advance.movementId === null);
  // nota de la devolución automática sin respuesta
  a = one(); bank(a, () => BANKLOST); { const m = small(a, { matchStatus: 'pending' }); a.comp.rows.push(rc({ amount: 3000 })); await a.F.hgcashAutoCarga({ movement: { ...m }, comprobante: { ...a.c() }, mode: 'auto' }); await tick(); }
  t('1182: devolución automática sin respuesta ⇒ la nota manda a mirar el banco, no a cargar a mano', a.has(/PRIMERO mirá en el banco/) === 1 && a.has(/cargá la suma a mano/) === 0 && a.m('m1').opDoubt.refund.by === 'auto' && btn(a.m('m1')), a.notes);
  // sin poder leer / escribir la marca: la carga normal no se frena
  for (const how of ['automática', 'a mano']) {
    a = one(); const u0 = a.mov.updateOne, f0 = a.mov.findOne; a.mov.updateOne = async (q, u, o) => { if (Object.keys(q).some((k) => /opDoubt/.test(k))) throw new Error('base'); return u0(q, u, o); }; a.mov.findOne = (q) => { if (/_opDoubt/.test(new Error().stack)) throw new Error('base'); return f0(q); }; const g0 = a.mov.findOneAndUpdate; a.mov.findOneAndUpdate = (q, u, o) => { if (/opDoubt/.test(JSON.stringify(u))) throw new Error('base'); return g0(q, u, o); }; if (how === 'a mano') a.scope.getHgcashConfig = async () => { throw new Error('base'); };
    if (how === 'automática') await a.load('m1'); else { small(a); r = await carga(a); } t(`1182: sin poder leer ni escribir la marca, la carga ${how} sale igual`, a.paid.length === 1, a.logs);
  }
  // los dos motivos a la vez (registro prendido)
  a = one('block'); b = mkApp('b.com'); await b.ledger.claim('b.com', ['c:' + COELSA], { username: 'juan1' }); small(a, { opDoubt: { refund: { at: new Date(), by: 'auto' } } }); const c1 = await carga(a), c2 = await carga(a, { doubtForce: ['m1'] }), c3 = await carga(a, { sharedForce: true }), c4 = await carga(a, { doubtForce: ['m1'], sharedForce: true });
  t('1182: duda Y registro ⇒ se preguntan los dos, cada uno con su código', c1.j.code === 'REFUND_UNCERTAIN' && c2.j.code === 'SHARED_TAKEN' && c3.j.code === 'REFUND_UNCERTAIN' && c4.code === 200 && a.paid.length === 1, [c1, c2, c3, c4]);
  t('1182: …y como dijo que es OTRA transferencia, la marca de ésa queda', !!a.m('m1').opDoubt.refund && a.m('m1').matchStatus === 'needs_review');
  // ══ #1182b ══
  const mark = (o) => Object.assign({ at: new Date(Date.now() - HOUR), by: 'x', n: 'n0', open: false }, o), sl = (ms) => new Promise((z) => setTimeout(z, ms));
  // M1: los dos a la vez, con todos los desfasajes ⇒ nunca salen los dos
  for (const reg of ['off', 'block']) { const both = [], none = []; let bonoMal = 0;
    for (let d = 0; d < 60; d++) for (const first of ['carga', 'devolver']) { a = one(reg); a.autoBonus = 300; const outs = bank(a); small(a); const A1 = first === 'carga' ? carga(a) : devolver(a); for (let i = 0; i < d; i++) await null; const B1 = first === 'carga' ? devolver(a) : carga(a); await Promise.all([A1, B1]); await tick();
      if (a.paid.length + outs.length > 1) both.push(first + d); if (a.paid.length + outs.length === 0) none.push(first + d); if (a.paid.length === 0 && a.reverts !== (a.bonos || a.reverts)) bonoMal++; if (a.paid.length && outs.length) bonoMal++; }
    t(`1182b M1: carga a mano y Devolver a la vez (registro ${reg}, 120 desfasajes) ⇒ nunca salen las dos`, both.length === 0 && bonoMal === 0 && none.length < 30, { both, none }); }
  for (const [n, set] of [['modal', null], ['automática', 'auto']]) { // la devolución aparece mientras la carga espera el bono
    a = one('block'); a.autoBonus = 300; const ab = a.scope.resolveAutoBonus, outs = bank(a, () => BANKLOST); small(a, { matchStatus: 'needs_review' }); a.comp.rows.push(rc({ amount: 3000 }));
    a.scope.resolveAutoBonus = async (...z) => { const x = await ab(...z); a.m('m1').matchStatus = 'needs_review'; await devolver(a); return x; };
    if (set) { await a.load('m1'); t('1182b M1 automática: la devolución apareció en el medio ⇒ no llama, devuelve el bono, saca SU marca, suelta el candado y queda a revisión con nota', outs.length === 1 && a.refs.length === 0 && a.reverts === 1 && !a.m('m1').opDoubt.charge && !!a.m('m1').opDoubt.refund && a.charge.rows.length === 0 && a.m('m1').matchStatus === 'needs_review' && a.has(/NO se cargó sola/) === 1, [a.m('m1'), a.notes]); }
    else { r = await carga(a); t('1182b M1 modal: la devolución apareció en el medio ⇒ 409, no llama, devuelve el bono y saca SU marca', r.code === 409 && r.j.code === 'REFUND_UNCERTAIN' && outs.length === 1 && a.refs.length === 0 && a.reverts === 1 && !a.m('m1').opDoubt.charge && !!a.m('m1').opDoubt.refund, [r, a.m('m1')]); }
    t(`1182b M1 ${n}: el reclamo del registro queda mientras la devolución esté en duda (otra app no la carga)`, rowsT().length === 2, rowsT());
  }
  a = one(); { const outs = bank(a); small(a); a.plat = async () => { r = await devolver(a, { doubtForce: ['m1'] }); return YES; }; await carga(a); t('1182b M1: Devolver con la carga EN CURSO ⇒ se frena aunque venga confirmada', r.code === 409 && r.j.canForce === false && /Se está CARGANDO/.test(r.j.error) && outs.length === 0 && a.m('m1').matchStatus === 'manual_charged' && !a.m('m1').opDoubt, [r, a.m('m1')]); }
  a = one('block'); { const outs = bank(a); small(a); const g0 = a.mov.findOneAndUpdate; a.mov.findOneAndUpdate = (q, u, o) => { if (/opDoubt/.test(JSON.stringify(u))) throw new Error('base'); return g0(q, u, o); }; r = await devolver(a); t('1182b M1: sin poder anotar ni releer, la devolución SÍ se frena (y suelta el registro)', r.code !== 200 && outs.length === 0 && a.m('m1').matchStatus === 'needs_review' && rowsT().length === 0, [r, a.m('m1')]); }
  // M2
  // ══ #1182c ══
  a = one(); { const outs = bank(a, () => BANKLOST); small(a, { matchStatus: 'refunding' }); const g0 = a.mov.find; let n = 0; a.mov.find = (...q) => { const c = g0(...q); if (!n++) { const th = c.then; c.then = (A, B) => new Promise((x, y) => th.call(c, x, y)).then((v) => { const m = a.m('m1'); m.matchStatus = 'needs_review'; m.opDoubt = { refund: mark() }; return v; }).then(A, B); } return c; };
    r = await carga(a); t('1182c H1: la devolución queda sin respuesta JUSTO entre lecturas ⇒ la carga no sale', r.code === 409 && a.paid.length === 0 && outs.length === 0, [r, a.m('m1')]); }
  a = one(); bank(a); small(a, { matchStatus: 'claiming', updatedAt: new Date(), opDoubt: { charge: mark({ open: true, at: new Date(), by: 'automática', ref: 'vip-hg-X' }) } }); r = await carga(a); t('1182c H2: el modal mientras la automática carga la misma ⇒ se frena', r.code === 409 && a.paid.length === 0, r);
  a = one(); bank(a); small(a, { matchStatus: 'refunding' }); small(a, { movementId: 'm2', coelsaCode: null }); r = await a.F.hgcashConsumeOnManualDeposit('u1', 'juan1', 3000, { preferId: 'm1' }); t('1182c H3: si la que corresponde no está disponible no se consume OTRA igual', r === false && a.m('m2').matchStatus === 'needs_review', [r, a.m('m2')]);
  a = one(); bank(a); small(a, { matchStatus: 'refunding', updatedAt: new Date(), opDoubt: { refund: mark({ at: new Date() }), charge: mark({ used: 3000 }) } }); r = await carga(a); t('1182c H4: una devolución cortada ya resuelta con otra carga no vuelve a preguntar', r.code === 200 && a.paid.length === 1, r);
  for (const reg of ['off', 'block']) { a = one(reg); bank(a); small(a, { createdAt: new Date(Date.now() - 9 * HOUR) }); small(a, { movementId: 'm2', coelsaCode: null }); a.comp.rows.push(rc({ amount: 3000, matchedMovementId: 'm1' })); r = await confirmar(a); t(`1182b M2: Confirmar con dos transferencias iguales consume la del comprobante, no la más nueva (registro ${reg})`, r.code === 200 && a.m('m1').matchStatus === 'manual_charged' && a.m('m2').matchStatus === 'needs_review', [r, a.m('m1'), a.m('m2')]); }
  // M3
  a = one(); { const outs = bank(a); small(a); a.comp.rows.push(rc({ amount: 3000, matchedMovementId: 'm1' })); r = await confirmar(a, { amount: 6000 }); const c0 = a.m('m1').opDoubt && a.m('m1').opDoubt.charge; r = await devolver(a);
    t('1182b M3: confirmada por otro monto ⇒ Devolver pregunta y dice en qué carga se usó', c0 && c0.used && r.code === 409 && r.j.code === 'CHARGE_UNCERTAIN' && r.j.canForce && /ya se usó en una carga de \$6\.000 de juan1/.test(r.j.error) && outs.length === 0, r);
    const m = a.m('m1'); m.matchStatus = 'pending'; a.comp.rows.push(rc({ id: 'c2', amount: 3000 })); await a.F.hgcashAutoCarga({ movement: structuredClone(m), comprobante: { ...a.c('c2') }, mode: 'auto' }); await tick(); t('1182b M3: la automática tampoco la devuelve, con nota propia', outs.length === 0 && a.paid.length === 1 && /ya se usó en una carga de \$6\.000/.test(a.m('m1').chargeError) && a.has(/NO se devolvió sola\. Esa transferencia ya se usó/) === 1, [a.m('m1'), a.notes]);
    a.m('m1').matchStatus = 'needs_review'; r = await devolver(a, { doubtForce: ['m1'] }); t('1182b M3: confirmando, se devuelve', r.code === 200 && outs.length === 1, r); }
  // B2
  a = one(); bank(a, (i) => (i === 1 ? BANKLOST : { ok: false, error: 'HTTP 409 duplicate', httpStatus: 409 })); small(a); await devolver(a); await devolver(a); t('1182b B2: "duplicate" ⇒ la nota manda a verificar que haya salido', a.has(/El banco ya tenía este pedido.*verificá que haya salido/) === 1, a.notes);
  a = one(); bank(a); small(a); await devolver(a); t('1182b B2: devolución normal ⇒ nota de siempre, con el id', a.has(/ya tenía este pedido/) === 0 && a.has(/hgcash id: /) === 1, a.notes);
  // B3
  for (const f of [true, 'true', ['m2'], 'm2']) { a = one(); const outs = bank(a); small(a, { opDoubt: { refund: mark() } }); r = await carga(a, { doubtForce: f }); const r1 = r; a.m('m1').opDoubt = { charge: mark() }; r = await devolver(a, { doubtForce: f }); t(`1182b B3: doubtForce ${JSON.stringify(f)} no vale para m1 (cargar ni devolver)`, r1.code === 409 && r1.j.doubtId === 'm1' && r.code === 409 && r.j.doubtId === 'm1' && outs.length === 0 && a.refs.length === 0, [r1, r]); }
  // B1
  a = one(); small(a); a.plat = async () => LOST; await carga(a); a.plat = async () => YES; r = await carga(a); t('1182b B1 modal: ya se intentó cargar sin respuesta ⇒ pregunta antes de volver a cargar (usa otra reference)', r.code === 409 && r.j.code === 'CHARGE_UNCERTAIN' && r.j.canForce && r.j.doubtId === 'm1' && /Ya se intentó CARGAR \$3\.000 y la plataforma no contestó\. Mirá el saldo/.test(r.j.error) && a.refs.length === 1, r);
  r = await carga(a, { doubtForce: ['m1'] }); t('1182b B1: …confirmando, carga, limpia y queda quién confirmó', r.code === 200 && a.refs.length === 2 && !a.m('m1').opDoubt && a.has(/caja1 CONFIRMÓ cargar/) === 1, [r, a.notes]);
  a = one(); small(a, { amount: 5000 }); a.comp.rows.push(rc({ matchedMovementId: 'm1' })); a.plat = async () => LOST; await confirmar(a); a.plat = async () => YES; r = await confirmar(a); t('1182b B1 Confirmar: el reintento con la MISMA reference sigue sin preguntar', r.code === 200 && a.refs.length === 2 && a.refs[0] === a.refs[1] && a.has(/CONFIRMÓ cargar/) === 0 && !a.m('m1').opDoubt, [r, a.refs]);
  a = one(); small(a, { amount: 5000 }); a.comp.rows.push(rc({ matchedMovementId: 'm1' })); a.plat = async () => LOST; await carga(a, { amount: 5000 }); a.plat = async () => YES; r = await confirmar(a); t('1182b B1 Confirmar después del modal sin respuesta (otra reference) ⇒ pregunta', r.code === 409 && r.j.code === 'CHARGE_UNCERTAIN' && r.j.doubtId === 'm1' && a.refs.length === 1, r);
  await a.load('m1'); t('1182b B1 automática después del modal sin respuesta ⇒ no vuelve a cargar sola; a revisión', a.refs.length === 1 && a.m('m1').matchStatus === 'needs_review' && a.has(/Ya se intentó CARGAR a mano/) === 1, [a.refs, a.notes]);
  a = one(); small(a); a.plat = async () => LOST; await carga(a); a.plat = async () => NO; await carga(a, { doubtForce: ['m1'] }); t('1182b: confirmada y rechazo claro ⇒ la duda de antes queda', !!a.m('m1').opDoubt.charge, a.m('m1'));
  { // panel: código real de admin.js con respuestas simuladas
    const A = fs.readFileSync(path.join(root, 'public/adminprivado2026/admin.js'), 'utf8'), cutA = (h) => { const i = A.indexOf(h); return A.slice(i, A.indexOf('\n}\n', i) + 3); };
    const run = async (fn, args, replies) => { const sent = [], asked = []; const rep = () => { const x = replies.shift(); return { ok: x[0] === 200, status: x[0], json: async () => x[1] }; }; const f = async (u, o) => { sent.push(JSON.parse((o && o.body) || '{}')); return rep(); }; const el = { value: '3000' };
      const env2 = { fetch: f, authFetch: f, document: { getElementById: () => el, querySelectorAll: () => [], querySelector: () => null }, window: { confirm: (m) => { asked.push(m); return true; } }, confirm: (m) => { asked.push(m); return true; }, setButtonLoading() {}, showToast() {}, formatMoney: String, API_URL: '', currentToken: '', selectedUserId: 'u1', encodeURIComponent, JSON, Object, Number, parseFloat, Error, console, undefined };
      const sc = new Proxy(env2, { has: (o, k) => typeof k === 'string' && k !== 'a', get: (o, k) => (k === Symbol.unscopables ? undefined : k in o ? o[k] : stub()) }); await new Function('S', 'a', `with (S) { ${cutA(fn)}\nreturn ${fn.match(/function (\w+)/)[1]}(...a); }`)(sc, args); return { sent, asked }; };
    const DB = [409, { code: 'REFUND_UNCERTAIN', canForce: true, doubtId: 'm1', error: 'Se intentó DEVOLVER' }], SH = [409, { code: 'SHARED_TAKEN', canForce: true, error: 'otra app' }], OK = [200, { success: true }];
    let p = await run('async function handleDeposit(', [], [DB, SH, OK]); t('1182 panel (modal): pregunta los dos motivos por separado y manda las dos confirmaciones', p.asked.length === 2 && p.sent.length === 3 && !p.sent[1].sharedForce && String(p.sent[1].doubtForce) === 'm1' && String(p.sent[2].doubtForce) === 'm1' && p.sent[2].sharedForce === true && p.sent[2].allowRepeat === true, p);
    p = await run('async function drvConfirmFetch(', ['c1', { amount: 3000 }], [DB, SH, OK]); t('1182 panel (Confirmar): igual', p.asked.length === 2 && String(p.sent[2].doubtForce) === 'm1' && p.sent[2].sharedForce === true && p.sent[2].amount === 3000, p);
    p = await run('async function refundBelowMin(', ['m1', 3000], [[409, { code: 'CHARGE_UNCERTAIN', canForce: true, doubtId: 'm1', error: 'Se intentó CARGAR' }], OK]); t('1182 panel (Devolver): pregunta y manda la confirmación', p.asked.length === 2 && String(p.sent[1].doubtForce) === 'm1', p);
    const D2 = [409, { code: 'CHARGE_UNCERTAIN', canForce: true, doubtId: 'm2', error: 'Ya se intentó CARGAR' }];
    for (const [n, fn, args] of [['modal', 'async function handleDeposit(', []], ['Confirmar', 'async function drvConfirmFetch(', ['c1', { amount: 3000 }]]]) { p = await run(fn, args, [SH, DB, D2, OK]); t(`1182b B3 panel (${n}): la duda también se pregunta si aparece DESPUÉS de la del registro, y una por transferencia`, p.asked.length === 3 && p.sent.length === 4 && p.sent[1].sharedForce === true && !p.sent[1].doubtForce && String(p.sent[3].doubtForce) === 'm1,m2' && p.sent[3].sharedForce === true, p); }
    p = await run('async function drvConfirmFetch(', ['c1', {}], [[409, { code: 'CHARGE_UNCERTAIN', canForce: false, doubtId: 'm1', error: 'Se está CARGANDO' }]]); t('1182b panel: en curso ahora ⇒ no ofrece forzar', p.asked.length === 0 && p.sent.length === 1, p);
    p = await run('async function refundBelowMin(', ['m1', 3000], [OK]); t('1182 panel: sin duda, una sola pregunta como siempre', p.asked.length === 1 && p.sent.length === 1, p);
  }
  // bajas
  for (const status of ['verified', 'rejected']) { [a, b] = pair(); await b.adv(); b.c('adv1').advance.status = status; await a.load('m1'); b.mov.rows.push(mk('m1', { matchStatus: 'pending' })); await b.F._sharedSyncTick(); t(`baja: adelantada "${status}" a mano y la transferencia la cargó otra app ⇒ alerta`, b.has(/PRIORIDAD ALTA — POSIBLE CARGA DOBLE/) === 1); }
  [a] = pair(); a.mov.rows.push(mk('m1', { matchStatus: 'redirected', platformChosenAt: new Date() }), mk('m2', { coelsaCode: null, matchStatus: 'refunded', refundedAt: new Date() })); await a.F._sharedSyncTick(); t('baja: lo devuelto se anota; lo DERIVADO no (se carga en otra página del registro)', rowsT().length === 1 && rowsT()[0].state === 'charged' && !a.m('m1').sharedSync && a.m('m2').sharedSync === 'ok', rowsT());
  for (const down of [true, false]) {
    [a] = pair(); for (let i = 0; i < 5; i++) { a.comp.rows.push(rc({ id: 'k' + i, userId: 'x' + i, originHolder: 'PERSONA NUMERO ' + 'ABCDE'[i] })); } let n = 0; const claim = a.ledger.sameHolder; a.scope.sharedLedger = Object.assign({}, a.ledger, { sameHolder: (...x) => { n++; return claim(...x); } });
    Object.assign(a.scope, { _cronClaim: async () => true, _advanceRepair: async () => {}, getAdvanceConfig: async () => ({ enabled: true, maxOpenArs: 0 }), _bankInboundState: async () => ({ down: true, manual: true, why: 'x' }), _advWaitingQ: () => ({ advance: null }), _advanceEligible: async () => ({ ok: true, user: a.user.rows[0], platform: 'girox' }) }); a.comp.aggregate = async () => []; sharedDown = down; await a.F._advanceTick();
    t(down ? 'baja: la base común no contesta ⇒ la pasada de adelantos corta en el primero' : '…y con la base bien los adelanta a todos', down ? n === 1 && a.paid.length === 0 : a.paid.length === 5, [n, a.paid.length, a.logs]);
  }

  // ── panel ──
  [a, b] = pair('off'); const G = 'GET /api/admin/shared-ledger', S = 'POST /api/admin/shared-ledger';
  r = await a.call(G); t('GET apagado: contesta el estado sin tocar la base común', r.j.enabled === false && r.j.configured === true && r.j.app === 'a.com' && Object.keys(shared.cs).length === 0, r);
  const roles = []; for (const role of ['depositor', 'withdrawer', 'cajero', 'comunidad', 'publisher_admin', undefined]) for (const x of [G, S, S + '/remove-app', S + '/release']) roles.push((await a.call(x, { enabled: true, mode: 'warn' }, { role: role || 'user' })).code);
  t('rutas: solo el admin general (lista de permitidos)', roles.every((c) => c === 403), roles);
  r = await a.call(S, { enabled: true, mode: 'warn' }, { as: 'otroadmin' }); t('prender / frenar: solo el dueño del panel', r.code === 403 && !a.cfg.sharedledger && /\/\^\\\/api\\\/admin\\\/shared-ledger\$\/i/.test(cut('const OWNER_ONLY_MUTATIONS = [', '];')));
  a.cfg.sharedledgerpeople = { done: true }; r = await a.call(S, { enabled: true, mode: 'warn' }); t('al prender se vuelve a leer el historial', r.j.success && a.cfg.sharedledger.enabled === true && !a.cfg.sharedledgerpeople.done && (await a.F._sharedMode()) === 'warn');
  a.cfg.sharedledgerpeople = { done: true }; sharedDown = true; a.ledger._reset(async () => { throw new Error('mongodb+srv://u:CLAVE@x/y caída'); }); r = await a.call(S, { enabled: true, mode: 'block' }); t('sin conexión no deja poner "frenar" (y el error no muestra la dirección)', r.code === 400 && a.cfg.sharedledger.mode === 'warn' && !/CLAVE/.test(JSON.stringify(r)), r);
  [a, b] = pair(); a.plat = async () => LOST; await a.load('m1'); await b.load('m1'); r = await b.call(S + '/release', { movementId: 'm1' }); t('🔓 Soltar: un reclamo de menos de 30 min no se suelta', r.j.released === 0);
  for (const x of rowsT()) x.at = new Date(Date.now() - 3600000); r = await b.call(S + '/release', { movementId: 'm1' }); t('🔓 Soltar: pasado ese tiempo sí, y limpia el motivo', r.j.released === 2 && b.m('m1').chargeError === null);
  const idx = fs.readFileSync(path.join(root, 'public/adminprivado2026/index.html'), 'utf8'), adm = fs.readFileSync(path.join(root, 'public/adminprivado2026/admin.js'), 'utf8');
  t('panel: la tarjeta está en 🏛️ Bancos (junto a CBU por DNI), oculta de fábrica, y no en COMANDOS', idx.indexOf('id="sharedLedgerForm" style="display:none') > idx.indexOf('id="dniCbuForm"') && idx.split('id="sharedLedgerForm"').length === 2 && ['sharedLedgerEnabled', 'sharedLedgerMode', 'sharedLedgerSaveBtn', 'sharedLedgerState', 'sharedLedgerEvents'].every((i) => idx.includes(`id="${i}"`)) && /loadSharedLedger\(\)/.test(adm.slice(adm.indexOf('async function loadBanksConfigSection() {'), adm.indexOf('async function loadBanksConfigSection() {') + 900)));
  t('panel: forzar manda sharedForce Y allowRepeat (el primer intento ya contó para los 90 s)', /return await handleDeposit\(true, true, doubtForce\)/.test(adm) && /sharedForce: sharedForce === true \|\| undefined/.test(adm) && /Object\.assign\(\{\}, body, \{ sharedForce: true \}\)/.test(adm));

  // ── todo camino que acredita una transferencia pasa por el registro ──
  const callers = srv.split('\n').map((l) => l.match(/await _depositWithBonus\(/) ? l : null).filter(Boolean).length;
  t('hay 3 llamadas a _depositWithBonus y las 3 funciones reclaman antes (un camino nuevo tiene que sumarse)', callers === 3 && [['async function _hgcashCreditToPlatform(', '_sharedClaim('], ['async function _agentDepositHandler(', '_sharedManualGate('], ['async function _advanceFinish(', '_sharedAdvanceClaim(']].every(([f, g]) => { const s = fnSrc(f); return s.indexOf(g) > 0 && s.indexOf(g) < s.indexOf('await _depositWithBonus('); }), callers);
  { // 👥 lista de quiénes repiten comprobante (solo lectura)
    const [x, y] = pair('block'), hoy = (u, i, c) => ({ imageHash: i, userId: u, username: u, amount: c }), rep = async (z) => { const q = await z.call('GET /api/admin/shared-ledger/repeats'); return q.j || q.body || q.json; };
    let l = await rep(x); t('lista de repetidos: vacía si no hay', l && l.total === 0, l);
    await x.F._sharedReceiptCheck(hoy('ana', 'r1', 1000)); await x.F._sharedReceiptCheck(hoy('leo', 'r3', 50)); await y.F._sharedReceiptCheck(hoy('anab', 'r1', 1000)); await x.F._sharedReceiptCheck(hoy('ana', 'r2', 500)); await y.F._sharedReceiptCheck(hoy('anab', 'r2', 500)); await y.F._sharedReceiptCheck(hoy('otro', 'r9', 9));
    await new Promise((r) => setTimeout(r, 20)); l = await rep(y); const g = l.people[0];
    t('lista de repetidos: una persona, 2 cuentas, 2 veces, $1.500; quien no repitió no aparece', l.total === 1 && g.accounts.length === 2 && g.times === 2 && g.amount === 1500 && g.cases.every((c) => c.first.username === 'ana' && c.then.username === 'anab'), l);
    const [m, n] = pair('block'), cz8 = 'JMQKYZ9QGRLPG61VNV50P3', cc = (u) => ({ ...hoy(u, 'q' + u, 1000), coelsaCode: cz8, coelsaId: cz8 }), w20 = () => new Promise((r) => setTimeout(r, 20));
    await m.ledger.receipt('c.com', ['c:' + cz8], { username: 'ana' }); await Promise.all([m.F._sharedReceiptCheck(cc('anam')), m.F._sharedReceiptCheck(cc('anam'))]); await n.F._sharedReceiptCheck(cc('anan')); await w20(); l = await rep(m);
    t('lista de repetidos: el mismo comprobante en 3 apps y leído dos veces cuenta UNO, $1.000, 2 casos', l.total === 1 && l.people[0].accounts.length === 3 && l.people[0].times === 1 && l.people[0].amount === 1000 && l.people[0].cases.length === 2 && l.people[0].cases.every((c) => c.sent), l);
    for (const [via, total] of [['manual', 1], ['devolución', 0]]) { const [k, q] = pair('block'); await k.ledger.markCharged('a.com', ['c:' + cz8], { username: 'ana', via }); await q.F._sharedReceiptCheck(cc('otro')); await w20(); l = await rep(q);
      t(`lista de repetidos: allá solo está la transferencia (${via}) ⇒ ${total ? 'no dice que lo mandaron dos veces' : 'no aparece'}`, l.total === total && (!total || l.people[0].cases[0].sent === false), l); }
    const [off] = pair('off'); t('lista de repetidos: apagado ⇒ 404', (await off.call('GET /api/admin/shared-ledger/repeats')).code === 404);
  }
  for (const [st, re] of [['charged', /YA SE CARGÓ en a\.com \(@ana\)/], ['claimed', /está tomada \(sin terminar\) en a\.com/]]) { // el comprobante llegó a la otra app ANTES de prender el registro: allá no quedó anotado, la transferencia sí
    const [x, y] = pair('block'), cz9 = 'D4RO172VPXOW8MKD2KJ3QE'; if (st === 'charged') await x.ledger.markCharged('a.com', ['c:' + cz9], { username: 'ana' }); else await x.ledger.claim('a.com', ['c:' + cz9], { username: 'ana' });
    await y.F._sharedReceiptCheck({ imageHash: 'zz', coelsaId: cz9, userId: 'u2', username: 'otro2', amount: 7700 }); t(`comprobante de una transferencia que otra app tiene (${st}) ⇒ avisa al llegar`, y.notes.filter((n) => re.test(n)).length === 1 && y.notes.length === 1, y.notes); }
  console.log(`\n${ok} ok, ${fail} fallaron`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
