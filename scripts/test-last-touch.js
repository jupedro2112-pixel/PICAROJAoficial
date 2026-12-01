// #1169 Último acceso por campaña (pedido del publicista): `attribution.last_touch_*` en los webhooks salientes.
// En frío: sin base ni red.   node scripts/test-last-touch.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const root = path.join(__dirname, '..');
const sent = [];
const users = {};
const User = {
  updateOne: async (q, upd) => {
    const u = users[q.id]; if (!u || (q.role && u.role !== q.role)) return { modifiedCount: 0 };
    const lt = q.$or[1].lastTouchAt.$lt;
    if (u.lastTouchAt && !(u.lastTouchAt < lt)) return { modifiedCount: 0 };
    Object.assign(u, upd.$set); return { modifiedCount: 1 };
  },
  findOne: (q) => ({ select: () => ({ lean: async () => (users[q.id] ? Object.assign({}, users[q.id]) : null) }) })
};
const campaigns = { CAMPA: 'Pub Uno', CAMPB: 'Juan Pérez', CAMPC: 'Pub Tres', CAMPD: 'Pub Cuatro' };
const Campaign = { findOne: (q) => ({ select: () => ({ lean: async () => (campaigns[q.code] ? { code: q.code, publisher: campaigns[q.code] } : null) }) }) };
const _slugifyPublisher = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
// `User.updateOne` REAL en chico: evalúa el filtro tal cual lo arma el server (no una copia de la condición).
const _match = (doc, f) => Object.keys(f).every((k) => {
  if (k === '$or') return f.$or.some((x) => _match(doc, x));
  const v = f[k];
  if (v && typeof v === 'object' && !(v instanceof Date) && '$lt' in v) return doc[k] != null && doc[k] < v.$lt;
  return (doc[k] == null ? null : doc[k]) === v;
});
User.updateOne = async (q, upd) => { const u = users[q.id]; if (!u || !_match(u, q)) return { modifiedCount: 0 }; Object.assign(u, upd.$set); return { modifiedCount: 1 }; };
const origLoad = Module._load;
Module._load = function (req, parent, ...rest) {
  if (req === 'axios') return { post: async (url, body) => { sent.push(JSON.parse(body)); return { status: 200, data: 'ok' }; } };
  if (/models\/OutboundWebhookQueue$/.test(req)) return { create: async () => {}, find: () => ({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) }), countDocuments: async () => 0 };
  if (/models\/User$/.test(req)) return User;
  if (/utils\/logger$/.test(req)) return { warn() {}, info() {}, error() {} };
  return origLoad.call(this, req, parent, ...rest);
};
const outboundWebhook = require(path.join(root, 'src/services/outboundWebhookService'));
let dests = [];
outboundWebhook.configure({ getDestinations: async () => dests, resolveScope: async () => ({ publisher: 'Pub', campaignCode: 'CAMPA' }), publicBaseUrl: () => 'https://sitio.test' });

// Las funciones tal cual están en server.js
const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const a = src.indexOf('const _TOUCH_MAX_AGE_MS');
const b = src.indexOf('// Límite por IP propio', a);
assert.ok(a > 0 && b > a, 'no encontré el bloque del último acceso en server.js');
const T0 = new Function('User', 'Campaign', '_slugifyPublisher', src.slice(a, b) + '\nreturn { _touchClean, _signupTouch, _noteLastTouch, _touchResolve };')(User, Campaign, _slugifyPublisher);
const T = Object.assign({}, T0, { _touchClean: (...x) => { const t = T0._touchClean(...x); return t && { url: t.url, code: t.code }; } });
const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
const dest = (fields) => ({ id: 'd1', name: 'D', url: 'https://receptor.test/h', secret: 's', enabled: true, scope: 'all', events: { registro: true, primera_carga: true, carga: true }, fields: fields || {} });

