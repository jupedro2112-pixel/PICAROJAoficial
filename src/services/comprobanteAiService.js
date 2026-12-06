/**
 * comprobanteAiService.js
 *
 * Lee una imagen de comprobante con Claude (vision) y devuelve los datos
 * estructurados: si es un comprobante, monto, N° de operación, CBU/alias origen,
 * banco y fecha. Lo usa el flujo de chat para detectar comprobantes reutilizados.
 *
 * - Modelo por defecto: claude-haiku-4-5 (barato y suficiente para OCR de
 *   comprobantes). Configurable con la env COMPROBANTE_AI_MODEL.
 * - Usa axios directo contra la API de Anthropic (mismo patrón que los clientes
 *   de JUGAYGANA) para no sumar dependencias nuevas.
 * - Si NO está la ANTHROPIC_API_KEY (en process.env, cargada desde SSM en el
 *   bootstrap), isEnabled() devuelve false y el flujo de chat no hace nada
 *   (queda "dormido" sin romper).
 *
 * La key se lee en cada llamada (lazy), NO al require, porque los secrets se
 * cargan desde AWS SSM DESPUÉS del require (igual que JWT_SECRET).
 */
const axios = require('axios');
const logger = require('../utils/logger');

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';

function getApiKey() {
  return process.env.ANTHROPIC_API_KEY || null;
}

function getModel() {
  return process.env.COMPROBANTE_AI_MODEL || 'claude-haiku-4-5';
}

/** true si hay API key configurada (la detección está activa). */
function isEnabled() {
  return !!getApiKey();
}

