/**
 * giroxService.js — Cliente ÚNICO de la plataforma 1girox (Partner API v1.7).
 *
 * Reemplaza a los 4 clientes de JUGAYGANA (jugaygana.js, jugaygana-movements.js,
 * jugayganaService.js, jugayganaPublisherSessions.js). Diferencias de fondo:
 *
 *   - NO hay sesión que renovar: auth por header `X-Api-Key` fijo. Se van login/
 *     ensureSession/invalidateSession, el mutex de login y el pool por publicista.
 *   - NO hay HTML de Cloudflare: la API responde JSON siempre. Se va isHtmlBlocked().
 *   - Los montos van en PESOS (unidad mayor, admite decimales), NO en centavos.
 *     ⚠️ NO multiplicar ×100 en ningún lado — era el gotcha #1 de JUGAYGANA.
 *   - Cargas/retiros/bonos son IDEMPOTENTES por `reference`: reintentar con la misma
 *     reference NO duplica la operación (devuelve duplicate:true con los datos del
 *     original). Es la defensa real contra el doble cobro; ver `_withRetry`.
 *   - Todo va por `username`: 1girox no expone un ID numérico de jugador, así que
 *     `User.jugayganaUserId` NO tiene equivalente (ver giroxSyncStatus en User.js).
 *
 * FORMA DE LAS RESPUESTAS — a propósito, imita la de los clientes viejos para que
 * los ~60 call sites de server.js no tengan que reescribirse:
 *   - operaciones de plata → { success, data: { transfer_id, user_balance_after, ... } }
 *     (server.js lee `result.data?.transfer_id || result.data?.transferId` en 27 lugares
 *      y `result.data?.user_balance_after` como fallback de saldo en 7).
 *   - balance → { success, balance, username, ... }
 *   - errores → { success:false, error:'<texto para el usuario>', code, httpStatus }
 *
 * CONFIG (lazy — se leen en runtime, NUNCA en el require):
 *   GIROX_API_URL   Base URL de la Partner API, sin barra final. La entrega el agente
 *                   junto con la key. Ej: https://api.1girox.com/api/v1
 *   GIROX_API_KEY   Header X-Api-Key (`pk_...`). Va en SSM, jamás en el repo.
 *   GIROX_API_KEY_CONSULTAS  (opcional) key(s) del MISMO agente solo para
 *                   lecturas de stats/netwin — cupo de rate limit propio.
 *                   Una o varias separadas por coma (pool balanceado).
 *   GIROX_PLAY_URL  Sitio de juego al que se manda al cliente (default 1girox.com).
 *
 * ⚠️ Los secrets de SSM se cargan en el bootstrap async, DESPUÉS de que Node resuelve
 * los require() del top de server.js. Por eso acá todo se lee con getters lazy y el
 * cliente axios se construye on-demand — el bug que tienen hoy los 4 clientes viejos,
 * que congelan process.env en consts de módulo (funcionan sólo porque esas vars están
 * en el entorno de EB y no en SSM). Mismo patrón correcto que hgcashService.js:19.
 */
const axios = require('axios');
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const _fileLogger = require('../utils/logger');
// ⚠️ En producción winston escribe SOLO a archivos locales (logs/*.log) que NO
// entran en el bundle de logs de EB → la saturación del limitador, los
// reintentos y los 429 de este cliente eran INVISIBLES para el diagnóstico
// (lag nocturno del 13-15/08: los logs solo mostraban el error del caller).
// Espejo de warn/error a consola: web.stdout.log sí los captura.
const logger = {
  info: function (m) { _fileLogger.info(m); },
  warn: function (m) {
    _fileLogger.warn(m);
    try { console.warn(new Date().toISOString().slice(0, 19).replace('T', ' ') + ' [WARN] ' + m); } catch (_) {}
  },
  error: function (m) {
    _fileLogger.error(m);
    try { console.error(new Date().toISOString().slice(0, 19).replace('T', ' ') + ' [ERROR] ' + m); } catch (_) {}
  }
};

// ============================================================
// CONFIG (lazy)
// ============================================================

// #310: credenciales cargadas desde el PANEL (Config['giroxCredentials'], cifradas) mandan sobre las de env/SSM.
// server.js las inyecta con setCredentialsOverride() al arrancar, cada 60 s y al guardar.
let _credOverride = { baseUrl: null, apiKey: null };
function setCredentialsOverride(o) {
  _credOverride = { baseUrl: o && o.baseUrl ? String(o.baseUrl).trim().replace(/\/+$/, '') : null, apiKey: o && o.apiKey ? String(o.apiKey).trim() : null };
  try { _invalidatePlayer && _invalidatePlayer(); } catch (_) {}
}
// #616: CASINO SIMULADO del entorno de prueba (src/services/giroxSimulator.js). Sólo con RENDER / TESTER_ADMIN_PROMOTE y SIN
// credenciales reales; con una API cargada se apaga solo. Reemplaza únicamente el viaje HTTP de `_request`.
const _sim = require('./giroxSimulator');
function _hasRealCredentials() { return !!((_credOverride.apiKey && _credOverride.baseUrl) || (process.env.GIROX_API_KEY && process.env.GIROX_API_URL)); }
function isSimulated() { return _sim.active({ hasRealCredentials: _hasRealCredentials() }); }
function getCredentialsSource() {
  if (_credOverride.apiKey && _credOverride.baseUrl) return 'panel';
  if (process.env.GIROX_API_KEY && process.env.GIROX_API_URL) return 'env';
  if (isSimulated()) return 'simulado';
  return 'none';
}
function getBaseUrl() {
  if (_credOverride.baseUrl) return _credOverride.baseUrl;
  const raw = process.env.GIROX_API_URL || '';
  return raw.trim().replace(/\/+$/, ''); // sin barra final
}
function getApiKey() {
  return _credOverride.apiKey || process.env.GIROX_API_KEY || null;
}
/** Keys OPCIONALES solo-consultas (`GIROX_API_KEY_CONSULTAS` en SSM, 2026-08-15).
 *  El límite de 1girox es POR KEY (confirmado por su soporte): con keys extra,
 *  las lecturas pesadas (stats/netwin de reembolsos, VIP, referidos, datos)
 *  viajan con cupo PROPIO y no compiten con cargas/retiros/SSO.
 *  Acepta UNA o VARIAS separadas por coma (pool: N keys = N×60/min de lectura;
 *  cada request sale por la key menos cargada del minuto). Sin la env, todo
 *  sigue por la key master como siempre.
 *  ⚠️ TODAS deben crearse bajo el MISMO agente que la master: una key de otro
 *  agente NO VE a los jugadores (mismo motivo del ruteo por publicista). */
/** Parsea la lista de consultas. Cada entrada acepta un techo PROPIO con el
 *  sufijo `:rpm` (POR INSTANCIA, mismo criterio que GIROX_MAX_RPM): la
 *  plataforma subió el límite a 180 solo en ALGUNAS keys (2026-08-15), así
 *  que ya no alcanza un techo parejo. Ej. con 2 instancias, una key de 180 y
 *  una de 60: `pk_aaa:90,pk_bbb:30`. Sin sufijo → GIROX_MAX_RPM.
 *  @returns {Array<{key:string, rpm:number}>} */
/** #1143: número de una variable de entorno, SIEMPRE válido. Un valor mal escrito en AWS ("85/min", "85 por min"…) daba NaN:
 *  la fila del límite no terminaba nunca y todo pedido por esa key quedaba colgado sin error (cargas en "Procesando…"). */
function _numEnv(name, def) {
  const raw = process.env[name];
  if (raw == null || String(raw).trim() === '') return def;
  const n = Number(String(raw).trim());
  if (Number.isFinite(n) && n > 0) return n;
  if (!_numEnv._warned[name]) { _numEnv._warned[name] = 1; try { console.error(`[girox] ⛔ la variable ${name} tiene un valor que no es un número ("${String(raw).slice(0, 20)}") ⇒ se usa ${def}`); } catch (_) {} }
  return def;
}
_numEnv._warned = {};

function _readsKeyConfigs() {
  const raw = process.env.GIROX_API_KEY_CONSULTAS || '';
  return raw.split(',')
    .map((e) => e.trim())
    .filter(Boolean)
    .map((e) => {
      const i = e.lastIndexOf(':');
      if (i > 0) {
        const rpm = Number(e.slice(i + 1));
        if (Number.isFinite(rpm) && rpm > 0) return { key: e.slice(0, i).trim(), rpm };
      }
      return { key: e, rpm: _maxRpm() };
    })
    .filter((c) => c.key);
}

function getReadsKeys() {
  return _readsKeyConfigs().map((c) => c.key);
}

// Techo de las keys de PUBLICISTA (en la plataforma siguen en 60/min): 60 ÷ 2
// instancias. Env propia por si girox se las sube — NO heredan GIROX_MAX_RPM,
// que acompaña a la master (180/min desde el 2026-08-15).
const PUBLISHER_MAX_RPM = _numEnv('GIROX_PUBLISHER_MAX_RPM', 30);

// Overrides POR key de publicista (`GIROX_PUBLISHER_KEY_RPM` = `pk_x:90,pk_y:90`).
// Para cuando 1girox sube el límite de UN publicista puntual (ej. onekey, con
// miles de jugadores) a 180: se le pone su techo propio sin cambiar el del resto.
// Sin la env, todos los publicistas usan PUBLISHER_MAX_RPM.
function _publisherKeyConfigs() {
  const raw = process.env.GIROX_PUBLISHER_KEY_RPM || '';
  return raw.split(',').map((e) => e.trim()).filter(Boolean).map((e) => {
    const i = e.lastIndexOf(':');
    if (i > 0) {
      const rpm = Number(e.slice(i + 1));
      if (Number.isFinite(rpm) && rpm > 0) return { key: e.slice(0, i).trim(), rpm };
    }
    return null;
  }).filter(Boolean);
}

/** Techo de la ventana local para UNA key: consultas → su sufijo `:rpm`;
 *  master → GIROX_MAX_RPM; publicista con override → su rpm; resto de
 *  publicistas → PUBLISHER_MAX_RPM. */
function _laneLimit(laneKey) {
  const cfg = _readsKeyConfigs().find((c) => c.key === laneKey);
  if (cfg) return cfg.rpm;
  if (!laneKey || laneKey === 'master' || laneKey === getApiKey()) return _maxRpm();
  const pub = _publisherKeyConfigs().find((c) => c.key === laneKey);
  if (pub) return pub.rpm;
  return PUBLISHER_MAX_RPM;
}

// ============================================================
// TECHO QUE SE AJUSTA SOLO (#1141, 2026-11-19)
// ============================================================
// Owner: "subí el tope con el código, sin tener que tocar variables en AWS". El techo configurado (GIROX_MAX_RPM, :rpm de consultas,
// publicistas) pasa a ser sólo el PUNTO DE PARTIDA de cada key. Después cada key busca su tope real:
//   · se llenó la ventana y 1girox NO devolvió 429 en los últimos 90 s ⇒ sube 15 % (como mucho cada 20 s) hasta GIROX_HARD_MAX_RPM (480);
//   · 1girox devolvió 429 ⇒ baja al 80 % de lo que venía mandando (nunca más que a 40 % de un saque; piso 15) y espera 90 s antes de volver a subir.
// Así una key que 1girox subió a 180 o a 999 se aprovecha sola, y una de 60 se queda cerca de 60 entre todas las instancias.
// Apagar (volver al techo fijo): GIROX_ADAPTIVE_RPM=0.
const HARD_MAX_RPM = _numEnv('GIROX_HARD_MAX_RPM', 480);
const ADAPT_FLOOR_RPM = 15;
const _dynLimit = new Map(); // lane → { limit, last429, lastRaise }
function _adaptiveOn() { return !/^(0|false|off)$/i.test(String(process.env.GIROX_ADAPTIVE_RPM || '')); }
/** Techo VIGENTE de una key (el ajustado, o el configurado si nunca se movió). */
function _effLimit(lane) {
  const base = _laneLimit(lane);
  if (!_adaptiveOn()) return base;
  const d = _dynLimit.get(lane || 'master');
  return d ? d.limit : base;
}
function _laneLoad(lane) {
  const now = Date.now();
  return (_laneTimestamps.get(lane) || []).filter((t) => now - t < WINDOW_MS).length;
}
/** La ventana se llenó: si 1girox no se quejó hace rato, se sube el techo. */
function _adaptOnFull(lane) {
  if (!_adaptiveOn()) return false;
  const now = Date.now();
  const cur = _effLimit(lane);
  const d = _dynLimit.get(lane) || { limit: cur, last429: 0, lastRaise: 0 };
  if (cur >= HARD_MAX_RPM || now - d.last429 < 90000 || now - d.lastRaise < 20000) return false;
  d.limit = Math.min(HARD_MAX_RPM, Math.ceil(cur * 1.15) + 1);
  d.lastRaise = now;
  _dynLimit.set(lane, d);
  logger.info(`[girox-uso] key ${_keyTag(lane)}: el techo sube solo ${cur} → ${d.limit} por min (1girox no rechazó nada)`);
  return true;
}
/** 1girox devolvió 429: esa key llegó a su tope real ⇒ se baja. */
function _adaptOn429(lane) {
  if (!_adaptiveOn()) return;
  const now = Date.now();
  const cur = _effLimit(lane);
  const d = _dynLimit.get(lane) || { limit: cur, last429: 0, lastRaise: 0 };
  const recent = now - d.last429 < 5000; // una tanda de 429 juntos cuenta una sola vez
  d.last429 = now;
  if (!recent) {
    // #1142: nunca por debajo del 80 % del techo configurado (con 2 instancias el configurado ya es la mitad del cupo real)
    const next = Math.max(ADAPT_FLOOR_RPM, Math.floor(_laneLimit(lane) * 0.8), Math.min(cur, Math.floor(_laneLoad(lane) * 0.9)));
    if (next < cur) logger.warn(`[girox-uso] key ${_keyTag(lane)}: 1girox rechazó por límite ⇒ el techo baja ${cur} → ${next} por min`);
    d.limit = next;
  }
  _dynLimit.set(lane, d);
}

