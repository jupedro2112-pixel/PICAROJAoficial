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
  const L = new Function(pure + '\nreturn { hostBackend, pickBackend };')();
  const A = (exists, active) => ({ exists, active });
  const list = [P, R, K];
  // done=true
  assert.strictEqual(L.pickBackend(list, [A(false, false), A(true, true), A(false, false)], true, 'landing.com'), R); ok('activa sólo en rapidogirox ⇒ rapidogirox');
  assert.strictEqual(L.pickBackend(list, [A(true, true), A(true, true), A(true, true)], true, 'landing.com'), P); ok('activa en varias ⇒ la primera de la lista');
  assert.strictEqual(L.pickBackend(list, [A(true, true), A(true, true), A(false, false)], true, 'www.autogiroxcomp.com'), P); ok('activa en varias ⇒ la primera de la lista aunque el dominio sea de rapido');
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

  // Elección completa (chooseBackend) con fetch / location simulados.
  const flow = slice(landing, "  var API_BASE = hostBackend(location.hostname)", '// <<< #1172 chooseBackend', 'chooseBackend');
  assert.ok(/var TIMEOUT_MS = 4000;/.test(flow)); ok('timeout de la landing = 4 s');
  const runFlow = (opts) => new Promise((resolve) => {
    const calls = []; const t0 = Date.now();
    const fakeFetch = (url) => {
      calls.push(url);
      const base = url.split('/api/')[0];
      const beh = opts.backends[base];
      return new Promise((res, rej) => {
        if (beh === 'hang') return; // nunca contesta (sólo el timeout lo corta)
        setTimeout(() => {
          if (beh === 'down') return rej(new Error('net'));
          res({ ok: true, json: async () => beh });
        }, (opts.delay && opts.delay[base]) || 5);
      });
    };
    const loc = { hostname: opts.hostname || 'landing.com', search: opts.search || '', pathname: opts.pathname || '/PR500' };
    const code = flow.replace('var TIMEOUT_MS = 4000;', 'var TIMEOUT_MS = 150;') + '\nreturn { onApi: onApi, get: function () { return API_BASE; } };';
    const api = new Function('BACKENDS', 'API_BASE_DEFAULT', 'location', 'fetch', 'URLSearchParams', 'AbortController', 'resolveCampaign', 'hostBackend', 'pickBackend', code)(
      BACKENDS, BACKENDS[0], loc, fakeFetch, URLSearchParams, AbortController,
      () => { const q = new URLSearchParams(loc.search); const c = q.get('p'); if (c) return c; const s = loc.pathname.replace(/^\/+/, '').split('/')[0]; return /^[A-Za-z0-9_-]{3,40}$/.test(s) ? s : ''; },
      L.hostBackend, L.pickBackend);
    api.onApi((b) => resolve({ base: b, calls, ms: Date.now() - t0 }));
  });
  let r = await runFlow({ backends: { [P]: { exists: false, active: false }, [R]: { exists: true, active: true }, [K]: { exists: false, active: false } } });
  assert.strictEqual(r.base, R); assert.strictEqual(r.calls.length, 3); assert.ok(r.calls.every((u) => /\/api\/landing\/campaign-exists\?c=PR500$/.test(u))); ok('flujo: pregunta a los 3 con el código en mayúsculas y elige rapidogirox');
  r = await runFlow({ backends: { [P]: 'hang', [R]: { exists: true, active: true }, [K]: { exists: false, active: false } } });
  assert.strictEqual(r.base, R); assert.ok(r.ms < 1000, 'tardó ' + r.ms); ok('flujo: picaroja colgado ⇒ elige igual al vencer el timeout (no bloquea más que eso)');
  r = await runFlow({ backends: { [P]: { exists: true, active: true }, [R]: 'hang', [K]: 'hang' } });
  assert.strictEqual(r.base, P); assert.ok(r.ms < 100, 'tardó ' + r.ms); ok('flujo: la 1ª activa decide sin esperar a las colgadas');
  r = await runFlow({ backends: { [P]: 'down', [R]: 'down', [K]: 'down' }, hostname: 'www.autogiroxcomp.com' });
  assert.strictEqual(r.base, R); ok('flujo: todos caídos + dominio autogirox ⇒ rapidogirox');
  r = await runFlow({ backends: {}, pathname: '/', search: '' });
  assert.strictEqual(r.base, P); assert.strictEqual(r.calls.length, 0); ok('flujo: sin código ⇒ como antes, sin preguntar a nadie');
  r = await runFlow({ backends: {}, pathname: '/', hostname: 'rapidolanding.com' });
  assert.strictEqual(r.base, R); assert.strictEqual(r.calls.length, 0); ok('flujo: sin código y dominio rapido ⇒ rapidogirox como antes');
  r = await runFlow({ backends: { [P]: { exists: true, active: true } }, search: '?api=https://rapidogirox.com' });
  assert.strictEqual(r.base, R); assert.strictEqual(r.calls.length, 0); ok('flujo: ?api= de la lista fuerza ese servidor sin preguntar');
  r = await runFlow({ backends: { [P]: { exists: true, active: true }, [R]: { exists: false, active: false }, [K]: { exists: false, active: false } }, search: '?api=https://malo.com' });
  assert.strictEqual(r.base, P); ok('flujo: ?api= fuera de la lista se ignora');
  r = await runFlow({ backends: {}, search: '?api=https://fabrioctubre.onrender.com' });
  assert.strictEqual(r.base, 'https://fabrioctubre.onrender.com'); ok('flujo: el override de PRUEBA (#553) sigue andando');

  // Nada habla con el servidor fuera de onApi (salvo la consulta de la elección).
  const script = landing.slice(landing.lastIndexOf('<script>'));
  const fetches = script.match(/fetch\((?:API_BASE|base)[^\n]*/g) || [];
  assert.ok(fetches.length >= 5, 'esperaba ≥5 fetch, hay ' + fetches.length);
  const afterChoose = script.slice(script.indexOf('// <<< #1172 chooseBackend'));
  const lines = afterChoose.split('\n');
  lines.forEach((ln, i) => {
    if (/fetch\(API_BASE|location\.href = API_BASE/.test(ln)) {
      const prev = lines.slice(Math.max(0, i - 2), i + 1).join('\n');
      assert.ok(/onApi\(function \(API_BASE\)/.test(prev), 'uso de API_BASE fuera de onApi: ' + ln.trim());
    }
  });
  ok('info, píxel, alta, último acceso y "entrar" esperan la elección (onApi)');
  assert.ok(/if \(!\(dest === API_BASE \|\| String\(dest\)\.indexOf\(API_BASE \+ '\/'\) === 0\)\) dest = API_BASE \+ '\/';/.test(script)); ok('#553: la redirección sólo al servidor elegido');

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
  assert.deepStrictEqual(mk({}, null, null, 'https://www.picaroja.com')._siblingExcludeOwn([P, R, K], {}), [R, K]); ok('se saltea el dominio desde el que se abrió el panel (con o sin www)');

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
  const iCfg = src.indexOf("app.post('/api/admin/sibling-sites'"), iAuth = src.indexOf('const authMiddleware = ');
  assert.ok(iCfg > iAuth && iAuth > 0); ok('config del panel: ruta después de authMiddleware (TDZ)');
  assert.ok(/app\.post\('\/api\/admin\/sibling-sites'[\s\S]{0,200}req\.user\.role !== 'admin'/.test(src)); ok('config del panel: sólo admin general');
  const adminJs = fs.readFileSync(path.join(root, 'public', 'adminprivado2026', 'admin.js'), 'utf8');
  assert.ok(/window\.saveSiblingSites = saveSiblingSites/.test(adminJs) && /data\.siblingWarning/.test(adminJs)); ok('panel: tarjeta + aviso al crear');

  finished = true;
  console.log(`\n${n} casos OK`);
})().catch((e) => { console.error('❌', e && e.stack || e); process.exit(1); });