// Construye el bloque de imagen para la API a partir del content del mensaje,
// que puede ser un data: URL (base64 inline) o un https:// URL (S3).
function buildImageBlock(content) {
  if (typeof content !== 'string' || !content) return null;
  if (content.startsWith('data:')) {
    const m = content.match(/^data:([\w\/+.-]+);base64,(.*)$/s);
    if (!m) return null;
    const mediaType = m[1];
    const data = m[2];
    // Sólo imágenes (no videos) — la API de visión no procesa video.
    if (!/^image\//.test(mediaType)) return null;
    return { type: 'image', source: { type: 'base64', media_type: mediaType, data } };
  }
  if (/^https:\/\//i.test(content)) {
    return { type: 'image', source: { type: 'url', url: content } };
  }
  return null;
}

const PROMPT = [
  'Sos un verificador de comprobantes de pago/transferencia bancaria de Argentina.',
  'Mirá la imagen y decidí si es un COMPROBANTE de pago o transferencia (de un banco,',
  'billetera virtual como Mercado Pago/Ualá/Brubank, o app bancaria). Las capturas de',
  'error de la página, fotos de personas, memes, fotos de pantallas de juego, etc. NO son',
  'comprobantes.',
  '',
  'Si ES un comprobante, extraé estos datos (lo que puedas leer; si algo no está, poné null):',
  '- numero_operacion: el número de operación / comprobante / referencia de la transacción',
  '  (string). MUY IMPORTANTE: NO uses el CBU, CVU, alias, número de cuenta NI el CUIT/CUIL',
  '  (formato XX-XXXXXXXX-X, ej: 30-71876498-6) como número de operación — el CUIT identifica a',
  '  una persona/empresa y se REPITE entre transferencias distintas. Si el comprobante NO muestra',
  '  un número de operación/referencia claro y distinto del CUIT/CBU, poné null.',
  '- coelsa_id: el ID de COELSA de la transferencia (string). Aparece como "COELSA ID", "ID COELSA", "Código COELSA", "Código de identificación",',
  '  "Identificación de la transferencia" o similar: un código alfanumérico de ~22 caracteres en MAYÚSCULAS y números',
  '  (ej: 3QK7M2XWZ8H4N6P1R9T5VB). Copialo EXACTO, carácter por carácter (ojo con 0/O, 1/I, 5/S, 8/B). Si no está, null.',
  '  Algunos bancos (ej. BNA+) lo rotulan "Número de transacción": todo código de EXACTAMENTE 22 letras MAYÚSCULAS y números es el COELSA, diga lo que diga el rótulo.',
  '  No lo confundas con el "Código de transacción" / id interno de la billetera (ej. un UUID como 1a2b3c4d-…): ese va en numero_operacion.',
  '- monto: el importe transferido, sólo el número sin símbolos ni puntos de miles (number).',
  '- monto_texto: el importe EXACTO como está impreso, con sus puntos y comas (string, ej. "$ 447.116,99").',
  '- monto_pesos: TODOS los dígitos de la parte entera del importe, sin puntos ni espacios (string, ej. "447116").',
  '- monto_centavos: los 2 dígitos de los centavos (string, ej. "99"); "00" si no tiene.',
  '  FORMATO ARGENTINO: el PUNTO separa los MILES ("447.116" son cuatrocientos cuarenta y siete MIL ciento dieciséis) y los',
  '  centavos van después de la COMA o en números CHIQUITOS ARRIBA (superíndice): "$447.116⁹⁹" = 447116 pesos con 99 centavos.',
  '  Si la imagen está GIRADA o de costado, girala mentalmente y leé el número grande dígito por dígito, sin saltear ninguno.',
  '- titular_origen: nombre del que envió el dinero (string).',
  '- cbu_origen: CBU/CVU o alias de la cuenta de ORIGEN (string).',
  '- cuenta_origen: número de cuenta de quien ENVÍA cuando NO muestra CBU, rotulado "Cuenta débito" / "Cuenta origen" (string, tal cual, ej. "CTA $ 123-456789/0"). No lo pongas en cbu_origen. Si no está, null.',
  '- cuit_origen: CUIT/CUIL de quien ENVÍA el dinero (string, ej. 20-12345678-9), o null.',
  '- titular_destino: nombre del que RECIBE el dinero (string).',
  '- cbu_destino: CBU/CVU o alias de la cuenta de DESTINO (a quién se le transfirió) (string).',
  '- banco: banco o billetera (string).',
  '- fecha: fecha y hora que figura en el comprobante, tal cual (string).',
  '',
  'Respondé ÚNICAMENTE con un objeto JSON válido, sin texto adicional, sin markdown, con',
  'exactamente estas claves:',
  '{"es_comprobante": true|false, "confianza": 0..1, "numero_operacion": string|null, "coelsa_id": string|null,',
  ' "monto": number|null, "monto_texto": string|null, "monto_pesos": string|null, "monto_centavos": string|null, "titular_origen": string|null, "cbu_origen": string|null, "cuenta_origen": string|null, "cuit_origen": string|null,',
  ' "titular_destino": string|null, "cbu_destino": string|null,',
  ' "banco": string|null, "fecha": string|null}'
].join('\n');

// #1173 CBU por DNI (réplica #242 de AUTOREEMBOLSOS): SOLO cuando el llamador lo pide (`opts.payerDoc`, función prendida) se suman
// dos campos al pedido: el documento del que ENVÍA y el del que RECIBE, por separado. Sin `opts.payerDoc` el pedido es byte a
// byte el de siempre (`PROMPT`). Se arma a partir de `PROMPT` con dos anclas; si alguna no estuviera, `PROMPT_DOCS` queda null
// y el pedido con documentos NO se hace (se usa el de siempre: sin DNI por comprobante, nada se rompe).
const _DOCS_FIELDS = [
  '- documento_origen: CUIT, CUIL o DNI de quien ENVÍA el dinero (ordenante / pagador), tal cual está impreso. SOLO si figura',
  '  en el bloque del que envía o con un rótulo que deje claro que es suyo. Si no figura, si hay un solo documento y no queda',
  '  claro de quién es, o si dudás, null.',
  '- documento_destino: CUIT, CUIL o DNI de quien RECIBE el dinero (destinatario / beneficiario), con la misma regla; null si',
  '  no figura. Nunca repitas el mismo documento en los dos campos y nunca pongas el CUIT del banco o de la billetera.'
].join('\n');
const _DOCS_A1 = '- fecha: fecha y hora que figura en el comprobante, tal cual (string).\n';
const _DOCS_A2 = ' "banco": string|null, "fecha": string|null}';
const PROMPT_DOCS = (PROMPT.split(_DOCS_A1).length === 2 && PROMPT.endsWith(_DOCS_A2))
  ? PROMPT.split(_DOCS_A1).join(_DOCS_A1 + _DOCS_FIELDS + '\n').slice(0, -_DOCS_A2.length) + ' "banco": string|null, "fecha": string|null, "documento_origen": string|null, "documento_destino": string|null}'
  : null;

// Extrae el primer objeto JSON de un texto (tolera fences ```json ... ``` o texto suelto).
function parseJsonLoose(text) {
  if (!text || typeof text !== 'string') return null;
  let t = text.trim();
  // Quitar fences de markdown si vinieran
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  try { return JSON.parse(t); } catch (_) { /* seguir */ }
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start !== -1 && end !== -1 && end > start) {
    try { return JSON.parse(t.slice(start, end + 1)); } catch (_) { /* nada */ }
  }
  return null;
}

