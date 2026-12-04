// #1172 Landing ÚNICA para varias páginas (cada AWS con su base): el servidor sale del código de campaña.
// En frío: sin base ni red.   node scripts/test-landing-multisite.js
//  1. landing/index.html: pickBackend (función pura) + la elección completa con fetch simulado (orden, timeout, nada sale antes).
//  2. server.js: GET /api/landing/campaign-exists (presencia, orden antes del /:code, CORS, respuesta).
//  3. server.js: chequeo de código repetido en las otras páginas al crear una campaña.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const landing = fs.readFileSync(path.join(root, 'landing', 'index.html'), 'utf8');
const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
let n = 0; const ok = (name) => { n++; console.log('  ✅ ' + name); };
const slice = (text, a, b, what) => { const i = text.indexOf(a); const j = text.indexOf(b, i + 1); assert.ok(i >= 0 && j > i, 'no encontré ' + what); return text.slice(i, j); };

let finished = false; // una promesa colgada sin timers vivos haría salir a node con 0 a mitad del test
process.on('exit', (c) => { if (!finished && c === 0) { console.error('❌ el test terminó antes de tiempo'); process.exitCode = 1; } });
const P = 'https://picaroja.com', R = 'https://rapidogirox.com', K = 'https://picarojaok.com';

(async () => {
  // ───────────────────────── 1. Landing ─────────────────────────
  console.log('Landing — elección del servidor');
  const m = landing.match(/var BACKENDS = (\[[^\]]*\]);/);
  assert.ok(m, 'falta la lista BACKENDS'); const BACKENDS = JSON.parse(m[1].replace(/'/g, '"'));
  assert.deepStrictEqual(BACKENDS, [P, R, K]); ok('BACKENDS = picaroja, rapidogirox, picarojaok (en ese orden)');
  assert.strictEqual((landing.match(/var BACKENDS = /g) || []).length, 1); ok('una sola lista BACKENDS');
  assert.ok(!/var API_BACKENDS/.test(landing)); ok('sin la lista vieja API_BACKENDS');

  const pure = slice(landing, '// >>> #1172 ELECCIÓN DEL SERVIDOR', '// <<< #1172 ELECCIÓN DEL SERVIDOR', 'el bloque puro de la landing');
  const L = new Function(pure + '\nreturn { hostBackend, orderBackends, pickBackend, pickIsSure, signedFor, signedAdd };')();
  const A = (exists, active) => ({ exists, active });
  const list = [P, R, K];
  // done=true
  assert.strictEqual(L.pickBackend(list, [A(false, false), A(true, true), A(false, false)], true, 'landing.com'), R); ok('activa sólo en rapidogirox ⇒ rapidogirox');
  assert.strictEqual(L.pickBackend(list, [A(true, true), A(true, true), A(true, true)], true, 'landing.com'), P); ok('activa en varias ⇒ la primera de la lista');
  assert.strictEqual(L.pickBackend(list, [A(true, false), A(false, false), A(true, true)], true, 'landing.com'), K); ok('activa le gana a existe-inactiva aunque esté más abajo');
  assert.strictEqual(L.pickBackend(list, [A(false, false), A(true, false), A(true, false)], true, 'landing.com'), R); ok('ninguna activa ⇒ la primera que la tiene');
  assert.strictEqual(L.pickBackend(list, [null, null, null], true, 'www.autogiroxcomp.com'), R); ok('nadie responde + dominio autogirox ⇒ rapidogirox (regla vieja)');
  assert.strictEqual(L.pickBackend(list, [null, A(false, false), null], true, 'rapidolanding.vercel.app'), R); ok('ninguna la tiene + dominio rapido ⇒ rapidogirox');
  assert.strictEqual(L.pickBackend(list, [null, null, null], true, 'grupospicaroja.com'), P); ok('nadie responde, dominio común ⇒ la primera de la lista');
  assert.strictEqual(L.pickBackend(list, [undefined, undefined, undefined], true, 'x.com'), P); ok('timeout total ⇒ la primera de la lista');
  assert.strictEqual(L.pickBackend(list, [null, A(true, true), undefined], true, 'x.com'), R); ok('caído / colgado no impide elegir al que contestó');
  // done=false: sólo decide cuando es seguro
  assert.strictEqual(L.pickBackend(list, [A(true, true), undefined, undefined], false, 'x.com'), P); ok('la primera activa ⇒ decide sin esperar a las otras');
  assert.strictEqual(L.pickBackend(list, [undefined, A(true, true), undefined], false, 'x.com'), null); ok('activa la 2ª pero la 1ª no contestó ⇒ espera');
  assert.strictEqual(L.pickBackend(list, [A(false, false), A(true, true), undefined], false, 'x.com'), R); ok('1ª dijo no, 2ª activa ⇒ decide sin esperar a la 3ª');
  assert.strictEqual(L.pickBackend(list, [null, A(true, true), undefined], false, 'x.com'), R); ok('1ª caída, 2ª activa ⇒ decide');
  assert.strictEqual(L.pickBackend(list, [A(true, false), A(false, false), undefined], false, 'x.com'), null); ok('sólo existe-inactiva y falta una ⇒ espera');
  assert.strictEqual(L.hostBackend('www.autogiroxcomp.com'), R); assert.strictEqual(L.hostBackend('RAPIDO.vercel.app'), R); assert.strictEqual(L.hostBackend('grupospicaroja.com'), null); ok('regla vieja del dominio intacta');
  // B1: el servidor del dominio de la landing va primero
  assert.deepStrictEqual(L.orderBackends(list, 'www.autogiroxcomp.com'), [R, P, K]); ok('B1: dominio autogirox ⇒ rapidogirox primero en la prioridad');
  assert.deepStrictEqual(L.orderBackends(list, 'grupospicaroja.com'), [P, R, K]); ok('B1: dominio común ⇒ el orden de BACKENDS');
  const oR = L.orderBackends(list, 'www.autogiroxcomp.com');
  assert.strictEqual(L.pickBackend(oR, [A(true, true), A(true, true), A(false, false)], true, 'www.autogiroxcomp.com'), R); ok('B1: código repetido (activo en las dos) en la landing de autogirox ⇒ rapidogirox, como antes (#1136)');
  // M2: provisoria vs segura
  assert.strictEqual(L.pickIsSure(list, [A(false, false), A(true, true), null], R), true); ok('M2: elegida porque dijo "activa" ⇒ segura');
  assert.strictEqual(L.pickIsSure(list, [null, null, null], P), false); ok('M2: plan B por timeout ⇒ provisoria');
  assert.strictEqual(L.pickIsSure(list, [A(true, false), null, null], P), false); ok('M2: sólo existe-inactiva ⇒ provisoria');
  // M1: "ya me registré" por servidor
  assert.strictEqual(L.signedFor(null, P, 'x.com', list), null); ok('M1: sin registro ⇒ nada');
  assert.strictEqual(L.signedFor('juan1', P, 'grupospicaroja.com', list), 'juan1'); assert.strictEqual(L.signedFor('juan1', R, 'grupospicaroja.com', list), null); ok('M1: valor viejo en dominio común ⇒ es de picaroja, no de rapidogirox');
  assert.strictEqual(L.signedFor('juan1', R, 'www.autogiroxcomp.com', list), 'juan1'); assert.strictEqual(L.signedFor('juan1', P, 'www.autogiroxcomp.com', list), null); ok('M1: valor viejo en el dominio de autogirox ⇒ es de rapidogirox');
  assert.strictEqual(L.signedFor('1', P, 'x.com', list), '1'); ok('M1: valor viejo "1" sigue contando para su página');
  let st = L.signedAdd(null, P, 'ana', 'x.com', list);
  assert.strictEqual(L.signedFor(st, P, 'x.com', list), 'ana'); assert.strictEqual(L.signedFor(st, R, 'x.com', list), null); ok('M1: registrado en picaroja ⇒ en una campaña de rapidogirox puede registrarse');
  st = L.signedAdd(st, R, 'ana2', 'x.com', list);
  assert.strictEqual(L.signedFor(st, P, 'x.com', list), 'ana'); assert.strictEqual(L.signedFor(st, R, 'x.com', list), 'ana2'); ok('M1: se guardan las dos (una por página)');
  st = L.signedAdd('viejo', R, 'nuevo', 'grupospicaroja.com', list);
  assert.strictEqual(L.signedFor(st, P, 'grupospicaroja.com', list), 'viejo'); assert.strictEqual(L.signedFor(st, R, 'grupospicaroja.com', list), 'nuevo'); ok('M1: el valor viejo se conserva con su página al sumar otra');
  assert.deepStrictEqual(JSON.parse(L.signedAdd(null, K, 'x', 'x.com', list)), [{ base: K, username: 'x' }]); ok('M1: se guarda { base, username }');
  assert.strictEqual(L.signedFor('{"base":"https://picaroja.com","username":"zz"}', P, 'x.com', list), 'zz'); ok('M1: un objeto suelto { base, username } también se lee');

  // Elección completa (chooseBackend + repickApi) con fetch / location simulados.
  const flow = slice(landing, "  var API_BASE = hostBackend(location.hostname)", '// <<< #1172 chooseBackend', 'chooseBackend');
  assert.ok(/var TIMEOUT_MS = 4000;/.test(flow)); ok('timeout de la landing = 4 s');
  const makeFlow = (opts) => {
    const calls = [];
    const fakeFetch = (url) => {
      calls.push(url);
      const base = url.split('/api/')[0];
      const beh = typeof opts.backends === 'function' ? opts.backends(base, calls.length) : opts.backends[base];
      return new Promise((res, rej) => {
        if (beh === 'hang') return; // nunca contesta (sólo el timeout lo corta)
        setTimeout(() => {
          if (beh === 'down') return rej(new Error('net'));
          if (beh === '429') return res({ ok: false, status: 429, json: async () => ({}) });
          res({ ok: true, json: async () => beh });
        }, (opts.delay && opts.delay[base]) || 5);
      });
    };
    const loc = { hostname: opts.hostname || 'landing.com', search: opts.search || '', pathname: opts.pathname || '/PR500' };
    const code = flow.replace('var TIMEOUT_MS = 4000;', 'var TIMEOUT_MS = 150;') + '\nreturn { onApi: onApi, repickApi: repickApi, get: function () { return API_BASE; }, prov: function () { return _apiProvisional; } };';
    const api = new Function('BACKENDS', 'API_BASE_DEFAULT', 'location', 'fetch', 'URLSearchParams', 'AbortController', 'resolveCampaign', 'hostBackend', 'orderBackends', 'pickBackend', 'pickIsSure', code)(
      BACKENDS, BACKENDS[0], loc, fakeFetch, URLSearchParams, AbortController,
      () => { const q = new URLSearchParams(loc.search); const c = q.get('p'); if (c) return c; const s = loc.pathname.replace(/^\/+/, '').split('/')[0]; return /^[A-Za-z0-9_-]{3,40}$/.test(s) ? s : ''; },
      L.hostBackend, L.orderBackends, L.pickBackend, L.pickIsSure);
    return { api, calls };
  };
  const runFlow = (opts) => new Promise((resolve) => { const t0 = Date.now(); const f = makeFlow(opts); f.api.onApi((b) => resolve({ base: b, calls: f.calls, ms: Date.now() - t0, prov: f.api.prov(), api: f.api })); });
  let r = await runFlow({ backends: { [P]: { exists: false, active: false }, [R]: { exists: true, active: true }, [K]: { exists: false, active: false } } });
  assert.strictEqual(r.base, R); assert.strictEqual(r.prov, false); assert.strictEqual(r.calls.length, 3); assert.ok(r.calls.every((u) => /\/api\/landing\/campaign-exists\?c=PR500$/.test(u))); ok('flujo: pregunta a los 3 con el código en mayúsculas y elige rapidogirox (segura)');
  r = await runFlow({ backends: { [P]: 'hang', [R]: { exists: true, active: true }, [K]: { exists: false, active: false } } });
  assert.strictEqual(r.base, R); assert.ok(r.ms < 1000, 'tardó ' + r.ms); ok('flujo: picaroja colgado ⇒ elige igual al vencer el timeout (no bloquea más que eso)');
  r = await runFlow({ backends: { [P]: { exists: true, active: true }, [R]: 'hang', [K]: 'hang' } });
  assert.strictEqual(r.base, P); assert.ok(r.ms < 100, 'tardó ' + r.ms); ok('flujo: la 1ª activa decide sin esperar a las colgadas');
  r = await runFlow({ backends: { [P]: 'down', [R]: 'down', [K]: 'down' }, hostname: 'www.autogiroxcomp.com' });
  assert.strictEqual(r.base, R); assert.strictEqual(r.prov, true); ok('flujo: todos caídos + dominio autogirox ⇒ rapidogirox (provisoria)');
  r = await runFlow({ backends: { [P]: { exists: true, active: true }, [R]: { exists: true, active: true }, [K]: 'hang' }, hostname: 'www.autogiroxcomp.com' });
  assert.strictEqual(r.base, R); assert.ok(r.calls[0].indexOf(R) === 0); ok('B1 flujo: en la landing de autogirox un código repetido va a rapidogirox');
  r = await runFlow({ backends: {}, pathname: '/', search: '' });
  assert.strictEqual(r.base, P); assert.strictEqual(r.calls.length, 0); ok('flujo: sin código ⇒ como antes, sin preguntar a nadie');
  r = await runFlow({ backends: {}, pathname: '/', hostname: 'rapidolanding.com' });
  assert.strictEqual(r.base, R); assert.strictEqual(r.calls.length, 0); ok('flujo: sin código y dominio rapido ⇒ rapidogirox como antes');
  r = await runFlow({ backends: { [P]: { exists: true, active: true } }, search: '?api=https://rapidogirox.com' });
  assert.strictEqual(r.base, R); assert.strictEqual(r.calls.length, 0); assert.strictEqual(r.prov, false); ok('flujo: ?api= de la lista fuerza ese servidor sin preguntar');
  r = await runFlow({ backends: { [P]: { exists: true, active: true }, [R]: { exists: false, active: false }, [K]: { exists: false, active: false } }, search: '?api=https://malo.com' });
  assert.strictEqual(r.base, P); ok('flujo: ?api= fuera de la lista se ignora');
  r = await runFlow({ backends: {}, search: '?api=https://fabrioctubre.onrender.com' });
  assert.strictEqual(r.base, 'https://fabrioctubre.onrender.com'); ok('flujo: el override de PRUEBA (#553) sigue andando');
  // M2: plan B (rapidogirox con 429 / tarde) ⇒ provisoria ⇒ repick fresco elige bien, UNA sola vez
  let round = 0;
  r = await runFlow({ backends: (base) => { if (base === P) round++; if (round <= 1) return base === R ? '429' : { exists: false, active: false }; return base === R ? { exists: true, active: true } : { exists: false, active: false }; } });
  assert.strictEqual(r.base, P); assert.strictEqual(r.prov, true); ok('M2: rapidogirox respondió 429 ⇒ plan B picaroja, PROVISORIA');
  const re1 = await new Promise((res) => r.api.repickApi((b, sure) => res({ b, sure })));
  assert.deepStrictEqual(re1, { b: R, sure: true }); assert.strictEqual(r.api.get(), R); assert.strictEqual(r.calls.length, 6); ok('M2: tras "Código de pauta inválido" se pregunta de nuevo y elige rapidogirox');
  const re2 = await new Promise((res) => r.api.repickApi((b, sure) => res({ b, sure })));
  assert.deepStrictEqual(re2, { b: null, sure: false }); assert.strictEqual(r.calls.length, 6); ok('M2: el reintento es UNA sola vez');
  r = await runFlow({ backends: { [P]: { exists: false, active: false }, [R]: { exists: true, active: true }, [K]: { exists: false, active: false } } });
  const re3 = await new Promise((res) => r.api.repickApi((b, sure) => res({ b, sure })));
  assert.deepStrictEqual(re3, { b: null, sure: false }); ok('M2: con una elección SEGURA no se vuelve a preguntar');
  assert.ok(/canRepick && res\.status === 400 && \/pauta inv\/i\.test/.test(landing) && /if \(nb && \(sure \|\| nb !== API_BASE\)\) \{ doSignup\(nb, false\); return; \}/.test(landing)); ok('M2: el alta reintenta UNA vez contra el servidor nuevo (doSignup con canRepick=false)');

  // Nada habla con el servidor fuera de onApi / doSignup(API_BASE) (salvo la consulta de la elección).
  const script = landing.slice(landing.lastIndexOf('<script>'));
  const tail = script.slice(script.indexOf('// <<< #1172 chooseBackend'));
  const ranges = [];
  const hdr = /onApi\(function \((?:API_BASE|base)\) \{|function doSignup\(API_BASE, canRepick\) \{/g;
  let mm;
  while ((mm = hdr.exec(tail))) { let d = 0, i = mm.index + mm[0].length - 1; for (; i < tail.length; i++) { if (tail[i] === '{') d++; else if (tail[i] === '}') { d--; if (d === 0) break; } } ranges.push([mm.index, i]); }
  const uses = /fetch\(API_BASE|location\.href = API_BASE|dest === API_BASE|signedFor\(localStorage\.getItem\('girox_signed'\), API_BASE/g;
  let nUses = 0;
  while ((mm = uses.exec(tail))) { nUses++; assert.ok(ranges.some(([a, b]) => mm.index > a && mm.index < b), 'uso de API_BASE fuera de onApi: ' + tail.slice(mm.index, mm.index + 60)); }
  assert.ok(nUses >= 8, 'esperaba ≥8 usos, hay ' + nUses);
  ok('info, píxel, alta, último acceso, "ya tenés cuenta" y "entrar" corren con el servidor elegido');
  assert.ok(/if \(!\(dest === API_BASE \|\| String\(dest\)\.indexOf\(API_BASE \+ '\/'\) === 0\)\) dest = API_BASE \+ '\/';/.test(script)); ok('#553: la redirección sólo al servidor elegido');
  // M1 en el código: el cartel y el touch dentro de onApi y por servidor
  const dd = slice(script, '// #1172b: la landing es UNA para todas las páginas', '</script>', 'el dedup');
  assert.ok(/^\/\/[^\n]*\n[^\n]*\n\s*onApi\(function \(API_BASE\) \{\n\s*var signed = null;\n\s*try \{ signed = signedFor\(localStorage\.getItem\('girox_signed'\), API_BASE,/.test(dd)); ok('M1: el "ya tenés cuenta" se decide con el servidor elegido');
  assert.ok(/fetch\(API_BASE \+ '\/api\/landing\/touch'/.test(dd) && !/girox_signed'\)\s*;/.test(dd)); ok('M1: el último acceso va sólo al servidor del registro');
  assert.ok(/localStorage\.setItem\('girox_signed', signedAdd\(localStorage\.getItem\('girox_signed'\), API_BASE,/.test(script)); ok('M1: el alta guarda el servidor junto al usuario');

  // ───────────────────────── 2. Endpoint ─────────────────────────
  console.log('Servidor — GET /api/landing/campaign-exists');
  const iRoute = src.indexOf("app.get('/api/landing/campaign-exists'");
  const iVanity = src.indexOf("app.get('/:code'");
  const iLim = src.indexOf('const landingExistsLimiter');
  assert.ok(iRoute > 0 && iVanity > iRoute); ok('la ruta está ANTES del vanity /:code');
  assert.ok(iLim > 0 && iLim < iRoute); ok('el límite por IP se define antes de la ruta (TDZ)');
  assert.ok(/req\.path === '\/api\/landing\/campaign-exists'/.test(src)); ok('CORS abierto sin credenciales, igual que /api/landing/*');
  const routeSrc = slice(src, 'const landingExistsLimiter', '// #529 (réplica #168)', 'la ruta');
  assert.ok(!/authMiddleware|adminMiddleware/.test(routeSrc)); ok('ruta pública (sin middlewares que exijan sesión)');
  const camps = { PR500: { isActive: true }, VIEJA: { isActive: false } };
  let handler = null, lastQuery = null;
  const fakeApp = { get: (p, lim, h) => { handler = h; } };
  const Campaign = { findOne: (q) => { lastQuery = q; return { select: () => ({ lean: async () => (camps[q.code] ? Object.assign({ code: q.code }, camps[q.code]) : null) }) }; } };
  new Function('app', 'rateLimit', 'makeRateStore', 'Campaign', 'logger', 'process', routeSrc)(fakeApp, () => (req, res, next) => next(), () => undefined, Campaign, { warn() {} }, { env: {} });
  const call = async (q) => { const out = { headers: {} }; await handler({ query: q }, { setHeader: (k, v) => { out.headers[k] = v; }, json: (d) => { out.body = d; }, status: (c) => { out.status = c; return { json: (d) => { out.body = d; } }; } }); return out; };
  let o = await call({ c: 'pr500' });
  assert.deepStrictEqual(o.body, { exists: true, active: true }); assert.deepStrictEqual(lastQuery, { code: 'PR500' }); ok('código activo (en minúsculas) ⇒ exists+active, busca por código en mayúsculas');
  o = await call({ c: 'VIEJA' }); assert.deepStrictEqual(o.body, { exists: true, active: false }); ok('campaña desactivada ⇒ exists sin active');
  o = await call({ c: 'NOEXISTE' }); assert.deepStrictEqual(o.body, { exists: false, active: false }); ok('código inexistente ⇒ false/false');
  lastQuery = null; o = await call({ c: '<x>' }); assert.deepStrictEqual(o.body, { exists: false, active: false }); assert.strictEqual(lastQuery, null); ok('código con caracteres raros ⇒ false sin tocar la base');
  o = await call({ c: { $gt: '' } }); assert.deepStrictEqual(o.body, { exists: false, active: false }); ok('objeto en la query ⇒ false (sin inyección)');
  o = await call({ c: ['PR500', 'X'] }); assert.deepStrictEqual(o.body, { exists: true, active: true }); ok('parámetro repetido ⇒ se usa el primero');
  assert.strictEqual(Object.keys((await call({ c: 'PR500' })).body).length, 2); ok('responde sólo dos booleanos (nada sensible)');
  assert.ok(/Campaign\.findOne\(\{ code: normalizedCode, isActive: true \}\)/.test(src) && /'Código de pauta inválido o inactivo\.'/.test(src)); ok('misma búsqueda que el alta de la landing (código + isActive)');

  // ───────────────────────── 3. Código repetido entre páginas ─────────────────────────
  console.log('Servidor — código repetido en otra página');
  const sib = slice(src, '// >>> #1172 SITIOS HERMANOS', '// <<< #1172 SITIOS HERMANOS', 'el bloque de sitios hermanos');
  const mk = (env, cfg, siteUrl, reqSite) => new Function('getConfig', '_siteUrlEnv', '_reqSiteUrl', 'process', 'require', sib + '\nreturn { _siblingNorm, _siblingParseList, _siblingConfigured, _siblingExcludeOwn, _siblingCampaignCheck, _siblingCheckForCreate, SIBLING_SITES_DEFAULT, SIBLING_CHECK_TIMEOUT_MS };')(
    async (k) => (k === 'siblingSites' ? cfg : null), () => siteUrl, () => reqSite, { env }, () => { throw new Error('sin red en el test'); });
  let S = mk({}, null, 'https://rapidogirox.com', 'https://rapidogirox.com');
  assert.deepStrictEqual(S.SIBLING_SITES_DEFAULT, [P, R, K]); assert.strictEqual(S.SIBLING_CHECK_TIMEOUT_MS, 4000); ok('default = las 3 páginas, timeout 4 s');
  assert.deepStrictEqual(S._siblingParseList('https://A.com/, https://b.com\nhttp://c.com x https://a.com'), ['https://a.com', 'https://b.com']); ok('lista: normaliza, sin http:// ni basura, sin repetidos');
  assert.deepStrictEqual((await S._siblingConfigured()), { list: [P, R, K], source: 'default' }); ok('sin panel ni env ⇒ default');
  assert.deepStrictEqual(await mk({ SIBLING_SITES: 'https://x.com,https://y.com' }, null)._siblingConfigured(), { list: ['https://x.com', 'https://y.com'], source: 'env' }); ok('env SIBLING_SITES (coma)');
  assert.deepStrictEqual(await mk({ SIBLING_SITES: 'https://x.com' }, ['https://z.com'])._siblingConfigured(), { list: ['https://z.com'], source: 'panel' }); ok('panel > env');
  assert.deepStrictEqual(S._siblingExcludeOwn([P, R, K], {}), [P, K]); ok('se saltea el dominio propio (SITE_URL)');
  const rq = (host) => ({ get: (h) => (h === 'host' ? host : undefined) });
  // _reqSiteUrl del stub devuelve picaroja.com (como el fallback real sin SITE_URL): NO tiene que usarse (B2).
  const Sx = mk({}, null, null, 'https://picaroja.com');
  assert.deepStrictEqual(Sx._siblingExcludeOwn([P, R, K], rq('www.picaroja.com')), [R, K]); ok('se saltea el Host real del pedido (con o sin www)');
  assert.deepStrictEqual(Sx._siblingExcludeOwn([P, R, K], rq('rapidogirox.com:443')), [P, K]); ok('B2: Host real con puerto ⇒ se saltea ese');
  assert.deepStrictEqual(Sx._siblingExcludeOwn([P, R, K], rq('vip-env.us-east-1.elasticbeanstalk.com')), [P, R, K]); ok('B2: panel por el host de AWS y sin SITE_URL ⇒ NO se saltea picaroja (nunca el fallback de getPublicBaseUrl)');
  assert.deepStrictEqual(Sx._siblingExcludeOwn([P, R, K], rq('10.0.0.5')), [P, R, K]); assert.deepStrictEqual(Sx._siblingExcludeOwn([P, R, K], {}), [P, R, K]); ok('B2: IP o sin Host ⇒ no se saltea nada');
  assert.ok(!/_reqSiteUrl|getPublicBaseUrl/.test(slice(sib, 'function _siblingOwnHosts', 'function _siblingExcludeOwn', 'own hosts'))); ok('B2: _siblingOwnHosts no usa _reqSiteUrl ni getPublicBaseUrl');
  ['https://intranet.local', 'https://x.internal', 'https://a.localhost', 'https://nas.lan', 'https://r.home', 'https://ad.corp'].forEach((u) => assert.strictEqual(S._siblingNorm(u), null, u));
  assert.strictEqual(S._siblingNorm('https://picarojaok.com/'), K); ok('B4: TLDs internos (.local .internal .localhost .lan .home .corp) rechazados');
  assert.ok(/maxRedirects: 0/.test(sib) && !/maxRedirects: [1-9]/.test(sib)); ok('B4: el pedido a otra página no sigue redirecciones');

  const getterFrom = (map, seen) => async (url) => { if (seen) seen.push(url); const base = url.split('/api/')[0]; const b = map[base]; if (b === 'hang') return new Promise(() => {}); if (b === 'down') throw new Error('ECONNREFUSED'); if (b === '500') return { status: 500, data: { error: 'x' } }; if (b === 'html') return { status: 200, data: '<html>' }; return { status: 200, data: b }; };
  let seen = [];
  let c = await S._siblingCheckForCreate('PR500', {}, getterFrom({ [P]: { exists: true, active: false }, [K]: { exists: false, active: false } }, seen));
  assert.strictEqual(c.conflict, 'picaroja.com'); assert.strictEqual(c.warning, null); assert.ok(seen.every((u) => /\/api\/landing\/campaign-exists\?c=PR500$/.test(u)) && seen.length === 2); ok('existe en picaroja (aunque inactiva) ⇒ conflicto con el dominio, sin preguntarse a sí misma');
  c = await S._siblingCheckForCreate('NUEVO', {}, getterFrom({ [P]: { exists: false, active: false }, [K]: { exists: false, active: false } }));
  assert.deepStrictEqual([c.conflict, c.warning], [null, null]); ok('no existe en ninguna ⇒ se crea sin aviso');
  const t0 = Date.now();
  c = await S._siblingCampaignCheck('NUEVO', [P, K], getterFrom({ [P]: 'hang', [K]: { exists: false, active: false } }), 120);
  assert.deepStrictEqual(c.conflicts, []); assert.deepStrictEqual(c.unanswered, [P]); assert.ok(Date.now() - t0 < 1500, 'tardó ' + (Date.now() - t0)); ok('una página colgada ⇒ no frena (corta por timeout) y queda como "sin respuesta"');
  c = await S._siblingCheckForCreate('NUEVO', {}, getterFrom({ [P]: 'down', [K]: '500' }));
  assert.strictEqual(c.conflict, null); assert.ok(/No pude confirmar con picaroja\.com, picarojaok\.com/.test(c.warning) && /NUEVO/.test(c.warning)); ok('caída / error 500 ⇒ se crea con aviso que nombra las páginas');
  c = await S._siblingCheckForCreate('NUEVO', {}, getterFrom({ [P]: 'html', [K]: { exists: false } }));
  assert.ok(c.warning && /picaroja\.com/.test(c.warning) && !/picarojaok/.test(c.warning)); ok('respuesta que no es la del endpoint (HTML de Cloudflare) ⇒ cuenta como sin respuesta');
  c = await S._siblingCheckForCreate('PR500', {}, getterFrom({ [P]: 'down', [K]: { exists: true, active: true } }));
  assert.strictEqual(c.conflict, 'picarojaok.com'); assert.strictEqual(c.warning, null); ok('conflicto en una aunque otra esté caída ⇒ se rechaza');
  c = await mk({}, [R], 'https://rapidogirox.com', 'https://rapidogirox.com')._siblingCheckForCreate('X12', {}, () => { throw new Error('no debería preguntar'); });
  assert.deepStrictEqual([c.conflict, c.warning, c.sites], [null, null, []]); ok('la lista sólo tiene a este servidor ⇒ no pregunta a nadie');

  // El alta de campaña: chequeo después del duplicado local y antes de crear; 409 con el mensaje pedido; aviso en la respuesta.
  const post = slice(src, "app.post('/api/admin/campaigns', authMiddleware", "app.put('/api/admin/campaigns/:code'", 'el alta de campaña');
  const iLocal = post.indexOf("Campaign.findOne({ code: normalizedCode })"), iSib = post.indexOf('_siblingCheckForCreate(normalizedCode, req)'), iCreate = post.indexOf('Campaign.create(');
  assert.ok(iLocal > 0 && iSib > iLocal && iCreate > iSib); ok('alta: base propia → otras páginas → crear');
  assert.ok(/status\(409\)\.json\(\{ error: `Ese código ya existe en \$\{sib\.conflict\}: usá otro\.`/.test(post)); ok('alta: 409 "Ese código ya existe en <dominio>: usá otro."');
  assert.ok(/res\.status\(201\)\.json\(\{ campaign: out, skipped: pubSkipped, siblingWarning \}\)/.test(post)); ok('alta: el aviso vuelve al panel');
  assert.ok(/siblingWarning = 'No pude consultar/.test(post)); ok('alta: si el chequeo explota, se crea igual con aviso');
  const put = slice(src, "app.put('/api/admin/campaigns/:code'", "// POST /api/admin/campaigns/:code/test-jugaygana-creds", 'la edición');
  assert.ok(!/update\.code\b/.test(put)); ok('edición: el código es inmutable (no hay renombrado que chequear)');
  // Config del panel
  assert.ok(/const OWNER_ONLY_MUTATIONS = \[[\s\S]*?\/\^\\\/api\\\/admin\\\/sibling-sites\$\/i[\s\S]*?\];/.test(src)); ok('B5: /api/admin/sibling-sites en OWNER_ONLY_MUTATIONS');
  const ownerList = slice(src, 'const OWNER_ONLY_MUTATIONS = [', '];\nconst adminMiddleware', 'OWNER_ONLY_MUTATIONS');
  const OWN = new Function('return [' + ownerList.slice(ownerList.indexOf('[') + 1) + '];')();
  assert.ok(OWN.some((re) => re.test('/api/admin/sibling-sites')) && !OWN.some((re) => re.test('/api/admin/public-base-url'))); ok('B5: la regla cubre sibling-sites (y no toca otras)');
  assert.ok(/canEdit: req\.user\.role === 'admin' && _isPanelOwner\(req\) \}\); \/\/ #1172b/.test(src)); ok('B5: el panel sólo deja editar al dueño');
  assert.ok(/res\.setHeader\('Cache-Control', 'no-store'\)/.test(routeSrc) && !/max-age/.test(routeSrc)); ok('B7: campaign-exists con Cache-Control no-store');
  assert.ok(/landingExistsLimiter = rateLimit\(\{[\s\S]*?LANDING_EXISTS_MAX_PER_IP_MIN \|\| 300\)/.test(src)); ok('M2: límite por IP 300/min (CGNAT)');
  assert.ok(/bad\.slice\(0, 3\)\.map\(\(t\) => String\(t\)\.replace\(\/\[\^A-Za-z0-9:\/\._-\]\/g, ''\)/.test(src)); ok('B8: el 400 no devuelve el texto del usuario sin limpiar');
  const iCfg = src.indexOf("app.post('/api/admin/sibling-sites'"), iAuth = src.indexOf('const authMiddleware = ');
  assert.ok(iCfg > iAuth && iAuth > 0); ok('config del panel: ruta después de authMiddleware (TDZ)');
  assert.ok(/app\.post\('\/api\/admin\/sibling-sites'[\s\S]{0,200}req\.user\.role !== 'admin'/.test(src)); ok('config del panel: sólo admin general');
  const adminJs = fs.readFileSync(path.join(root, 'public', 'adminprivado2026', 'admin.js'), 'utf8');
  assert.ok(/window\.saveSiblingSites = saveSiblingSites/.test(adminJs) && /data\.siblingWarning/.test(adminJs)); ok('panel: tarjeta + aviso al crear');
  assert.ok(/showToast\(escapeHtml\(j\.error \|\| 'No se pudo guardar'\), 'error'\); return; \} \/\/ #1172b/.test(adminJs)); ok('B8: el panel escapa el error de Otras páginas');

  finished = true;
  console.log(`\n${n} casos OK`);
})().catch((e) => { console.error('❌', e && e.stack || e); process.exit(1); });
