// #1170 Al entrar, el chat de cargas se abre solo con los datos para transferir. En frío (sin navegador).
//   node scripts/test-entry-load-chat.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'public/js/home.js'), 'utf8');
const a = src.indexOf('    let _entryChatDone = false');
const b = src.indexOf('    // #1137-n (owner: "si está abierto el chat', a);
assert.ok(a > 0 && b > a, 'no encontré el bloque #1170 en home.js');

function mk(o) {
  o = Object.assign({ token: 't', casino: true, classic: false, bank: true }, o || {});
  const log = [];
  const listeners = {};
  const env = {
    VIP: { state: { currentToken: o.token }, chat: { scrollToBottom: () => log.push('scroll') }, autoload: { pickReceipt: () => log.push('PICK') } },
    document: { hidden: false, body: { classList: { contains: (c) => c === 'sp-classic' && env._classicNow } }, addEventListener: (ev, fn) => { listeners[ev] = fn; } },
    _classicNow: false,
    casinoOpen: o.casino,
    spCasino: false,
    sbm: null,
  };
  const body = `
    let _spCasino = null, _sbmEl = null;
    const _casinoIsOpen = () => env.casinoOpen;
    const _el = (id) => (id === 'casinoOverlay' ? { classList: { contains: (c) => c === 'casino-test' && env.testMode } } : null);
    const spUiMode = async () => { log.push('uimode'); if (env.closeDuringUi) env.casinoOpen = false; env._classicNow = ${o.classic}; return ${o.classic}; };
    const _supportIntoCasino = () => { log.push('open-bubble'); _spCasino = {}; return true; };
    const spBankMsgShow = async () => { log.push('bank-msg'); if (${o.bank}) _sbmEl = { isConnected: true, offsetWidth: 1, classList: { remove() {}, add: (c) => log.push('flash') } }; };
    const setTimeout = (fn) => { fn(); };
    ${src.slice(a, b)}
    return { run: _entryLoadChat, reset: () => { _spCasino = null; } };`;
  const api = new Function('VIP', 'document', 'env', 'log', 'Date', body)(env.VIP, env.document, env, log, o.Date || Date);
  return { api, log, env, listeners };
}

(async () => {
  let n = 0; const ok = (t) => { n++; console.log('  ✅ ' + t); };

  let t = mk();
  await t.api.run();
  assert.deepStrictEqual(t.log, ['uimode', 'open-bubble', 'bank-msg', 'flash', 'scroll']); ok('al entrar con Girox abierto: se abre la burbuja y aparece el recuadro de los datos');
  await t.api.run(); await t.api.run();
  assert.strictEqual(t.log.filter((x) => x === 'bank-msg').length, 1); ok('una sola vez por entrada (no se repite si el casino se vuelve a mostrar)');

  t = mk({ casino: false }); await t.api.run();
  assert.deepStrictEqual(t.log, []); ok('sin Girox abierto no hace nada');
  t.env.casinoOpen = true; await t.api.run();
  assert.ok(t.log.includes('bank-msg')); ok('…y lo hace cuando Girox se abre después');

  t = mk({ token: null }); await t.api.run();
  assert.deepStrictEqual(t.log, []); ok('sin sesión no hace nada');

  t = mk({ classic: true }); await t.api.run();
  assert.deepStrictEqual(t.log, ['uimode']); ok('con el Chat clásico del panel no abre la burbuja (ahí va la Carga rápida de siempre)');

  t = mk({ bank: false }); await t.api.run();
  assert.ok(t.log.includes('open-bubble') && !t.log.includes('PICK') && !t.log.includes('flash')); ok('sin datos de la cuenta: abre el chat pero NO abre solo el selector de comprobante');

  t = mk(); t.env.closeDuringUi = true; await t.api.run();
  assert.ok(!t.log.includes('open-bubble')); t.env.closeDuringUi = false; t.env.casinoOpen = true; await t.api.run();
  assert.ok(t.log.includes('open-bubble')); ok('si salió del casino mientras se consultaba, queda para la próxima apertura');

  t = mk(); t.env.testMode = true; await t.api.run();
  assert.deepStrictEqual(t.log, []); t.env.testMode = false; await t.api.run();
  assert.ok(t.log.includes('bank-msg')); ok('modo prueba de una plataforma: no abre el chat y NO gasta la entrada (la próxima real sí lo abre)');

  // saludo según la hora de Argentina (UTC-3)
  const sa = src.indexOf('    function _spSaludo(d) {'); const sb = src.indexOf('    function spGreetMsg() {', sa);
  const _spSaludo = new Function(src.slice(sa, sb) + '\nreturn _spSaludo;')();
  const at = (h) => _spSaludo(new Date(Date.UTC(2026, 11, 1, h + 3, 30)));
  assert.strictEqual(at(6), '¡Buenos días!'); assert.strictEqual(at(11), '¡Buenos días!');
  assert.strictEqual(at(12), '¡Buenas tardes!'); assert.strictEqual(at(19), '¡Buenas tardes!');
  assert.strictEqual(at(20), '¡Buenas noches!'); assert.strictEqual(at(0), '¡Buenas noches!'); assert.strictEqual(at(5), '¡Buenas noches!'); ok('saludo: Buenos días 6–12, Buenas tardes 12–20, Buenas noches 20–6 (hora de Argentina)');
  assert.ok(/replace\(\/\\\{saludo\\\}\/g, _spSaludo\(\)\)/.test(src)); ok('el saludo del chat reemplaza {saludo}');
  const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.ok(/const SUPPORT_GREET_DEFAULT = '\{saludo\}[^']{0,60}';/.test(srv)); ok('la bienvenida por defecto es corta y empieza con el saludo');
  assert.ok(/\[SUPPORT_GREET_OLD1042X, SUPPORT_GREET_OLD1135, SUPPORT_GREET_OLD1137H\]/.test(srv)); ok('el texto anterior sin editar se cambia solo al nuevo (uno editado a mano se respeta)');

  // volver después de un rato con la app en segundo plano = otra entrada
  let now = 1000000; const FakeDate = { now: () => now };
  t = mk({ Date: FakeDate }); await t.api.run();
  const vis = t.listeners.visibilitychange; assert.ok(typeof vis === 'function');
  t.env.document.hidden = true; vis(); now += 2 * 60 * 1000; t.env.document.hidden = false; vis(); await new Promise((r) => setTimeout(r, 5));
  assert.strictEqual(t.log.filter((x) => x === 'bank-msg').length, 1); ok('volver a los 2 minutos no lo repite');
  t.env.document.hidden = true; vis(); now += 11 * 60 * 1000; t.env.document.hidden = false; vis(); await new Promise((r) => setTimeout(r, 5));
  assert.strictEqual(t.log.filter((x) => x === 'bank-msg').length, 2); ok('volver después de 10 minutos cuenta como entrar de nuevo: aparece otra vez');

  assert.ok(/renderCasinoTabs\(\); \} catch \(_\) \{\}\s*\n\s*setTimeout\(\(\) => \{ try \{ _entryLoadChat\(\); \}/.test(src)); ok('está enganchado a la apertura del casino');

  console.log('\n' + n + ' casos OK');
})().catch((e) => { console.error('❌', e.message); process.exit(1); });