// #1173b/c (réplica #242): SOLO con documentos pedidos y cuando la lectura de siempre (`parseJsonLoose`) devolvió null (la IA
// contestó dos objetos, o el objeto y una frase): el PRIMER objeto JSON balanceado DE PRIMER NIVEL (respeta strings y escapes)
// que traiga la clave principal de la lectura (`es_comprobante`). Pedir documentos nunca puede dejar en error un comprobante
// que sin pedirlos se leía. Nunca devuelve un objeto ANIDADO dentro de otro: si el externo quedó truncado (no cierra) ⇒ null.
// El camino de siempre (sin documentos) no pasa por acá.
function firstJsonObject(text) {
  if (!text || typeof text !== 'string') return null;
  let start = -1, depth = 0, inStr = false, esc = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (start === -1) { if (ch === '{') { start = i; depth = 1; inStr = false; esc = false; } continue; }
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) {
      let o = null;
      try { o = JSON.parse(text.slice(start, i + 1)); } catch (_) { o = null; }
      start = -1;
      if (o && typeof o === 'object' && !Array.isArray(o) && Object.prototype.hasOwnProperty.call(o, 'es_comprobante')) return o; // la clave principal es obligatoria
    }
  }
  return null;
}
// #1173c: lo que se guarda como `rawText` cuando se pidieron documentos: SOLO las claves de siempre (lista blanca, las del
// pedido `PROMPT`) con valores escalares. Si lo parseado es una lista, viene envuelto o trae algo anidado (`[{…}]`,
// `{"comprobante":{…}}`) no se guarda nada (null): ahí adentro podría venir un documento. Nunca el texto crudo.
const RAW_KEYS = ['es_comprobante', 'confianza', 'numero_operacion', 'coelsa_id', 'monto', 'monto_texto', 'monto_pesos', 'monto_centavos', 'titular_origen', 'cbu_origen', 'cuenta_origen', 'cuit_origen', 'titular_destino', 'cbu_destino', 'banco', 'fecha'];
function safeRawText(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  for (const k of Object.keys(parsed)) { const v = parsed[k]; if (v !== null && typeof v === 'object') return null; }
  const out = {};
  for (const k of RAW_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(parsed, k)) continue;
    const v = parsed[k];
    if (v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) out[k] = v;
  }
  return JSON.stringify(out);
}
let _docsDegradedWarned = false;