/** Elige la key de consultas con MÁS LUGAR LIBRE (techo − usado) en su
 *  ventana: una key de 180 absorbe proporcionalmente más que una de 60. */
function _pickReadsKey() {
  const configs = _readsKeyConfigs();
  if (configs.length === 0) return null;
  if (configs.length === 1) return configs[0].key;
  const now = Date.now();
  let best = configs[0].key;
  let bestFree = -Infinity;
  for (const c of configs) {
    const arr = _laneTimestamps.get(c.key) || [];
    const load = arr.filter((t) => now - t < WINDOW_MS).length;
    const free = _effLimit(c.key) - load;
    if (free > bestFree) { bestFree = free; best = c.key; }
  }
  return best;
}

/** Elige, de un POOL de keys del MISMO publicista, la que tiene más lugar libre
 *  en su ventana (todas ven a los mismos jugadores → repartir multiplica el
 *  cupo). Usa el techo por-key de _laneLimit (publicistas = PUBLISHER_MAX_RPM). */
function _pickPublisherKey(pool) {
  const keys = (Array.isArray(pool) ? pool : []).filter(Boolean);
  if (keys.length === 0) return null;
  if (keys.length === 1) return keys[0];
  const now = Date.now();
  let best = keys[0], bestFree = -Infinity;
  for (const k of keys) {
    const arr = _laneTimestamps.get(k) || [];
    const load = arr.filter((t) => now - t < WINDOW_MS).length;
    const free = _effLimit(k) - load;
    if (free > bestFree) { bestFree = free; best = k; }
  }
  return best;
}
/** URL pública del casino (la que ve el usuario). */
function getPlayUrl() {
  return (process.env.GIROX_PLAY_URL || 'https://1girox.com').replace(/\/+$/, '');
}
/** true si el cliente está configurado y puede operar. */
function isEnabled() {
  return !!(getBaseUrl() && getApiKey()) || isSimulated(); // #616
}

const TIMEOUT_MS = _numEnv('GIROX_TIMEOUT_MS', 20000);

// Reintentos ante fallas transitorias (5xx / timeout / red / 429).
// La doc recomienda backoff 2s, 5s, 15s reusando SIEMPRE la misma reference.
const RETRY_DELAYS_MS = [2000, 5000, 15000];

// ============================================================
// RATE LIMIT — 60 requests/minuto POR KEY (límite de la API; 429 si se pasa)
// ============================================================
// El límite de la plataforma es POR API KEY (confirmado por soporte 2026-08-15),
// así que el limitador local también ventanea POR KEY: la key de consultas y las
// de publicistas tienen cupo propio y no le comen lugar a la master.
// ⚠️ MULTI-INSTANCIA (AWS EB): este limitador es POR PROCESO. Con N instancias el
// techo real es N×GIROX_MAX_RPM por key, así que el 429 sigue siendo posible →
// por eso además se reintenta respetando Retry-After. Con 2 instancias, poner
// GIROX_MAX_RPM = (límite por key)/2 (ej. 30 con límite 60; 90 si lo suben a 180).
// #1143: se lee en el momento (SSM carga después del require) y siempre es un número válido.
function _maxRpm() { return _numEnv('GIROX_MAX_RPM', 55); }
const WINDOW_MS = 60000;
const MAX_QUEUE_WAIT_MS = 30000; // si hay que esperar más que esto, falla rápido

const _laneTimestamps = new Map(); // apiKey → timestamps de la ventana

function _sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

/** Espera a que haya lugar en la ventana de rate limit DE ESA KEY.
 *  Devuelve false si esperar sería excesivo. */
async function _acquireSlot(laneKey, priority, maxWaitMs) {
  const lane = laneKey || 'master';
  const deadline = Date.now() + (maxWaitMs != null && Number(maxWaitMs) >= 0 ? Number(maxWaitMs) : MAX_QUEUE_WAIT_MS); // #1179 REEMBOLSO-LENTO: el reclamo pide una espera corta
  for (;;) {
    const now = Date.now();
    const arr = (_laneTimestamps.get(lane) || []).filter((t) => now - t < WINDOW_MS);
    let limit = _effLimit(lane); // #1141: techo vigente (se ajusta solo)
    if (!(Number.isFinite(limit) && limit >= 1)) limit = 30; // #1143: nunca un techo inválido
    if (arr.length >= limit && _adaptOnFull(lane)) limit = _effLimit(lane);
    // #1142: la PLATA (carga, retiro, bono) no hace la fila detrás de las consultas de saldo: pasa siempre. Si 1girox la rechaza
    // por límite, se reintenta sola con la misma reference.
    if (arr.length < limit || priority) {
      arr.push(now);
      _laneTimestamps.set(lane, arr);
      return true;
    }
    _laneTimestamps.set(lane, arr);
    const oldest = arr[0];
    let waitMs = Math.max(50, WINDOW_MS - (now - oldest) + 25);
    if (!Number.isFinite(waitMs)) waitMs = 1000; // #1143: una espera inválida NUNCA deja el pedido dando vueltas para siempre
    if (!(now + waitMs <= deadline)) return false;
    await _sleep(waitMs);
  }
}