(async () => {
  let n = 0; const ok = (name) => { n++; console.log('  ✅ ' + name); };

  // ── qué cuenta como acceso por campaña
  assert.deepStrictEqual(T._touchClean('https://s.test/CAMPB?utm_source=meta', 'campb'), { url: 'https://s.test/CAMPB?utm_source=meta', code: 'CAMPB' }); ok('enlace /CODIGO: se acepta y el código va en mayúsculas');
  assert.deepStrictEqual(T._touchClean('https://s.test/campb', 'CAMPB'), { url: 'https://s.test/campb', code: 'CAMPB' }); ok('enlace /codigo sin parámetros: se acepta');
  assert.deepStrictEqual(T._touchClean('https://s.test/?p=campb', ''), { url: 'https://s.test/?p=campb', code: 'CAMPB' }); ok('enlace ?p=CODIGO: el código sale de la URL');
  assert.deepStrictEqual(T._touchClean('https://s.test/?fbclid=abc', ''), { url: 'https://s.test/?fbclid=abc', code: null }); ok('sin código pero con parámetro de anuncio: se acepta, código null');
  assert.strictEqual(T._touchClean('https://s.test/', ''), null); ok('URL genérica sin código ni parámetros: NO es un acceso por campaña');
  assert.strictEqual(T._touchClean('https://s.test/?source=pwa', 'CAMPB'), null); ok('abrir la app (código recordado por la cookie, URL sin nada): NO es un acceso por campaña');
  assert.strictEqual(T._touchClean('https://s.test/', 'CAMPB'), null); ok('recargar la home con el código recordado: NO es un acceso por campaña');
  assert.deepStrictEqual(T._touchClean('https://s.test/CAMPA?fbclid=1', 'CAMPB'), { url: 'https://s.test/CAMPA?fbclid=1', code: null }); ok('URL de otra campaña con un código que no figura en ella: no se le pega ese código');
  assert.deepStrictEqual(T._touchClean('https://s.test/?p=CAMPA', 'CAMPB'), { url: 'https://s.test/?p=CAMPA', code: 'CAMPA' }); ok('si la URL dice otro código, manda el de la URL');
  assert.strictEqual(T._touchClean('https://s.test/', 'INGRESO'), null); assert.strictEqual(T._touchClean('https://s.test/ingreso', 'INGRESO', true), null); ok('la campaña orgánica INGRESO no cuenta');
  assert.strictEqual(T._touchClean('https://s.test/?utm_source=', ''), null); ok('parámetro de anuncio vacío no cuenta');
  assert.strictEqual(T._touchClean('javascript:alert(1)//?p=AAA', 'AAA'), null); ok('solo http/https');
  assert.strictEqual(T._touchClean('no es una url', 'AAA'), null); ok('texto que no es URL: se descarta');
  assert.strictEqual(T._touchClean('https://s.test/?p=AAA&x=' + 'y'.repeat(2100), 'AAA'), null); ok('URL de más de 2000 caracteres: se descarta');
  assert.strictEqual(T._touchClean({ $gt: '' }, { $gt: '' }), null); assert.strictEqual(T._touchClean(['https://s.test/?fbclid=1'], 'AAA'), null); ok('valores que no son texto: se descartan');
  assert.deepStrictEqual(T._touchClean('https://s.test/X?fbclid=1', '<script>'), { url: 'https://s.test/X?fbclid=1', code: null }); ok('código inválido se ignora (no se guarda basura)');
  assert.deepStrictEqual(T._touchClean('https://s.test/l/CAMPB', 'CAMPB'), { url: 'https://s.test/l/CAMPB', code: 'CAMPB' }); assert.deepStrictEqual(T._touchClean('https://s.test/landing/campb?x=1', 'CAMPB'), { url: 'https://s.test/landing/campb?x=1', code: 'CAMPB' }); ok('enlaces /l/CODIGO y /landing/CODIGO: se aceptan');
  // landing externa (la página puede traer el código fijo adentro, sin mostrarlo en la URL)
  assert.deepStrictEqual(T._touchClean('https://landing.test/', 'CAMPB', true), { url: 'https://landing.test/', code: 'CAMPB' }); ok('landing externa con el código fijo: vale aunque la URL no lo muestre');
  assert.strictEqual(T._touchClean('https://landing.test/', '', true), null); ok('landing externa sin código ni parámetros: nada');

  // ── alta desde la landing
  const s1 = T._signupTouch('https://landing.test/?fbclid=1', 'CAMPA');
  assert.strictEqual(s1.lastTouchUrl, 'https://landing.test/?fbclid=1'); assert.strictEqual(s1.lastTouchCode, 'CAMPA'); assert.ok(s1.lastTouchAt instanceof Date); ok('alta por la landing: su acceso queda como último acceso');
  assert.deepStrictEqual(T._signupTouch('https://s.test/', 'INGRESO'), {}); ok('alta orgánica: no se inventa un acceso');
  assert.deepStrictEqual(T._signupTouch(null, null), {}); ok('alta sin URL: nada');

  // ── guardar el acceso
  users.u1 = { id: 'u1', role: 'user', username: 'jug', createdAt: new Date('2026-01-01'), acquisitionCampaign: 'CAMPA', landingUrl: 'https://s.test/CAMPA', lastTouchUrl: null, lastTouchAt: null, lastTouchCode: null };
  users.adm = { id: 'adm', role: 'admin', lastTouchAt: null };
  let r = await T._noteLastTouch('u1', 'https://s.test/CAMPB?utm_source=tt', 'CAMPB', 5000);
  assert.ok(r.ok && r.updated); assert.strictEqual(users.u1.lastTouchCode, 'CAMPB');
  assert.ok(Math.abs((Date.now() - 5000) - users.u1.lastTouchAt.getTime()) < 1500); ok('vuelve por la campaña B: se guarda con la fecha REAL del acceso (hace 5 s)');
  assert.strictEqual(users.u1.acquisitionCampaign, 'CAMPA'); assert.strictEqual(users.u1.landingUrl, 'https://s.test/CAMPA'); ok('la campaña y el origen de alta NO cambian');
  const before = users.u1.lastTouchAt;
  r = await T._noteLastTouch('u1', 'https://s.test/CAMPC', 'CAMPC', 3600 * 1000);
  assert.ok(r.ok && !r.updated); assert.strictEqual(users.u1.lastTouchCode, 'CAMPB'); assert.strictEqual(users.u1.lastTouchAt, before); ok('un aviso atrasado de un acceso MÁS VIEJO no pisa al más nuevo');
  r = await T._noteLastTouch('u1', 'https://s.test/', '', 0); assert.ok(!r.ok); assert.strictEqual(users.u1.lastTouchCode, 'CAMPB'); ok('una visita genérica no borra el último acceso');
  r = await T._noteLastTouch('u1', 'https://s.test/CAMPD', 'CAMPD', 61 * 24 * 3600 * 1000); assert.ok(!r.ok); ok('acceso de hace más de 60 días: se descarta');
  r = await T._noteLastTouch('u1', 'https://s.test/CAMPD', 'CAMPD', -999999); assert.ok(r.ok && r.updated); assert.ok(users.u1.lastTouchAt.getTime() <= Date.now()); ok('antigüedad negativa (reloj roto): nunca queda en el futuro');
  r = await T._noteLastTouch('adm', 'https://s.test/CAMPB', 'CAMPB', 0); assert.ok(!r.updated); assert.strictEqual(users.adm.lastTouchAt, null); ok('una cuenta de staff no se toca');
  r = await T._noteLastTouch('', 'https://s.test/CAMPB', 'CAMPB', 0); assert.ok(!r.ok); ok('sin usuario: nada');
  const keep = { url: users.u1.lastTouchUrl, at: users.u1.lastTouchAt, code: users.u1.lastTouchCode };
  r = await T._noteLastTouch('u1', 'https://s.test/?source=pwa', 'CAMPB', 0, false); assert.ok(!r.ok);
  assert.strictEqual(users.u1.lastTouchUrl, keep.url); assert.strictEqual(users.u1.lastTouchAt, keep.at); ok('reabrir la app NO mueve la fecha ni pisa la URL del último acceso');
  r = await T._noteLastTouch('u1', 'https://s.test/TRUCHA', 'TRUCHA', 0, false); assert.ok(!r.ok); assert.strictEqual(users.u1.lastTouchCode, keep.code); ok('código que no es de una campaña existente, sin anuncio en la URL: no se guarda');
  r = await T._noteLastTouch('u1', 'https://landing.test/', 'TRUCHA', 0, true); assert.ok(!r.ok); assert.strictEqual(users.u1.lastTouchCode, keep.code); ok('landing con un código inventado: no se guarda');
  await new Promise((x) => setTimeout(x, 5));
  r = await T._noteLastTouch('u1', 'https://s.test/juan-perez', 'CAMPB', 0, false); assert.ok(r.ok && r.updated); assert.strictEqual(users.u1.lastTouchCode, 'CAMPB'); assert.strictEqual(users.u1.lastTouchUrl, 'https://s.test/juan-perez'); ok('enlace por NOMBRE del publicista (/juan-perez): cuenta como enlace de su campaña');
  r = await T._noteLastTouch('u1', 'https://s.test/otro-nombre', 'CAMPB', 0, false); assert.ok(!r.ok); ok('una ruta que no es ni el código ni el nombre del publicista: no cuenta');
  r = await T._noteLastTouch('u1', 'https://s.test/juan-perez', 'CAMPA', 0, false); assert.ok(!r.ok); ok('el nombre de un publicista no sirve para anotar la campaña de otro');
  assert.strictEqual(await T._touchResolve('https://s.test/?p=TRUCHA', '', false), null); ok('?p= con un código que no existe y sin anuncio: nada');
  assert.deepStrictEqual(await T._touchResolve('https://s.test/?p=TRUCHA&fbclid=1', '', false), { url: 'https://s.test/?p=TRUCHA&fbclid=1', code: null }); ok('?p= inexistente pero con clic de anuncio: URL sola, código null');
  await new Promise((x) => setTimeout(x, 5));
  r = await T._noteLastTouch('u1', 'https://s.test/TRUCHA?fbclid=9', 'TRUCHA', 0, false); assert.ok(r.ok && r.updated); assert.strictEqual(users.u1.lastTouchCode, null); assert.strictEqual(users.u1.lastTouchUrl, 'https://s.test/TRUCHA?fbclid=9'); ok('código inexistente pero con clic de anuncio: queda la URL, código null');

  // ── lo que recibe el publicista
  users.u1.lastTouchUrl = 'https://s.test/CAMPB?utm_source=tt'; users.u1.lastTouchCode = 'CAMPB'; users.u1.lastTouchAt = new Date('2026-12-01T10:00:00Z');
  dests = [dest({ atribucion: true })]; sent.length = 0;
  outboundWebhook.notify('carga', Object.assign({}, users.u1), { amount: 5000, firstDeposit: false, transactionId: 'tx1' }); await wait();
  assert.strictEqual(sent.length, 1);
  const at = sent[0].attribution;
  assert.strictEqual(at.last_touch_url, 'https://s.test/CAMPB?utm_source=tt'); assert.strictEqual(at.last_touch_at, '2026-12-01T10:00:00.000Z'); assert.strictEqual(at.last_touch_campaign_code, 'CAMPB'); ok('la carga informa last_touch_url / last_touch_at / last_touch_campaign_code');
  assert.strictEqual(sent[0].user.campaign, 'CAMPA'); assert.strictEqual(sent[0].user.source, 'https://s.test/CAMPA'); assert.strictEqual(at.landing_url, 'https://s.test/CAMPA'); ok('campaign / source / landing_url siguen siendo los del alta');
  assert.strictEqual(sent[0].event, 'carga'); assert.strictEqual(sent[0].first_deposit, false); assert.strictEqual(sent[0].transaction_id, 'tx1'); assert.strictEqual(sent[0].user.id, 'u1'); ok('mismo jugador, tipo de carga e id de transacción');
  sent.length = 0;
  outboundWebhook.notify('carga', Object.assign({}, users.u1), { amount: 100, transactionId: 'tx2' }); await wait();
  assert.strictEqual(sent[0].attribution.last_touch_at, '2026-12-01T10:00:00.000Z'); ok('otra carga: la fecha del acceso NO cambia sola');
  // doc recortado (sin los campos): se completa desde la base
  sent.length = 0;
  outboundWebhook.notify('carga', { id: 'u1', username: 'jug', acquisitionCampaign: 'CAMPA' }, { amount: 100, transactionId: 'tx3' }); await wait();
  assert.strictEqual(sent[0].attribution.last_touch_campaign_code, 'CAMPB'); ok('si el flujo pasa un usuario recortado, el último acceso se lee de la base');
  // jugador sin acceso identificado
  users.u2 = { id: 'u2', role: 'user', username: 'otro', createdAt: new Date(), acquisitionCampaign: 'CAMPA', landingUrl: null, lastTouchUrl: null, lastTouchAt: null, lastTouchCode: null };
  sent.length = 0;
  outboundWebhook.notify('carga', Object.assign({}, users.u2), { amount: 100, transactionId: 'tx4' }); await wait();
  assert.strictEqual(sent[0].attribution.last_touch_url, null); assert.strictEqual(sent[0].attribution.last_touch_at, null); assert.strictEqual(sent[0].attribution.last_touch_campaign_code, null); ok('sin acceso identificado: los tres campos van en null');
  // destino sin "atribución" tildada
  dests = [dest({})]; sent.length = 0;
  outboundWebhook.notify('carga', Object.assign({}, users.u1), { amount: 100, transactionId: 'tx5' }); await wait();
  assert.strictEqual(sent[0].attribution, undefined); ok('destino sin "atribución" tildada: no recibe el bloque (como antes)');

  // ── las piezas están conectadas
  assert.ok(/app\.post\('\/api\/attribution\/touch', authMiddleware/.test(src)); ok('la ruta de la app exige sesión');
  assert.ok(/app\.post\('\/api\/landing\/touch', touchIpLimiter/.test(src)); ok('la ruta de la landing tiene límite por IP PROPIO (no gasta el cupo de altas)');
  assert.ok(src.indexOf("req.path === '/api/landing/touch'") > 0); ok('la landing puede llamarla desde otro dominio');
  assert.strictEqual((src.match(/_signupTouch\(landingUrl, normalizedCode\)/g) || []).length, 1); ok('solo el alta de la landing anota el acceso (las de la PWA lo avisa la app)');
  const lt = src.slice(src.indexOf("app.post('/api/landing/touch'"), src.indexOf("app.post('/api/landing/signup'"));
  assert.ok(!/metaFbc|acquisitionCampaign|landingUrl:\s|\$set/.test(lt)); ok('la ruta sin sesión no escribe nada más que el último acceso');
  const model = fs.readFileSync(path.join(root, 'src/models/User.js'), 'utf8');
  assert.ok(/lastTouchUrl:/.test(model) && /lastTouchAt:/.test(model) && /lastTouchCode:/.test(model)); ok('el modelo tiene los tres campos');
  assert.ok(!/^\s*lastTouchCampaign:/m.test(model)); ok('NO existe lastTouchCampaign en el modelo (cambiaría el publicista del jugador)');
  const camp = fs.readFileSync(path.join(root, 'public/js/campaign.js'), 'utf8');
  assert.ok(camp.indexOf('captureLastTouch(fromUrl)') < camp.indexOf('cleanUrl();\n            _wasFreshlyCaptured')); ok('la app anota el acceso ANTES de limpiar la URL');
  // `captureLastTouch` tal cual está en la app, contra una ventana simulada
  const ca = camp.indexOf('    function captureLastTouch(fromUrl) {'); const cb = camp.indexOf('    async function reportLastTouch() {', ca);
  const mkCap = () => {
    let stored = null; // lo que quedó en localStorage
    return (href, injected, o) => {
      o = o || {}; const u = new URL(href); let saved = null;
      const win = { location: { href, search: u.search, pathname: u.pathname }, performance: {}, __VIP_CAMPAIGN_FRESH__: o.fresh === true };
      const perf = { getEntriesByType: () => [{ type: o.nav || 'navigate' }] }; win.performance = perf;
      const fn = new Function('window', 'performance', 'lsSet', 'LAST_TOUCH_KEY', 'URLSearchParams', '_readLastTouch', 'let _lastTouch = null;\n' + camp.slice(ca, cb) + '\nreturn captureLastTouch;')(win, perf, (k, v) => { saved = JSON.parse(v); stored = saved; }, 'k', URLSearchParams, () => stored);
      fn(injected ? { code: injected } : null); return saved;
    };
  };
  let cap = mkCap();
  assert.strictEqual(cap('https://s.test/?source=pwa', 'CAMPB'), null); assert.strictEqual(cap('https://s.test/', 'CAMPB'), null); assert.strictEqual(cap('https://s.test/perfil', 'CAMPB'), null); ok('app: reabrir con el código recordado por la cookie NO anota un acceso');
  assert.strictEqual(cap('https://s.test/CAMPB', 'CAMPB', { fresh: true }).code, 'CAMPB'); cap = mkCap(); assert.strictEqual(cap('https://s.test/?p=campb&utm_source=x', 'CAMPB').code, 'CAMPB'); ok('app: entrar por /CODIGO o ?p=CODIGO anota el acceso con su código');
  cap = mkCap(); assert.strictEqual(cap('https://s.test/juan-perez', 'CAMPB', { fresh: true }).code, 'CAMPB'); ok('app: enlace por nombre del publicista (marcado por el server) anota el código');
  cap = mkCap(); const c3 = cap('https://s.test/?fbclid=zz', 'CAMPA'); assert.ok(c3 && c3.code === null && c3.url === 'https://s.test/?fbclid=zz' && c3.sent === false); ok('app: clic de anuncio sin código en la URL: se anota con código null');
  // el caso de la 2ª auditoría: entra por /CAMPB?fbclid=zz&utm_source=meta, la URL queda limpia en /?fbclid=zz y se recarga
  cap = mkCap(); const first = cap('https://s.test/CAMPB?fbclid=zz&utm_source=meta', 'CAMPB', { fresh: true });
  assert.ok(first && first.code === 'CAMPB');
  assert.strictEqual(cap('https://s.test/?fbclid=zz', 'CAMPB', { nav: 'reload' }), null); ok('app: RECARGAR la página no anota un acceso nuevo');
  assert.strictEqual(cap('https://s.test/?fbclid=zz', 'CAMPB', { nav: 'back_forward' }), null); ok('app: volver atrás tampoco');
  assert.strictEqual(cap('https://s.test/?fbclid=zz', 'CAMPB', { nav: 'navigate' }), null); ok('app: el MISMO clic de anuncio otra vez (aunque el navegador no diga que es recarga) no cuenta: ni mueve la fecha ni borra el código');
  const again = cap('https://s.test/CAMPB?fbclid=OTRO', 'CAMPB', { fresh: true }); assert.ok(again && again.click === 'OTRO' && again.code === 'CAMPB'); ok('app: un clic NUEVO por el mismo enlace sí cuenta');
  cap = mkCap(); assert.ok(cap('https://s.test/?utm_source=x', null)); assert.strictEqual(cap('https://s.test/?utm_source=x', null), null); ok('app: la misma URL dos veces seguidas no cuenta dos veces');
  cap = mkCap(); assert.ok(cap('https://s.test/CAMPB', 'CAMPB', { fresh: true })); assert.strictEqual(cap('https://s.test/INGRESO', 'INGRESO', { fresh: true }), null); ok('app: entrar por /INGRESO (orgánico) no pisa un acceso pendiente');
  // lo que la 2ª auditoría pudo cambiar sin que fallara ningún test
  assert.ok(/_noteLastTouch\(req\.user\.userId, b\.url, b\.code, b\.ageMs, false\)/.test(src)); ok('la ruta de la app NO confía en un código que la URL no muestra');
  assert.ok(/req\._quickEntry \? \{\} : _signupTouch\(landingUrl, normalizedCode\)/.test(src) && /req\._quickEntry = true;/.test(src)); ok('la entrada rápida (PWA) no anota el acceso en el alta');
  const il = fs.readFileSync(path.join(root, 'public/landing/index.html'), 'utf8');
  assert.ok(il.indexOf("'/api/attribution/touch'") > 0 && /!_isReload/.test(il)); ok('la landing interna (/l/CODIGO) avisa con la sesión del jugador, y no en una recarga');
  assert.ok(/renderIndexHtml\(\{ campaignCode: campaign\.code, fresh: true \}\)/.test(src) && (src.match(/renderIndexHtml\(\{[^}]*fresh: true/g) || []).length === 1); ok('solo la respuesta del enlace de campaña lleva la marca (no la home ni las recargas)');
  const land = fs.readFileSync(path.join(root, 'landing/index.html'), 'utf8');
  assert.ok(land.indexOf("'/api/landing/touch'") > 0); ok('la landing avisa cuando vuelve un dispositivo con cuenta');

  console.log('\n' + n + ' casos OK');
  process.exit(0);
})().catch((e) => { console.error('❌', e.message); process.exit(1); });