/**
 * Analiza el content de un mensaje de imagen.
 * @returns {Promise<object>} { ok, isComprobante, confidence, operationNumber,
 *   amount, originHolder, originCbu, bank, paymentDate, rawText, model } o
 *   { ok:false, error } si no se pudo analizar.
 */
async function analyzeComprobante(content, opts = {}) { // opts.model: otro modelo (el bot de comprobantes usa uno más preciso)
  const wantDocs = !!(opts && opts.payerDoc === true && PROMPT_DOCS); // #1173 (réplica #242)
  if (opts && opts.payerDoc === true && !PROMPT_DOCS && !_docsDegradedWarned) { _docsDegradedWarned = true; logger.warn('[comprobante-ai] CBU por DNI: no se encontraron las anclas del pedido; NO se piden documentos (los comprobantes se leen como siempre, sin DNI por comprobante)'); }
  const apiKey = getApiKey();
  if (!apiKey) return { ok: false, error: 'ANTHROPIC_API_KEY no configurada' };

  const imageBlock = buildImageBlock(content);
  if (!imageBlock) return { ok: false, error: 'Contenido no es una imagen analizable' };

  const model = opts.model || getModel();
  const body = {
    model,
    max_tokens: /^claude-(opus|sonnet|fable|haiku)-5/.test(model) ? 8000 : 600, // los modelos 5.x piensan antes de contestar (se paga sólo lo usado)
    messages: [{
      role: 'user',
      content: [imageBlock, { type: 'text', text: wantDocs ? PROMPT_DOCS : PROMPT }]
    }]
  };

  try {
    const resp = await axios.post(ANTHROPIC_URL, body, {
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': ANTHROPIC_VERSION,
        'content-type': 'application/json'
      },
      timeout: /^claude-(opus|sonnet|fable|haiku)-5/.test(model) ? 75000 : 30000 // #1115: Opus 5.5 piensa: más margen para que no se corte
    });

    // La respuesta trae content: [{type:'text', text:'...'}]
    const blocks = resp.data && resp.data.content;
    const textBlock = Array.isArray(blocks) ? blocks.find(b => b && b.type === 'text') : null;
    const raw = textBlock ? textBlock.text : '';
    let parsed = parseJsonLoose(raw);
    if (!parsed && wantDocs) parsed = firstJsonObject(raw); // #1173b: dos objetos / objeto + frase ⇒ se lee el primero (solo con documentos pedidos)
    if (!parsed) {
      logger.warn(`[comprobante-ai] respuesta sin JSON parseable: ${wantDocs ? '(no se registra: puede traer documentos)' : String(raw).slice(0, 200)}`);
      // #1173 (réplica #242): si se pidieron documentos, el texto crudo puede traerlos: no se devuelve (no se guarda un documento con la lectura).
      return { ok: false, error: 'Respuesta de IA sin JSON válido', rawText: wantDocs ? null : raw };
    }

    // #1173 (réplica #242): los documentos pedidos para "CBU por DNI" NO se guardan con la lectura (`rawText` va a la base): se
    // devuelven aparte (`payerDocs`) y se sacan del texto. (`cuit_origen` es anterior, #999: sigue como estaba.)
    let rawOut = raw, docs = null;
    if (wantDocs) {
      const _doc = (v) => ((typeof v === 'string' || (typeof v === 'number' && Number.isSafeInteger(v))) ? (String(v).trim() || null) : null); // texto o número entero; una lista, un objeto o un booleano no es un dato confiable
      docs = { originDoc: _doc(parsed.documento_origen), destDoc: _doc(parsed.documento_destino) };
      rawOut = safeRawText(parsed); // #1173c: lista blanca de claves conocidas con valores escalares, o null (nunca el texto crudo ni lo demás del rescate)
    }

    const amountNum0 = (parsed.monto === null || parsed.monto === undefined)
      ? null
      : (Number(String(parsed.monto).replace(/[^\d.,-]/g, '').replace(/\.(?=\d{3}\b)/g, '').replace(',', '.')) || null);
    // #1109 (owner: "detectó mal el número": $447.116⁹⁹ leído como 447,12 y $281.142,99 como 28.142,99). El monto sale de pesos + centavos por separado
    // y se cruza con el texto impreso y con el número; si no coinciden, amountConflict (el que llama decide: el bot de comprobantes NO adivina).
    const amt = resolveAmount(parsed, amountNum0);
    const amountNum = amt.amount;

    return Object.assign(docs ? { payerDocs: docs } : {}, {
      ok: true,
      isComprobante: !!parsed.es_comprobante,
      confidence: typeof parsed.confianza === 'number' ? parsed.confianza : 0,
      operationNumber: parsed.numero_operacion ? String(parsed.numero_operacion).trim() : null,
      // #999: COELSA ID (lo trae el banco en cada transferencia: cruce exacto) y CUIT de origen (cruce con fromCUIT del movimiento).
      coelsaId: resolveCoelsa(parsed),
      originAccount: parseOriginAccount(parsed.cuenta_origen), // #1162: Santander muestra "CTA $ sucursal-cuenta/dígito" en vez de CBU
      originCuit: String(parsed.cuit_origen || '').replace(/\D/g, '').length === 11 ? String(parsed.cuit_origen).replace(/\D/g, '') : null,
      amount: amountNum, amountConflict: amt.conflict, amountCandidates: amt.candidates,
      amountRaw: parsed.monto == null ? null : String(parsed.monto).slice(0, 40), // #1099: el texto tal cual (USDT viene como 1,234.56)
      originHolder: parsed.titular_origen ? String(parsed.titular_origen).trim() : null,
      originCbu: parsed.cbu_origen ? String(parsed.cbu_origen).trim() : null,
      destHolder: parsed.titular_destino ? String(parsed.titular_destino).trim() : null,
      destCbu: parsed.cbu_destino ? String(parsed.cbu_destino).trim() : null,
      bank: parsed.banco ? String(parsed.banco).trim() : null,
      paymentDate: parsed.fecha ? String(parsed.fecha).trim() : null,
      rawText: rawOut,
      model
    });
  } catch (err) {
    const detail = err.response
      ? `HTTP ${err.response.status} ${JSON.stringify(err.response.data).slice(0, 200)}`
      : err.message;
    logger.error(`[comprobante-ai] error analizando comprobante: ${detail}`);
    return { ok: false, error: detail };
  }
}