// ============================================================
// MEDIDOR DE USO POR KEY (#1139, 2026-11-19)
// ============================================================
// Hasta acá sólo se anotaban los pedidos que FALLABAN: con la página saturada no
// había forma de saber cuántos pedidos por minuto salían por cada key ni qué los
// gastaba. Una línea por minuto y por key (sólo si pasó la mitad del techo o hubo
// 429 / sin lugar / cortes), con la key tapada (últimos 4) y el detalle por tipo:
//   [girox-uso] key …ab12 (publicista) 30/30 por min · 429: 4 · sin lugar: 12 ·
//   cortes 20s: 3 · espera máx 28s · session 11, getPlayer 9, refund-daily 6
// Apagar: GIROX_USAGE_LOG=0.
/** Cómo se nombra una key en los logs: el COMIENZO (igual que la muestran el panel y 1girox) + los últimos 4. */
function _keyTag(lane) { const k = String(lane || ''); return k.length > 16 ? `${k.slice(0, 11)}…${k.slice(-4)}` : '(principal)'; }
const _usage = new Map(); // lane → { n, r429, timeouts, noSlot, waitMax, ops: Map }
function _usageOf(lane) {
  let m = _usage.get(lane);
  if (!m) { m = { n: 0, r429: 0, timeouts: 0, noSlot: 0, waitMax: 0, ops: new Map() }; _usage.set(lane, m); }
  return m;
}
function _usageOp(label) { return String(label || '?').split('(')[0].trim().slice(0, 28) || '?'; }
function _laneKind(lane) {
  if (!lane || lane === 'master' || lane === getApiKey()) return 'principal';
  if (getReadsKeys().includes(lane)) return 'consultas';
  return _publisherKeyConfigs().some((c) => c.key === lane) ? 'publicista con techo propio' : 'publicista';
}
function _usageFlush() {
  try {
    if (/^(0|false|off)$/i.test(String(process.env.GIROX_USAGE_LOG || ''))) { _usage.clear(); return; }
    for (const [lane, m] of _usage) {
      const limit = _effLimit(lane);
      if (m.n >= limit * 0.5 || m.r429 || m.noSlot || m.timeouts) {
        const ops = [...m.ops.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k} ${v}`).join(', ');
        logger.warn(`[girox-uso] key ${_keyTag(lane)} (${_laneKind(lane)}) ${m.n}/${limit} por min`
          + ` · 429: ${m.r429} · sin lugar: ${m.noSlot} · cortes ${Math.round(TIMEOUT_MS / 1000)}s: ${m.timeouts}`
          + ` · espera máx ${Math.round(m.waitMax / 1000)}s · ${ops}`);
      }
    }
  } catch (_) { /* el medidor nunca rompe nada */ }
  _usage.clear();
}
const _usageTimer = setInterval(_usageFlush, WINDOW_MS);
if (_usageTimer && _usageTimer.unref) _usageTimer.unref();

// #1142: pedidos que mueven plata (por la etiqueta del log): no esperan lugar en la fila.
const _MONEY_LABEL_RX = /^(deposit|withdraw|bonus|bonusClaim|regalo)\b/i;

// ============================================================
// TRANSPORTE
// ============================================================

// ============================================================
// RUTEO POR DUEÑO DEL JUGADOR (fix 2026-08-05)
// ============================================================
// Los jugadores creados con la key de un PUBLICISTA viven bajo ESE agente en la
// jerarquía de 1girox, y la key MASTER **NO LOS VE** por Partner API (comprobado:
// depositar a un jugador de un sub-agente devolvía player_not_found, aunque el
// panel web sí lo permita). El supuesto viejo de giroxPublisherKeys.js ("cargas y
// retiros van por la master, que opera sobre toda su jerarquía") era FALSO.
//
// server.js inyecta acá un resolver `username → apiKey|null` (lee
// User.giroxOwnerCampaign → Campaign.giroxApiKey, con cache corto). Con eso,
// TODA operación por username firma sola con la key del dueño del jugador —
// cargas, retiros, saldo, stats, SSO, cambio de clave — sin tocar los ~60 call
// sites. null / error del resolver → key master (comportamiento de siempre).
let _keyResolver = null;
function setKeyResolver(fn) { _keyResolver = typeof fn === 'function' ? fn : null; }
// #846: ¿el jugador es de un PUBLICISTA? (server.js lo inyecta). Si lo es, NUNCA se crea al vuelo con otra key: antes, si la key del
// publicista no se resolvía, la master respondía player_not_found, se creaba un jugador GEMELO en la red principal y la carga iba ahí
// (el agente veía "cargado" y en el panel del publicista el saldo seguía en $0).
let _publisherOwned = null;
function setPublisherOwnedCheck(fn) { _publisherOwned = typeof fn === 'function' ? fn : null; }
// #992 (owner 2026-10-28): CUENTA SECUNDARIA (mismo teléfono / celular / notificaciones que otra) ⇒ sin NINGÚN regalo. server.js inyecta
// el chequeo; `creditGift` y `creditUserBalance` lo consultan antes de acreditar un regalo. Devuelve el motivo (string) o null.
// Excepciones con `opts.noGiftGuard`: devoluciones de plata propia (retiro rechazado) y la Bonificación MANUAL del panel.
let _giftGuard = null;
function setGiftGuard(fn) { _giftGuard = typeof fn === 'function' ? fn : null; }
// revisión #1124: si el chequeo falla (base ocupada) NO se regala (antes las secundarias recibían regalos justo en ese momento); el cliente reintenta.
async function _giftBlocked(username) { try { return (_giftGuard && await _giftGuard(String(username))) || null; } catch (_) { return 'no se pudo verificar la cuenta, probá de nuevo'; } }
function _giftBlockedResult(why) { return { success: false, error: 'Cuenta secundaria: sin regalos (' + why + ')', code: 'gifts_blocked', httpStatus: null }; }
async function _isPublisherOwned(username) { try { return !!(_publisherOwned && await _publisherOwned(String(username))); } catch (_) { return false; } }
async function _resolveKeyFor(username) {
  if (!_keyResolver || !username) return null;
  try {
    return (await _keyResolver(String(username))) || null;
  } catch (e) {
    logger.warn(`[girox] keyResolver(${username}) falló: ${e.message} — usando key master`);
    return null;
  }
}

function _headers(apiKeyOverride) {
  return {
    'X-Api-Key': apiKeyOverride || getApiKey(),
    'Content-Type': 'application/json',
    // La doc lo pide explícitamente: evita que los errores vuelvan en HTML.
    Accept: 'application/json'
  };
}

/** Mensajes al usuario final por código de error de 1girox. */
const ERROR_MESSAGES = {
  unauthorized: 'La plataforma rechazó nuestras credenciales. Avisale al soporte.',
  invalid_credentials: 'Usuario o contraseña incorrectos.',
  player_not_found: 'Tu cuenta no existe en la plataforma. Contactá al soporte.',
  insufficient_funds: 'Saldo insuficiente.',
  rollover_locked: 'Tenés un objetivo de apuestas pendiente: todavía no podés retirar ese monto.',
  feature_disabled: 'Esa función no está habilitada en la plataforma.',
  bonus_out_of_range: 'El monto del bono está fuera de los límites permitidos.',
  wallet_not_configured: 'La plataforma está en mantenimiento. Reintentá en unos minutos.'
};

/** Normaliza cualquier error (de red o de la API) a { error, code, httpStatus, retryable }. */
function _normalizeError(e, opLabel) {
  // Error de red / timeout / DNS: sin response.
  if (!e.response) {
    const isTimeout = e.code === 'ECONNABORTED' || /timeout/i.test(e.message || '');
    return {
      error: isTimeout
        ? 'La plataforma está demorada. Reintentá en un momento.'
        : 'No se pudo conectar con la plataforma. Reintentá en un momento.',
      code: e.code || 'network_error',
      httpStatus: null,
      retryable: true,
      detail: `${opLabel}: ${e.code || ''} ${e.message || ''}`.trim()
    };
  }

  const httpStatus = e.response.status;
  const body = e.response.data || {};
  const apiCode = (body.error && body.error.code) || body.code || null;
  const apiMessage = (body.error && body.error.message) || body.message || null;

  // 422 de validación estilo Laravel: { message, errors: {campo: [...]} }
  let validationDetail = null;
  if (httpStatus === 422 && body.errors && typeof body.errors === 'object') {
    validationDetail = Object.entries(body.errors)
      .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
      .join(' | ');
  }

  const friendly =
    ERROR_MESSAGES[apiCode] ||
    apiMessage ||
    validationDetail ||
    `Error de la plataforma (HTTP ${httpStatus}).`;

  return {
    error: friendly,
    code: apiCode || `http_${httpStatus}`,
    httpStatus,
    // 429 y 5xx son transitorios. 503 wallet_not_configured la doc pide reintentarlo
    // con la MISMA reference. 4xx de negocio (saldo, rollover, validación) NO.
    retryable: httpStatus === 429 || httpStatus >= 500,
    retryAfterMs: _parseRetryAfter(e.response.headers),
    detail: `${opLabel}: HTTP ${httpStatus} ${JSON.stringify(body).slice(0, 300)}`,
    body
  };
}

function _parseRetryAfter(headers) {
  if (!headers) return null;
  const raw = headers['retry-after'] || headers['Retry-After'];
  if (!raw) return null;
  const secs = Number(raw);
  return Number.isFinite(secs) ? Math.min(secs * 1000, 60000) : null;
}

/**
 * Ejecuta una request contra la Partner API con rate limit + reintentos.
 * Devuelve { ok:true, data } | { ok:false, ...normalizedError }.
 *
 * @param {object} opts
 * @param {'get'|'post'|'put'} opts.method
 * @param {string} opts.path            path relativo, ej. `/players/juan/deposit`
 * @param {object} [opts.body]
 * @param {string} opts.label           etiqueta para los logs
 * @param {boolean} [opts.retryable]    si false, no reintenta (operaciones sin idempotencia)
 * @param {string} [opts.username]      jugador objetivo → el resolver decide con qué key firmar
 * @param {string} [opts.apiKey]        key explícita (gana sobre el resolver; para el batch)
 * @param {boolean} [opts.readOnly]     lectura pura → si hay key de consultas y la request
 *                                      iría por la MASTER, firma con la de consultas (cupo aparte)
 */
async function _request({ method, path, body, label, retryable = true, username = null, apiKey = null, readOnly = false, timeoutMs = null, maxQueueWaitMs = null }) {
  if (!isEnabled()) {
    logger.error('[girox] GIROX_API_URL / GIROX_API_KEY no configurados');
    return { ok: false, error: 'La plataforma no está configurada. Avisale al soporte.', code: 'not_configured', httpStatus: null };
  }
  if (isSimulated()) { // #616: entorno de prueba sin API ⇒ casino simulado (misma forma de respuesta)
    const r = await _sim.handle({ method, path, body, playUrl: getPlayUrl() });
    if (!r.ok) logger.warn(`[girox-sim] ${label}: ${r.code}`);
    return r;
  }

  // Se resuelve UNA vez (no por reintento): la key del dueño no cambia en medio.
  let keyOverride = apiKey || await _resolveKeyFor(username);
  // Pool de keys del publicista: si el resolver devolvió un ARRAY (varias keys
  // del mismo publicista, todas ven a los mismos jugadores), se elige la que
  // tiene más lugar libre → reparte la carga. Se elige UNA vez (antes de los
  // reintentos) para no romper la idempotencia por reference.
  if (Array.isArray(keyOverride)) keyOverride = _pickPublisherKey(keyOverride);
  // #1139: una key de publicista guardada con un espacio de más, o que es la MISMA que la principal, caía en el carril
  // "publicista" (30/min) aunque 1girox la tuviera en 180 ⇒ se limpia y, si es la principal, usa el carril principal.
  if (typeof keyOverride === 'string') {
    keyOverride = keyOverride.trim() || null;
    if (keyOverride && keyOverride === String(getApiKey() || '').trim()) keyOverride = null;
  }
  // Lecturas por el pool de consultas SOLO cuando iría por la master: la key de
  // un publicista es la única que ve a SUS jugadores, no se puede reemplazar.
  if (!keyOverride && readOnly) keyOverride = _pickReadsKey();

  const url = `${getBaseUrl()}${path}`;
  let lastErr = null;

  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    if (attempt > 0) {
      const wait = lastErr && lastErr.retryAfterMs ? lastErr.retryAfterMs : RETRY_DELAYS_MS[attempt - 1];
      logger.warn(`[girox] ${label} — reintento ${attempt}/${RETRY_DELAYS_MS.length} en ${wait}ms (${lastErr && lastErr.code})`);
      await _sleep(wait);
    }

    const _lane = keyOverride || getApiKey();
    const _um = _usageOf(_lane);
    const _t0 = Date.now();
    const _gotSlot = await _acquireSlot(_lane, _MONEY_LABEL_RX.test(String(label || '')), maxQueueWaitMs);
    const _waited = Date.now() - _t0;
    if (_waited > _um.waitMax) _um.waitMax = _waited;
    if (_gotSlot) { _um.n++; const _op = _usageOp(label); _um.ops.set(_op, (_um.ops.get(_op) || 0) + 1); } else _um.noSlot++;
    if (!_gotSlot) {
      logger.warn(`[girox] ${label} — rate limit local saturado (${_effLimit(keyOverride || getApiKey())}/min${keyOverride && getReadsKeys().includes(keyOverride) ? ', key consultas' : ''}), abortando`);
      return { ok: false, error: 'La plataforma está saturada. Reintentá en un minuto.', code: 'rate_limited_local', httpStatus: null };
    }

    try {
      const resp = await axios({
        method,
        url,
        data: body,
        headers: _headers(keyOverride),
        timeout: (Number(timeoutMs) > 0 ? Number(timeoutMs) : TIMEOUT_MS), // #1178 VIP-PARCIAL: una lectura lenta puede pedir más espera (opt-in)
        proxy: false
      });
      return { ok: true, data: resp.data || {}, httpStatus: resp.status };
    } catch (e) {
      lastErr = _normalizeError(e, label);
      if (lastErr.httpStatus === 429 || lastErr.code === 'RATE_LIMITED') { _um.r429++; _adaptOn429(_lane); }
      else if (lastErr.code === 'ECONNABORTED') _um.timeouts++;
      // Log sin exponer la key ni la password del body.
      logger.warn(`[girox] ${lastErr.detail}`);
      if (!retryable || !lastErr.retryable || attempt === RETRY_DELAYS_MS.length) {
        return { ok: false, ...lastErr };
      }
    }
  }
  return { ok: false, ...(lastErr || { error: 'Error desconocido', code: 'unknown', httpStatus: null }) };
}

// ============================================================
// HELPERS DE DOMINIO
// ============================================================

/**
 * Reglas de username de 1girox: 3-18 caracteres, sólo letras/números/guion bajo.
 * ⚠️ MIGRACIÓN: hay que correr esto sobre TODA la base antes de migrar — cualquier
 * usuario que no pase NO se puede crear en 1girox y necesita decisión manual.
 * @returns {{valid:boolean, reason?:string}}
 */
function validateUsername(username) {
  const u = String(username || '');
  if (u.length < 3) return { valid: false, reason: 'menos de 3 caracteres' };
  if (u.length > 18) return { valid: false, reason: `${u.length} caracteres (máximo 18)` };
  if (!/^[A-Za-z0-9_]+$/.test(u)) return { valid: false, reason: 'tiene caracteres no permitidos (sólo letras, números y _)' };
  return { valid: true };
}

/** Normaliza el monto a pesos con 2 decimales. Devuelve null si es inválido. */
function _normalizeAmount(amount) {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100) / 100; // 2 decimales, SIN convertir a centavos
}

/**
 * Arma la respuesta de una operación de plata con la MISMA forma que los clientes
 * viejos, para no tocar los 27 call sites que leen data.transfer_id / user_balance_after.
 */
function _moneyResult(data) {
  const op = data.operation || {};
  return {
    success: true,
    duplicate: !!data.duplicate,
    data: {
      // compat: server.js lee `transfer_id || transferId` en todos lados
      transfer_id: op.ledger_id != null ? String(op.ledger_id) : (op.reference || null),
      transferId: op.ledger_id != null ? String(op.ledger_id) : (op.reference || null),
      user_balance_after: data.balance != null ? Number(data.balance) : undefined,
      // datos propios de 1girox
      reference: op.reference || null,
      ledger_id: op.ledger_id != null ? Number(op.ledger_id) : null,
      type: op.type || null,
      created_at: op.created_at || null,
      duplicate: !!data.duplicate,
      wagering: data.wagering || null
    }
  };
}

/** Extrae el desglose de saldo de un objeto `player`. */
function _playerBalances(player) {
  const balance = player.balance != null ? Number(player.balance) : 0;
  const w = player.wagering || null;
  return {
    balance,
    // `available` = lo único RETIRABLE si el feat de rollover está activo.
    // Sin rollover, 1girox no manda `wagering` → disponible == balance.
    available: w && w.available != null ? Number(w.available) : balance,
    // Bloqueado por objetivos de apuesta pendientes.
    locked: w && w.locked != null ? Number(w.locked) : 0,
    bonusLocked: w && w.bonus_locked != null ? Number(w.bonus_locked) : 0,
    // BONOS A RECLAMAR (Partner API v1.7, 2026-07-31): un bono que cumplió su
    // objetivo —o que se otorgó con multiplier 0— YA NO se libera solo. Queda
    // bloqueado hasta que el jugador lo reclama en el casino (el "regalito" del
    // header). Si esto es > 0, el usuario tiene plata esperándolo que no ve en su
    // saldo disponible: conviene avisárselo.
    claimableTotal: w && w.claimable_total != null ? Number(w.claimable_total) : 0,
    claimable: (w && Array.isArray(w.claimable)) ? w.claimable : [],
    wagering: w
  };
}

// ============================================================
// JUGADORES — alta, consulta, credenciales
// ============================================================

/**
 * Crea un jugador en 1girox. POST /players
 * @returns { success, player } | { success:false, error, code, alreadyExists? }
 */
async function createPlatformUser({ username, password }) {
  const check = validateUsername(username);
  if (!check.valid) {
    return { success: false, error: `Usuario inválido para la plataforma: ${check.reason}`, code: 'invalid_username' };
  }
  if (!password || String(password).length < 6) {
    return { success: false, error: 'La contraseña debe tener al menos 6 caracteres', code: 'invalid_password' };
  }

  const r = await _request({
    method: 'post',
    path: '/players',
    body: { username: String(username), password: String(password) },
    label: `createPlayer(${username})`,
    username
  });

  if (r.ok) return { success: true, player: (r.data && r.data.player) || null };

  // Username ya tomado → la API lo devuelve como 422 de validación. Lo tratamos como
  // "ya existe" (no es un error para syncUserToPlatform).
  if (r.httpStatus === 422 && /username/i.test(JSON.stringify(r.body || {}))) {
    return { success: false, error: r.error, code: 'username_taken', alreadyExists: true };
  }
  return { success: false, error: r.error, code: r.code, httpStatus: r.httpStatus };
}

// ============================================================
// CACHE CORTO + COALESCING de la lectura de jugador (2026-08-16)
// ============================================================
// PORQUÉ: getUserInfoByName (y getUserBalance, que la usa) es el punto MÁS
// consultado del cliente — la PWA pollea el saldo de cada usuario online, y
// además lo leen los guards de bono, el status de reembolsos, etc. Para
// jugadores de PUBLICISTA todo eso va por la ÚNICA key de ese publicista
// (30/min) → con pocos usuarios online se satura y TODO lo de ellos (ver saldo,
// acreditar bono, cargar) se relentiza. Causa raíz del lag reportado (logs
// 2026-08-16: 98/124 saturaciones eran `getPlayer`, carril de publicista).
//
// SOLUCIÓN: cache de pocos segundos por username + coalescing de llamadas en
// vuelo → girox se consulta ~1 vez por usuario por ventana, por más que N cosas
// pidan el saldo a la vez. SIN staleness peligroso:
//   • Se INVALIDA en cada operación de plata del usuario (deposit/withdraw/
//     bonus/claim) → toda lectura POST-cambio es fresca.
//   • TTL corto (default 8s) → un cambio externo (jugó en el casino) se refleja
//     en ≤8s (y el poll real es más lento que eso, así que igual llega fresco).
//   • Solo se cachean lecturas EXITOSAS — nunca null/errores transitorios.
//   • La plataforma sigue siendo la verdad para el DÉBITO real (el retiro/carga
//     los valida girox server-side); el cache es solo para LECTURA/display.
const PLAYER_CACHE_TTL_MS = _numEnv('GIROX_PLAYER_CACHE_MS', 8000);
const PLAYER_STALE_MS = _numEnv('GIROX_PLAYER_STALE_MS', 180000);
/** true si la key por la que sale ese jugador está al 70 % o más de su techo en el último minuto. */
async function _laneBusyFor(username) {
  try {
    let k = await _resolveKeyFor(username);
    const lanes = (Array.isArray(k) ? k : [k]).map((x) => (typeof x === 'string' && x.trim()) || getApiKey()).filter(Boolean);
    return lanes.length > 0 && lanes.every((l) => _laneLoad(l) >= _effLimit(l) * 0.7);
  } catch (_) { return false; }
}
const _playerCache = new Map();        // usernameLower → { data, ts }
const _playerInflight = new Map();     // usernameLower → Promise<data|null>
const _playerInvalidatedAt = new Map(); // usernameLower → ts de la última invalidación

// Cache de stats/netwin (getPlayerStats) — status de reembolso. Ver getPlayerStats.
const STATS_CACHE_TTL_MS = _numEnv('GIROX_STATS_CACHE_MS', 90000);
const _statsCache = new Map();         // "user|from|to" → { data, ts }
// #1003 (velocidad): un rango YA CERRADO (termina antes de hoy, hora ART) no cambia ⇒ 30 min; y dos pedidos iguales a la vez salen UNA vez.
const STATS_CLOSED_TTL_MS = _numEnv('GIROX_STATS_CLOSED_CACHE_MS', 30 * 60000);
const _statsInflight = new Map();
// #1179 REEMBOLSO-LENTO (réplica #278 de BUFFALOGIROX): ÚLTIMA lectura buena por clave, SIN vencimiento, solo para MOSTRAR
// (opts.staleOk). La pantalla de reembolsos de los jugadores que más juegan pedía todo el mes anterior y se cortaba a los 20 s ⇒ el
// perfil mostraba $0. Los rangos del perfil son períodos CERRADOS: mostrar la última lectura buena es lo correcto. Tope de tamaño
// (borra la más vieja). NUNCA se usa para pagar: los reclamos piden `fresh:true` y no pasan staleOk.
const _statsLastGood = new Map();
const STATS_LAST_GOOD_MAX = 20000;
// Con una lectura buena guardada la pantalla la recibe AL INSTANTE y, si tiene más de 10 min, se refresca en segundo plano (una sola
// vez por clave a la vez, un solo intento de 50 s; si falla, no se reintenta antes de 3 min por clave). Sin lectura guardada: UNA
// lectura larga de fondo por clave (50 s, sin reintentos); la pantalla la espera ~18 s y si no llegó contesta sin dato
// (`code:'pending'`) mientras la lectura sigue y deja guardado el valor para la próxima apertura.
const STATS_LAST_GOOD_REFRESH_MS = 10 * 60 * 1000;
const STATS_BG_TIMEOUT_MS = 50000;
const STATS_SCREEN_WAIT_MS = 18000;
const STATS_REFRESH_FAIL_COOLDOWN_MS = 3 * 60 * 1000;
const _statsRefreshing = new Set();
const _statsRefreshFailAt = new Map();
const _statsLongReads = new Map(); // statsKey → promesa de la lectura larga en vuelo

/** Borra el saldo cacheado de un usuario (se llama tras cada operación de plata)
 *  y registra CUÁNDO se invalidó, para que una lectura que venía en vuelo no
 *  vuelva a cachear el valor viejo después (ver _maybeCachePlayer). */
function _invalidatePlayer(username) {
  const k = String(username || '').toLowerCase();
  _playerCache.delete(k);
  _playerInvalidatedAt.set(k, Date.now());
}

/** Cachea SOLO si ninguna operación de plata invalidó a este usuario DESPUÉS de
 *  que la lectura arrancó. Evita la race: una lectura en vuelo cuando se
 *  acreditó/retiró NO debe escribir el saldo pre-operación en el cache. */
function _maybeCachePlayer(key, data, startTs) {
  if (!data) return; // solo se cachea el éxito
  if ((_playerInvalidatedAt.get(key) || 0) >= startTs) return; // invalidado mientras leíamos
  _playerCache.set(key, { data, ts: Date.now() });
}

// Prune periódico: el cache y los timestamps de invalidación crecen ~1 entrada
// por usuario consultado. Cada 60s se limpian los vencidos. `.unref()` para no
// mantener vivo el proceso solo por este timer.
const _playerCachePrune = setInterval(() => {
  const now = Date.now();
  for (const [k, v] of _playerCache) if (now - v.ts >= Math.max(PLAYER_CACHE_TTL_MS, PLAYER_STALE_MS)) _playerCache.delete(k);
  for (const [k, v] of _statsCache) if (now - v.ts >= Math.max(STATS_CACHE_TTL_MS, STATS_CLOSED_TTL_MS)) _statsCache.delete(k); // #1003: los cerrados viven 30 min
  // Los timestamps de invalidación se guardan más tiempo que la peor lectura en
  // vuelo posible (timeout + reintentos ~80s) para no reactivar la race.
  for (const [k, ts] of _playerInvalidatedAt) if (now - ts >= 300000) _playerInvalidatedAt.delete(k);
}, 60000);
if (_playerCachePrune.unref) _playerCachePrune.unref();

/** Lectura CRUDA del jugador contra girox (sin cache). */
async function _fetchUserInfo(username) {
  const r = await _request({
    method: 'get',
    path: `/players/${encodeURIComponent(String(username))}`,
    label: `getPlayer(${username})`,
    username
  });
  if (!r.ok) return null; // player_not_found o cualquier fallo → null (contrato de siempre)
  const player = (r.data && r.data.player) || null;
  if (!player) return null;
  const bal = _playerBalances(player);
  return {
    // Desde la Partner API v1.8 el ID numérico del jugador VIENE en la respuesta.
    id: player.id != null ? Number(player.id) : null,
    username: player.username || String(username),
    email: player.email || null,
    active: player.active !== false,
    balance: bal.balance,
    available: bal.available,
    locked: bal.locked,
    bonusLocked: bal.bonusLocked,
    claimableTotal: bal.claimableTotal,
    claimable: bal.claimable,
    wagering: bal.wagering,
    createdAt: player.created_at || null
  };
}

/**
 * Consulta un jugador (datos + saldo + desglose de rollover). GET /players/{username}
 * Con cache corto + coalescing (ver bloque de arriba).
 * @param {object} [opts]
 * @param {boolean} [opts.fresh] SALTEA el cache de lectura y el coalescing — para
 *   DECISIONES DE PLATA que necesitan el saldo exacto del momento (delta de un
 *   retiro, guard bono-sobre-bono). Igual refresca el cache para las lecturas de
 *   display siguientes. Las lecturas de display (poll, status) NO lo pasan.
 * @returns { username, balance, available, wagering, email, active, id } | null si no existe
 */
async function getUserInfoByName(username, opts = {}) {
  const key = String(username || '').toLowerCase();
  if (!key) return null;

  if (opts && opts.fresh) {
    // Lectura garantizada fresca (no lee cache ni se une a una en vuelo), pero
    // actualiza el cache para las de display que vengan después.
    const startTs = Date.now();
    const data = await _fetchUserInfo(username);
    _maybeCachePlayer(key, data, startTs);
    return data;
  }

  const cached = _playerCache.get(key);
  if (cached && (Date.now() - cached.ts) < PLAYER_CACHE_TTL_MS) return cached.data;
  // #1142 (logs 2026-11-19: la key del publicista se iba en leer saldos, getPlayer = la mitad de los pedidos): con la key EXIGIDA
  // (70 % del techo o más) una lectura de PANTALLA usa el saldo guardado de hasta 3 min en vez de hacer fila. Las decisiones de plata
  // piden {fresh:true} y cada carga / retiro / bono borra lo guardado, así que el saldo que cambió se lee de nuevo.
  if (cached && (Date.now() - cached.ts) < PLAYER_STALE_MS && await _laneBusyFor(username)) return cached.data;

  // Coalescing: si ya hay una lectura EN VUELO para este usuario, se comparte
  // (no se dispara otra request a girox).
  const inflight = _playerInflight.get(key);
  if (inflight) return inflight;

  const startTs = Date.now();
  const p = (async () => {
    const data = await _fetchUserInfo(username);
    _maybeCachePlayer(key, data, startTs);
    return data;
  })();
  _playerInflight.set(key, p);
  try {
    return await p;
  } finally {
    _playerInflight.delete(key);
  }
}

/** @returns {boolean} true si el jugador existe en 1girox. */
async function checkUserExists(username) {
  const info = await getUserInfoByName(username);
  return !!info;
}

/** Lee un jugador con una KEY ESPECÍFICA (sin cache, sin resolver). Sirve para
 *  VALIDAR que una key extra del pool de un publicista ve a sus jugadores antes
 *  de guardarla en el panel. @returns { found:bool, username?, balance? }. */
async function readPlayerWithKey(apiKey, username) {
  if (!apiKey || !username) return { found: false };
  const r = await _request({
    method: 'get',
    path: `/players/${encodeURIComponent(String(username))}`,
    label: `test-key(${username})`,
    apiKey,
    retryable: false
  });
  if (!r.ok) return { found: false, error: r.error, code: r.code };
  const p = (r.data && r.data.player) || null;
  return p ? { found: true, username: p.username, balance: p.balance } : { found: false };
}

/**
 * Chequeo de salud REAL contra la Partner API, para diagnóstico.
 *
 * ⚠️ NO usar `getUserInfoByName` para esto: devuelve `null` ante CUALQUIER fallo
 * (404, 401, timeout…), así que un `null` no distingue "el jugador no existe" de
 * "la key fue rechazada". Ese fue exactamente el falso positivo que hizo que el
 * endpoint de health dijera "la key es válida" mientras el alta de usuarios fallaba
 * con 401. Acá se mira el código de error crudo.
 *
 * Consulta un jugador inexistente: la respuesta ESPERADA es 404 player_not_found.
 * @returns { ok, estado, detalle, httpStatus, code }
 */
async function ping() {
  if (!isEnabled()) {
    return { ok: false, estado: 'sin_configurar', detalle: 'Faltan GIROX_API_URL y/o GIROX_API_KEY' };
  }
  const probe = 'zz_probe_' + Date.now().toString(36).slice(-8);
  const r = await _request({
    method: 'get',
    path: `/players/${probe}`,
    label: `ping(${probe})`,
    retryable: false // diagnóstico: queremos la respuesta cruda, sin esperar reintentos
  });

  if (r.ok) {
    return { ok: false, estado: 'inesperado', detalle: 'Devolvió datos para un jugador que no existe' };
  }
  if (r.code === 'player_not_found' || r.httpStatus === 404) {
    return { ok: true, estado: 'ok', detalle: 'La plataforma responde y la API key es válida', httpStatus: r.httpStatus };
  }
  if (r.code === 'unauthorized' || r.httpStatus === 401) {
    return {
      ok: false,
      estado: 'key_rechazada',
      detalle: 'La plataforma respondió, pero RECHAZÓ la API key (401 unauthorized). ' +
        'O la Base URL es de otra instalación, o la key está inactiva/regenerada.',
      httpStatus: r.httpStatus,
      code: r.code
    };
  }
  return { ok: false, estado: 'error', detalle: r.error, httpStatus: r.httpStatus, code: r.code };
}

/**
 * Crea el jugador si no existe; si ya existe, lo reporta como vinculado.
 * Equivalente a jugaygana.syncUserToPlatform, pero SIN jugayganaUserId (1girox va por username).
 * @returns { success, alreadyExists, platformUsername, player } | { success:false, error, code }
 */
async function syncUserToPlatform({ username, password }) {
  const existing = await getUserInfoByName(username);
  if (existing) {
    return { success: true, alreadyExists: true, platformUsername: existing.username, player: existing };
  }
  const created = await createPlatformUser({ username, password });
  if (created.success) {
    return { success: true, alreadyExists: false, platformUsername: username, player: created.player };
  }
  if (created.alreadyExists) {
    // (owner 2026-09-07, caso gxdaiana323) El nombre está TOMADO en la plataforma
    // pero NUESTRA key no puede leer al jugador (el getUserInfoByName de arriba
    // devolvió null) → es un jugador de OTRA estructura/agente de 1girox (los
    // usernames son únicos para TODA la plataforma, la visibilidad es por rama).
    // "Vincularlo" crearía una cuenta local imposible de operar para siempre
    // (cargas/retiros/SSO → player_not_found). Se RECHAZA: que elija otro nombre.
    return {
      success: false,
      foreignUsername: true,
      code: 'username_taken_foreign',
      error: 'Ese nombre de usuario ya está en uso en la plataforma (pertenece a otra estructura). Elegí otro nombre.'
    };
  }
  return { success: false, error: created.error, code: created.code };
}

/**
 * Valida usuario+contraseña contra la plataforma. POST /players/validate
 * Reemplaza a jugayganaService.loginAsUser (que devolvía un token de sesión).
 * OJO: la API responde 200 con { valid:false } cuando la contraseña es incorrecta.
 * @returns { success, valid, player } | { success:false, error, code }
 */
async function validateCredentials(username, password) {
  const r = await _request({
    method: 'post',
    path: '/players/validate',
    body: { username: String(username), password: String(password) },
    label: `validate(${username})`,
    username
  });
  if (!r.ok) return { success: false, valid: false, error: r.error, code: r.code };
  return { success: true, valid: !!(r.data && r.data.valid), player: (r.data && r.data.player) || null };
}

/**
 * Cambia la contraseña del jugador sin necesitar su sesión (ya lo autenticamos nosotros).
 * PUT /players/{username}/password — cierra todas sus sesiones abiertas en la plataforma.
 * Reemplaza a jugayganaService.changeUserPasswordAsAdmin.
 * @returns { success } | { success:false, error, code }
 */
async function changeUserPassword(username, newPassword) {
  if (!newPassword || String(newPassword).length < 6) {
    return { success: false, error: 'La contraseña debe tener al menos 6 caracteres', code: 'invalid_password' };
  }
  const r = await _request({
    method: 'put',
    path: `/players/${encodeURIComponent(String(username))}/password`,
    body: { password: String(newPassword) },
    label: `changePassword(${username})`,
    username
  });
  if (!r.ok) return { success: false, error: r.error, code: r.code, httpStatus: r.httpStatus };
  return { success: true };
}

// ============================================================
// LOGIN ÚNICO (SSO) — el botón CASINO
// ============================================================

/**
 * Pide un link de acceso directo a la plataforma. POST /players/{username}/session
 *
 * El `redirect_url` lleva un código de UN SOLO USO que vence a los 60 segundos:
 * hay que redirigir al usuario apenas se recibe. NO cachear ni guardar el token.
 *
 * La contraseña es opcional (ya autenticamos al usuario en VIPCARGAS). Sólo se manda
 * si se quiere revalidar.
 *
 * @returns { success, redirectUrl, token } | { success:false, error, code }
 */
async function createSession(username, password = null) {
  const body = {};
  if (password) body.password = String(password);

  const r = await _request({
    method: 'post',
    path: `/players/${encodeURIComponent(String(username))}/session`,
    body,
    label: `session(${username})`,
    username,
    // No es idempotente, pero reintentar sólo emite otro código de un uso: es inocuo.
    retryable: true
  });

  if (!r.ok) return { success: false, error: r.error, code: r.code, httpStatus: r.httpStatus };

  const redirectUrl = r.data && r.data.redirect_url;
  if (!redirectUrl) {
    logger.error(`[girox] session(${username}) — respuesta sin redirect_url: ${JSON.stringify(r.data).slice(0, 200)}`);
    return { success: false, error: 'La plataforma no devolvió el link de acceso.', code: 'no_redirect_url' };
  }
  return { success: true, redirectUrl, token: (r.data && r.data.token) || null };
}

// ============================================================
// PLATA — depósitos, retiros, bonos
// ============================================================
//
// `reference` es la LLAVE DE IDEMPOTENCIA: única por operación. Si se reintenta con
// la misma, 1girox NO duplica (devuelve duplicate:true con la operación original).
// REGLA DE ORO de la doc: ante timeout o error de red, reintentar SIEMPRE con la
// misma reference; nunca generar una nueva para el mismo depósito.
//
// Los call sites deben pasar una reference ESTABLE y persistida (ej. el id de la
// Transaction). Si no se pasa, se genera una acá — cubre los reintentos internos de
// esta llamada, pero NO protege si el usuario/agente reintenta la operación entera.

function _buildReference(prefix, explicit) {
  if (explicit) return String(explicit).slice(0, 100);
  const generated = `${prefix}-${uuidv4()}`;
  logger.warn(`[girox] operación SIN reference estable — se generó ${generated}. ` +
    'Pasar una reference persistida para tener idempotencia real entre requests.');
  return generated;
}

/**
 * Acredita saldo (carga). POST /players/{username}/deposit
 *
 * @param {string} username
 * @param {number} amount        en PESOS (no centavos)
 * @param {string} [description]
 * @param {string} [reference]   llave de idempotencia (RECOMENDADO: id de la Transaction)
 * @param {object} [wagering]    opcional, sólo si el feat "Rollover y Bonos" está activo:
 *                               { multiplier, bonusPercent, bonusAmount, bonusMultiplier }
 * @returns { success, duplicate, data:{ transfer_id, user_balance_after, ... } } | { success:false, error, code }
 */
async function depositToUser(username, amount, description = '', reference = null, wagering = null) {
  const amt = _normalizeAmount(amount);
  if (amt === null) return { success: false, error: 'Monto inválido', code: 'invalid_amount' };

  const body = { amount: amt, reference: _buildReference('dep', reference) };
  if (description) body.description = String(description).slice(0, 500);

  if (wagering) {
    if (wagering.multiplier != null) body.multiplier = Number(wagering.multiplier);
    if (wagering.bonusPercent != null) body.bonus_percent = Number(wagering.bonusPercent);
    if (wagering.bonusAmount != null) body.bonus_amount = Number(wagering.bonusAmount);
    if (wagering.bonusMultiplier != null) body.bonus_multiplier = Number(wagering.bonusMultiplier);
    if (wagering.noBonus) body.no_bonus = true; // #839: que la carga NO herede reglas automáticas de bono del panel de 1girox
  }
  // #846 (owner: "las cargas son cargas; todo bono con rollover ×5"): una carga SIN bono propio no hereda las reglas automáticas del panel
  // de 1girox (1er depósito / código del agente o del publicista, manual v1.12+): si no, una carga "pura" podía llegar con un bono ajeno.
  if (!wagering || (wagering.bonusAmount == null && wagering.bonusPercent == null)) body.no_bonus = true;

  let r = await _request({
    method: 'post',
    path: `/players/${encodeURIComponent(String(username))}/deposit`,
    body,
    label: `deposit(${username}, $${amt}, ref=${body.reference})`,
    username
  });

  // RED DE SEGURIDAD — auto-creación del jugador.
  // JUGAYGANA creaba la cuenta sola dentro del depósito, así que un usuario que
  // existía en VIPCARGAS pero no en la plataforma se arreglaba solo en la primera
  // carga. 1girox NO hace eso: devuelve `player_not_found` y la carga falla.
  // Sin esto, cualquier usuario que se haya creado sin llegar a la plataforma (alta
  // vieja, migración incompleta, caída momentánea de la API) queda imposible de
  // cargar, y el cliente transfirió la plata. Se crea al vuelo y se reintenta UNA vez
  // con la MISMA reference (así el reintento sigue siendo idempotente).
  if (!r.ok && r.code === 'player_not_found' && await _isPublisherOwned(username)) {
    logger.error(`[girox] deposit(${username}) — player_not_found con un jugador de PUBLICISTA: NO se crea al vuelo (iría a otra red). Revisar la API key del publicista.`);
    return { success: false, error: 'El jugador es de un publicista y la plataforma no lo encontró con su key. Revisá la API key del publicista en el panel (Publicistas) antes de cargar.', code: 'publisher_player_not_found', httpStatus: r.httpStatus };
  }
  if (!r.ok && r.code === 'player_not_found') {
    logger.warn(`[girox] deposit(${username}) — el jugador no existe en la plataforma; creándolo al vuelo`);
    // Contraseña random: acá no tenemos la del usuario. No lo deja afuera (al casino
    // se entra por SSO) y la real se sincroniza en su próximo login.
    const provisional = crypto.randomBytes(12).toString('base64url');
    const created = await createPlatformUser({ username, password: provisional });
    if (created.success || created.alreadyExists) {
      r = await _request({
        method: 'post',
        path: `/players/${encodeURIComponent(String(username))}/deposit`,
        body,
        label: `deposit-retry(${username}, $${amt}, ref=${body.reference})`,
        username
      });
    } else {
      logger.error(`[girox] deposit(${username}) — no se pudo crear al jugador: ${created.error}`);
    }
  }

  if (!r.ok) return { success: false, error: r.error, code: r.code, httpStatus: r.httpStatus };

  _invalidatePlayer(username); // el saldo cambió → la próxima lectura debe ser fresca
  const out = _moneyResult(r.data);
  // Caso excepcional documentado: la carga se acreditó pero el bono no.
  const bonusStatus = r.data && r.data.wagering && r.data.wagering.bonus && r.data.wagering.bonus.status;
  if (bonusStatus === 'failed') {
    logger.error(`[girox] deposit(${username}) — la carga se acreditó pero el BONO falló (ref=${body.reference}). ` +
      'NO reintentar el depósito completo: la reference devolvería duplicate. Escalar a soporte de 1girox.');
    out.bonusFailed = true;
  }
  return out;
}

/**
 * Debita saldo (retiro). POST /players/{username}/withdraw
 * Errores de negocio esperables: insufficient_funds, rollover_locked (422).
 * @returns misma forma que depositToUser
 */
async function withdrawFromUser(username, amount, description = '', reference = null) {
  const amt = _normalizeAmount(amount);
  if (amt === null) return { success: false, error: 'Monto inválido', code: 'invalid_amount' };

  const body = { amount: amt, reference: _buildReference('wd', reference) };
  if (description) body.description = String(description).slice(0, 500);

  const r = await _request({
    method: 'post',
    path: `/players/${encodeURIComponent(String(username))}/withdraw`,
    body,
    label: `withdraw(${username}, $${amt}, ref=${body.reference})`,
    username
  });

  if (!r.ok) {
    return {
      success: false,
      error: r.error,
      code: r.code,
      httpStatus: r.httpStatus,
      // El body de rollover_locked trae el desglose — útil para el mensaje al usuario.
      wagering: (r.body && r.body.wagering) || null
    };
  }
  _invalidatePlayer(username); // el saldo cambió → la próxima lectura debe ser fresca
  return _moneyResult(r.data);
}

/**
 * Acredita un bono / premio / reembolso (regalo: reembolsos, ruleta, rakeback, bono
 * de nivel VIP, comisiones de referidos, regalos de lote, código de bienvenida).
 *
 * DEFAULT (sin `opts.multiplier`) = REGALO DIRECTO por `POST /players/{u}/bonus` con
 * `multiplier: 0` (Partner API v1.10+, confirmado en el manual v1.15 §2.9/§2.12):
 *   - queda disponible/RETIRABLE al instante, SIN pasar por el reclamo (el bono 0
 *     "nunca pasa por el claim: se acredita directo");
 *   - NO pisa el bono en curso del jugador (a diferencia de un bono con rollover);
 *   - en el panel de 1girox figura como BONO (ledger `type: "bonus"`), no como Carga.
 * Antes (hasta 2026-09-07) esta rama iba por `/deposit` libre y TODOS los regalos
 * aparecían como "Carga" en el panel del agente, indistinguibles de las cargas reales
 * (reclamo del owner con captura: vip-rf-* y vip-roulette-* como "↑ Carga").
 *
 * 🪦 El comentario viejo decía "NO USAR /bonus: con multiplier 0 queda a reclamar
 * (v1.7)". Eso fue cierto sólo entre la 1.7 y la 1.10 (2026-07-31 → 2026-08-03).
 *
 * FALLBACK AUTOMÁTICO A DEPÓSITO LIBRE (misma reference — en un 422 la plataforma
 * NO mueve plata, así que reusar la reference es seguro): cuando el bono suelto no
 * está habilitado, el 0 no está entre `bonus.multipliers`, el monto queda fuera de
 * `fixed_min/fixed_max` (ej. un reembolso de $1 con fixed_min=2), o la plataforma
 * responde `feature_disabled` / `bonus_out_of_range` / validación 422. La plata
 * SIEMPRE llega; sólo cambia cómo figura en el panel. Errores transitorios (red,
 * 429, 5xx) NO caen al depósito: se devuelven para que el caller reintente con la
 * misma reference (un timeout puede haber acreditado del otro lado).
 *
 * Kill switch sin deploy: `GIROX_GIFT_AS_BONUS=0` → vuelve al depósito libre de antes.
 *
 * Con `opts.multiplier` explícito usa `/bonus` ESTRICTO (sin fallback): con >0 el
 * bono queda bloqueado hasta apostar amount × multiplier, con `claim_required` puede
 * quedar "a reclamar" (los callers hacen claimPendingBonus) y ⚠️ PISA un bono activo
 * previo; con 0 explícito es el mismo regalo directo pero un rechazo se devuelve
 * como error (botón Bonificación del panel, welcome code, lotes).
 *
 * @returns misma forma que depositToUser (+ `creditedAs: 'bonus'|'deposit'`)
 */
async function creditUserBalance(username, amount, reference = null, opts = {}) {
  const amt = _normalizeAmount(amount);
  if (amt === null) return { success: false, error: 'Monto inválido', code: 'invalid_amount' };
  if (!(opts && opts.noGiftGuard)) { const why = await _giftBlocked(username); if (why) { logger.warn(`[girox] regalo a ${username} $${amt} NO acreditado: ${why}`); return _giftBlockedResult(why); } } // #992

  // Multiplier EXPLÍCITO (incluido 0): /bonus estricto, SIN fallback a depósito —
  // lo usan el botón Bonificación del panel, el welcome code cash y los lotes, donde
  // un bonus_out_of_range tiene que verse como error (no convertirse en carga).
  if (opts && opts.multiplier != null) {
    // #1040: `carryOver` (reembolsos, nivel VIP) ⇒ con rollover >0 el bono nuevo PISA al activo: se le suma lo que le quedaba (bonusCarryOver).
    let sendAmt = amt; let carry = 0; let desc = opts.description || ''; let balBefore = null;
    if (opts.carryOver && Number(opts.multiplier) > 0) {
      const co = await bonusCarryOver(username);
      if (!co.ok) return { success: false, error: co.reason, code: 'claim_failed', httpStatus: 503 };
      balBefore = co.balBefore;
      // #1167: arrastre EN PAUSA (lo frenó el control de plata o el dueño) ⇒ este regalo no pisa ni arrastra: va por depósito con el mismo rollover y la MISMA reference.
      if (co.carry > 0 && await bonusCarryPaused()) {
        logger.warn(`[girox] bono a ${username} $${amt} (x${opts.multiplier}) va por DEPÓSITO con rollover (figura como Carga) — arrastre de bonos EN PAUSA y el jugador tiene un bono activo de $${co.carry}`);
        const d = await depositToUser(username, amt, _giftAsDepositDesc(desc), reference, { multiplier: Number(opts.multiplier) });
        if (d && d.success) { d.creditedAs = 'deposit'; d.fallbackReason = `arrastre de bonos en pausa (bono activo de $${co.carry})`; }
        return d;
      }
      if (co.carry > 0) { carry = co.carry; sendAmt = Math.round((amt + carry) * 100) / 100; desc = `${desc || 'Bono'} (+ $${carry.toLocaleString('es-AR')} que quedaban del bono anterior)`; logger.info(`[girox] bono a ${username} $${amt} con bono activo $${carry} ⇒ $${sendAmt}`); }
    }
    const body = {
      amount: sendAmt,
      multiplier: Number(opts.multiplier),
      reference: _buildReference('bonus', reference)
    };
    // El endpoint /bonus no documenta `description`, pero se manda igual para que el
    // historial de la plataforma no quede sin contexto (un campo extra se ignora).
    if (desc) body.description = String(desc).slice(0, 500);
    const r = await _request({
      method: 'post',
      path: `/players/${encodeURIComponent(String(username))}/bonus`,
      body,
      label: `bonus(${username}, $${sendAmt}, x${body.multiplier}, ref=${body.reference})`,
      username
    });
    if (!r.ok) return { success: false, error: r.error, code: r.code, httpStatus: r.httpStatus };
    // El estado del jugador cambió (bono nuevo): invalidar la lectura cacheada.
    _invalidatePlayer(username);
    const out = _moneyResult(r.data);
    out.creditedAs = 'bonus';
    if (carry > 0) { out.carriedBonus = carry; out.bonusTotal = sendAmt; if (!out.duplicate) { _notifyCarry(username, body.reference, carry, sendAmt, 'bonus'); checkBonusCarry({ username, reference: body.reference, gift: amt, carry, total: sendAmt, balBefore, result: out, kind: 'bonus' }); } }
    return out;
  }

  // Regalo directo = bono 0 (default). La reference es la MISMA en las dos ramas.
  const ref = _buildReference('bonus', reference);
  const description = (opts && opts.description) || '';

  if (_giftAsBonusEnabled()) {
    const pre = await _giftPrecheck(amt);
    if (pre.ok) {
      const body = { amount: amt, multiplier: 0, reference: ref };
      if (description) body.description = String(description).slice(0, 500);
      const r = await _request({
        method: 'post',
        path: `/players/${encodeURIComponent(String(username))}/bonus`,
        body,
        label: `gift(${username}, $${amt}, ref=${ref})`,
        username
      });
      if (r.ok) {
        _invalidatePlayer(username);
        const out = _moneyResult(r.data);
        out.creditedAs = 'bonus';
        // Cinturón: si (contra lo documentado) el regalo quedara "a reclamar", se
        // reclama SÓLO ese requirement — nunca claim-all, para respetar la decisión
        // del owner de no auto-reclamar el regalito que el cliente ya tuviera.
        if (!out.duplicate) await _claimOwnGiftIfLocked(username, r.data);
        return out;
      }
      if (!_giftFallbackToDeposit(r)) {
        return { success: false, error: r.error, code: r.code, httpStatus: r.httpStatus };
      }
      logger.warn(`[girox] gift(${username}, $${amt}) rechazado por la plataforma (${r.code}) — cae a depósito libre con la misma reference ${ref}`);
    } else {
      logger.info(`[girox] gift(${username}, $${amt}) va por depósito libre: ${pre.reason}`);
    }
  }

  // Depósito libre (fallback / kill switch)
  const out = await depositToUser(username, amt, _giftAsDepositDesc(description), ref); // #1167 (réplica #238)
  if (out && out.success) out.creditedAs = 'deposit';
  return out;
}

/**
 * Regalo CON ROLLOVER (ESPEC-REEMBOLSO §4.4 — reembolso acumulativo): acredita
 * `amount` como BONO de 1girox con `multiplier = rolloverX`. Con rolloverX 0 es
 * exactamente `creditUserBalance` (bono 0 regalo directo, precheck + fallback).
 *
 * Con rollover > 0 un /bonus PISA el bono activo del jugador (le debita lo que le
 * quedaba). Por eso, antes de mandarlo: (a) precheck contra GET /config (bono
 * suelto habilitado, multiplier permitido, monto en fixed_min/max) y (b) lectura
 * FRESCA del jugador — si tiene bono activo, #1040: se le SUMA lo que le quedaba
 * al bono nuevo (`bonusCarryOver`) para que siga figurando como BONO sin perder
 * nada (antes caía a DEPÓSITO y figuraba como "Carga"). Un rechazo de negocio del /bonus (422,
 * feature_disabled, bonus_out_of_range, invalid_multiplier) también cae a
 * depósito; un error transitorio (red/429/5xx) se devuelve tal cual para que el
 * caller reintente con la MISMA reference (un timeout puede haber acreditado).
 *
 * Mismo criterio que `_creditFireReward` (server.js) — acá queda como helper
 * genérico del cliente para que cualquier regalo con rollover lo reuse.
 *
 * @returns misma forma que depositToUser + { creditedAs: 'bonus'|'deposit', fallbackReason? }
 */
/**
 * #1040: antes de otorgar un bono CON ROLLOVER (que en 1girox PISA al bono activo y le debita lo que le quedaba) se prepara el arrastre:
 *  - reclama los bonos "a reclamar" (rollover ya cumplido) para que la cancelación no se los lleve;
 *  - devuelve `carry` = `bonus_locked` del jugador (lo que le queda del bono vivo) para SUMARLO al bono nuevo.
 * Devuelve { ok:true, carry } o { ok:false, reason } (no se pudo reclamar lo pendiente ⇒ el caller no debe pisar el bono).
 * Si no se puede leer el jugador se sigue con carry 0 (mismo criterio de antes: la plataforma valida).
 */
// #1040: aviso al server cuando un bono nuevo arrastró el resto del anterior (lo guarda para el cierre vs 1girox). Nunca rompe el crédito.
let _carryHook = null;
function setBonusCarryHook(fn) { _carryHook = typeof fn === 'function' ? fn : null; }
function _notifyCarry(username, reference, carry, total, kind) {
  if (!_carryHook || !(carry > 0)) return;
  try { Promise.resolve(_carryHook({ username, reference, carry, total, kind })).catch(() => {}); } catch (_) {}
}
// #1167 (réplica #237 de CARGASGIROXactivo) — CONTROL DE PLATA del arrastre. El arrastre da por hecho que 1girox, al otorgar el bono nuevo,
// le DEBITA al jugador lo que le quedaba del viejo ("bono sobre bono"): por eso el bono nuevo sale por regalo + resto y el jugador gana sólo
// el regalo. Si 1girox NO lo debitara, cada arrastre le regalaría el resto de más. La respuesta de la operación trae el saldo: se compara con el de
// la lectura fresca de `bonusCarryOver` y, si subió bastante más que lo esperado, se avisa por `setBonusCarryAnomalyHook` (server.js pone el
// arrastre EN PAUSA y alerta). Con el arrastre en pausa (`setBonusCarryPausedResolver`), un regalo a un jugador con bono activo vuelve a ir por
// depósito con rollover (lo de antes del #1040): figura como Carga pero no pisa ni duplica nada. Por defecto NO hay pausa: nada cambia.
let _carryAnomalyHook = null;
function setBonusCarryAnomalyHook(fn) { _carryAnomalyHook = typeof fn === 'function' ? fn : null; }
let _carryPausedResolver = null;
function setBonusCarryPausedResolver(fn) { _carryPausedResolver = typeof fn === 'function' ? fn : null; }
async function bonusCarryPaused() { try { return !!(_carryPausedResolver && await _carryPausedResolver()); } catch (_) { return false; } }
/**
 * ¿El saldo subió lo esperado tras un arrastre? `expected` = lo que el jugador tenía que ganar (el regalo; en una carga con bono pegado,
 * carga + bono). Umbral del origen: esperado + max($100, 50% del resto arrastrado). Sin saldo antes/después no se puede juzgar (no avisa).
 * Nunca en `duplicate` (la respuesta trae el saldo de AHORA, no el de la operación). Devuelve true si avisó. Nunca rompe el crédito.
 */
function checkBonusCarry({ username, reference, gift, carry, total, balBefore, result, kind, expected }) {
  try {
    if (!(carry > 0) || !result || !result.success || result.duplicate) return false;
    const after = result.data && result.data.user_balance_after != null ? Number(result.data.user_balance_after) : NaN;
    const before = balBefore == null ? NaN : Number(balBefore);
    if (!Number.isFinite(after) || !Number.isFinite(before)) return false;
    const exp = expected != null && Number.isFinite(Number(expected)) ? Number(expected) : Number(gift) || 0;
    const gained = Math.round((after - before) * 100) / 100;
    logger.info(`[girox] arrastre de ${username}: saldo $${before} → $${after} (subió $${gained}; esperado $${exp}; resto arrastrado $${carry})`);
    if (gained > exp + Math.max(100, carry * 0.5)) {
      logger.error(`[girox] ⚠️ ARRASTRE ANÓMALO de ${username}: el saldo subió $${gained} y lo esperado era $${exp} (resto del bono anterior $${carry}, ref=${reference}) — 1girox no habría debitado el bono anterior`);
      if (_carryAnomalyHook) Promise.resolve(_carryAnomalyHook({ username, reference, gift: Number(gift) || 0, carry, total, balBefore: before, balAfter: after, gained, expected: exp, kind: kind || null })).catch(() => {});
      return true;
    }
  } catch (_) {}
  return false;
}
// #1167 (réplica #238): un REGALO que no pudo salir como bono y va por depósito figura como "Carga" en 1girox ⇒ la descripción le avisa a quien
// hace el cierre en el panel de 1girox que hay que contarlo como BONO.
function _giftAsDepositDesc(description) {
  const d = String(description || 'Regalo de la sala');
  if (d.indexOf('BONO (contar como BONO') === 0) return d.slice(0, 500);
  return ('BONO (contar como BONO, NO como carga): ' + d + ' — sale como depósito por una limitación de la API de 1girox').slice(0, 500);
}
async function bonusCarryOver(username) {
  let info = null;
  try { info = await getUserInfoByName(username, { fresh: true }); } catch (_) { return { ok: true, carry: 0 }; }
  if (!info) return { ok: true, carry: 0 };
  const locked = Number(info.bonusLocked) || 0;
  const claim = Number(info.claimableTotal) || 0;
  // #1167: saldo de ESTA lectura, para el control de después. Si hubo que reclamar un bono pendiente el saldo cambia ⇒ no se puede comparar (null).
  const balBefore = claim > 0 || info.balance == null || !Number.isFinite(Number(info.balance)) ? null : Number(info.balance);
  if (claim > 0) {
    const c = await claimPendingBonus(username);
    if (!c.success) return { ok: false, reason: `tiene $${claim} de bono a reclamar y no se pudo reclamar (${c.code || c.error}) — un bono nuevo podría llevárselo` };
    logger.info(`[girox] ${username}: se reclamó su bono pendiente ($${c.amount || claim}) antes de otorgar uno nuevo`);
  }
  return { ok: true, carry: locked > 0 ? Math.round(locked * 100) / 100 : 0, balBefore };
}
async function creditGift(username, amount, opts = {}) {
  const amt = _normalizeAmount(amount);
  if (amt === null) return { success: false, error: 'Monto inválido', code: 'invalid_amount' };
  const roll = Math.max(0, Math.round(Number(opts.rolloverX) || 0));
  const description = opts.description || '';
  const reference = opts.reference || null;
  if (!opts.noGiftGuard) { const why = await _giftBlocked(username); if (why) { logger.warn(`[girox] regalo a ${username} $${amt} NO acreditado: ${why}`); return _giftBlockedResult(why); } } // #992
  if (roll === 0) return creditUserBalance(username, amt, reference, { description, noGiftGuard: true });

  let viaBonus = true;
  let why = null;
  try {
    const c = await getPlatformConfig();
    const b = (c.success && c.config && c.config.bonus) || null;
    if (!b || b.enabled === false || b.standalone_enabled === false) {
      viaBonus = false; why = 'bono suelto deshabilitado en la plataforma';
    } else {
      const allowed = Array.isArray(b.multipliers) ? b.multipliers.map(Number) : null;
      if (allowed && allowed.length && !allowed.includes(roll)) { viaBonus = false; why = `x${roll} no está entre los multiplicadores de bono (${allowed.join(', ')})`; }
      const mn = Number(b.fixed_min) || 0;
      const mx = Number(b.fixed_max) || 0;
      if (viaBonus && ((mn > 0 && amt < mn) || (mx > 0 && amt > mx))) { viaBonus = false; why = `monto $${amt} fuera de los límites del bono fijo (${mn}-${mx || '∞'})`; }
    }
  } catch (_) { /* sin config disponible: se intenta el bono igual, la plataforma valida */ }

  // #1040 (owner 2026-11-09: "hay cargas que está cargando como carga y son bonos"): antes, con un bono activo del jugador, el regalo
  // caía a DEPÓSITO con rollover (figuraba como "Carga" en 1girox) para no pisarle el bono viejo. Ahora (decisión del owner) va SIEMPRE
  // como BONO y se le SUMA lo que le quedaba del bono anterior (`bonus_locked`): 1girox cancela el viejo y debita ese resto, pero vuelve
  // adentro del nuevo ⇒ el cliente no pierde nada; el rollover arranca de cero sobre el total. Los bonos "a reclamar" (rollover ya
  // cumplido) se reclaman antes para que la cancelación no se los lleve. Sólo cae a carga si el total pasa el `fixed_max` del bono o si no se
  // pudo reclamar lo pendiente. Lo que se graba como regalo (Transaction) sigue siendo `amount`: el arrastre no es un regalo nuevo.
  let carry = 0;
  let sendAmt = amt;
  let sendDesc = description;
  let balBefore = null;
  if (viaBonus) {
    const co = await bonusCarryOver(username);
    if (!co.ok) { viaBonus = false; why = co.reason; }
    else if (co.carry > 0 && await bonusCarryPaused()) { viaBonus = false; why = `arrastre de bonos EN PAUSA y el jugador tiene un bono activo de $${co.carry}`; } // #1167
    else if (co.carry > 0) {
      balBefore = co.balBefore;
      carry = co.carry;
      sendAmt = Math.round((amt + carry) * 100) / 100;
      let mx = 0;
      try { const c2 = await getPlatformConfig(); mx = Number(c2.success && c2.config && c2.config.bonus && c2.config.bonus.fixed_max) || 0; } catch (_) {}
      if (mx > 0 && sendAmt > mx) {
        viaBonus = false; carry = 0; sendAmt = amt;
        why = `el jugador tiene un bono activo de $${co.carry} y regalo + resto ($${amt + co.carry}) pasa el máximo de bono fijo ($${mx})`;
      } else {
        sendDesc = `${description || 'Bono'} (+ $${carry.toLocaleString('es-AR')} que quedaban del bono anterior)`;
        logger.info(`[girox] regalo a ${username} $${amt} con bono activo $${carry} ⇒ bono nuevo de $${sendAmt} ×${roll} (se arrastra el resto)`);
      }
    }
  }

  if (viaBonus) {
    const r = await creditUserBalance(username, sendAmt, reference, { multiplier: roll, description: sendDesc, noGiftGuard: true });
    if (r && r.success) { r.creditedAs = 'bonus'; r.claimRequired = true; if (carry > 0) { r.carriedBonus = carry; r.bonusTotal = sendAmt; if (!r.duplicate) { _notifyCarry(username, reference, carry, sendAmt, 'gift'); checkBonusCarry({ username, reference, gift: amt, carry, total: sendAmt, balBefore, result: r, kind: 'gift' }); } } return r; }
    const definitivo = r && (['feature_disabled', 'bonus_out_of_range', 'validation_error', 'invalid_multiplier', 'player_not_found'].includes(r.code) || r.httpStatus === 422);
    if (!definitivo) return r; // transitorio: no cambiar de vía
    why = `la plataforma rechazó el bono (${r.code || r.error})`;
  }

  logger.warn(`[girox] regalo a ${username} $${amt} (x${roll}) va por DEPÓSITO con rollover (figura como Carga) — ${why || 's/motivo'}`);
  const r = await depositToUser(username, amt, _giftAsDepositDesc(description), reference, { multiplier: roll }); // #1167 (réplica #238)
  if (r && r.success) { r.creditedAs = 'deposit'; r.fallbackReason = why; }
  return r;
}

/** Kill switch: GIROX_GIFT_AS_BONUS=0|false|off → regalos por depósito libre (como antes). */
function _giftAsBonusEnabled() {
  const raw = String(process.env.GIROX_GIFT_AS_BONUS || '').trim().toLowerCase();
  return !(raw === '0' || raw === 'false' || raw === 'off' || raw === 'no');
}

/**
 * Chequeo previo contra GET /config (cacheado 10 min) para no gastar un request en un
 * /bonus que va a rebotar. Sin config disponible → se intenta igual (el 422 cae al
 * fallback). Devuelve { ok, reason }.
 */
async function _giftPrecheck(amt) {
  let cfg = null;
  try {
    const r = await getPlatformConfig();
    if (r.success) cfg = r.config || null;
  } catch (_) { /* sin config: se intenta */ }
  if (!cfg || !cfg.bonus) return { ok: true, reason: 'config no disponible' };
  const b = cfg.bonus;
  if (b.enabled === false) return { ok: false, reason: 'bonos deshabilitados en la plataforma' };
  if (b.standalone_enabled === false) return { ok: false, reason: 'bono suelto deshabilitado en la plataforma' };
  if (Array.isArray(b.multipliers) && b.multipliers.length && !b.multipliers.map(Number).includes(0)) {
    return { ok: false, reason: 'la plataforma no permite multiplier 0 en bonos' };
  }
  const min = Number(b.fixed_min) || 0;
  const max = Number(b.fixed_max) || 0;
  if (min > 0 && amt < min) return { ok: false, reason: `monto $${amt} menor al mínimo de bono fijo ($${min})` };
  if (max > 0 && amt > max) return { ok: false, reason: `monto $${amt} mayor al máximo de bono fijo ($${max})` };
  return { ok: true, reason: 'ok' };
}

/**
 * ¿Un fallo del /bonus 0 debe caer a depósito libre? Sólo los rechazos de NEGOCIO en
 * los que la plataforma NO movió plata (422 de feat/rango/validación) y el jugador
 * inexistente (404: depositToUser lo crea al vuelo). Nunca en errores transitorios.
 */
function _giftFallbackToDeposit(r) {
  if (!r) return false;
  if (r.code === 'feature_disabled' || r.code === 'bonus_out_of_range' || r.code === 'player_not_found') return true;
  return r.httpStatus === 422;
}

/**
 * Cinturón anti "regalo a reclamar": si la respuesta del bono 0 trae un
 * requirement_id que además aparece en `claimable`, se reclama ESE puntual.
 * Con la v1.10+ no debería pasar (bono 0 = directo); se deja por si la config del
 * sitio lo cambia. Fire-and-forget: nunca hace fallar el crédito (la plata ya entró).
 */
async function _claimOwnGiftIfLocked(username, data) {
  try {
    const w = data && data.wagering;
    const reqId = w && w.bonus && w.bonus.requirement_id;
    if (reqId == null) return;
    const bd = w.breakdown || {};
    const claimable = Array.isArray(bd.claimable) ? bd.claimable : (Array.isArray(w.claimable) ? w.claimable : []);
    if (!claimable.some((c) => c && Number(c.id) === Number(reqId))) return;
    logger.warn(`[girox] gift(${username}) quedó "a reclamar" (req=${reqId}) — se reclama ese requirement`);
    const c = await claimPendingBonus(username, reqId);
    if (!c.success) logger.warn(`[girox] gift(${username}) claim del req=${reqId} falló: ${c.error}`);
  } catch (e) {
    logger.warn(`[girox] gift(${username}) claim excepción: ${e.message}`);
  }
}

/** Resumen para la radiografía de boot: cómo se acreditan los regalos. */
function getGiftModeSummary() {
  return _giftAsBonusEnabled() ? 'bono 0 (regalo directo, fallback depósito)' : 'depósito libre (GIROX_GIFT_AS_BONUS=0)';
}

// ============================================================
// SALDO
// ============================================================

/**
 * @returns { success, balance, available, username, wagering } | { success:false, error, code }
 */
async function getUserBalance(username, opts = {}) {
  // opts.fresh se propaga a getUserInfoByName (decisiones de plata saltean cache).
  const info = await getUserInfoByName(username, opts);
  if (!info) {
    return { success: false, error: 'No se pudo leer el saldo en la plataforma.', code: 'player_not_found' };
  }
  return {
    success: true,
    username: info.username,
    balance: info.balance,
    // ⚠️ Para VALIDAR RETIROS hay que usar `available`, no `balance`: con el feat de
    // rollover activo (lo está), el jugador puede tener saldo que todavía no puede
    // retirar. Si se valida contra `balance`, la plataforma rechaza el retiro con
    // `rollover_locked` y queda un retiro colgado en el panel.
    available: info.available,
    locked: info.locked,
    bonusLocked: info.bonusLocked,
    claimableTotal: info.claimableTotal,
    wagering: info.wagering
  };
}

/**
 * Igual que getUserBalance pero con reintentos. Se conserva por compatibilidad con
 * los 8 call sites que lo usan; el backoff real ya vive en _request, así que acá los
 * intentos extra sólo cubren el caso "player_not_found transitorio".
 */
async function getUserBalanceWithRetry(username, { maxAttempts = 3, baseDelayMs = 500, fresh = false } = {}) {
  let last = null;
  for (let i = 1; i <= maxAttempts; i++) {
    last = await getUserBalance(username, { fresh });
    if (last.success) return last;
    if (i < maxAttempts) await _sleep(baseDelayMs * Math.pow(2, i - 1));
  }
  return { ...last, attemptsExhausted: true };
}

// ============================================================
// NO DISPONIBLE EN LA PARTNER API
// ============================================================

/**
 * Historial de movimientos por rango de fechas.
 * ❌ La Partner API NO expone este endpoint (lo usaba GET /api/movements contra
 * `ShowUserMovements` de JUGAYGANA). Queda explícito y falla claro en vez de
 * romper con un TypeError.
 */
async function getUserMovements() {
  return {
    success: false,
    error: 'El historial de movimientos no está disponible en la plataforma nueva.',
    code: 'not_supported'
  };
}

// ============================================================
// NETWIN (GGR) — la pérdida real del jugador
// ============================================================
//
// Partner API v1.8. Es la base de los REEMBOLSOS y de las COMISIONES DE REFERIDOS.
//
// ⚠️ SIGNO: `netwin` POSITIVO significa que ganó la casa, o sea que el jugador PERDIÓ
// — que es justo lo que se reembolsa. Negativo = el jugador ganó en el período y no
// hay nada que devolver.
//
// El rango se evalúa en HORARIO DE ARGENTINA del lado de la plataforma, así que
// cortar a la medianoche argentina sale natural y no hay que compensar husos.
//
// Antes esto se sacaba del panel de administración (giroxReportsService, con un
// Bearer de sesión y el ID numérico del jugador). Con este endpoint eso ya no hace
// falta: va por username y con la misma API key que el resto.

/** Máximo que acepta la API por consulta (invalid_range si se pasa). */
const STATS_MAX_DAYS = 92;

/**
 * Formatea una Date al formato que espera la API ("YYYY-MM-DD HH:mm:ss") en hora de
 * ARGENTINA, que es el huso en el que la plataforma evalúa el rango.
 */
function formatStatsDate(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  const opts = { timeZone: 'America/Argentina/Buenos_Aires' };
  return `${d.toLocaleDateString('en-CA', opts)} ${d.toLocaleTimeString('en-GB', { ...opts, hour12: false })}`;
}

/** Normaliza el bloque de totales que devuelve la API. */
/** Bloque `bonus` del /stats (soporte 1girox 2026-09-10, sección 2.10 del manual
 *  actualizado — ESPEC-REEMBOLSO §2.1): `granted` = total de bono OTORGADO al
 *  jugador en el rango consultado; `still_locked` = cuánto de eso sigue con
 *  rollover sin cumplir. Va a nivel jugador (no por categoría). Es el dato
 *  oficial para calcular reembolsos sobre plata REAL. Ausente (API vieja) → 0. */
function _statsBonus(b) {
  const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return { granted: n(b && b.granted), stillLocked: n(b && b.still_locked) };
}

function _statsTotals(t) {
  const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  return {
    betsCount: n(t && t.bets_count),
    wagered: n(t && t.wagered),
    payout: n(t && t.payout),
    netwin: n(t && t.netwin)
  };
}

/**
 * Netwin de UN jugador en un rango. GET /players/{username}/stats
 *
 * @param {string} username
 * @param {Date} fromDate
 * @param {Date} toDate
 * @param {string} [label] etiqueta para logs
 * @returns {{success, netwin, casinoNetwin, sportsNetwin, wagered, payout, betsCount,
 *            bonusGranted, bonusStillLocked, playerId, from, to}} | {success:false, error, code}
 */
async function getPlayerStats(username, fromDate, toDate, label = 'stats', opts = {}) {
  const from = formatStatsDate(fromDate);
  const to = formatStatsDate(toDate);
  if (!from || !to) {
    return { success: false, error: 'Rango de fechas inválido', code: 'invalid_range' };
  }
  // Se corta antes de llamar: la API rechaza rangos de más de 92 días y el error
  // llegaría igual, pero así no se gasta una request del cupo de 60/min.
  const days = Math.abs(new Date(toDate) - new Date(fromDate)) / 86400000;
  if (days > STATS_MAX_DAYS) {
    return { success: false, error: `El rango no puede superar los ${STATS_MAX_DAYS} días.`, code: 'invalid_range' };
  }

  // Cache corto por (usuario, rango): el status de reembolso consulta esto muy
  // seguido (weekly+monthly por usuario) y para jugadores de publicista va por
  // la única key de ese publicista (30/min) → era el top de saturación (logs
  // 2026-08-18). El rango del status es un período ya cerrado → el netwin es
  // estable, cachear es seguro. La RECLAMACIÓN (plata) pasa {fresh:true}.
  const _statsKey = String(username).toLowerCase() + '|' + from + '|' + to;
  const _closed = to.slice(0, 10) < formatStatsDate(new Date()).slice(0, 10);
  if (!(opts && opts.fresh)) {
    const _c = _statsCache.get(_statsKey);
    if (_c && (Date.now() - _c.ts) < (_closed ? STATS_CLOSED_TTL_MS : STATS_CACHE_TTL_MS)) return _c.data;
    if (opts && opts.staleOk && !opts.includeRaw) return _getPlayerStatsStaleOk(username, fromDate, toDate, label, _statsKey); // #1179
    const _f = !(opts && opts.includeRaw) && _statsInflight.get(_statsKey);
    if (_f) return _f;
  }
  if (opts && (opts.fresh || opts.includeRaw)) return _getPlayerStatsNet(username, from, to, label, opts, _statsKey);
  const _p = _getPlayerStatsNet(username, from, to, label, opts, _statsKey).finally(() => _statsInflight.delete(_statsKey));
  _statsInflight.set(_statsKey, _p);
  return _p;
}
// #1179 REEMBOLSO-LENTO: solo PANTALLA (staleOk sin fresh). Nunca llega a un pago: los reclamos van con `fresh:true`.
async function _getPlayerStatsStaleOk(username, fromDate, toDate, label, _statsKey) {
  const lg = _statsLastGood.get(_statsKey);
  if (lg) {
    const age = Date.now() - lg.ts;
    const failAt = _statsRefreshFailAt.get(_statsKey) || 0;
    if (age > STATS_LAST_GOOD_REFRESH_MS && !_statsRefreshing.has(_statsKey) && Date.now() - failAt > STATS_REFRESH_FAIL_COOLDOWN_MS) {
      _statsRefreshing.add(_statsKey);
      getPlayerStats(username, fromDate, toDate, label, { fresh: true, retryable: false, timeoutMs: STATS_BG_TIMEOUT_MS })
        .then((r) => { if (r && r.success) _statsRefreshFailAt.delete(_statsKey); else _statsRefreshFailAt.set(_statsKey, Date.now()); })
        .catch(() => { _statsRefreshFailAt.set(_statsKey, Date.now()); })
        .finally(() => _statsRefreshing.delete(_statsKey));
    }
    return age > STATS_LAST_GOOD_REFRESH_MS ? Object.assign({}, lg.data, { stale: true, staleAt: lg.ts }) : lg.data;
  }
  // Sin lectura guardada: UNA lectura larga por clave (sigue aunque la pantalla ya haya contestado).
  let longRead = _statsLongReads.get(_statsKey);
  if (!longRead) {
    longRead = getPlayerStats(username, fromDate, toDate, label, { fresh: true, retryable: false, timeoutMs: STATS_BG_TIMEOUT_MS })
      .catch((e) => ({ success: false, error: (e && e.message) || 'error', code: 'exception' }))
      .finally(() => _statsLongReads.delete(_statsKey));
    _statsLongReads.set(_statsKey, longRead);
  }
  let timer = null;
  const waited = await Promise.race([
    longRead,
    new Promise((resolve) => { timer = setTimeout(() => resolve(null), STATS_SCREEN_WAIT_MS); })
  ]);
  if (timer) clearTimeout(timer);
  if (waited) return waited;
  return { success: false, error: 'La plataforma está calculando tu período. Volvé a abrir en un momento.', code: 'pending' };
}
async function _getPlayerStatsNet(username, from, to, label, opts, _statsKey) {
  const r = await _request({
    method: 'get',
    path: `/players/${encodeURIComponent(String(username))}/stats?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    label: `${label}(${username}, ${from} → ${to})`,
    username,
    readOnly: true,
    // #1179 REEMBOLSO-LENTO (opt-in): espera por request, un solo intento y cola corta (el reclamo tiene que contestar antes del
    // corte de 60 s de nginx). Sin opts = lo de siempre (20 s, reintentos, cola de 30 s).
    timeoutMs: (opts && opts.timeoutMs) || null,
    retryable: !(opts && opts.retryable === false),
    maxQueueWaitMs: (opts && opts.maxQueueWaitMs != null) ? opts.maxQueueWaitMs : null
  });

  if (!r.ok) return { success: false, error: r.error, code: r.code, httpStatus: r.httpStatus };

  const d = r.data || {};
  const totals = _statsTotals(d.totals);
  const cats = d.categories || {};
  const casino = _statsTotals(cats.casino);
  const sports = _statsTotals(cats.sports);
  const bonus = _statsBonus(d.bonus);

  const out = {
    success: true,
    playerId: d.player && d.player.id != null ? Number(d.player.id) : null,
    username: (d.player && d.player.username) || String(username),
    from: d.from || from,
    to: d.to || to,
    netwin: totals.netwin,
    casinoNetwin: casino.netwin,
    sportsNetwin: sports.netwin,
    wagered: totals.wagered,
    payout: totals.payout,
    betsCount: totals.betsCount,
    // Bono OTORGADO en el rango (dato oficial). Base de reembolsos sobre plata
    // real = netwin − bonusGranted (ESPEC-REEMBOLSO §3/§5). 0 si la API no lo manda.
    bonusGranted: bonus.granted,
    bonusStillLocked: bonus.stillLocked,
    categories: { casino, sports }
  };
  if (opts && opts.includeRaw) out.raw = d; // diagnóstico (stats-raw del panel)
  _statsCache.set(_statsKey, { data: out, ts: Date.now() }); // solo se cachea el éxito
  if (!(opts && opts.includeRaw)) { // #1179: última lectura buena (sin vencimiento, con tope de tamaño) — solo para MOSTRAR
    _statsLastGood.delete(_statsKey); _statsLastGood.set(_statsKey, { data: out, ts: Date.now() });
    if (_statsLastGood.size > STATS_LAST_GOOD_MAX) _statsLastGood.delete(_statsLastGood.keys().next().value);
  }
  return out;
}

/**
 * Netwin de VARIOS jugadores de una. POST /players/stats/batch (hasta 100).
 *
 * Es lo que hace viable el cálculo de comisiones de referidos: con el límite de 60
 * requests/minuto, consultar de a uno no alcanza cuando hay decenas de referidos.
 *
 * @param {string[]} usernames  1 a 100
 * @returns {{success, players:{[username]: stats}, notFound:string[]}} | {success:false,...}
 */
// opts (#1178, réplica #277 de BUFFALOGIROX; todo opt-in, sin opts = comportamiento de siempre): retryable (false ⇒ una sola
// pasada) · timeoutMs (espera por request; default GIROX_TIMEOUT_MS) · partial (VIP-PARCIAL: un grupo de key que falla NO tira a
// los demás; devuelve `success:true, partial:true, failed:[usernames], error` — con `partial` un `error` junto a `success:true` NO
// es fallo; si ningún grupo contestó ⇒ `success:false`).
async function getPlayersStatsBatch(usernames, fromDate, toDate, label = 'stats-batch', opts = {}) {
  opts = opts || {};
  const list = (Array.isArray(usernames) ? usernames : []).map((u) => String(u).trim()).filter(Boolean);
  if (list.length === 0) return { success: true, players: {}, notFound: [] };
  if (list.length > 100) {
    return { success: false, error: 'El batch acepta hasta 100 usuarios por request.', code: 'too_many' };
  }

  const from = formatStatsDate(fromDate);
  const to = formatStatsDate(toDate);
  if (!from || !to) return { success: false, error: 'Rango de fechas inválido', code: 'invalid_range' };

  // RUTEO POR DUEÑO (fix 2026-08-05): el batch puede mezclar jugadores de la
  // master y de varios publicistas, y cada key SOLO ve a los suyos — un batch
  // único con la master devolvía a los de publicista como not_found (y sus
  // reembolsos/VIP/referidos quedaban en $0). Se agrupa por key resuelta y se
  // hace UN request por grupo; sin resolver, un solo grupo con la master.
  const groups = new Map(); // keyOverride (null = master) → usernames
  for (const u of list) {
    const k = await _resolveKeyFor(u);
    const gk = k || '';
    if (!groups.has(gk)) groups.set(gk, []);
    groups.get(gk).push(u);
  }

  const players = {};
  const notFound = [];
  const failed = []; let lastErr = null; let okGroups = 0; // #1178 VIP-PARCIAL
  for (const [gk, groupList] of groups) {
    const r = await _request({
      method: 'post',
      path: '/players/stats/batch',
      body: { usernames: groupList, from, to },
      label: `${label}(${groupList.length} jugadores${gk ? ', key publicista' : ''}, ${from} → ${to})`,
      apiKey: gk || null,
      readOnly: true,
      retryable: opts.retryable !== false,
      timeoutMs: opts.timeoutMs || null
    });

    // Si UN grupo falla, falla todo el batch (mismo contrato de antes: el caller
    // trata el fallo como "sin datos" y no paga de más).
    // #1178 VIP-PARCIAL (réplica #277 de BUFFALOGIROX): con `opts.partial` (opt-in; HOY solo los niveles VIP, que escriben con
    // $set y suben con $max) se sigue con los otros grupos y se devuelven los que contestaron + `failed` (usernames sin dato).
    // Antes, un grupo de publicista que se cortaba tiraba también los datos de todos los demás de la tanda: el progreso VIP
    // quedaba congelado días.
    if (!r.ok) {
      if (!opts.partial) return { success: false, error: r.error, code: r.code, httpStatus: r.httpStatus };
      failed.push(...groupList); lastErr = r;
      continue;
    }
    okGroups += 1;

    const d = r.data || {};
    for (const p of (Array.isArray(d.players) ? d.players : [])) {
      const totals = _statsTotals(p.totals);
      const cats = p.categories || {};
      const casino = _statsTotals(cats.casino);
      const sports = _statsTotals(cats.sports);
      const bonus = _statsBonus(p.bonus);
      players[String(p.username)] = {
        success: true,
        playerId: p.id != null ? Number(p.id) : null,
        username: p.username,
        netwin: totals.netwin,
        casinoNetwin: casino.netwin,
        sportsNetwin: sports.netwin,
        wagered: totals.wagered,
        payout: totals.payout,
        betsCount: totals.betsCount,
        bonusGranted: bonus.granted,
        bonusStillLocked: bonus.stillLocked,
        categories: { casino, sports }
      };
    }
    // ⚠️ `not_found` mezcla "no existe" con "no es tuyo" a propósito (lo aclara el
    // manual): no se puede distinguir, así que se trata igual — sin netwin.
    for (const nf of (Array.isArray(d.not_found) ? d.not_found : [])) notFound.push(nf);
  }

  // #1178 VIP-PARCIAL: si NINGÚN grupo contestó, es un fallo común (mismo contrato de siempre).
  if (opts.partial && failed.length && okGroups === 0) {
    return { success: false, error: lastErr && lastErr.error, code: lastErr && lastErr.code, httpStatus: lastErr && lastErr.httpStatus, failed };
  }
  return { success: true, players, notFound, from, to, ...(failed.length ? { partial: true, failed, error: lastErr && lastErr.error } : {}) };
}

/**
 * Configuración del sitio. GET /config (Partner API v1.9)
 *
 * Dice qué feats están habilitados, qué multiplicadores son válidos y los límites
 * min/max del bono de monto fijo. Sirve para validar ANTES de mandar una operación
 * en vez de comerse un 422.
 *
 * Se cachea en memoria: cambia sólo cuando el operador toca la configuración, y
 * consultarlo en cada carga desperdiciaría el cupo de 60 req/min.
 */
let _configCache = null;
let _configCachedAt = 0;
const CONFIG_TTL_MS = 10 * 60 * 1000;

/**
 * #888: solicitudes de la CAJA de 1girox (cargas/retiros que el jugador pide y un agente aprueba DENTRO de 1girox, por fuera de nuestra
 * app). GET /chip-requests (v1.15 §2.15), paginado de a 100. Sólo lectura. Sirve para conciliar el cierre: lo que se movió en 1girox sin
 * pasar por la app. Devuelve { success, items: [{ id, type, status, amount, creditedAmount, createdAt, processedAt, username, agent }] }.
 */
async function listChipRequests({ type = null, status = null, from, to, maxPages = 20 } = {}) {
  const items = [];
  for (let page = 1; page <= maxPages; page++) {
    const q = new URLSearchParams({ page: String(page), per_page: '100' });
    if (type) q.set('type', type); if (status) q.set('status', status); if (from) q.set('from', from); if (to) q.set('to', to);
    const r = await _request({ method: 'get', path: '/chip-requests?' + q.toString(), label: 'chip-requests', readOnly: true });
    if (!r.ok) return { success: false, error: r.error, code: r.code, httpStatus: r.httpStatus, items };
    const d = r.data || {}; const rows = Array.isArray(d.data) ? d.data : [];
    for (const x of rows) items.push({ id: x.id, type: x.type, status: x.status, amount: Number(x.amount) || 0, creditedAmount: x.credited_amount != null ? Number(x.credited_amount) : null,
      createdAt: x.created_at || null, processedAt: x.processed_at || null, username: (x.user && x.user.name) || null, agent: (x.agent && x.agent.name) || null });
    const last = d.meta && Number(d.meta.last_page); if (!rows.length || !last || page >= last) break;
  }
  return { success: true, items };
}

async function getPlatformConfig({ force = false } = {}) {
  if (!force && _configCache && (Date.now() - _configCachedAt) < CONFIG_TTL_MS) {
    return { success: true, config: _configCache, cached: true };
  }
  const r = await _request({ method: 'get', path: '/config', label: 'config' });
  if (!r.ok) return { success: false, error: r.error, code: r.code };
  _configCache = r.data || {};
  _configCachedAt = Date.now();
  return { success: true, config: _configCache, cached: false };
}

/**
 * Reclama los bonos que el jugador tiene pendientes. POST /players/{username}/bonus/claim
 *
 * Desde la v1.7 un bono que cumple su objetivo (o que se otorgó sin rollover) NO se
 * libera solo: queda bloqueado hasta que alguien lo reclama. En el casino lo reclama
 * el jugador tocando el regalito del header — pero nuestros jugadores operan desde
 * VIPCARGAS y muchos no entran nunca a la plataforma, así que lo reclamamos nosotros.
 *
 * Es idempotente: si no quedaba nada devuelve `amount: 0`, no es un error.
 * No mueve plata nueva — destraba lo que el jugador ya tenía (pasa a retirable).
 *
 * @param {string} username
 * @param {number} [requirementId] reclamar UNO puntual; sin esto se reclaman TODOS
 */
async function claimPendingBonus(username, requirementId = null) {
  const body = {};
  if (requirementId != null) body.requirement_id = Number(requirementId);

  const r = await _request({
    method: 'post',
    path: `/players/${encodeURIComponent(String(username))}/bonus/claim`,
    body,
    label: `bonusClaim(${username}${requirementId != null ? ', req=' + requirementId : ''})`,
    username
  });

  if (!r.ok) return { success: false, error: r.error, code: r.code, httpStatus: r.httpStatus };

  _invalidatePlayer(username); // reclamar el bono cambia el saldo → próxima lectura fresca
  const d = r.data || {};
  return {
    success: true,
    amount: Number(d.amount) || 0,
    claimed: Array.isArray(d.claimed) ? d.claimed : [],
    wagering: d.wagering || null
  };
}

module.exports = {
  isSimulated, // #616
  // config
  isEnabled,
  getPlayUrl,
  getBaseUrl,
  setCredentialsOverride, // #310 credenciales desde el panel
  getCredentialsSource,
  validateUsername,
  // diagnóstico: cuántas keys de consultas cargó (log de arranque en server.js)
  getReadsKeysCount: function () { return getReadsKeys().length; },
  // ídem con el techo local de cada una, ej. "2 (techos 90, 30/min)"
  getReadsKeysSummary: function () {
    const c = _readsKeyConfigs();
    if (c.length === 0) return '0';
    return `${c.length} (techos ${c.map((x) => x.rpm).join(', ')}/min)`;
  },
  // overrides de rpm por key de publicista (para el log de arranque)
  getPublisherKeyOverridesCount: function () { return _publisherKeyConfigs().length; },
  // ruteo por dueño del jugador (server.js inyecta el resolver username→apiKey)
  setKeyResolver,
  setGiftGuard,
  isGiftBlocked: _giftBlocked,
  setPublisherOwnedCheck,
  // jugadores
  createPlatformUser,
  getUserInfoByName,
  checkUserExists,
  readPlayerWithKey,
  ping,
  syncUserToPlatform,
  validateCredentials,
  changeUserPassword,
  // SSO
  createSession,
  // plata
  depositToUser,
  withdrawFromUser,
  creditUserBalance,
  // saldo
  getUserBalance,
  getUserBalanceWithRetry,
  // netwin / estadísticas
  getPlayerStats,
  getPlayersStatsBatch,
  creditGift,
  bonusCarryOver, // #1040
  setBonusCarryHook, // #1040
  notifyBonusCarry: _notifyCarry, // #1040 (bono pegado a la carga)
  setBonusCarryAnomalyHook, setBonusCarryPausedResolver, bonusCarryPaused, checkBonusCarry, giftAsDepositDesc: _giftAsDepositDesc, // #1167
  formatStatsDate,
  // configuración del sitio
  getPlatformConfig,
  listChipRequests, // #888
  // bonos pendientes de reclamar
  claimPendingBonus,
  getGiftModeSummary,
  // no soportado
  getUserMovements
};