// Monto en formato argentino a número: "447.116,99" / "$ 447.116⁹⁹" / "447116.99" / "281.142 99". Devuelve null si es ambiguo.
const SUP = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9' };
function parseArAmount(txt) {
  if (txt == null) return null; let t = String(txt).replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (m) => ',' + m.split('').map((ch) => SUP[ch]).join('')).replace(/[^\d.,\s]/g, ' ').trim();
  t = t.replace(/\s+/g, ' ');
  let m = t.match(/^(\d{1,3}(?:[.\s]\d{3})+|\d+)(?:\s*,\s*(\d{1,2}))?$/); // 447.116,99 · 447 116,99 · 447116,99 · 447.116
  if (m) return Number(m[1].replace(/[.\s]/g, '')) + (m[2] ? Number(m[2].padEnd(2, '0')) / 100 : 0);
  m = t.match(/^(\d{1,3}(?:\.\d{3})+) (\d{2})$/); if (m) return Number(m[1].replace(/\./g, '')) + Number(m[2]) / 100; // 281.142 99 (centavos arriba)
  m = t.match(/^(\d{1,3}(?:,\d{3})+)\.(\d{2})$/); if (m) return Number(m[1].replace(/,/g, '') + '.' + m[2]); // 1,234.56 (formato inglés)
  m = t.match(/^(\d+)\.(\d{2})$/); if (m) return Number(m[1] + '.' + m[2]); // 447116.99
  return null;
}
function resolveAmount(parsed, numeric) {
  const r2 = (n) => Math.round(n * 100) / 100; const cands = [];
  const pesos = String(parsed.monto_pesos == null ? '' : parsed.monto_pesos).replace(/\D/g, ''); const cent = String(parsed.monto_centavos == null ? '' : parsed.monto_centavos).replace(/\D/g, '');
  const parts = pesos ? r2(Number(pesos) + (cent ? Number(cent.slice(0, 2).padEnd(2, '0')) / 100 : 0)) : null; if (parts) cands.push(parts);
  const txt = parseArAmount(parsed.monto_texto); if (txt) cands.push(r2(txt));
  // el número suelto con 3 decimales (447.116) es un punto de miles mal tomado: no sirve para decidir
  const numOk = numeric != null && !/\.\d{3}$/.test(String(parsed.monto)) ? r2(numeric) : null; if (numOk) cands.push(numOk);
  const uniq = [...new Set(cands)];
  if (!uniq.length) return { amount: null, conflict: false, candidates: [] };
  if (uniq.length === 1) return { amount: uniq[0], conflict: false, candidates: uniq };
  // pesos+centavos y el texto impreso mandan; si esos dos coinciden, el número suelto no cuenta
  if (parts && txt && r2(txt) === parts) return { amount: parts, conflict: false, candidates: uniq };
  return { amount: parts || r2(txt || numOk), conflict: true, candidates: uniq };
}

// #1162: el COELSA puede venir rotulado como "Número de transacción" (BNA+): 22 caracteres con letras y números en numero_operacion también lo es.
function resolveCoelsa(parsed) {
  const c = String(parsed.coelsa_id || '').replace(/[\s-]/g, '');
  if (/^[A-Za-z0-9]{12,40}$/.test(c)) return c.toUpperCase();
  const op = String(parsed.numero_operacion || '').replace(/\s/g, '');
  return /^[A-Za-z0-9]{22}$/.test(op) && /[A-Za-z]/.test(op) && /\d/.test(op) ? op.toUpperCase() : null;
}
// #1162: "CTA $ 123-456789/0" ⇒ "123-456789/0" (sucursal-cuenta/dígito). Otro formato ⇒ null.
function parseOriginAccount(txt) {
  const m = String(txt || '').match(/(\d{3,4})\s*-\s*(\d{6,8})\s*\/\s*(\d)/);
  return m ? `${m[1]}-${m[2]}/${m[3]}` : null;
}
// #1162: ¿esa cuenta Santander es este CBU? Banco 072 + sucursal + número de cuenta dentro del bloque de cuenta. Ante la duda, false.
function originAccountMatchesCbu(account, cbu) {
  const m = String(account || '').match(/^(\d{3,4})-(\d{6,8})\/\d$/);
  const d = String(cbu || '').replace(/\D/g, '');
  if (!m || d.length !== 22 || !d.startsWith('072' + m[1].padStart(4, '0'))) return false;
  return d.slice(8, 21).includes(m[2]);
}
// #1162: la fecha impresa (dd/mm/aaaa) tiene que ser la de la transferencia (±1 día). Sin fecha legible ⇒ false.
function receiptDateNear(paymentDate, when) {
  const m = String(paymentDate || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  const t = new Date(when).getTime();
  if (!m || !Number.isFinite(t)) return false;
  return Math.abs(Date.UTC(+m[3], +m[2] - 1, +m[1], 15) - t) <= 36 * 3600 * 1000; // 15 UTC = mediodía argentino
}

module.exports = { _docsRequest: { PROMPT_DOCS, PROMPT, firstJsonObject, safeRawText, RAW_KEYS }, isEnabled, analyzeComprobante, getModel, parseArAmount, resolveAmount, resolveCoelsa, parseOriginAccount, originAccountMatchesCbu, receiptDateNear };
