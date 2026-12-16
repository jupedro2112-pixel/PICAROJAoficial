/**
 * #242 — CBU POR DNI. Test en frío (sin base ni red): ejecuta `src/services/dniCbu.js` y el bloque REAL de server.js
 * (entre `// ===== #242 CBU POR DNI` y `// ===== fin #242 CBU POR DNI =====`) con dobles, y controla por MUTACIÓN que cada
 * regla importante esté de verdad cubierta (se rompe el código a propósito y el test tiene que notarlo).
 * Uso: node scripts/test-dni-cbu.js
 */
'use strict';
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const MM = require('./_mini-mongo');

let ok = 0, bad = 0;
const t = (name, cond) => { if (cond) ok++; else { bad++; console.log('✗ ' + name); } };
const all = (name, arr) => { const f = arr.map((c, i) => (c ? -1 : i)).filter((i) => i >= 0); t(name + (f.length ? ' [casos ' + f.join(',') + ']' : ''), f.length === 0); };
const srv = read('server.js');
const svcSrc = read('src/services/dniCbu.js');
const between = (text, a, b) => { const i = text.indexOf(a); if (i < 0) return ''; const j = text.indexOf(b, i + a.length); return j > i ? text.slice(i, j) : ''; };
const loadSvc = (src) => { const m = { exports: {} }; new Function('module', 'exports', 'require', src)(m, m.exports, require); return m.exports; }; // eslint-disable-line no-new-func
const D = loadSvc(svcSrc);
const mut = (src, a, b) => { if (!src.includes(a)) throw new Error('mutación: no se encontró «' + a.slice(0, 60) + '»'); return src.replace(a, b); };

// CUIT/CUIL válido a partir de prefijo + 8 dígitos (calcula el verificador; null si no existe para ese prefijo).
function mkCuit(pref, dni8) {
  const base = String(pref) + String(dni8).padStart(8, '0');
  const w = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2]; let s = 0; for (let i = 0; i < 10; i++) s += Number(base[i]) * w[i];
  const r = 11 - (s % 11); const dv = r === 11 ? 0 : (r === 10 ? null : r);
  return dv == null ? null : base + dv;
}
const mkP = (dni8) => mkCuit('20', dni8) || mkCuit('27', dni8) || mkCuit('23', dni8) || mkCuit('24', dni8);
const fmtCuit = (c) => c.slice(0, 2) + '-' + c.slice(2, 10) + '-' + c.slice(10);
// CBU válido (22 dígitos con sus dos verificadores)
function mkCbu(bank7, acct13) {
  const dv = (d, w) => { let s = 0; for (let i = 0; i < w.length; i++) s += Number(d[i]) * w[i]; return (10 - (s % 10)) % 10; };
  return bank7 + dv(bank7, [7, 1, 3, 9, 7, 1, 3]) + acct13 + dv(acct13, [3, 9, 7, 1, 3, 9, 7, 1, 3, 9, 7, 1, 3]);
}
const CBU_SP = mkCbu('2850590', '9409418135201'), CBU_ALL = mkCbu('0170099', '2200000067797'), CBU_HG = mkCbu('0000031', '0001234567890');

(async () => {
  // =====================================================================================================================
  // 1) NORMALIZACIÓN: siempre el DNI, nunca el CUIT/CUIL. Ante la duda, null.
  // =====================================================================================================================
  const c20 = mkCuit('20', 12345678), c27 = mkCuit('27', 33444555), c23 = mkCuit('23', 28999111), c24 = mkCuit('24', 40111222);
  const c20low = mkCuit('20', 9500000); // DNI de 7 dígitos dentro de un CUIT (0 a la izquierda)
  const e30 = mkCuit('30', 71234567), e33 = mkCuit('33', 69345023), e34 = mkCuit('34', 99903208);
  const badDv = c20.slice(0, 10) + ((Number(c20[10]) + 1) % 10);
  const battery = (X) => [
    ['CUIT 20 corrido → DNI', X.dniFromIdDoc(c20) === '12345678'],
    ['CUIT 20 con guiones → DNI', X.dniFromIdDoc(fmtCuit(c20)) === '12345678'],
    ['CUIT con espacios → DNI', X.dniFromIdDoc(c20.slice(0, 2) + ' ' + c20.slice(2, 10) + ' ' + c20.slice(10)) === '12345678'],
    ['CUIT con barras → DNI', X.dniFromIdDoc(c20.slice(0, 2) + '/' + c20.slice(2, 10) + '/' + c20.slice(10)) === '12345678'],
    ['CUIT con guiones y puntos → DNI', X.dniFromIdDoc(c20.slice(0, 2) + '-12.345.678-' + c20.slice(10)) === '12345678'],
    ['CUIL 27 → DNI', X.dniFromIdDoc(fmtCuit(c27)) === '33444555'],
    ['CUIL 23 → DNI', X.dniFromIdDoc(c23) === '28999111'],
    ['CUIL 24 → DNI', X.dniFromIdDoc(c24) === '40111222'],
    ['CUIT 20-09500000-X → DNI 9500000 (sin el cero)', X.dniFromIdDoc(fmtCuit(c20low)) === '9500000'],
    ['empresa 30 → null', X.dniFromIdDoc(e30) === null && X.dniFromIdDoc(fmtCuit(e30)) === null],
    ['empresa 33 → null', X.dniFromIdDoc(e33) === null],
    ['empresa 34 → null', X.dniFromIdDoc(e34) === null],
    ['otro prefijo (25) → null', X.dniFromIdDoc('25' + '12345678' + '0') === null && X.dniFromIdDoc('25123456781') === null && X.dniFromIdDoc('25123456782') === null],
    ['verificador malo → null', X.dniFromIdDoc(badDv) === null && X.dniFromIdDoc(fmtCuit(badDv)) === null],
    ['DNI de 8 dígitos tal cual', X.dniFromIdDoc('12345678') === '12345678'],
    ['DNI de 7 dígitos tal cual', X.dniFromIdDoc('9500000') === '9500000'],
    ['DNI con puntos', X.dniFromIdDoc('12.345.678') === '12345678' && X.dniFromIdDoc('9.500.000') === '9500000'],
    ['DNI con cero a la izquierda', X.dniFromIdDoc('09500000') === '9500000'],
    ['DNI con rótulo alrededor', X.dniFromIdDoc('DNI: 12.345.678') === '12345678' && X.dniFromIdDoc('CUIL ' + fmtCuit(c27) + ' ') === '33444555'],
    ['número JS (DNI)', X.dniFromIdDoc(12345678) === '12345678'],
    ['número JS (CUIT)', X.dniFromIdDoc(Number(c20)) === '12345678'],
    ['6 dígitos → null', X.dniFromIdDoc('123456') === null && X.dniFromIdDoc('00123456') === null],
    ['9 dígitos → null', X.dniFromIdDoc('123456789') === null],
    ['10 dígitos (teléfono) → null', X.dniFromIdDoc('1155554444') === null && X.dniFromIdDoc('11 5555-4444') === null],
    ['12+ dígitos → null', X.dniFromIdDoc(c20 + '1') === null && X.dniFromIdDoc('123456789012345') === null],
    ['CBU de 22 dígitos → null', X.dniFromIdDoc(CBU_SP) === null],
    ['CUIT con un CBU al lado → null', X.dniFromIdDoc(fmtCuit(c20) + ' ' + CBU_SP) === null && X.dniFromIdDoc('CUIT ' + fmtCuit(c20) + ' CBU ' + CBU_SP) === null],
    ['DNI con un teléfono al lado → null', X.dniFromIdDoc('12345678 tel 1155554444') === null && X.dniFromIdDoc('12345678 1155554444') === null],
    ['dos documentos DISTINTOS → null', X.dniFromIdDoc('DNI 12345678 / DNI 33444555') === null && X.dniFromIdDoc(fmtCuit(c20) + ' y ' + fmtCuit(c27)) === null],
    ['el mismo documento dos veces (CUIT + DNI) → ese DNI', X.dniFromIdDoc('CUIT ' + fmtCuit(c20) + ' DNI 12.345.678') === '12345678'],
    ['dos números de 4 dígitos NO forman un DNI', X.dniFromIdDoc('1234 5678') === null],
    ['fecha / monto / número de operación → null', X.dniFromIdDoc('27/08/2026') === null && X.dniFromIdDoc('$ 12.500,50') === null && X.dniFromIdDoc('op 000123') === null],
    ['vacío / espacios / null / undefined → null', X.dniFromIdDoc('') === null && X.dniFromIdDoc('   ') === null && X.dniFromIdDoc(null) === null && X.dniFromIdDoc(undefined) === null],
    ['objeto / array / booleano → null', X.dniFromIdDoc({ dni: '12345678' }) === null && X.dniFromIdDoc(['12345678']) === null && X.dniFromIdDoc(true) === null],
    ['número JS no entero / negativo / NaN → null', X.dniFromIdDoc(1234567.8) === null && X.dniFromIdDoc(-12345678) === null && X.dniFromIdDoc(NaN) === null && X.dniFromIdDoc(Infinity) === null],
    ['texto larguísimo → null', X.dniFromIdDoc('x'.repeat(70) + '12345678') === null],
    ['solo letras → null', X.dniFromIdDoc('sin documento') === null],
    ['DNI 0 / 00000000 → null', X.dniFromIdDoc('00000000') === null && X.dniFromIdDoc('0000000') === null]
  ];
  for (const [n, c] of battery(D)) t('normalización: ' + n, c);
  t('verificador de CUIT: válidos sí, alterado no, formato raro no', D.cuitCheckOk(c20) && D.cuitCheckOk(e30) && !D.cuitCheckOk(badDv) && !D.cuitCheckOk('2012345678') && !D.cuitCheckOk(null));
  t('enmascarado: nunca el DNI entero', D.maskDni('12345678') === '••.•••.678' && !D.maskDni('12345678').includes('12345') && D.maskDni('') === '••••' && D.maskDni(null) === '••••');
  // mutaciones: cada una tiene que hacer fallar la batería
  const fails = (src) => { let X; try { X = loadSvc(src); } catch (_) { return true; } return battery(X).some(([, c]) => !c); };
  t('mutación: sin validar el dígito verificador → se nota', fails(mut(svcSrc, 'if (!cuitCheckOk(d)) return null;', '')));
  t('mutación: aceptar empresas (sin filtro de prefijo) → se nota', fails(mut(svcSrc, 'if (!PERSON_PREFIXES.includes(d.slice(0, 2))) return null; // empresa u otro prefijo', '')));
  t('mutación: devolver el CUIT entero en vez del DNI → se nota', fails(mut(svcSrc, 'n = parseInt(d.slice(2, 10), 10);', 'n = parseInt(d.slice(0, 8), 10);')));
  t('mutación: aceptar cualquier trozo numérico → se nota', fails(mut(svcSrc, 'if (!_FORMS.some((re) => re.test(c))) return null;', '')));
  t('mutación: dos documentos distintos → el primero → se nota', fails(mut(svcSrc, 'return found.size === 1 ? [...found][0] : null;', 'return [...found][0];')));
  t('mutación: sin mínimo de 7 dígitos → se nota', fails(mut(svcSrc, 'if (!Number.isInteger(n) || n < DNI_MIN || n > DNI_MAX) return null;', 'if (!Number.isInteger(n)) return null;')));

  // =====================================================================================================================
  // 2) RANGO y MODOS
  // =====================================================================================================================
  const CFG = D.normalizeConfig({ enabled: true, desde: 40000000, hasta: 60000000, cbu: CBU_SP, alias: 'cuenta.especial', titular: 'TITULAR ESPECIAL SA', banco: 'Banco X', ownDocs: [e30] });
  t('config completa ⇒ activa', CFG.active === true && CFG.complete === true && CFG.cbu === CBU_SP);
  const U = (o) => Object.assign({ id: 'u1', role: 'user' }, o);
  const rangeBattery = (X) => [
    X.inRange('40000000', 40000000, 60000000) === true,           // borde inferior
    X.inRange('60000000', 40000000, 60000000) === true,           // borde superior
    X.inRange('39999999', 40000000, 60000000) === false,
    X.inRange('60000001', 40000000, 60000000) === false,
    X.inRange('95123456', 40000000, 60000000) === false,          // extranjero: afuera
    X.inRange('9500000', 40000000, 60000000) === false,           // 7 dígitos: se compara el NÚMERO (9,5 M), no el texto
    X.inRange('9500000', 9000000, 9999999) === true,
    X.inRange('5000000', 40000000, 60000000) === false,           // 5 millones NO está entre 40 y 60 millones (como texto sí lo estaría)
    X.inRange('abc', 1000000, 99999999) === false && X.inRange('', 1000000, 99999999) === false,
    X.decide(U({ dni: '45000000', dniSource: 'bank' }), CFG) === 'dni',
    X.decide(U({ dni: '45000000', dniSource: 'comprobante' }), CFG) === 'dni',
    X.decide(U({ dni: '45000000', dniSource: 'manual' }), CFG) === 'dni',
    X.decide(U({ dni: '95000000', dniSource: 'bank' }), CFG) === null,
    X.decide(U({}), CFG) === null,                                 // sin DNI ⇒ CBU de todos
    X.decide(U({ dni: '45000000' }), CFG) === null,               // DNI sin fuente conocida: no cuenta
    X.decide(U({ dni: '45000000', dniSource: 'otra' }), CFG) === null,
    X.decide(U({ cbuMode: 'special' }), CFG) === 'manual',        // forzado a especial sin DNI
    X.decide(U({ cbuMode: 'special', dni: '95000000', dniSource: 'bank' }), CFG) === 'manual',
    X.decide(U({ cbuMode: 'normal', dni: '45000000', dniSource: 'bank' }), CFG) === null, // forzado al de todos aunque entre en el rango
    X.decide(U({ cbuMode: 'auto', dni: '45000000', dniSource: 'bank' }), CFG) === 'dni',
    X.decide(U({ cbuMode: 'cualquiera', dni: '45000000', dniSource: 'bank' }), CFG) === 'dni', // modo desconocido = automático
    X.decide(U({ cbuMode: { $ne: 'x' }, dni: '95000000', dniSource: 'bank' }), CFG) === null,
    X.decide(U({ dni: '45000000', dniSource: 'bank' }), Object.assign({}, CFG, { active: false })) === null, // config no activa
    X.decide(U({ dni: '45000000', dniSource: 'bank' }), null) === null,
    X.decide(null, CFG) === null,
    X.decide(U({ dni: 45000000, dniSource: 'bank' }), CFG) === null // el DNI guardado es texto; otra cosa no cuenta
  ];
  all('rango: bordes incluidos, 95M afuera, 7 dígitos por número; modos manual en los dos sentidos; sin DNI ⇒ normal', rangeBattery(D));
  const rfails = (src) => { let X; try { X = loadSvc(src); } catch (_) { return true; } return rangeBattery(X).some((c) => !c); };
  t('mutación: borde superior excluido → se nota', rfails(mut(svcSrc, 'return n >= a && n <= b;', 'return n >= a && n < b;')));
  t('mutación: borde inferior excluido → se nota', rfails(mut(svcSrc, 'return n >= a && n <= b;', 'return n > a && n <= b;')));
  t('mutación: comparar como texto → se nota', rfails(mut(svcSrc, 'return n >= a && n <= b;', 'return String(dni) >= String(desde) && String(dni) <= String(hasta);')));
  t('mutación: el modo "normal" no manda → se nota', rfails(mut(svcSrc, "if (mode === 'normal') return null;", '')));
  t('mutación: el modo "special" no manda → se nota', rfails(mut(svcSrc, "if (mode === 'special') return 'manual';", '')));
  t('mutación: decidir con la config no activa → se nota', rfails(mut(svcSrc, 'if (!cfg || cfg.active !== true || !user) return null;', 'if (!cfg || !user) return null;')));

  // =====================================================================================================================
  // 3) CONFIG: validación estricta
  // =====================================================================================================================
  const good = { enabled: true, desde: '40000000', hasta: '60.000.000', cbu: CBU_SP, alias: 'Cuenta.Especial', titular: 'Titular Especial SA', banco: 'Banco X', ownDocs: [fmtCuit(e30), '12345678'] };
  const P = (o, opts) => D.parseConfig(Object.assign({}, good, o), opts);
  let p = P({});
  t('config: una completa se acepta y se limpia', p.ok && p.value.desde === 40000000 && p.value.hasta === 60000000 && p.value.cbu === CBU_SP && p.value.alias === 'cuenta.especial' && p.value.ownDocs.join() === e30 + ',12345678');
  t('config: desde > hasta se rechaza', !P({ desde: '60000001', hasta: '60000000' }).ok);
  t('config: rango con menos de 7 u más de 8 dígitos / decimales / texto / objeto se rechaza', !P({ desde: '999999' }).ok && !P({ hasta: '100000000' }).ok && !P({ desde: '4e7' }).ok && !P({ desde: 40000000.5 }).ok && !P({ desde: { $gt: 1 } }).ok && !P({ hasta: ['60000000'] }).ok && !P({ desde: '' }).ok);
  t('config: CBU que no tiene 22 dígitos se rechaza', !P({ cbu: CBU_SP.slice(0, 21) }).ok && !P({ cbu: 'abc' }).ok && !P({ cbu: { $ne: '' } }).ok && !P({ cbu: '' }).ok);
  const badCbu = CBU_SP.slice(0, 21) + ((Number(CBU_SP[21]) + 1) % 10);
  p = P({ cbu: badCbu });
  t('config: CBU con verificadores que no cierran pide confirmación; confirmado se guarda con aviso', !p.ok && p.needsConfirm === 'checksum' && P({ cbu: badCbu, confirmChecksum: true }).ok && P({ cbu: badCbu, confirmChecksum: true }).warnings.length === 1 && !P({ cbu: badCbu, confirmChecksum: 'si' }).ok);
  t('config: verificadores del CBU (los dos bloques)', D.validateCbu(CBU_SP).checksum && D.validateCbu(CBU_ALL).checksum && !D.validateCbu(badCbu).checksum && !D.validateCbu(String((Number(CBU_SP[0]) + 1) % 10) + CBU_SP.slice(1)).checksum && D.validateCbu('123').ok === false);
  t('config: alias con formato inválido se rechaza; vacío vale', !P({ alias: 'corto' }).ok && !P({ alias: 'con espacio aca' }).ok && !P({ alias: 'x'.repeat(21) }).ok && !P({ alias: 'ñandu.cuenta' }).ok && P({ alias: '' }).ok && P({ alias: '' }).value.alias === '');
  t('config: activada sin titular o sin banco se rechaza', !P({ titular: '' }).ok && !P({ banco: '   ' }).ok && !P({ titular: { a: 1 } }).ok);
  t('config: `enabled` tiene que ser booleano', !P({ enabled: 'true' }).ok && !P({ enabled: 1 }).ok && !D.parseConfig(null).ok && !D.parseConfig([]).ok);
  t('config: el CBU especial no puede ser el de todos ni el de una cuenta con API (ni su alias)', !P({}, { taken: [CBU_SP] }).ok && !P({}, { takenAliases: ['cuenta.especial'] }).ok && P({}, { taken: [CBU_ALL], takenAliases: ['otro.alias'] }).ok);
  t('config: documentos propios inválidos se rechazan (largo raro, CUIT con verificador malo, objeto, más de 30)', !P({ ownDocs: ['123'] }).ok && !P({ ownDocs: [badDv] }).ok && !P({ ownDocs: [{ a: 1 }] }).ok && !P({ ownDocs: 'x' }).ok && !P({ ownDocs: Array.from({ length: 31 }, () => '12345678') }).ok);
  p = D.parseConfig({ enabled: false });
  t('config: apagada y vacía se puede guardar (sin rango ni CBU)', p.ok && p.value.cbu === '' && p.value.desde === null);
  t('config: textos sin < > ni caracteres de control', P({ titular: 'Juan <b>x</b>\u0007 Perez' }).value.titular === 'Juan b x /b Perez');
  const nz = (o) => D.normalizeConfig(Object.assign({ enabled: true, desde: 40000000, hasta: 60000000, cbu: CBU_SP, titular: 'T', banco: 'B' }, o));
  t('lectura: lo guardado incompleto o roto NO queda activo', nz({}).active && !nz({ enabled: false }).active && !nz({ cbu: '123' }).active && !nz({ titular: '' }).active && !nz({ banco: '' }).active && !nz({ desde: '40000000' }).active && !nz({ desde: 60000001 }).active && !nz({ hasta: 100000000 }).active && !D.normalizeConfig(null).active && !D.normalizeConfig('x').active && !D.normalizeConfig([]).active);
  t('mutación: aceptar desde > hasta → se nota', loadSvc(mut(svcSrc, `if (desde > hasta) return { ok: false, error: '"Desde" no puede ser mayor que "hasta".' };`, '')).parseConfig(Object.assign({}, good, { desde: '60000001', hasta: '60000000' })).ok === true);
  t('mutación: config incompleta activa → se nota', loadSvc(mut(svcSrc, 'out.active = out.enabled && out.complete;', 'out.active = out.enabled;')).normalizeConfig({ enabled: true }).active === true);

  // =====================================================================================================================
  // 4) JERARQUÍA: manual > banco > comprobante; no pisar
  // =====================================================================================================================
  const planBattery = (X) => [
    X.planApply({}, '12345678', 'bank').op === 'set',
    X.planApply(null, '12345678', 'comprobante').op === 'set',
    X.planApply({ dni: '12345678', dniSource: 'bank' }, '12345678', 'bank').op === 'none',
    X.planApply({ dni: '12345678', dniSource: 'bank' }, '33444555', 'bank').op === 'other',        // otro del banco (familiar): NO pisa
    X.planApply({ dni: '12345678', dniSource: 'bank' }, '33444555', 'comprobante').op === 'other', // comprobante nunca pisa al banco
    X.planApply({ dni: '12345678', dniSource: 'manual' }, '33444555', 'bank').op === 'other',      // nada pisa uno manual
    X.planApply({ dni: '12345678', dniSource: 'manual' }, '33444555', 'comprobante').op === 'other',
    X.planApply({ dni: '12345678', dniSource: 'manual' }, '12345678', 'bank').op === 'none',
    X.planApply({ dni: '12345678', dniSource: 'comprobante' }, '33444555', 'bank').op === 'replace', // el banco reemplaza al del comprobante
    X.planApply({ dni: '12345678', dniSource: 'comprobante' }, '33444555', 'bank').prev === '12345678',
    X.planApply({ dni: '12345678', dniSource: 'comprobante' }, '12345678', 'bank').op === 'upgrade',
    X.planApply({ dni: '12345678', dniSource: 'comprobante' }, '33444555', 'comprobante').op === 'other',
    X.planApply({ dni: '12345678', dniSource: 'bank' }, '12345678', 'comprobante').op === 'none',
    X.planApply({}, 'basura', 'bank').op === 'none',
    X.planApply({}, c20, 'bank').dni === '12345678',                                                  // si llegara un CUIT se guarda el DNI
    X.planApply({}, '12345678', 'inventada').op === 'none',
    X.planApply({}, 12345678, 'bank').op === 'none'
  ];
  all('jerarquía: manual > banco > comprobante, el primero queda y lo distinto se anota aparte', planBattery(D));
  const pfails = (src) => { let X; try { X = loadSvc(src); } catch (_) { return true; } return planBattery(X).some((c) => !c); };
  t('mutación: el banco pisa otro del banco → se nota', pfails(mut(svcSrc, "return rank > curRank ? { op: 'replace', dni: inc, prev: curDni } : { op: 'other', dni: inc };", "return rank >= curRank ? { op: 'replace', dni: inc, prev: curDni } : { op: 'other', dni: inc };")));
  t('mutación: comprobante con más rango que el banco → se nota', pfails(mut(svcSrc, 'comprobante: 1, bank: 2, manual: 3', 'comprobante: 3, bank: 2, manual: 1')));

  // =====================================================================================================================
  // 5) FUENTE BANCO: solo el documento del ORIGINANTE de una ENTRANTE cargada sola; nunca el del destinatario ni el nuestro
  // =====================================================================================================================
  const own = D.ownDocSet([e30, mkCuit('20', 30111222), '27999888']);
  const mv = (o) => Object.assign({ movementId: 'm1', direction: 'Inbound', matchStatus: 'auto_charged', chargeSource: 'auto', matchedUserId: 'u1' }, o);
  const fpm = (o) => mv(Object.assign({ provider: 'finpro', fromCBU: CBU_ALL }, o));
  const MK = (c) => 'coelsa:' + String(c).replace(/\D/g, '');
  const bankBattery = (X) => {
    const O = X.ownDocSet([e30, mkCuit('20', 30111222), '27999888']);
    return [
      /* 0*/ X.docFromMovement(mv({ fromCUIT: fmtCuit(c20), toCUIT: e30 }), 'u1', O).dni === '12345678',                // hgcash: fromCUIT
      /* 1*/ X.docFromMovement(mv({ fromCUIT: c27 }), 'u1', O).field.includes('fromCUIT'),
      /* 2*/ !X.docFromMovement(mv({ fromCUIT: null, toCUIT: c20 }), 'u1', O).dni,                                      // solo viene el del DESTINATARIO ⇒ nada
      /* 3*/ !X.docFromMovement(mv({ fromCUIT: '', fromName: 'JUAN 12345678' }), 'u1', O).dni,                         // nunca del nombre / texto libre
      /* 4*/ !X.docFromMovement(mv({ fromCUIT: c20, toCUIT: fmtCuit(c20) }), 'u1', O).dni,                              // origen == destinatario del mismo movimiento
      /* 5*/ !X.docFromMovement(mv({ fromCUIT: '12345678', toCUIT: c20 }), 'u1', O).dni,                                // mismo DNI con otra forma
      /* 6*/ !X.docFromMovement(mv({ fromCUIT: mkCuit('20', 30111222) }), 'u1', O).dni,                                 // documento de una cuenta NUESTRA
      /* 7*/ !X.docFromMovement(mv({ fromCUIT: '30111222' }), 'u1', O).dni,                                             // … aunque venga como DNI
      /* 8*/ !X.docFromMovement(mv({ fromCUIT: mkCuit('27', 27999888) }), 'u1', O).dni,                                 // nuestro cargado como DNI, llega como CUIL
      /* 9*/ !X.docFromMovement(mv({ fromCUIT: e30 }), 'u1', O).dni,                                                    // empresa
      /*10*/ !X.docFromMovement(mv({ fromCUIT: badDv }), 'u1', O).dni,                                                  // verificador malo
      /*11*/ !X.docFromMovement(mv({ fromCUIT: c20 }), 'u2', O).dni,                                                    // vinculado a OTRO usuario
      /*12*/ !X.docFromMovement(mv({ fromCUIT: c20, matchedUserId: null }), 'u1', O).dni,
      /*13*/ !X.docFromMovement(mv({ fromCUIT: c20, matchStatus: 'pending' }), 'u1', O).dni,                            // no acreditado
      /*14*/ !X.docFromMovement(mv({ fromCUIT: c20, matchStatus: 'needs_review' }), 'u1', O).dni,
      /*15*/ !X.docFromMovement(mv({ fromCUIT: c20, matchStatus: 'shadow_matched' }), 'u1', O).dni,
      // H4(b): un vínculo hecho A MANO o por monto / nombre / cierre NO enseña (ahí cae la plata de terceros)
      /*16*/ !X.docFromMovement(mv({ fromCUIT: c20, matchStatus: 'manual_charged', chargeSource: 'assigned' }), 'u1', O).dni,
      /*17*/ !X.docFromMovement(mv({ fromCUIT: c20, matchStatus: 'manual_charged', chargeSource: 'manual_link' }), 'u1', O).dni,
      /*18*/ !X.docFromMovement(mv({ fromCUIT: c20, matchStatus: 'manual_charged', chargeSource: 'legacy_amount' }), 'u1', O).dni,
      /*19*/ !X.docFromMovement(mv({ fromCUIT: c20, matchStatus: 'manual_charged', chargeSource: 'legacy_name' }), 'u1', O).dni,
      /*20*/ !X.docFromMovement(mv({ fromCUIT: c20, matchStatus: 'manual_charged', chargeSource: 'close_link' }), 'u1', O).dni,
      /*21*/ !X.docFromMovement(mv({ fromCUIT: c20, matchStatus: 'auto_charged', chargeSource: 'assigned' }), 'u1', O).dni,
      /*22*/ !X.docFromMovement(mv({ fromCUIT: c20, matchStatus: 'manual_charged', chargeSource: 'auto' }), 'u1', O).dni,
      /*23*/ !X.docFromMovement(mv({ fromCUIT: c20, chargeSource: null }), 'u1', O).dni,
      // H1.4: un SALIENTE (pago nuestro: el originante somos nosotros) jamás enseña, en ningún banco
      /*24*/ !X.docFromMovement(mv({ fromCUIT: c20, direction: 'Outbound' }), 'u1', O).dni,
      /*25*/ !X.docFromMovement(fpm({ direction: 'Outbound', fromCUIT: c20, fromCUITSource: MK(c20), raw: { transaction_data: { from_cuit: c20 } } }), 'u1', O).dni,
      /*26*/ !X.docFromMovement(mv({ fromCUIT: c20, direction: undefined }), 'u1', O).dni,
      /*27*/ !X.docFromMovement(null, 'u1', O).dni && !X.docFromMovement(mv({ fromCUIT: c20 }), '', O).dni,
      /*28*/ !X.docFromMovement(mv({ provider: 'otro', fromCUIT: c20 }), 'u1', O).dni,
      // ---- Finpro ----
      /*29*/ X.docFromMovement(fpm({ fromCUIT: c27, raw: { transaction_data: { from_cuit: fmtCuit(c20), cuit: e30 } } }), 'u1', O).dni === '12345678', // clave inequívoca manda (no el fromCUIT guardado)
      /*30*/ X.docFromMovement(fpm({ raw: { transaction_data: { cbu_from_cuit: c27 } } }), 'u1', O).dni === '33444555',
      /*31*/ X.docFromMovement(fpm({ raw: { payer_cuit: c23 } }), 'u1', O).dni === '28999111',
      /*32*/ X.docFromMovement(fpm({ raw: { transaction_data: { origin: { from_cuit: c24 } } } }), 'u1', O).dni === '40111222',                       // H3: anidada
      // H3: la MARCA explícita. Sin marca (todo lo histórico) el fromCUIT guardado NO se usa: se le pregunta a Coelsa.
      /*33*/ X.docFromMovement(fpm({ fromCUIT: c20, fromCUITSource: MK(c20), raw: { transaction_data: { cbu_from: CBU_ALL } } }), 'u1', O).dni === '12345678',
      /*34*/ X.docFromMovement(fpm({ fromCUIT: c20, raw: { transaction_data: { cbu_from: CBU_ALL } }, processedEvents: ['finpro.webhook'] }), 'u1', O).needLookup === true, // sin marca
      /*35*/ !X.docFromMovement(fpm({ fromCUIT: c20, fromCBU: null, raw: { transaction_data: {} }, processedEvents: ['finpro.webhook'] }), 'u1', O).dni,
      /*36*/ X.docFromMovement(fpm({ fromCUIT: c20, fromCUITSource: 'coelsa', raw: {} }), 'u1', O).needLookup === true,                              // marca sin documento: no vale
      /*37*/ X.docFromMovement(fpm({ fromCUIT: c27, fromCUITSource: MK(c20), raw: {} }), 'u1', O).needLookup === true,                               // H3: un segundo aviso cambió fromCUIT ⇒ la marca ya no vale
      /*38*/ X.docFromMovement(fpm({ fromCUIT: c20, fromCUITSource: { $ne: null }, raw: {} }), 'u1', O).needLookup === true,
      // H3: documento del DESTINATARIO / nuestro en un objeto anidado (el parser del aviso lo levanta como `fromCuit`)
      /*39*/ X.docFromMovement(fpm({ fromCUIT: c20, raw: { transaction_data: { destination: { cuit: fmtCuit(c20) } } }, processedEvents: ['finpro.webhook'] }), 'u1', O).needLookup === true,
      /*40*/ X.docFromMovement(fpm({ fromCUIT: c20, raw: { transaction_data: { destination: { from_cuit: fmtCuit(c20) } } } }), 'u1', O).needLookup === true, // clave "de origen" DENTRO de un objeto de destino
      /*41*/ X.docFromMovement(fpm({ fromCUIT: c20, raw: { transaction_data: { beneficiary: { origin_document: c20 }, account: { payer_cuit: c20 }, cbu_to_data: { from_cuit: c20 } } } }), 'u1', O).needLookup === true,
      /*42*/ X.docFromMovement(fpm({ fromCUIT: c20, raw: { transaction_data: { titular: 'JUAN PEREZ', cuit: fmtCuit(c20) } }, processedEvents: ['finpro.webhook'] }), 'u1', O).needLookup === true, // clave genérica
      /*43*/ !X.docFromMovement(fpm({ fromCUIT: c20, fromCBU: null, raw: { transaction_data: { cuit: fmtCuit(c20) } } }), 'u1', O).dni,
      /*44*/ !X.docFromMovement(fpm({ fromCUIT: c20, fromCBU: null, raw: { transaction_data: { to_cuit: c27, cbu_to_cuit: c27, destination_cuit: c27 } } }), 'u1', O).dni,
      /*45*/ !X.docFromMovement(fpm({ raw: { transaction_data: { from_cuit: c20, sender: { origin_cuit: c27 } } } }), 'u1', O).dni && !X.docFromMovement(fpm({ raw: { transaction_data: { from_cuit: c20, sender: { origin_cuit: c27 } } } }), 'u1', O).needLookup, // dos de origen distintos
      // con la respuesta de Coelsa (titular del CVU de ORIGEN)
      /*46*/ X.docFromMovement(fpm({ raw: { amount: 1 } }), 'u1', O, c24).dni === '40111222',
      /*47*/ !X.docFromMovement(fpm({ raw: { amount: 1 } }), 'u1', O, null).dni,
      /*48*/ !X.docFromMovement(fpm({ raw: { amount: 1 } }), 'u1', O, e30).dni,
      /*49*/ !X.docFromMovement(fpm({ toCUIT: c24, raw: { amount: 1 } }), 'u1', O, c24).dni,                                                        // Coelsa devolvió el del destinatario
      /*50*/ !X.docFromMovement(fpm({ raw: { amount: 1 } }), 'u1', O, mkCuit('20', 30111222)).dni                                                   // … o el nuestro
    ];
  };
  all('banco: solo el documento del ORIGINANTE de una ENTRANTE cargada sola (hgcash fromCUIT; Finpro clave inequívoca o marca de Coelsa); nunca destinatario / cuenta nuestra / saliente / vínculo a mano', bankBattery(D));
  t('banco: `own` reconoce el documento nuestro en cualquier forma', D.isOwnDoc(fmtCuit(e30), null, own) && D.isOwnDoc('x', '30111222', own) && !D.isOwnDoc(c20, '12345678', own) && !D.isOwnDoc(c20, '12345678', new Set()));
  t('banco (Finpro): la marca lleva el documento adentro', D.coelsaMark(fmtCuit(c20)) === 'coelsa:' + c20 && D.coelsaMark('') === null && D.coelsaMark(null) === null);
  const bfails = (src) => { let X; try { X = loadSvc(src); } catch (_) { return true; } return bankBattery(X).some((c) => !c); };
  t('mutación: sin descartar el documento del destinatario → se nota', bfails(mut(svcSrc, "return { skip: 'el documento de origen es igual al del DESTINATARIO del mismo movimiento' };", '{}')));
  t('mutación: sin descartar documentos nuestros → se nota', bfails(mut(svcSrc, "if (isOwnDoc(r.raw, dni, own)) return { skip: 'el documento de origen es el de una cuenta NUESTRA' };", '')));
  t('mutación: aceptar la clave genérica "cuit" de Finpro → se nota', bfails(mut(svcSrc, "'payer_cuit', 'origin_cuil']);", "'payer_cuit', 'origin_cuil', 'cuit']);")));
  t('mutación: tomar el documento del destinatario (to_cuit) como origen → se nota', bfails(mut(svcSrc, "'payer_cuit', 'origin_cuil']);", "'payer_cuit', 'origin_cuil', 'to_cuit']);")));
  t('mutación (H3): entrar a los objetos de destino → se nota', bfails(mut(svcSrc, 'if (!_FP_DEST_NAME.test(k)) walk(v, depth + 1); continue;', 'walk(v, depth + 1); continue;')));
  t('mutación (H3): usar el fromCUIT de Finpro SIN marca → se nota', bfails(mut(svcSrc, "if (v && mark && typeof m.fromCUITSource === 'string' && m.fromCUITSource === mark) return", 'if (v) return')));
  t('mutación (H3): aceptar una marca que no es la de ESE documento → se nota', bfails(mut(svcSrc, "typeof m.fromCUITSource === 'string' && m.fromCUITSource === mark) return", "typeof m.fromCUITSource === 'string' && m.fromCUITSource.startsWith('coelsa')) return")));
  t('mutación (H3): con dos documentos de origen distintos, el primero → se nota', bfails(mut(svcSrc, "if (distinct.size > 1) return { skip: 'finpro: el aviso trae dos documentos de origen distintos' };", '')));
  t('mutación: sin exigir el vínculo con ESTE usuario → se nota', bfails(mut(svcSrc, "if (!userId || String(m.matchedUserId || '') !== String(userId)) return { skip: 'el movimiento no está vinculado a este usuario' };", '')));
  t('mutación: sin exigir que esté acreditado → se nota', bfails(mut(svcSrc, "if (!LINK_STATES.includes(m.matchStatus)) return { skip: 'el movimiento no está acreditado' };", '')));
  t('mutación (H4b): aceptar lo asignado desde la bandeja → se nota', bfails(mut(svcSrc, "const LINK_SOURCES = Object.freeze(['auto']);", "const LINK_SOURCES = Object.freeze(['auto', 'assigned']);")));
  t('mutación (H4b): aceptar el estado "cargada a mano" → se nota', bfails(mut(svcSrc, "const LINK_STATES = Object.freeze(['auto_charged']);", "const LINK_STATES = Object.freeze(['auto_charged', 'manual_charged']);")));
  t('mutación (H1.4): tomar salientes → se nota', bfails(mut(svcSrc, "if (m.direction !== 'Inbound') return { skip: 'no es una transferencia entrante' };", '')));

  // =====================================================================================================================
  // 5b) NOMBRES: por palabras, sin orden, acentos ni iniciales
  // =====================================================================================================================
  const nameBattery = (X) => [
    X.nameLike('PEREZ JUAN CARLOS', 'Juan Carlos Perez') === true,       // orden
    X.nameLike('JUAN C. PEREZ', 'Juan Carlos Pérez') === true,           // inicial + acento
    X.nameLike('Juan Carlos Pérez', 'Juan Carlos Perez') === true,
    X.nameLike('Pérez Gómez', 'PEREZ GOMEZ') === true,                  // solo cambian los acentos
    X.nameLike('J. C. PEREZ', 'Juan Carlos Perez') === true,
    X.nameLike('Nuestra Sala S.A.', 'NUESTRA SALA SA') === true,
    X.nameLike('JUAN PEREZ', 'Juan Carlos Perez') === true,              // parcial dudosa ⇒ se toma como coincidencia (no se aprende)
    X.nameLike('PEREZ, JUAN CARLOS', 'juan carlos perez') === true,
    X.nameLike('MARIA PEREZ', 'Juan Carlos Perez') === false,            // solo el apellido en común
    X.nameLike('CARLOS GOMEZ', 'Juan Carlos Perez') === false,
    X.nameLike('ANA GOMEZ', 'NUESTRA SALA SA') === false,
    X.nameLike('J. M. LOPEZ', 'Juan Carlos Perez') === false,
    X.nameLike('', 'Juan Carlos Perez') === false && X.nameLike(null, null) === false && X.nameLike('AB', 'AB') === false
  ];
  all('nombres: mismo titular aunque cambie el orden, los acentos o venga con iniciales; otra persona no', nameBattery(D));
  const nfails = (src) => { let X; try { X = loadSvc(src); } catch (_) { return true; } return nameBattery(X).some((c) => !c); };
  t('mutación: comparar nombres por texto corrido (como antes) → se nota', nfails(mut(svcSrc, 'const sharedFull = ta.filter((t) => full(t) && tb.includes(t)).length;\n  if (sharedFull >= 2) return true;', 'return false;')));
  t('mutación: sin quitar acentos → se nota', nfails(mut(svcSrc, ".normalize('NFD')", '')));
  t('mutación: sin aceptar iniciales → se nota', nfails(mut(svcSrc, '((t.length === 1 && x[0] === t) || (x.length === 1 && t[0] === x))', 'false')));
  t('mutación: con el apellido solo alcanza → se nota', nfails(mut(svcSrc, 'if (sharedFull >= 2) return true;', 'if (sharedFull >= 1) return true;')));

  // =====================================================================================================================
  // 6) FUENTE COMPROBANTE (IA): solo una transferencia HACIA nosotros, con ordenante que no somos nosotros
  // =====================================================================================================================
  const OUR_P = mkCuit('20', 30111222); // nuestro titular es una PERSONA (el caso que encontró la auditoría)
  const CBU_CLI = mkCbu('0140000', '7700000055555'), CBU_3RD = mkCbu('0110000', '3300000099999');
  const W = (X, o) => Object.assign({ docs: X.ownDocSet([e30]), names: ['TITULAR ESPECIAL SA', 'Juan Carlos Perez'], cbus: [CBU_ALL, CBU_HG, CBU_SP], aliases: ['sala.de.todos', 'cuenta.especial'] }, o || {});
  // comprobante "bueno": el cliente le transfiere a nuestra cuenta
  const good6 = (o) => Object.assign({ originDoc: fmtCuit(c20), destDoc: null, originHolder: 'ANA GOMEZ', destHolder: 'Juan Carlos Perez', originCbu: CBU_CLI, destCbu: CBU_ALL }, o);
  // comprobante de un PAGO NUESTRO que el cliente reenvía: ordenante = nuestra cuenta, destinatario = él
  const payout = (o) => Object.assign({ originDoc: fmtCuit(OUR_P), destDoc: fmtCuit(c27), originHolder: 'Juan Carlos Perez', destHolder: 'CLIENTE PRUEBA', originCbu: CBU_ALL, destCbu: CBU_CLI }, o);
  const compBattery = (X) => [
    /* 0*/ X.docFromComprobante(good6({}), W(X)).dni === '12345678',
    /* 1*/ X.docFromComprobante(good6({ destCbu: 'Sala.De.Todos', originCbu: null }), W(X)).dni === '12345678',            // destino por ALIAS nuestro
    /* 2*/ X.docFromComprobante(good6({ destCbu: '…' + CBU_SP.slice(-8), originDoc: 'DNI 33.444.555' }), W(X)).dni === '33444555', // a la cuenta ESPECIAL, CBU recortado
    /* 3*/ X.docFromComprobante(good6({ destDoc: fmtCuit(e30), originCbu: 'alias.del.cliente' }), W(X)).dni === '12345678',
    // ---- H1: los 4 casos de la tabla de la auditoría (pago nuestro reenviado; `own.docs` SIN nuestro documento) ----
    /* 4*/ !X.docFromComprobante(payout({ originHolder: 'PEREZ JUAN CARLOS' }), W(X)).dni,
    /* 5*/ !X.docFromComprobante(payout({ originHolder: 'JUAN C. PEREZ' }), W(X)).dni,
    /* 6*/ !X.docFromComprobante(payout({ originHolder: null }), W(X)).dni,
    /* 7*/ !X.docFromComprobante(payout({ originHolder: 'Juan Carlos Pérez' }), W(X)).dni,
    // cada defensa por separado (las otras dos "apagadas" en el dato)
    /* 8*/ !X.docFromComprobante(payout({ originHolder: 'OTRO NOMBRE', originCbu: null }), W(X)).dni,                     // solo queda: el destino NO es nuestro
    /* 9*/ !X.docFromComprobante(payout({ originHolder: 'OTRO NOMBRE', destCbu: CBU_SP }), W(X)).dni,                     // solo queda: el ORIGEN es una cuenta nuestra
    /*10*/ !X.docFromComprobante(payout({ originHolder: 'PEREZ JUAN C.', originCbu: null, destCbu: CBU_ALL }), W(X)).dni, // solo queda: el ordenante se llama como nuestro titular
    /*11*/ !X.docFromComprobante(payout({ originHolder: 'OTRO NOMBRE', originCbu: null, destCbu: CBU_ALL }), W(X, { docs: X.ownDocSet([OUR_P]) })).dni, // solo queda: el documento es nuestro
    /*12*/ !X.docFromComprobante(payout({ originHolder: 'OTRO NOMBRE', originCbu: 'sala.de.todos', destCbu: CBU_SP }), W(X)).dni, // origen = ALIAS nuestro
    // ---- transferencia entre TERCEROS (ni origen ni destino nuestros) / destino ilegible ----
    /*13*/ !X.docFromComprobante(good6({ destCbu: CBU_3RD, destHolder: 'UN TERCERO' }), W(X)).dni,
    /*14*/ !X.docFromComprobante(good6({ destCbu: 'alias.de.otro' }), W(X)).dni,
    /*15*/ !X.docFromComprobante(good6({ destCbu: null }), W(X)).dni,                                                     // no se leyó el destino
    /*16*/ !X.docFromComprobante(good6({ destCbu: '', destHolder: 'Juan Carlos Perez' }), W(X)).dni,                      // el NOMBRE del destino no alcanza
    /*17*/ !X.docFromComprobante(good6({ destCbu: CBU_ALL.slice(-5) }), W(X)).dni,                                        // 5 dígitos: no se puede juzgar
    /*18*/ !X.docFromComprobante(good6({}), W(X, { cbus: [], aliases: [] })).dni,                                         // sin ninguna cuenta nuestra conocida
    /*19*/ !X.docFromComprobante(good6({}), undefined).dni,
    // ---- documentos ----
    /*20*/ !X.docFromComprobante(good6({ originDoc: null, destDoc: fmtCuit(c20) }), W(X)).dni,                            // un solo documento y es el del destinatario
    /*21*/ !X.docFromComprobante(good6({ originDoc: '', destDoc: '' }), W(X)).dni,
    /*22*/ !X.docFromComprobante(good6({ destDoc: c20 }), W(X)).dni,                                                      // ordenante == destinatario
    /*23*/ !X.docFromComprobante(good6({ originDoc: '12345678', destDoc: fmtCuit(c20) }), W(X)).dni,                      // mismo DNI, otra forma
    /*24*/ !X.docFromComprobante(good6({ originDoc: fmtCuit(e30), destDoc: fmtCuit(c20) }), W(X)).dni,                    // campos CRUZADOS: el "ordenante" trae el nuestro (empresa)
    /*25*/ !X.docFromComprobante(good6({ originDoc: e33 }), W(X)).dni,                                                    // CUIT de entidad
    /*26*/ !X.docFromComprobante(good6({ originDoc: badDv }), W(X)).dni,
    /*27*/ !X.docFromComprobante(good6({ originDoc: fmtCuit(c20) + ' ' + fmtCuit(c27) }), W(X)).dni,                      // dos documentos en el campo
    /*28*/ !X.docFromComprobante(good6({ originDoc: CBU_SP }), W(X)).dni,                                                 // la IA puso el CBU
    /*29*/ !X.docFromComprobante(good6({ originDoc: { a: 1 } }), W(X)).dni,
    // ---- nombres ----
    /*30*/ !X.docFromComprobante(good6({ originHolder: 'titular especial sa' }), W(X)).dni,
    /*31*/ !X.docFromComprobante(good6({ originHolder: 'ANA GOMEZ', destHolder: 'Gómez Ana' }), W(X)).dni,               // mismos nombres en los dos lados
    /*32*/ !X.docFromComprobante(good6({ originHolder: '   ' }), W(X)).dni,
    /*33*/ !X.docFromComprobante(good6({ originHolder: { $ne: null } }), W(X)).dni,
    /*34*/ !X.docFromComprobante(null, W(X)).dni
  ];
  all('comprobante: solo una transferencia HACIA una cuenta nuestra y de un ordenante que no somos nosotros; pago nuestro reenviado / entre terceros / destino ilegible / documentos iguales o cruzados ⇒ nada', compBattery(D));
  t('comprobante: `accountIn` — entero, recortado, alias; menos de 6 dígitos = no se sabe', D.accountIn(CBU_ALL, [CBU_ALL], []) === true && D.accountIn('...' + CBU_ALL.slice(-6), [CBU_ALL], []) === true && D.accountIn(CBU_3RD, [CBU_ALL], []) === false && D.accountIn('Mi.Alias', [], ['mi.alias']) === true && D.accountIn('otro.alias', [], ['mi.alias']) === false && D.accountIn('12345', [CBU_ALL], []) === null && D.accountIn(null, [CBU_ALL], ['mi.alias']) === null);
  const cfails = (src) => { let X; try { X = loadSvc(src); } catch (_) { return true; } return compBattery(X).some((c) => !c); };
  t('mutación (H1): aprender sin mirar que el DESTINO sea nuestro → se nota', cfails(mut(svcSrc, "if (accountIn(r.destCbu, w.cbus, w.aliases) !== true) return { skip: 'el comprobante no muestra como destino una cuenta NUESTRA (no es una transferencia hacia nosotros, o no se pudo leer)' };", '')));
  t('mutación (H1): destino "no se sabe" vale como nuestro → se nota', cfails(mut(svcSrc, 'if (accountIn(r.destCbu, w.cbus, w.aliases) !== true) return', 'if (accountIn(r.destCbu, w.cbus, w.aliases) === false) return')));
  t('mutación (H1): sin mirar que el ORIGEN no sea una cuenta nuestra → se nota', cfails(mut(svcSrc, "if (accountIn(r.originCbu, w.cbus, w.aliases) === true) return { skip: 'el origen del comprobante es una cuenta NUESTRA' };", '')));
  t('mutación (H1): sin el chequeo de titular nuestro → se nota', cfails(mut(svcSrc, "if (names.some((n) => nameLike(holder, n))) return { skip: 'el \"ordenante\" que se leyó se llama como un titular NUESTRO' };", '')));
  t('mutación (H1): aprender sin el nombre del ordenante → se nota', cfails(mut(svcSrc, "if (!holder) return { skip: 'el comprobante no deja leer el nombre del que envía' };", '')));
  t('mutación: sin el chequeo ordenante == destinatario (documento) → se nota', cfails(mut(svcSrc, "return { skip: 'ordenante y destinatario salieron con el mismo documento' };", '{}')));
  t('mutación: sin el chequeo de documento nuestro en el comprobante → se nota', cfails(mut(svcSrc, "if (isOwnDoc(o, dni, w.docs)) return { skip: 'el documento del \"ordenante\" es el de una cuenta NUESTRA' };", '')));
  t('mutación: sin el chequeo de nombres iguales → se nota', cfails(mut(svcSrc, "if (typeof r.destHolder === 'string' && r.destHolder.trim() && nameLike(holder, r.destHolder)) return { skip: 'ordenante y destinatario salieron con el mismo nombre' };", '')));
  // destino del comprobante
  t('comprobante: destino = CBU especial (entero, recortado o alias); el de todos no', D.destIsSpecial(CBU_SP, CFG) === '…' + CBU_SP.slice(-4) && !!D.destIsSpecial('...' + CBU_SP.slice(-8), CFG) && D.destIsSpecial('Cuenta.Especial', CFG) === 'alias cuenta.especial' && D.destIsSpecial(CBU_ALL, CFG) === null && D.destIsSpecial('otro.alias', CFG) === null && D.destIsSpecial(null, CFG) === null && D.destIsSpecial(CBU_SP.slice(-5), CFG) === null && D.destIsSpecial(CBU_SP, null) === null);

  // =====================================================================================================================
  // 7) BLOQUE DE server.js con dobles
  // =====================================================================================================================
  const block = between(srv, '// ===== #242 CBU POR DNI', '// ===== fin #242 CBU POR DNI =====');
  t('server: el bloque existe y está delimitado', block.length > 5000);
  const HIDDEN = ['dni', 'dniSource', 'dniAt', 'dniRef', 'dniPrev', 'dniPrevSource', 'dniPrevAt', 'dniOther', 'dniOtherSource', 'dniOtherRef', 'dniOtherAt', 'dniOtherCount', 'dniSharedSeen', 'cbuMode', 'cbuModeBy', 'cbuModeAt', 'cbuShownKey', 'cbuShownCbu', 'cbuShownAt'];
  function mkWorld(o) {
    const W = Object.assign({ flag: true, cfgs: {}, users: [], movs: [], notes: [], logs: [], reads: { user: 0, cfg: [] }, writes: [], lookups: [], fp: [], hg: [], counts: [], aggs: 0, ownAgg: { Inbound: [], Outbound: [] } }, o || {});
    // Modelo User con `select:false` de verdad: un campo oculto solo sale si la consulta lo pide con "+campo".
    const proj = (doc, sel) => { if (!doc) return doc; const out = JSON.parse(JSON.stringify(doc)); const plus = String(sel || '').split(/\s+/).filter((x) => x[0] === '+').map((x) => x.slice(1)); for (const h of HIDDEN) if (!plus.includes(h)) delete out[h]; return out; };
    const q = (exec) => { let sel = ''; const c = { select(s) { sel = s; return c; }, lean() { return c; }, sort() { return c; }, limit(n) { c._lim = n; return c; }, maxTimeMS(ms) { c._mt = ms; return c; }, then(a, b) { return Promise.resolve().then(() => exec(sel, c)).then(a, b); } }; return c; };
    const applyUpd = (doc, upd) => { for (const [k, v] of Object.entries(upd.$set || {})) doc[k] = v; for (const k of Object.keys(upd.$unset || {})) delete doc[k]; for (const [k, v] of Object.entries(upd.$inc || {})) doc[k] = (doc[k] || 0) + v; };
    const User = {
      findOne: (f) => q((sel) => { W.reads.user++; if (W.userDown) throw new Error('sin base'); return proj(W.users.find((u) => MM.matches(u, f)) || null, sel); }),
      find: (f) => q((sel) => { W.reads.user++; return W.users.filter((u) => MM.matches(u, f)).map((u) => proj(u, sel)); }),
      countDocuments: (f) => q((sel, c) => { W.counts.push([JSON.stringify(f), c._mt || null]); if (W.countDown) throw new Error('operation exceeded time limit'); const ff = Object.assign({}, f); const ex = ff.dni && ff.dni.$exists; if (ex) delete ff.dni; return W.users.filter((u) => MM.matches(u, ff) && (!ex || u.dni !== undefined)).length; }),
      findOneAndUpdate: (f, upd) => q((sel) => { W.writes.push(['user', f, upd]); const u = W.users.find((x) => MM.matches(x, f)); if (!u) return null; applyUpd(u, upd); return proj(u, sel); }),
      updateOne: async (f, upd) => { W.writes.push(['user', f, upd]); if (W.beforeUserWrite) await W.beforeUserWrite(f, upd); const u = W.users.find((x) => MM.matches(x, f)); if (!u) return { matchedCount: 0, modifiedCount: 0 }; applyUpd(u, upd); return { matchedCount: 1, modifiedCount: 1 }; }
    };
    const BankMovement = {
      findOne: (f) => q(() => { syncComps(); return W.movs.find((m) => MM.matches(m, f)) || null; }),
      find: (f) => q((sel, c) => { W.movFinds = (W.movFinds || 0) + 1; return (syncComps(), W.movs).filter((m) => MM.matches(m, f)).sort((a, b) => a.createdAt - b.createdAt).slice(0, c._lim || 1e9); }),
      // dos consultas: la cobertura por banco (tarjeta) y los documentos / nombres que el banco informa como NUESTROS
      aggregate: (pipe) => ({ option: async (opt) => { const g = pipe[1].$group._id; if (!(g && g.d)) return [{ _id: 'hgcash', total: 4, withDoc: 1 }]; W.aggs++; W.aggOpt = opt; if (W.aggWait) await W.aggWait; if (W.aggDown) throw new Error('operation exceeded time limit'); W.aggSeen = (W.aggSeen || []).concat([[pipe[0].$match.direction, g.d, g.n]]); return (W.ownAgg[pipe[0].$match.direction] || []).map((x) => ({ _id: { d: x[0], n: x[1] } })); } })
    };
    const Config = { updateOne: async (f, upd) => { W.writes.push(['config', f.key, upd]); const k = f.key; W.cfgs[k] = W.cfgs[k] || { items: [] }; W.cfgs[k].items.push(...upd.$push['value.items'].$each); } };
    // PICAROJA: la llave ES `Config['dniCbu'].enabled` (no hay featureFlags). `W.flag === false` = guardado con `enabled:false`.
    const cfgOf = (k) => { const kk = Object.keys(W.cfgs).find((x) => x.toLowerCase() === String(k).toLowerCase()); const v = kk ? W.cfgs[kk] : null; return (v && String(k).toLowerCase() === 'dnicbu' && W.flag !== true) ? Object.assign({}, v, { enabled: false }) : v; };
    const getConfig = async (k, d) => { W.reads.cfg.push(k); if (W.cfgDown) return d === undefined ? null : d; const v = cfgOf(k); return v != null ? v : (d === undefined ? null : d); };
    const _cfgStrict = async (k) => { W.flagReads = (W.flagReads || 0) + 1; if (W.keyDown) throw new Error('sin base'); return cfgOf(k); };
    // PICAROJA: `BankMovement` no tiene `chargeSource`; el vínculo automático se verifica contra el COMPROBANTE. Para conservar las
    // baterías del repo de origen, cada movimiento de prueba con `chargeSource` se traduce a su comprobante vinculado y el campo se
    // BORRA del movimiento (así se prueba que el server no lo lee de la base): 'auto' ⇒ comprobante acreditado solo; otro ⇒ a mano.
    W.comps = W.comps || [];
    const syncComps = () => { for (const m of W.movs) {
      if (!Object.prototype.hasOwnProperty.call(m, 'chargeSource')) continue;
      const src = m.chargeSource; delete m.chargeSource;
      if (src == null || m.matchedComprobanteId) continue;
      m.matchedComprobanteId = 'c-' + m.movementId;
      W.comps.push(Object.assign({ id: m.matchedComprobanteId, userId: m.matchedUserId, isComprobante: true, matchedMovementId: m.movementId, trustedFallback: false, advance: null },
        src === 'auto' ? { bankMatchStatus: 'auto_charged', autoCharged: true, reviewResolution: 'auto' } : { bankMatchStatus: 'manual_charged', autoCharged: true, reviewResolution: 'manual' }));
    } };
    syncComps();
    const Comprobante = {
      findOne: (f) => q(() => { W.compReads = (W.compReads || 0) + 1; return W.comps.find((c) => MM.matches(c, f)) || null; }),
      find: (f) => q(() => { W.compReads = (W.compReads || 0) + 1; return W.comps.filter((c) => MM.matches(c, f)); })
    };
    // #1177 (réplica #244): cargas manuales a las cuentas especiales (lo que suma el tope), con el $match / $group REALES por mini-mongo
    const Transaction = {
      aggregate: (pipe) => ({ option: async (opt) => { W.txAggs = (W.txAggs || 0) + 1; W.txAggPipe = pipe; W.txAggOpt = opt; if (W.txDown) throw new Error('operation exceeded time limit'); return MM.runPipeline(W.txs || [], pipe); } }),
      updateOne: async (f, upd) => { W.writes.push(['tx', f, upd]); const x = (W.txs || []).find((d) => MM.matches(d, f)); if (!x) return { matchedCount: 0, modifiedCount: 0 }; for (const k of Object.keys(upd.$unset || {})) delete x.metadata[k.replace(/^metadata\./, '')]; for (const [k, v] of Object.entries(upd.$set || {})) x.metadata[k.replace(/^metadata\./, '')] = v; return { matchedCount: 1, modifiedCount: 1 }; }
    };
    const setConfig = async (k, v) => { W.writes.push(['setConfig', k]); if (W.saveFails) return false; W.cfgs[k] = JSON.parse(JSON.stringify(v)); return true; };
    const routes = {};
    const app = { get: (p2, ...h) => { routes['GET ' + p2] = h; }, post: (p2, ...h) => { routes['POST ' + p2] = h; } };
    const deps = {
      app, _cfgStrict, Comprobante, _bankAccounts: async () => { W.closeReads = (W.closeReads || 0) + 1; return W.closeAccts || []; } /* #1177b: Cuentas del cierre */, _bankAccountForCbu: async (cbu) => { W.acctAsked = (W.acctAsked || []).concat([cbu]); return W.bankAcct ? W.bankAcct(cbu) : ((!W.noAcct && String(cbu).replace(/\D/g, '') === CBU_SP) ? 'acc-especial' : 'main'); } /* por defecto la cuenta especial ESTÁ en Cuentas del cierre; `noAcct` = no está */, _isPanelOwner: (req) => !!(req && req.user && req.user.role === 'admin' && req.user.owner !== false), dniCbu: W.svc || D, getConfig, setConfig, User, BankMovement, Config, Transaction,
      logger: { info: (m) => W.logs.push(m), warn: (m) => W.logs.push(m), error: (m) => W.logs.push(m), debug() {} },
      _emitAdminOnlyChatNote: async (uid, un, txt) => { W.notes.push([uid, un, txt]); },
      _fpList: () => W.fp, _fpCuitOf: (a) => a.cuit || null, _fpHolderOf: (a) => a.titular || null, _fpAccountCvus: (a) => [a.fromCvu].filter(Boolean), _hgAccounts: W.hg, _digits: (s) => String(s || '').replace(/\D/g, ''),
      _fpAccountOfMovement: () => null, _fpActiveAccount: () => null, _fpEnvAccount: () => null, _fpCtx: () => undefined,
      finpro: { lookupPayerCached: async (a) => { W.lookups.push(a.cvu); return W.payer || { found: false }; } },
      authMiddleware: (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Token requerido' })),
      adminMiddleware: (req, res, next) => (['admin', 'depositor', 'withdrawer', 'cajero', 'comunidad'].includes(req.user.role) ? next() : res.status(403).json({ error: 'Acceso denegado. Solo administradores.' }))
    };
    // reloj propio (solo si el caso lo pide): para probar la memoria y el reintento de `_dniCbuOwnAuto` sin esperar
    if (W.clock) { const RD = Date; deps.Date = class extends RD { constructor(...a) { if (a.length) super(...a); else super(W.clock.t); } static now() { return W.clock.t; } }; }
    const names = Object.keys(deps);
    const X = new Function(...names, (W.src || block) + '\nreturn { _dniCbuUsage, _dniCbuUsageTouch, _dniCbuDepositAcct, _dniCbuUntagDeposit, _dniCbuPanelState, _dniCbuActive, _dniCbuKeyOn, _dniCbuKeyOnFresh, _dniCbuReviewAccount, _dniCbuAutoLinked, _cbuForUser, _dniCbuApply, _dniCbuLearnFromMovement, _dniCbuComprobanteDest, _dniCbuLearnFromComprobante, _dniCbuAfterComprobante, _dniCbuComprobanteNotes, _dniCbuDecorateUsers, _dniCbuOwn, _dniCbuOwnAuto, _dniCbuTaken };')(...names.map((n) => deps[n])); // eslint-disable-line no-new-func
    const call = async (key, req) => {
      const res = { code: 200, body: null, headers: {}, set(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
      const hs = routes[key]; if (!hs) throw new Error('ruta no registrada: ' + key);
      const r = Object.assign({ params: {}, body: {}, query: {} }, req);
      for (const h of hs) { let nexted = false; await h(r, res, () => { nexted = true; }); if (!nexted) break; }
      return res;
    };
    // como en server.js: el destino se decide ANTES de crear el comprobante; el DNI se aprende después
    X._dniCbuComprobante = async (cf, comp, docs) => { const special = await X._dniCbuComprobanteDest(cf, comp); await X._dniCbuLearnFromComprobante(cf, comp, docs); return { special }; };
    return { W, X, call, routes };
  }
  const NORMAL = { number: CBU_ALL, alias: 'todos.alias', bank: 'Banco de todos', titular: 'NUESTRA SALA SA' };
  const cfgSaved = () => ({ enabled: true, desde: 40000000, hasta: 60000000, cbu: CBU_SP, alias: 'cuenta.especial', titular: 'TITULAR ESPECIAL SA', banco: 'Banco X', ownDocs: [e30] });
  const base = (o) => mkWorld(Object.assign({ cfgs: { cbu: JSON.parse(JSON.stringify(NORMAL)), dniCbu: cfgSaved() }, users: [
    { id: 'u-in', username: 'enrango', role: 'user', dni: '45000000', dniSource: 'bank' },
    { id: 'u-out', username: 'extranjero', role: 'user', dni: '95123456', dniSource: 'bank' },
    { id: 'u-none', username: 'sindni', role: 'user' },
    { id: 'u-forced', username: 'forzado', role: 'user', cbuMode: 'special' },
    { id: 'u-normal', username: 'alnormal', role: 'user', dni: '45000001', dniSource: 'bank', cbuMode: 'normal' },
    { id: 'u-comp', username: 'porcomp', role: 'user', dni: '50000000', dniSource: 'comprobante' },
    { id: 'u-staff', username: 'cajero', role: 'depositor', dni: '45000002', dniSource: 'manual', cbuMode: 'special' }
  ] }, o || {}));

  // ---- 7a) LLAVE APAGADA ⇒ el CBU de todos, sin tocar usuarios ni la config nueva
  let E = base({ flag: false });
  let r = await E.X._cbuForUser('u-in');
  t('apagado: _cbuForUser devuelve EXACTAMENTE Config[cbu] (mismo objeto de getConfig), sin leer usuarios ni Config[dniCbu]', JSON.stringify(r.cbu) === JSON.stringify(NORMAL) && r.special === false && E.W.reads.user === 0 && E.W.reads.cfg.join() === 'cbu');
  E.W.cfgs = {}; r = await E.X._cbuForUser('u-in');
  t('apagado: sin Config[cbu] devuelve null (las rutas contestan lo de siempre)', r.cbu === null && r.special === false);
  E = base({ flag: false });
  t('apagado: aprender del banco / comprobante / decorar la lista no hace nada', (await E.X._dniCbuLearnFromMovement('m1', 'u-none')) === null && (await E.X._dniCbuActive()) === null && E.W.writes.length === 0 && E.W.reads.user === 0);
  const us0 = [{ id: 'u-in', role: 'user' }]; await E.X._dniCbuDecorateUsers({ user: { role: 'admin' } }, us0);
  t('apagado: la lista de usuarios sale igual', JSON.stringify(us0) === JSON.stringify([{ id: 'u-in', role: 'user' }]) && E.W.reads.user === 0);
  // PICAROJA: la tarjeta ES la llave ⇒ las dos rutas de config NO llevan el corte FEATURE_OFF (si no, no se podría prender); el resto sí.
  { const g = await E.call('GET /api/admin/dni-cbu/config', { user: { role: 'admin', username: 'jefe' } }); const st = await E.call('GET /api/admin/dni-cbu/state', { user: { role: 'depositor', username: 'caja' } });
    t('apagado: la tarjeta (GET config) se puede leer para prenderla y /state dice on:false', g.code === 200 && g.body.config.enabled === false && g.body.config.active === false && st.code === 200 && st.body.on === false && E.W.writes.length === 0); }
  for (const [k, role] of [['GET /api/admin/dni-cbu/user/:userId', 'admin'], ['POST /api/admin/dni-cbu/user/:userId/mode', 'admin'], ['POST /api/admin/dni-cbu/user/:userId/dni', 'admin'], ['POST /api/admin/dni-cbu/backfill', 'admin']]) {
    const x = await E.call(k, { user: { role, username: 'jefe' }, params: { userId: 'u-in' }, body: { mode: 'special', dni: '12345678', enabled: true } });
    t('apagado: ' + k + ' ⇒ 404 FEATURE_OFF', x.code === 404 && x.body.code === 'FEATURE_OFF');
  }
  t('apagado: ninguna ruta escribió nada', E.W.writes.length === 0);
  t('sin sesión: 401 antes que nada', (await E.call('GET /api/admin/dni-cbu/config', {})).code === 401);

  // ---- 7b) PRENDIDO: quién ve qué
  E = base();
  const see = async (id) => (await E.X._cbuForUser(id));
  const sp = { number: CBU_SP, alias: 'cuenta.especial', bank: 'Banco X', titular: 'TITULAR ESPECIAL SA' };
  const centralBattery = async (Z) => {
    const s = async (id) => Z.X._cbuForUser(id);
    return [
      JSON.stringify((await s('u-in')).cbu) === JSON.stringify(sp) && (await s('u-in')).why === 'dni',
      JSON.stringify((await s('u-out')).cbu) === JSON.stringify(NORMAL) && (await s('u-out')).special === false,
      JSON.stringify((await s('u-none')).cbu) === JSON.stringify(NORMAL),
      (await s('u-forced')).special === true && (await s('u-forced')).why === 'manual',
      (await s('u-normal')).special === false && JSON.stringify((await s('u-normal')).cbu) === JSON.stringify(NORMAL),
      (await s('u-comp')).special === true,
      (await s('u-staff')).special === false,                     // una cuenta del staff nunca
      (await s('no-existe')).special === false,
      (await s({ $ne: null })).special === false && (await s(undefined)).special === false && (await s(123)).special === false // id no texto ⇒ el de todos
    ];
  };
  all('prendido: en rango → especial; 95M / sin DNI / forzado al de todos → normal; forzado → especial; staff e ids raros → normal', await centralBattery(E));
  E = base(); E.W.userDown = true; r = await see('u-in');
  t('prendido: si la base falla al decidir ⇒ el CBU de todos (nunca error)', r.special === false && JSON.stringify(r.cbu) === JSON.stringify(NORMAL));
  for (const brk of [{ enabled: false }, { cbu: '123' }, { titular: '' }, { banco: '' }, { desde: 60000001 }, { hasta: null }]) {
    E = base(); Object.assign(E.W.cfgs.dniCbu, brk); r = await see('u-in');
    t('prendido pero config ' + JSON.stringify(brk) + ' ⇒ todos ven el normal y no se lee el usuario', r.special === false && E.W.reads.user === 0);
  }
  E = base(); delete E.W.cfgs.dniCbu; r = await see('u-forced');
  t('prendido sin config guardada ⇒ normal', r.special === false);
  const cfailsB = async (a, b) => { const Z = base({ src: mut(block, a, b) }); try { return (await centralBattery(Z)).some((c) => !c); } catch (_) { return true; } };
  t('mutación: decidir sin pedir los campos ocultos (+dni) → se nota', await cfailsB("u = await User.findOne({ id: userId }).select('id role +dni +dniSource +cbuMode +cbuShownKey +cbuShownCbu').lean();\n    if (u && u.role === 'user') why", "u = await User.findOne({ id: userId }).select('id role').lean();\n    if (u && u.role === 'user') why"));
  t('mutación: incluir al staff → se nota', await cfailsB("if (u && u.role === 'user') why = dniCbu.decide(u, cfg);", 'if (u) why = dniCbu.decide(u, cfg);'));
  t('mutación: aceptar un id que no es texto → se nota (consulta con objeto)', await (async () => { const Z = base({ src: mut(block, "if (!cfg || typeof userId !== 'string' || !userId) return { cbu: normal, special: false, why: null };", 'if (!cfg) return { cbu: normal, special: false, why: null };') }); const x = await Z.X._cbuForUser({ $ne: null }); return x.special === true; })());
  // PICAROJA: la llave es el `enabled` guardado. Mutación equivalente: que la llave conteste siempre "prendida" ⇒ con la llave apagada
  // se vuelven a leer usuarios / Config[dniCbu] (deja de ser idéntico a main), aunque `normalizeConfig` siga sin activar.
  t('mutación: ignorar la llave → se nota', await (async () => { const Z = base({ flag: false, src: mut(block, "try { const raw = await _cfgStrict(DNI_CBU_KEY); on = !!(raw && typeof raw === 'object' && raw.enabled === true); }", 'try { on = true; }') }); await Z.X._cbuForUser('u-in'); return Z.W.reads.cfg.join() !== 'cbu'; })());
  { const Z = base({ flag: false }); await Z.X._cbuForUser('u-in'); await Z.X._cbuForUser('u-out'); await Z.X._dniCbuLearnFromMovement('m1', 'u-none'); await Z.X._dniCbuActive();
    t('llave (PICAROJA): apagada, la llave se lee UNA vez (memoria de 30 s) y nada más toca la base', Z.W.flagReads === 1 && Z.W.reads.user === 0 && Z.W.reads.cfg.join() === 'cbu,cbu' && Z.W.writes.length === 0 && !Z.W.compReads); }
  { const Z = base({ keyDown: true }); const x = await Z.X._cbuForUser('u-in');
    t('llave (PICAROJA): si la base no deja leer la llave y no hay lectura previa ⇒ apagado (CBU de todos)', x.special === false && JSON.stringify(x.cbu) === JSON.stringify(NORMAL) && Z.W.reads.user === 0); }

  // ---- 7c) aprender del BANCO
  const mvIn = (o) => Object.assign({ movementId: 'mv-1', direction: 'Inbound', matchStatus: 'auto_charged', chargeSource: 'auto', matchedUserId: 'u-none', fromCUIT: fmtCuit(mkCuit('20', 45111222)), toCUIT: e30, createdAt: new Date('2026-12-01T10:00:00Z') }, o);
  E = base({ movs: [mvIn()] });
  r = await E.X._dniCbuLearnFromMovement('mv-1', 'u-none');
  let u = E.W.users.find((x) => x.id === 'u-none');
  t('banco: cliente sin DNI + transferencia acreditada con CUIT en rango ⇒ se guarda el DNI (no el CUIT), fuente, fecha y rastro', r.op === 'set' && u.dni === '45111222' && u.dniSource === 'bank' && u.dniAt instanceof Date && u.dniRef === 'mov:mv-1');
  t('banco: … y pasa a ver el CBU especial, con aviso al cajero SIN el DNI (ni enmascarado: la nota la ven todos los roles del panel) y con cómo cargarlo para el cierre diario', (await E.X._cbuForUser('u-none')).special === true && E.W.notes.length === 1 && /CBU ESPECIAL/.test(E.W.notes[0][2]) && !/\d{3}/.test(E.W.notes[0][2]) && !E.W.notes[0][2].includes('••') && /cartel 🏦/.test(E.W.notes[0][2]) && /confirmalos ahí/.test(E.W.notes[0][2]) && /"Cargas pendientes"/.test(E.W.notes[0][2]) && !/cargá a mano/.test(E.W.notes[0][2]) && /Cuentas del cierre/.test(E.W.notes[0][2]));
  t('banco: el DNI nunca va en claro al log', E.W.logs.length > 0 && !E.W.logs.some((l) => /45111222/.test(l)));
  E.W.movs.push(mvIn({ movementId: 'mv-2', fromCUIT: mkCuit('27', 33444555) }));
  r = await E.X._dniCbuLearnFromMovement('mv-2', 'u-none'); u = E.W.users.find((x) => x.id === 'u-none');
  t('banco: llega OTRO documento (familiar) ⇒ NO pisa; queda anotado aparte con contador y aviso', r.op === 'other' && u.dni === '45111222' && u.dniOther === '33444555' && u.dniOtherCount === 1 && u.dniOtherRef === 'mov:mv-2' && E.W.notes.length === 2 && /DISTINTO/.test(E.W.notes[1][2]));
  await E.X._dniCbuLearnFromMovement('mv-2', 'u-none'); u = E.W.users.find((x) => x.id === 'u-none');
  t('banco: el mismo "otro" de nuevo suma al contador pero no repite el aviso', u.dniOtherCount === 2 && E.W.notes.length === 2 && u.dni === '45111222');
  E = base({ movs: [mvIn({ fromCUIT: mkCuit('20', 95123456) })] });
  await E.X._dniCbuLearnFromMovement('mv-1', 'u-none');
  t('banco: DNI fuera del rango (95M) se guarda pero sigue viendo el normal, sin aviso', E.W.users.find((x) => x.id === 'u-none').dni === '95123456' && (await E.X._cbuForUser('u-none')).special === false && E.W.notes.length === 0);
  for (const [name, m] of [['empresa', { fromCUIT: e30 }], ['verificador malo', { fromCUIT: badDv }], ['sin CUIT', { fromCUIT: null }], ['el del destinatario', { fromCUIT: c20, toCUIT: c20 }], ['documento nuestro (config)', { fromCUIT: e30 }], ['no acreditado', { matchStatus: 'pending' }], ['otro usuario', { matchedUserId: 'u-in' }], ['saliente', { direction: 'Outbound' }]]) {
    E = base({ movs: [mvIn(m)] }); await E.X._dniCbuLearnFromMovement('mv-1', 'u-none');
    t('banco: ' + name + ' ⇒ no se guarda nada', !E.W.users.find((x) => x.id === 'u-none').dni && E.W.writes.length === 0);
  }
  E = base({ movs: [mvIn({ fromCUIT: mkCuit('20', 30999888) })], fp: [{ key: 'f1', cuit: fmtCuit(mkCuit('20', 30999888)), titular: 'FINPRO NUESTRA', fromCvu: CBU_HG }] });
  await E.X._dniCbuLearnFromMovement('mv-1', 'u-none');
  t('banco: el CUIT de una cuenta Finpro NUESTRA nunca es el DNI de un cliente', !E.W.users.find((x) => x.id === 'u-none').dni);
  E = base({ movs: [mvIn({ matchedUserId: 'u-staff' })] }); E.W.users.find((x) => x.id === 'u-staff').dni = undefined; await E.X._dniCbuLearnFromMovement('mv-1', 'u-staff');
  t('banco: a una cuenta del staff no se le guarda DNI', E.W.writes.length === 0);
  // manual no se pisa; comprobante sí se reemplaza por el banco
  E = base({ movs: [mvIn({ matchedUserId: 'u-man' })] }); E.W.users.push({ id: 'u-man', username: 'amano', role: 'user', dni: '41000000', dniSource: 'manual' });
  r = await E.X._dniCbuLearnFromMovement('mv-1', 'u-man');
  t('banco: un DNI cargado a mano NO lo cambia el banco', r.op === 'other' && E.W.users.find((x) => x.id === 'u-man').dni === '41000000' && E.W.users.find((x) => x.id === 'u-man').dniSource === 'manual');
  E = base({ movs: [mvIn({ matchedUserId: 'u-comp', fromCUIT: mkP(95000111) })] });
  r = await E.X._dniCbuLearnFromMovement('mv-1', 'u-comp'); u = E.W.users.find((x) => x.id === 'u-comp');
  t('banco: reemplaza al DNI que venía del comprobante, deja el anterior como rastro y avisa que vuelve al CBU de todos', r.op === 'replace' && u.dni === '95000111' && u.dniSource === 'bank' && u.dniPrev === '50000000' && u.dniPrevSource === 'comprobante' && E.W.notes.length === 1 && /vuelve a ver el CBU de todos/.test(E.W.notes[0][2]));
  E = base({ movs: [mvIn({ matchedUserId: 'u-comp', fromCUIT: mkCuit('20', 50000000) })] });
  r = await E.X._dniCbuLearnFromMovement('mv-1', 'u-comp'); u = E.W.users.find((x) => x.id === 'u-comp');
  t('banco: confirma el mismo DNI del comprobante ⇒ solo sube la fuente', r.op === 'upgrade' && u.dni === '50000000' && u.dniSource === 'bank' && !u.dniPrev);
  // carrera: dos instancias; la segunda no pisa
  E = base({ movs: [mvIn()] });
  E.W.beforeUserWrite = async (f, upd) => { if (!E.W.raced && upd.$set && upd.$set.dni) { E.W.raced = true; const x = E.W.users.find((z) => z.id === 'u-none'); x.dni = '47000000'; x.dniSource = 'bank'; } };
  r = await E.X._dniCbuLearnFromMovement('mv-1', 'u-none');
  t('banco: escritura CONDICIONAL — si otra instancia guardó antes, no se pisa', r.op === 'raced' && E.W.users.find((x) => x.id === 'u-none').dni === '47000000');
  t('mutación: guardar sin condición → se nota', await (async () => { const Z = base({ movs: [mvIn()], src: mut(block, "if (plan.op === 'set') cond.dni = null; // null = sin DNI (campo ausente o nulo)", "if (plan.op === 'set') cond.id = u.id;") }); Z.W.beforeUserWrite = async (f, upd) => { if (!Z.W.raced && upd.$set && upd.$set.dni) { Z.W.raced = true; const x = Z.W.users.find((z) => z.id === 'u-none'); x.dni = '47000000'; x.dniSource = 'bank'; } }; await Z.X._dniCbuLearnFromMovement('mv-1', 'u-none'); return Z.W.users.find((x) => x.id === 'u-none').dni !== '47000000'; })());
  // Finpro: consulta a Coelsa por el CVU de ORIGEN
  E = base({ movs: [mvIn({ provider: 'finpro', fromCUIT: c27, fromCBU: CBU_HG, raw: { transaction_data: { cuit: fmtCuit(c27) } }, processedEvents: ['finpro.webhook'] })], payer: { found: true, nombre: 'X', cuit: mkCuit('20', 45222333) } });
  r = await E.X._dniCbuLearnFromMovement('mv-1', 'u-none');
  t('banco (Finpro): con un documento sin dueño claro en el aviso se le pregunta a Coelsa por el CVU de ORIGEN y se usa ESA respuesta', r.op === 'set' && E.W.lookups.join() === CBU_HG && E.W.users.find((x) => x.id === 'u-none').dni === '45222333');
  E = base({ movs: [mvIn({ provider: 'finpro', fromCUIT: c27, fromCBU: CBU_HG, raw: { transaction_data: { cuit: fmtCuit(c27) } }, processedEvents: ['finpro.webhook'] })], payer: { found: false } });
  await E.X._dniCbuLearnFromMovement('mv-1', 'u-none');
  t('banco (Finpro): si Coelsa no contesta, no se usa el documento dudoso del aviso', !E.W.users.find((x) => x.id === 'u-none').dni);

  // ---- 7d) chequeo cruzado: el mismo DNI en muchas cuentas
  const shared = () => { const Z = base({ movs: [mvIn({ fromCUIT: mkCuit('20', 44000111) })] }); for (let i = 0; i < D.SHARED_MAX; i++) Z.W.users.push({ id: 'sh' + i, username: 'sh' + i, role: 'user', dni: '44000111', dniSource: 'bank' }); return Z; };
  E = shared(); r = await E.X._dniCbuLearnFromMovement('mv-1', 'u-none');
  t('cruzado: DNI ya en ' + D.SHARED_MAX + ' cuentas ⇒ NO se asigna a la siguiente; alerta para el admin general + aviso en el chat', r.op === 'shared' && !E.W.users.find((x) => x.id === 'u-none').dni && E.W.cfgs.dnicbualerts.items.length === 1 && E.W.cfgs.dnicbualerts.items[0].count === D.SHARED_MAX && !JSON.stringify(E.W.cfgs.dnicbualerts).includes('44000111') && E.W.notes.length === 1);
  await E.X._dniCbuLearnFromMovement('mv-1', 'u-none');
  t('cruzado: la misma alerta no se repite', E.W.cfgs.dnicbualerts.items.length === 1 && E.W.notes.length === 1);
  t('cruzado: no frena nada (el cliente sigue viendo el CBU de todos)', (await E.X._cbuForUser('u-none')).special === false);
  E = shared(); E.W.users.pop(); r = await E.X._dniCbuLearnFromMovement('mv-1', 'u-none');
  t('cruzado: con ' + (D.SHARED_MAX - 1) + ' cuentas todavía se asigna', r.op === 'set');
  t('mutación: sin el chequeo cruzado → se nota', await (async () => { const Z = shared(); Z.W.svc = Object.assign({}, D, { SHARED_MAX: 1e9 }); const Y = mkWorld(Z.W); return (await Y.X._dniCbuLearnFromMovement('mv-1', 'u-none')).op === 'set'; })());

  // ---- 7e) COMPROBANTE: destino y DNI
  const comp = (o) => Object.assign({ id: 'cp1', userId: 'u-none', username: 'sindni', destCbu: CBU_ALL, originHolder: 'JUAN PEREZ', destHolder: 'NUESTRA SALA SA' }, o);
  const activeCfg = async (Z) => Z.X._dniCbuActive();
  E = base(); let cf = await activeCfg(E);
  r = await E.X._dniCbuComprobante(cf, comp({ destCbu: CBU_SP }), null);
  t('comprobante: destino = CBU especial ⇒ marcado (queda fuera del matcheo)', r.special === '…' + CBU_SP.slice(-4));
  r = await E.X._dniCbuComprobante(cf, comp({ destCbu: 'cuenta.especial' }), null);
  t('comprobante: destino = alias especial ⇒ marcado', r.special === 'alias cuenta.especial');
  r = await E.X._dniCbuComprobante(cf, comp({}), null);
  t('comprobante: destino = CBU de todos ⇒ sigue el circuito de siempre', r.special === null);
  r = await E.X._dniCbuComprobante(cf, comp({ destCbu: null }), null);
  t('comprobante: sin destino ⇒ circuito de siempre', r.special === null);
  E = base({ hg: [{ key: 'a1', cbu: CBU_SP, titular: 'HG' }] }); cf = await activeCfg(E);
  t('comprobante: si el CBU "especial" además es una cuenta con API, manda el banco (no se saca del matcheo)', (await E.X._dniCbuComprobante(cf, comp({ destCbu: CBU_SP }), null)).special === null);
  E = base(); cf = await activeCfg(E);
  await E.X._dniCbuComprobanteNotes(cf, comp({ destCbu: CBU_SP }), '…' + CBU_SP.slice(-4));
  t('comprobante al especial de un cliente SIN el especial asignado ⇒ aviso con advertencia', E.W.notes.length === 1 && /CUENTA ESPECIAL/.test(E.W.notes[0][2]) && /NO tiene asignado/.test(E.W.notes[0][2]) && /NO tiene carga automática/.test(E.W.notes[0][2]));
  E = base(); cf = await activeCfg(E);
  await E.X._dniCbuComprobanteNotes(cf, comp({ userId: 'u-in', username: 'enrango', destCbu: CBU_SP }), '…' + CBU_SP.slice(-4));
  t('comprobante al especial de un cliente del especial ⇒ aviso simple (sin advertencia)', E.W.notes.length === 1 && !/NO tiene asignado/.test(E.W.notes[0][2]));
  E = base(); cf = await activeCfg(E);
  await E.X._dniCbuComprobanteNotes(cf, comp({ userId: 'u-in', username: 'enrango' }), null);
  t('cliente del especial que manda un comprobante al CBU de todos ⇒ se avisa (y sigue el circuito normal)', E.W.notes.length === 1 && /OTRO destino/.test(E.W.notes[0][2]));
  E = base(); cf = await activeCfg(E);
  await E.X._dniCbuComprobanteNotes(cf, comp({}), null); await E.X._dniCbuComprobanteNotes(cf, comp({ userId: 'u-in', destCbu: null }), null);
  t('cliente normal al CBU de todos, o comprobante sin destino ⇒ sin avisos nuevos', E.W.notes.length === 0);
  // DNI por comprobante
  E = base(); cf = await activeCfg(E);
  await E.X._dniCbuComprobante(cf, comp({}), { originDoc: fmtCuit(mkCuit('27', 45333444)), destDoc: fmtCuit(e30) });
  u = E.W.users.find((x) => x.id === 'u-none');
  t('comprobante: documento del ORDENANTE ⇒ DNI con fuente "comprobante" y rastro; cuenta para el rango (decisión del dueño)', u.dni === '45333444' && u.dniSource === 'comprobante' && u.dniRef === 'comp:cp1' && (await E.X._cbuForUser('u-none')).special === true);
  for (const [name, docs, extra] of [
    ['solo el del destinatario', { originDoc: null, destDoc: fmtCuit(c20) }],
    ['los dos iguales', { originDoc: fmtCuit(c20), destDoc: c20 }],
    ['campos cruzados (el "ordenante" trae el nuestro)', { originDoc: fmtCuit(e30), destDoc: fmtCuit(c20) }],
    ['el "ordenante" es nuestro titular', { originDoc: fmtCuit(c20), destDoc: null }, { originHolder: 'Nuestra Sala SA', destHolder: 'JUAN PEREZ' }],
    ['el "ordenante" es el titular de la cuenta especial', { originDoc: fmtCuit(c20), destDoc: null }, { originHolder: 'TITULAR ESPECIAL SA', destHolder: null }],
    ['CUIT de entidad', { originDoc: e33, destDoc: null }],
    ['sin documentos', { originDoc: null, destDoc: null }]
  ]) {
    E = base(); cf = await activeCfg(E);
    await E.X._dniCbuComprobante(cf, comp(extra || {}), docs);
    t('comprobante: ' + name + ' ⇒ no se guarda DNI', !E.W.users.find((x) => x.id === 'u-none').dni && E.W.writes.length === 0);
  }
  E = base(); cf = await activeCfg(E);
  await E.X._dniCbuComprobante(cf, comp({ userId: 'u-in', username: 'enrango' }), { originDoc: fmtCuit(c27), destDoc: null });
  u = E.W.users.find((x) => x.id === 'u-in');
  t('comprobante: NO pisa un DNI que vino del banco (queda como "otro")', u.dni === '45000000' && u.dniSource === 'bank' && u.dniOther === '33444555' && u.dniOtherSource === 'comprobante');

  // ---- 7f) RUTAS: roles (lista de PERMITIDOS) y validación
  const as = (role) => ({ role, username: 'p-' + role, userId: 'id-' + role });
  E = base();
  const matrix = {};
  for (const role of ['admin', 'depositor', 'withdrawer', 'cajero', 'comunidad', 'publisher_admin', 'user', 'rolnuevo']) {
    matrix[role] = [
      (await E.call('GET /api/admin/dni-cbu/config', { user: as(role) })).code,
      (await E.call('GET /api/admin/dni-cbu/user/:userId', { user: as(role), params: { userId: 'u-in' } })).code,
      (await E.call('POST /api/admin/dni-cbu/user/:userId/mode', { user: as(role), params: { userId: 'u-out' }, body: { mode: 'auto' } })).code,
      (await E.call('POST /api/admin/dni-cbu/user/:userId/dni', { user: as(role), params: { userId: 'u-out' }, body: { dni: '95123456' } })).code,
      (await E.call('POST /api/admin/dni-cbu/config', { user: as(role), body: {} })).code
    ].join();
  }
  t('roles: admin general todo; cargas ve y cambia el modo; retiros solo ve; comunidad / publicista / cliente / rol nuevo, nada', matrix.admin === '200,200,200,200,400' && matrix.depositor === '403,200,200,403,403' && matrix.withdrawer === '403,200,403,403,403' && matrix.comunidad === '403,403,403,403,403' && matrix.publisher_admin === '403,403,403,403,403' && matrix.user === '403,403,403,403,403' && matrix.rolnuevo === '403,403,403,403,403');
  // ---- PICAROJA: rol `cajero` (cargas + retiros), ruta /state, dueño del panel, auditoría y vínculo por comprobante
  t('roles (PICAROJA): `cajero` = lo mismo que cargas (ve el cartel y cambia el modo; no configura ni toca el DNI)', matrix.cajero === '403,200,200,403,403' && D.canView('cajero') && D.canSetMode('cajero') && !D.canAdmin('cajero') && !D.canSetMode('withdrawer') && !D.canView('comunidad'));
  { const st = {}; for (const role of ['admin', 'depositor', 'withdrawer', 'cajero', 'comunidad', 'publisher_admin', 'user', 'rolnuevo']) st[role] = (await E.call('GET /api/admin/dni-cbu/state', { user: as(role) })).code;
    const on = await E.call('GET /api/admin/dni-cbu/state', { user: as('cajero') }); const Zi = base(); Zi.W.cfgs.dniCbu = { enabled: true }; const inc = await Zi.call('GET /api/admin/dni-cbu/state', { user: as('admin') });
    t('ruta /state (PICAROJA): solo los roles que ven el cartel; dice únicamente prendido / apagado (ni rango ni CBU); 401 sin sesión', st.admin === 200 && st.depositor === 200 && st.withdrawer === 200 && st.cajero === 200 && st.comunidad === 403 && st.publisher_admin === 403 && st.user === 403 && st.rolnuevo === 403 && JSON.stringify(on.body) === '{"success":true,"on":true}' && inc.body.on === false && (await E.call('GET /api/admin/dni-cbu/state', {})).code === 401); }
  { const g1 = await E.call('GET /api/admin/dni-cbu/config', { user: as('admin') }); const g2 = await E.call('GET /api/admin/dni-cbu/config', { user: Object.assign(as('admin'), { owner: false }) });
    const lst = (name) => { const i = srv.indexOf('const ' + name + ' = ['); const j = srv.indexOf('\n];', i); return new Function('return ' + srv.slice(i + ('const ' + name + ' = ').length, j) + '\n]')(); }; // eslint-disable-line no-new-func
    const deny = lst('STAFF_DENY_MUTATIONS'), own = lst('OWNER_ONLY_MUTATIONS');
    const hit = (L, p) => L.some((re) => re.test(p));
    t('dueño del panel (PICAROJA): la tarjeta avisa `canEdit`; guardar la config es SOLO del dueño y config / recorrida / DNI están vedados al staff por la lista central', g1.body.canEdit === true && g2.body.canEdit === false && hit(own, '/api/admin/dni-cbu/config') && !hit(own, '/api/admin/dni-cbu/user/u1/mode') && hit(deny, '/api/admin/dni-cbu/config') && hit(deny, '/api/admin/dni-cbu/backfill') && hit(deny, '/api/admin/dni-cbu/user/u1/dni') && !hit(deny, '/api/admin/dni-cbu/user/u1/mode') && !hit(deny, '/api/admin/dni-cbu/state'));
    const rx = new Function('return ' + /\nconst _AUDIT_SECRET_RX = (\/[^\n]*?\/i);/.exec(srv)[1])(); // eslint-disable-line no-new-func
    t('auditoría del staff (PICAROJA): el DNI y los documentos propios del cuerpo del pedido se enmascaran (no quedan en claro en StaffAudit)', rx.test('dni') && rx.test('ownDocs') && !rx.test('desde') && !rx.test('mode') && !rx.test('dniAlgo')); }
  {
    // VÍNCULO: en PICAROJA no hay `chargeSource`; vale SOLO la carga automática contra el comprobante LEÍDO de ese cliente.
    const okC = (o) => Object.assign({ id: 'cx', userId: 'u-none', isComprobante: true, matchedMovementId: 'mv-1', bankMatchStatus: 'auto_charged', autoCharged: true, reviewResolution: 'auto', trustedFallback: false, advance: null }, o);
    const run = async (mo, comps, src) => { const Z = base({ movs: [mvIn(Object.assign({ chargeSource: null, matchedComprobanteId: 'cx' }, mo))], comps, src }); const x = await Z.X._dniCbuLearnFromMovement('mv-1', 'u-none'); return { op: x && x.op, Z }; };
    const good = await run({}, [okC()]);
    const bad = [
      await run({}, [okC({ trustedFallback: true })]), await run({}, [okC({ advance: { at: new Date(), amount: 1000 } })]), await run({}, [okC({ userId: 'u-in' })]),
      await run({}, [okC({ matchedMovementId: 'mv-OTRO' })]), await run({}, [okC({ reviewResolution: 'manual' })]), await run({}, [okC({ bankMatchStatus: 'manual_charged' })]),
      await run({}, [okC({ autoCharged: false })]), await run({}, [okC({ isComprobante: false })]), await run({}, []), await run({ matchedComprobanteId: null }, [okC()]),
      await run({ matchStatus: 'manual_charged' }, [okC()]), await run({ matchedComprobanteId: { $ne: null } }, [okC()])
    ];
    t('vínculo (PICAROJA): la carga automática contra el comprobante leído de ESE cliente enseña', good.op === 'set' && good.Z.W.users.find((x) => x.id === 'u-none').dni === '45111222');
    t('vínculo (PICAROJA): NO enseñan cliente de confianza sin leer, carga adelantada, comprobante de otro usuario / de otra transferencia, lo confirmado o cargado a mano, sin comprobante [casos ' + bad.map((b, i) => (b.op === 'none' ? '' : i)).filter((x) => x !== '').join() + ']', bad.every((b) => b.op === 'none' && b.Z.W.users.find((x) => x.id === 'u-none').dni === undefined && b.Z.W.writes.length === 0));
    { const Z = base(); const x = await Z.X._dniCbuLearnFromMovement('mv-1', 'u-none', { movement: mvIn({ chargeSource: 'auto' }), comp: null });
      t('vínculo (PICAROJA): un `chargeSource` que viniera escrito en el movimiento NO se cree (lo pone solo la verificación)', x.op === 'none' && Z.W.writes.length === 0); }
    const m1 = "    && c.trustedFallback !== true && c.advance == null);", m2 = "    && c.matchedMovementId === m.movementId\n", m3 = "    && c.userId && String(c.userId) === String(m.matchedUserId || '')\n", m4 = " && c.reviewResolution === 'auto'\n";
    t('mutación (PICAROJA): sin excluir confianza / adelantada → se nota', (await run({}, [okC({ trustedFallback: true })], mut(block, m1, ');'))).op === 'set' && (await run({}, [okC({ advance: { at: 1 } })], mut(block, m1, ');'))).op === 'set');
    t('mutación (PICAROJA): sin el vínculo de vuelta comprobante → transferencia → se nota', (await run({}, [okC({ matchedMovementId: 'mv-OTRO' })], mut(block, m2, ''))).op === 'set');
    t('mutación (PICAROJA): sin exigir que el comprobante sea del mismo usuario → se nota', (await run({}, [okC({ userId: 'u-in' })], mut(block, m3, ''))).op === 'set');
    t('mutación (PICAROJA): aceptar lo confirmado a mano → se nota', (await run({}, [okC({ reviewResolution: 'manual' })], mut(block, m4, '\n'))).op === 'set');
    t('mutación (PICAROJA): creerle al `chargeSource` de la base → se nota', await (async () => { const Z = base({ src: mut(block, "{ chargeSource: _dniCbuAutoLinked(m0, comp) ? 'auto' : null }", '{}') }); const x = await Z.X._dniCbuLearnFromMovement('mv-1', 'u-none', { movement: mvIn({ chargeSource: 'auto' }), comp: null }); return x.op === 'set'; })());
    // la recorrida trae los comprobantes por tanda y aplica la misma regla
    const Zb = base({ movs: [mvIn({ movementId: 'k1', chargeSource: null, matchedComprobanteId: 'ck1' }), mvIn({ movementId: 'k2', chargeSource: null, matchedComprobanteId: 'ck2', matchedUserId: 'u-out', fromCUIT: fmtCuit(mkCuit('27', 45999888)) })], comps: [okC({ id: 'ck1', matchedMovementId: 'k1' }), okC({ id: 'ck2', matchedMovementId: 'k2', userId: 'u-out', trustedFallback: true })] });
    const rb = await Zb.call('POST /api/admin/dni-cbu/backfill', { user: as('admin'), body: {} });
    t('recorrida (PICAROJA): toma el DNI solo de las vinculadas por comprobante leído (la de confianza queda sin dato)', rb.code === 200 && rb.body.summary.seen === 2 && rb.body.summary.set === 1 && Zb.W.users.find((x) => x.id === 'u-none').dni === '45111222' && Zb.W.users.find((x) => x.id === 'u-out').dni === '95123456');
  }
  // ---- #1173c (auditoría de la réplica): H1 '#' en la URL, dueño ADENTRO de la ruta, llave sin memoria al escribir, H2, H3
  {
    const amSrc = between(srv, 'function _authzPath(req) {', '\n}\n') + '\n}\n' + between(srv, 'const adminMiddleware = (req, res, next) => {', '\n};') + '\n};';
    // el path que Express usa para RUTEAR (parseurl): camino rápido si empieza con "/" y no trae "#" ni blancos; si no, url.parse (legado)
    const exPath = (u) => (u[0] === '/' && !/[#\t\n\f\r \uFEFF]/.test(u)) ? u.split('?')[0] : (require('url').parse(u).pathname || '');
    const lst = (name) => { const i = srv.indexOf('const ' + name + ' = ['); const j = srv.indexOf('\n];', i); return new Function('return ' + srv.slice(i + ('const ' + name + ' = ').length, j) + '\n]')(); }; // eslint-disable-line no-new-func
    const mkAm = (src) => new Function('OWNER_ONLY_MUTATIONS', 'STAFF_DENY_MUTATIONS', '_isPanelOwner', 'logger', src + '\nreturn adminMiddleware;')(lst('OWNER_ONLY_MUTATIONS'), lst('STAFF_DENY_MUTATIONS'), (req) => req.user.owner === true, { warn() {} }); // eslint-disable-line no-new-func
    const pass = (am, url, user, method) => { let code = 'next'; am({ method: method || 'POST', originalUrl: url, baseUrl: '', path: exPath(url), user }, { status(c) { code = c; return this; }, json() { return this; } }, () => {}); return code; };
    const A1 = "_authzPath(req); // #1173c/#1173d: el path que RUTEA Express, no el texto de la URL", A2 = "_authzPath(req); // #1173c/#1173d: idem";
    const txt = (sep) => "String(req.originalUrl || req.url || '').split(" + sep + ")[0].replace(/\\/+$/, '');";
    const am = mkAm(amSrc), amOld = mkAm(mut(mut(amSrc, A1, txt("'?'")), A2, txt("'?'"))), amTxt = mkAm(mut(mut(amSrc, A1, txt('/[?#]/')), A2, txt('/[?#]/')));
    const notOwner = { role: 'admin', username: 'otro', owner: false }, owner = { role: 'admin', username: 'jefe', owner: true }, dep = { role: 'depositor', username: 'caja' };
    const tails = ['', '#x', '#', '?a#b', '?a=1', '/', '/#x', '//?x#y'];
    for (const base0 of ['/api/admin/dni-cbu/config', '/api/admin/cbu']) {
      t('H1 ' + base0 + ': un admin que NO es el dueño rebota con cualquier cola (#x, #, ?a#b, barra); el dueño pasa', tails.every((x) => pass(am, base0 + x, notOwner) === 403) && tails.every((x) => pass(am, base0 + x, owner) === 'next'));
      t('H1 ' + base0 + ': con %23 (no es un "#": Express no atiende esa ruta) el middleware contesta lo MISMO que antes', pass(am, base0 + '%23', notOwner) === pass(amOld, base0 + '%23', notOwner) && pass(am, base0 + '%23x', dep) === pass(amOld, base0 + '%23x', dep));
      t('mutación (H1) ' + base0 + ': recortar solo en "?" → el "#x" pasa (se nota)', pass(amOld, base0 + '#x', notOwner) === 'next' && pass(amOld, base0 + '#', notOwner) === 'next' && pass(amOld, base0 + '?a#b', notOwner) === 403);
    }
    { // #1173d: el candado mira el path que RUTEA Express, no el texto de la URL (URL absoluta · barra invertida + "#")
      const odd = ['http://h/api/admin/cbu', 'http://h/api/admin/cbu#x', '/api/admin\\cbu#x', 'http://h/api/admin/dni-cbu/config', '/api/admin\\dni-cbu\\config#'];
      t('H1d: URL absoluta y barra invertida + "#" ⇒ el admin que NO es el dueño rebota igual; el dueño pasa', odd.every((u) => pass(am, u, notOwner) === 403) && odd.every((u) => pass(am, u, owner) === 'next'));
      t('H1d staff: las mismas formas rebotan para cargas en una ruta vedada', ['http://h/api/users/u1', '/api\\users/u1#x', 'http://h/api/admin/dni-cbu/backfill'].every((u) => pass(am, u, dep) === 403));
      t('mutación (H1d): comparar el TEXTO de la URL (aunque corte en "?" y "#") → esas formas pasan (se nota)', odd.every((u) => pass(amTxt, u, notOwner) === 'next') && pass(amTxt, 'http://h/api/users/u1', dep) === 'next');
      { // router montado (`app.use('/api/admin/inicio', …)`): con la URL en barras invertidas + "#" Express deja baseUrl '/api/admin/inicio' y path '//notif-center'
        const ap = new Function(between(srv, 'function _authzPath(req) {', '\n}\n') + '\n}\nreturn _authzPath;')(); // eslint-disable-line no-new-func
        const apOld = new Function(mut(between(srv, 'function _authzPath(req) {', '\n}\n'), ".replace(/\\/{2,}/g, '/')", '') + '\n}\nreturn _authzPath;')(); // eslint-disable-line no-new-func
        t('H1d montado: baseUrl + path con barras repetidas ⇒ el mismo path que la forma normal', ap({ baseUrl: '/api/admin/inicio', path: '//notif-center' }) === '/api/admin/inicio/notif-center' && ap({ baseUrl: '/api/admin/inicio', path: '/notif-center/' }) === '/api/admin/inicio/notif-center' && ap({ baseUrl: '', path: '/api/admin//cbu' }) === '/api/admin/cbu');
        t('mutación (H1d montado): sin juntar las barras repetidas → queda `//` (se nota)', apOld({ baseUrl: '/api/admin/inicio', path: '//notif-center' }) === '/api/admin/inicio//notif-center');
      }
      t('H1d: `_authzPath` no lee `originalUrl`', !/originalUrl/.test(between(srv, 'function _authzPath(req) {', '\n}\n')) && !/originalUrl/.test(between(srv, 'const adminMiddleware = (req, res, next) => {', '\n};')));
    }
    t('H1 staff: config / recorrida / DNI a mano con "#x" rebotan para cargas (lista central); el modo no', ['/api/admin/dni-cbu/config#x', '/api/admin/dni-cbu/backfill#', '/api/admin/dni-cbu/user/u1/dni#x', '/api/users/u1#x'].every((u) => pass(am, u, dep) === 403) && pass(am, '/api/admin/dni-cbu/user/u1/mode#x', dep) === 'next' && pass(amOld, '/api/admin/dni-cbu/user/u1/dni#x', dep) === 'next');
    t('H1: los GET no cambian (el recorte solo corre al escribir)', pass(am, '/api/admin/dni-cbu/config#x', notOwner, 'GET') === 'next');
    // dueño ADENTRO de la ruta (el arnés tiene un adminMiddleware falso que deja pasar: es justo el caso "se esquivó el middleware")
    const body = { enabled: true, desde: '40000000', hasta: '60000000', banco: 'B', titular: 'T', cbu: CBU_SP };
    let Z = base(); let x = await Z.call('POST /api/admin/dni-cbu/config', { user: Object.assign(as('admin'), { owner: false }), body });
    t('H1b: POST config con un admin que no es el dueño ⇒ 403 DENTRO de la ruta y no guarda', x.code === 403 && Z.W.writes.length === 0);
    Z = base({ src: mut(block, "if (!req.user || req.user.role !== 'admin' || !_isPanelOwner(req)) return res.status(403).json({ error: 'Esto lo cambia sólo el dueño del panel.' });", '') }); x = await Z.call('POST /api/admin/dni-cbu/config', { user: Object.assign(as('admin'), { owner: false }), body });
    t('mutación (H1b): sin el chequeo propio → guarda (se nota)', x.code === 200 && Z.W.writes.some((w) => w[0] === 'setConfig'));
    t('H1b: el rol también se mira adentro de modo / DNI / recorrida', /\/mode', \.\.\._dniCbuModeMw, async \(req, res\) => \{\n  try \{\n    if \(!req\.user \|\| !dniCbu\.canSetMode\(req\.user\.role\)\)/.test(block) && /\/dni', \.\.\._dniCbuAdminMw, async \(req, res\) => \{\n  try \{\n    if \(!req\.user \|\| !dniCbu\.canAdmin\(req\.user\.role\)\)/.test(block) && /\/backfill', \.\.\._dniCbuAdminMw, async \(req, res\) => \{\n  if \(!req\.user \|\| !dniCbu\.canAdmin\(req\.user\.role\)\)/.test(block));
    // llave SIN memoria en lo que escribe
    Z = base(); await Z.X._cbuForUser('u-in'); Z.W.flag = false; // otra instancia la apagó: la memoria de ESTA sigue diciendo "prendida"
    const seen = await Z.call('GET /api/admin/dni-cbu/user/:userId', { user: as('depositor'), params: { userId: 'u-in' } });
    const w0 = Z.W.writes.length;
    const wm = await Z.call('POST /api/admin/dni-cbu/user/:userId/mode', { user: as('depositor'), params: { userId: 'u-none' }, body: { mode: 'special' } });
    t('llave sin memoria: recién apagada, la ficha (lectura) todavía contesta por la memoria pero cambiar el MODO ⇒ 404 y no escribe', seen.code === 200 && wm.code === 404 && wm.body.code === 'FEATURE_OFF' && Z.W.writes.length === w0 && Z.W.users.find((u) => u.id === 'u-none').cbuMode === undefined);
    t('llave sin memoria: … y esa lectura fresca apaga la memoria de la instancia (la ficha ya da 404)', (await Z.call('GET /api/admin/dni-cbu/user/:userId', { user: as('depositor'), params: { userId: 'u-in' } })).code === 404 && (await Z.X._cbuForUser('u-in')).special === false);
    for (const [k, bd] of [['POST /api/admin/dni-cbu/user/:userId/dni', { dni: '45000999' }], ['POST /api/admin/dni-cbu/backfill', {}]]) {
      Z = base({ movs: [mvIn()] }); await Z.X._dniCbuKeyOn(); Z.W.flag = false; /* #1177: se carga la llave en memoria sin _cbuForUser (que ahora anota la cuenta mostrada) */ const y = await Z.call(k, { user: as('admin'), params: { userId: 'u-none' }, body: bd });
      t('llave sin memoria: recién apagada, ' + k + ' ⇒ 404 y no escribe', y.code === 404 && Z.W.writes.length === 0 && Z.W.users.find((u) => u.id === 'u-none').dni === undefined);
    }
    Z = base(); await Z.X._dniCbuKeyOn(); Z.W.keyDown = true; x = await Z.call('POST /api/admin/dni-cbu/user/:userId/mode', { user: as('depositor'), params: { userId: 'u-none' }, body: { mode: 'special' } });
    t('llave sin memoria: si la base no deja leer la llave, lo que escribe NO sigue (503) aunque la memoria diga "prendida"', x.code === 503 && Z.W.writes.length === 0);
    for (const [mw, k, bd, who] of [['_dniCbuModeMw', 'POST /api/admin/dni-cbu/user/:userId/mode', { mode: 'special' }, 'depositor'], ['_dniCbuAdminMw', 'POST /api/admin/dni-cbu/user/:userId/dni', { dni: '45000999' }, 'admin']]) {
      const can = mw === '_dniCbuModeMw' ? 'canSetMode' : 'canAdmin';
      Z = base({ src: mut(block, 'const ' + mw + ' = [authMiddleware, adminMiddleware, _dniCbuGateFresh, _dniCbuRole(dniCbu.' + can + ')];', 'const ' + mw + ' = [authMiddleware, adminMiddleware, _dniCbuGate, _dniCbuRole(dniCbu.' + can + ')];') }); await Z.X._cbuForUser('u-in'); Z.W.flag = false;
      const y = await Z.call(k, { user: as(who), params: { userId: 'u-none' }, body: bd });
      t('mutación (llave sin memoria): ' + mw + ' con la llave en memoria → escribe con la función apagada (se nota)', y.code === 200 && Z.W.writes.length > 0);
    }
    // H2: cuenta del cierre de un comprobante special_cbu
    const acct = (cbu) => (String(cbu).replace(/\D/g, '') === CBU_SP ? 'acc-especial' : 'main');
    Z = base({ bankAcct: acct });
    const ra = [await Z.X._dniCbuReviewAccount({ bankMatchStatus: 'special_cbu', destCbu: CBU_SP }), await Z.X._dniCbuReviewAccount({ bankMatchStatus: 'special_cbu', destCbu: 'cuenta.especial' }), await Z.X._dniCbuReviewAccount({ bankMatchStatus: 'special_cbu', destCbu: '...' + CBU_SP.slice(-8) }), await Z.X._dniCbuReviewAccount({ bankMatchStatus: 'special_cbu', destCbu: null })];
    t('H2: confirmar un comprobante special_cbu ⇒ la cuenta ESPECIAL aunque mostrara el alias, el CBU recortado o nada (se usa el CBU de la config, no el del comprobante)', ra.join() === 'acc-especial,acc-especial,acc-especial,acc-especial' && Z.W.acctAsked.every((c) => c === CBU_SP));
    t('H2: un comprobante que NO es special_cbu, o sin comprobante ⇒ null (sigue lo de siempre)', (await Z.X._dniCbuReviewAccount({ bankMatchStatus: 'none', destCbu: CBU_SP })) === null && (await Z.X._dniCbuReviewAccount({ bankMatchStatus: 'needs_review' })) === null && (await Z.X._dniCbuReviewAccount(null)) === null);
    Z = base({ bankAcct: acct }); Z.W.cfgs.dniCbu = { enabled: false }; const noCbu = await Z.X._dniCbuReviewAccount({ bankMatchStatus: 'special_cbu', destCbu: CBU_SP });
    Z = base({ bankAcct: acct, keyDown: true }); const dbDown = await Z.X._dniCbuReviewAccount({ bankMatchStatus: 'special_cbu', destCbu: CBU_SP });
    Z = base({ bankAcct: acct, flag: false }); const offKept = await Z.X._dniCbuReviewAccount({ bankMatchStatus: 'special_cbu', destCbu: 'cuenta.especial' });
    t('H2: si la config ya no tiene CBU o no se pudo leer ⇒ null (lo de hoy); apagada pero con el CBU guardado ⇒ sigue siendo la especial', noCbu === null && dbDown === null && offKept === 'acc-especial');
    { // #1173d: orden de la cuenta al confirmar = lo que elige el agente > la cuenta que el comprobante MUESTRA (CBU completo de una cuenta del cierre) > la especial de hoy > principal
      const cf = between(srv, "app.post('/api/admin/deposit-reviews/:id/confirm'", "app.post('/api/admin/deposit-reviews/:id/reject'");
      t('H2 enganche: el confirm de Cargas pendientes respeta ese orden (y lo que elige el agente manda)', cf.includes("const _drvDestAcct = await _bankAccountForCbu(c.destCbu);") && cf.includes("bankAccount: (req.body && req.body.bankAccount) || (_drvDestAcct && _drvDestAcct !== 'main' ? _drvDestAcct : null) || (await _dniCbuReviewAccount(c)) || _drvDestAcct });"));
      const pick = (body, dest, special) => body || (dest && dest !== 'main' ? dest : null) || special || dest;
      t('H2 orden: CBU completo de una cuenta del cierre gana aunque el especial haya cambiado; alias / recortado ⇒ la especial; sin especial ⇒ principal', pick(null, 'vieja', 'nueva') === 'vieja' && pick(null, 'main', 'nueva') === 'nueva' && pick(null, 'main', null) === 'main' && pick('elegida', 'vieja', 'nueva') === 'elegida');
    }
    t('mutación (H2): mirar el CBU del comprobante → con alias cae en "main" (se nota)', await (async () => { const Y = base({ bankAcct: acct, src: mut(block, 'return await _bankAccountForCbu(cfg.cbu);', 'return await _bankAccountForCbu(c.destCbu);') }); return (await Y.X._dniCbuReviewAccount({ bankMatchStatus: 'special_cbu', destCbu: 'cuenta.especial' })) === 'main'; })());
    Z = base({ bankAcct: acct }); const pOk = await Z.call('GET /api/admin/dni-cbu/config', { user: as('admin') }); Z = base({ noAcct: true }); const pNo = await Z.call('GET /api/admin/dni-cbu/config', { user: as('admin') });
    t('H2 tarjeta: avisa si la cuenta especial NO está en "Cuentas del cierre" (y no avisa si está)', !pOk.body.warnings.some((w) => /Cuentas del cierre/.test(w)) && pNo.body.warnings.filter((w) => /NO está cargada como cuenta secundaria/.test(w)).length === 1);
    const noteSp = []; Z = base(); await Z.X._dniCbuComprobanteNotes(D.normalizeConfig(cfgSaved()), { id: 'c1', userId: 'u-in', username: 'enrango', destCbu: CBU_SP }, '…' + CBU_SP.slice(-4));
    t('H2 notas: UN solo camino para el cajero (confirmar en Cargas pendientes); ya no dice "cargá a mano eligiéndola"', Z.W.notes.length === 1 && /confirmalos ahí/.test(Z.W.notes[0][2]) && /"Cargas pendientes"/.test(Z.W.notes[0][2]) && !/cargá a mano|¿En qué cuenta entró la plata\?/.test(Z.W.notes[0][2]) && !/cargá a mano eligiéndola/.test(block) && !/cargá a mano eligiéndola/.test(read('public/adminprivado2026/admin.js')));
    // H3: el diagnóstico del soporte no promete "se acredita sola" para un comprobante special_cbu
    const dgSrc = between(srv, 'async function _supportReceiptDiagnose(', '\n// #1149: soporte adelantado');
    const mkDg = (src, comp) => { const st = { matched: 0 }; const ch = (v) => ({ sort() { return this; }, limit() { return this; }, lean: async () => v });
      const fn = new Function('Comprobante', 'hgcashMatchFromComprobante', 'logger', src + '\nreturn _supportReceiptDiagnose;')({ find: () => ch([comp]), findOne: () => ch(comp) }, async () => { st.matched++; }, { warn() {} }); return { fn, st }; }; // eslint-disable-line no-new-func
    const pend = (o) => Object.assign({ id: 'c9', userId: 'u1', isComprobante: true, status: 'unique', autoCharged: false, reviewStatus: 'pending', amount: 3000, createdAt: new Date() }, o);
    let G = mkDg(dgSrc, pend({ bankMatchStatus: 'special_cbu' })); const d1 = await G.fn('u1', true), d1b = await G.fn('u1', false);
    t('H3: special_cbu ⇒ kind "review" (revisión manual), sin buscar en el banco y sin decir que se acredita sola', d1.kind === 'review' && d1b.kind === 'review' && d1.amount === 3000 && G.st.matched === 0 && /revisión manual/.test(d1.info) && !/todavía NO figura|se acredita sola\b/.test(d1.info) && /no se carga sola/.test(d1.info));
    G = mkDg(dgSrc, pend({ bankMatchStatus: 'none' })); const d2 = await G.fn('u1', true);
    t('H3: un comprobante común pendiente sigue como siempre (busca en el banco ⇒ "no_transfer")', d2.kind === 'no_transfer' && G.st.matched === 1);
    G = mkDg(mut(dgSrc, "if (p.bankMatchStatus === 'special_cbu') return { kind: 'review'", "if (false) return { kind: 'review'"), pend({ bankMatchStatus: 'special_cbu' }));
    t('mutación (H3): sin el caso special_cbu → "no_transfer" (se nota)', (await G.fn('u1', false)).kind === 'no_transfer');
    // distintivo de la lista: se decora POR ROL
    for (const rol of ['comunidad', 'publisher_admin', 'user', 'rolnuevo']) { const Y = base(); const l = Y.W.users.map((u) => ({ id: u.id, role: u.role })); await Y.X._dniCbuDecorateUsers({ user: as(rol) }, l); t('lista (' + rol + '): sin distintivo y sin leer usuarios', !JSON.stringify(l).includes('cbuSpecial') && Y.W.reads.user === 0); }
    t('mutación (lista): decorar para todos en vez de por rol → se nota', await (async () => { const Y = base({ src: mut(block, '|| !req || !req.user || !dniCbu.canView(req.user.role)) return;', '|| !req || !req.user) return;') }); const l = Y.W.users.map((u) => ({ id: u.id, role: u.role })); await Y.X._dniCbuDecorateUsers({ user: as('comunidad') }, l); return JSON.stringify(l).includes('cbuSpecial'); })());
  }
  t('mutación: roles por "quién no puede" (dejar pasar a todos los del panel) → se nota', await (async () => { const Z = base({ src: mut(block, 'if (!req.user || !can(req.user.role)) return res.status(403).json({ error: \'Sin permiso.\' });', '') }); return (await Z.call('GET /api/admin/dni-cbu/user/:userId', { user: as('comunidad'), params: { userId: 'u-in' } })).code === 200; })());
  r = await E.call('GET /api/admin/dni-cbu/user/:userId', { user: as('depositor'), params: { userId: 'u-in' } });
  t('ficha: el cajero ve el cartel, el motivo y el DNI; puede cambiar el modo pero no el DNI', r.body.card.special === true && r.body.card.why === 'dni' && r.body.card.dni === '45000000' && r.body.card.can.mode === true && r.body.card.can.admin === false && r.headers['Cache-Control'] === 'no-store');
  t('ficha: una cuenta del staff o inexistente ⇒ 404', (await E.call('GET /api/admin/dni-cbu/user/:userId', { user: as('admin'), params: { userId: 'u-staff' } })).code === 404 && (await E.call('GET /api/admin/dni-cbu/user/:userId', { user: as('admin'), params: { userId: 'nadie' } })).code === 404);
  // modo manual en los dos sentidos
  r = await E.call('POST /api/admin/dni-cbu/user/:userId/mode', { user: as('depositor'), params: { userId: 'u-out' }, body: { mode: 'special' } });
  u = E.W.users.find((x) => x.id === 'u-out');
  t('modo: forzar ESPECIAL a uno fuera de rango ⇒ ve el especial; queda quién y cuándo + nota en el chat', r.code === 200 && r.body.card.special === true && r.body.card.why === 'manual' && u.cbuMode === 'special' && u.cbuModeBy === 'depositor:p-depositor' && u.cbuModeAt instanceof Date && (await E.X._cbuForUser('u-out')).special === true && E.W.notes.some((n) => n[0] === 'u-out' && /p-depositor cambió el CBU/.test(n[2])));
  r = await E.call('POST /api/admin/dni-cbu/user/:userId/mode', { user: as('admin'), params: { userId: 'u-in' }, body: { mode: 'normal' } });
  t('modo: forzar NORMAL a uno en rango ⇒ ve el de todos', r.code === 200 && r.body.card.special === false && (await E.X._cbuForUser('u-in')).special === false);
  r = await E.call('POST /api/admin/dni-cbu/user/:userId/mode', { user: as('admin'), params: { userId: 'u-in' }, body: { mode: 'auto' } });
  t('modo: volver a AUTOMÁTICO ⇒ decide el DNI otra vez', r.code === 200 && (await E.X._cbuForUser('u-in')).special === true);
  const nNotes = E.W.notes.length; await E.call('POST /api/admin/dni-cbu/user/:userId/mode', { user: as('admin'), params: { userId: 'u-in' }, body: { mode: 'auto' } });
  t('modo: repetir el mismo modo no escribe ni avisa de nuevo', E.W.notes.length === nNotes);
  for (const m of ['Special', '', null, undefined, { $ne: 'x' }, ['special'], 1, true]) {
    r = await E.call('POST /api/admin/dni-cbu/user/:userId/mode', { user: as('admin'), params: { userId: 'u-none' }, body: { mode: m } });
    t('modo inválido ' + JSON.stringify(m) + ' ⇒ 400', r.code === 400);
  }
  t('modo: sobre una cuenta del staff ⇒ 404 (nada escrito)', (await E.call('POST /api/admin/dni-cbu/user/:userId/mode', { user: as('admin'), params: { userId: 'u-staff' }, body: { mode: 'normal' } })).code === 404 && E.W.users.find((x) => x.id === 'u-staff').cbuMode === 'special');
  // DNI a mano
  E = base();
  r = await E.call('POST /api/admin/dni-cbu/user/:userId/dni', { user: as('admin'), params: { userId: 'u-in' }, body: { dni: fmtCuit(mkCuit('20', 95000222)) } });
  u = E.W.users.find((x) => x.id === 'u-in');
  t('DNI a mano: se guarda el DNI (aunque peguen el CUIT), fuente manual, rastro del anterior y nota enmascarada', r.code === 200 && u.dni === '95000222' && u.dniSource === 'manual' && u.dniRef === 'admin:p-admin' && u.dniPrev === '45000000' && u.dniPrevSource === 'bank' && E.W.notes.length === 1 && !E.W.notes[0][2].includes('95000222') && !E.W.logs.some((l) => /95000222|45000000/.test(l)));
  for (const d of ['123', '30-71234567-1', fmtCuit(e30), badDv, '', null, { $gt: '' }, 12345678, ['12345678']]) {
    r = await E.call('POST /api/admin/dni-cbu/user/:userId/dni', { user: as('admin'), params: { userId: 'u-none' }, body: { dni: d } });
    t('DNI a mano inválido ' + JSON.stringify(d) + ' ⇒ 400', r.code === 400 && !E.W.users.find((x) => x.id === 'u-none').dni);
  }
  r = await E.call('POST /api/admin/dni-cbu/user/:userId/dni', { user: as('admin'), params: { userId: 'u-in' }, body: { clear: true } });
  u = E.W.users.find((x) => x.id === 'u-in');
  t('DNI a mano: borrar deja al cliente sin DNI (y con el anterior como rastro)', r.code === 200 && u.dni === undefined && u.dniSource === undefined && u.dniPrev === '95000222' && r.body.card.dni === null);
  E = shared(); r = await E.call('POST /api/admin/dni-cbu/user/:userId/dni', { user: as('admin'), params: { userId: 'u-none' }, body: { dni: '44000111' } });
  const r2 = await E.call('POST /api/admin/dni-cbu/user/:userId/dni', { user: as('admin'), params: { userId: 'u-none' }, body: { dni: '44000111', confirmShared: true } });
  t('DNI a mano repetido en muchas cuentas: pide confirmación; confirmado, se guarda', r.code === 409 && r.body.needsConfirm === 'shared' && r2.code === 200 && E.W.users.find((x) => x.id === 'u-none').dni === '44000111');
  // config desde el panel
  E = base({ hg: [{ key: 'a1', cbu: CBU_HG, alias: 'hg.alias.uno' }], fp: [] });
  const body = { enabled: true, desde: '30000000', hasta: '50000000', cbu: CBU_SP, alias: 'nuevo.alias', titular: 'Otro Titular', banco: 'Banco Z', ownDocs: [] };
  r = await E.call('POST /api/admin/dni-cbu/config', { user: as('admin'), body });
  t('config: guardar escribe SOLO Config[dniCbu] (nunca Config[cbu]) con quién y cuándo', r.code === 200 && E.W.writes.filter((w) => w[0] === 'setConfig').map((w) => w[1]).join() === 'dniCbu' && E.W.cfgs.dniCbu.desde === 30000000 && E.W.cfgs.dniCbu.updatedBy === 'p-admin' && JSON.stringify(E.W.cfgs.cbu) === JSON.stringify(NORMAL) && r.body.config.active === true);
  t('config: el CBU especial no puede ser el de todos ni el de una cuenta hgcash / su alias', (await E.call('POST /api/admin/dni-cbu/config', { user: as('admin'), body: Object.assign({}, body, { cbu: CBU_ALL }) })).code === 400 && (await E.call('POST /api/admin/dni-cbu/config', { user: as('admin'), body: Object.assign({}, body, { cbu: CBU_HG }) })).code === 400 && (await E.call('POST /api/admin/dni-cbu/config', { user: as('admin'), body: Object.assign({}, body, { alias: 'hg.alias.uno' }) })).code === 400 && (await E.call('POST /api/admin/dni-cbu/config', { user: as('admin'), body: Object.assign({}, body, { alias: 'Todos.Alias' }) })).code === 400);
  E.W.saveFails = true; r = await E.call('POST /api/admin/dni-cbu/config', { user: as('admin'), body });
  t('config: si la base no guarda ⇒ 500 (no dice "guardado")', r.code === 500);
  E = base(); r = await E.call('GET /api/admin/dni-cbu/config', { user: as('admin') });
  t('config: la tarjeta trae estado, cobertura por banco, contadores y alertas', r.code === 200 && r.body.config.active === true && Array.isArray(r.body.coverage) && r.body.counts.forcedSpecial === 2 && r.body.counts.withDni === 5 && Array.isArray(r.body.alerts));
  // lista de usuarios
  E = base(); const lst = E.W.users.map((x) => ({ id: x.id, username: x.username, role: x.role }));
  await E.X._dniCbuDecorateUsers({ user: as('depositor') }, lst);
  t('lista: distintivo solo a quien ve el especial, sin mandar el DNI', lst.find((x) => x.id === 'u-in').cbuSpecial === 'dni' && lst.find((x) => x.id === 'u-forced').cbuSpecial === 'manual' && !('cbuSpecial' in lst.find((x) => x.id === 'u-out')) && !('cbuSpecial' in lst.find((x) => x.id === 'u-staff')) && !JSON.stringify(lst).includes('45000000'));
  const lst2 = E.W.users.map((x) => ({ id: x.id, role: x.role })); await E.X._dniCbuDecorateUsers({ user: as('comunidad') }, lst2); await E.X._dniCbuDecorateUsers({ user: as('publisher_admin') }, lst2);
  t('lista: comunidad y publicistas no reciben el distintivo', !JSON.stringify(lst2).includes('cbuSpecial'));
  // recorrida
  E = base({ movs: [
    mvIn({ movementId: 'b1', matchedUserId: 'u-none', createdAt: new Date('2026-11-01T10:00:00Z') }),
    mvIn({ movementId: 'b2', matchedUserId: 'u-none', fromCUIT: c27, createdAt: new Date('2026-11-02T10:00:00Z') }),
    mvIn({ movementId: 'b3', matchedUserId: 'u-out', fromCUIT: null, createdAt: new Date('2026-11-03T10:00:00Z') }),
    mvIn({ movementId: 'b4', matchedUserId: 'u-forced', provider: 'finpro', fromCUIT: c20, fromCBU: CBU_HG, raw: { transaction_data: { cuit: c20 } }, processedEvents: ['finpro.webhook'], createdAt: new Date('2026-11-04T10:00:00Z') }),
    mvIn({ movementId: 'b5', matchedUserId: 'u-none', matchStatus: 'pending', createdAt: new Date('2026-11-05T10:00:00Z') })
  ] });
  r = await E.call('POST /api/admin/dni-cbu/backfill', { user: as('admin'), body: {} });
  u = E.W.users.find((x) => x.id === 'u-none');
  t('recorrida: de la más vieja a la más nueva (queda el PRIMER DNI), sin notas en los chats, sin consultas al banco, solo acreditadas', r.code === 200 && r.body.summary.set === 1 && r.body.summary.other === 1 && u.dni === '45111222' && u.dniOther === '33444555' && E.W.notes.length === 0 && E.W.lookups.length === 0 && !E.W.users.find((x) => x.id === 'u-forced').dni && r.body.more === false);
  t('recorrida: solo el admin general', (await E.call('POST /api/admin/dni-cbu/backfill', { user: as('depositor'), body: {} })).code === 403);
  E = base(); E.W.cfgs.dniCbu = { enabled: true }; t('recorrida: sin config activa (prendida pero incompleta) ⇒ 400', (await E.call('POST /api/admin/dni-cbu/backfill', { user: as('admin'), body: {} })).code === 400);
  E = base(); delete E.W.cfgs.dniCbu; t('recorrida: sin nada guardado (PICAROJA: eso es la llave apagada) ⇒ 404 FEATURE_OFF', (await E.call('POST /api/admin/dni-cbu/backfill', { user: as('admin'), body: {} })).code === 404);

  // ---- 7g) RONDA DE AUDITORÍA: H1 (pago nuestro reenviado), H2 (consultas e independencia), H3 (marca de Finpro), H4 (otro documento repetido)
  {
    // H1 — nuestro titular es una PERSONA cuyo DNI cae en el rango; "Documentos NUESTROS" VACÍO (como lo midió la auditoría)
    const OURP = mkCuit('20', 45700800), CLI = mkCbu('0140000', '7700000055555');
    const h1 = (o) => { const Z = base(o); Z.W.cfgs.cbu.titular = 'Juan Carlos Perez'; Z.W.cfgs.dniCbu.ownDocs = []; return Z; };
    const payoutComp = (holder) => ({ id: 'cpP', userId: 'u-none', username: 'sindni', originHolder: holder, originCbu: CBU_ALL, destHolder: 'CLIENTE SINDNI', destCbu: CLI });
    const docsP = { originDoc: fmtCuit(OURP), destDoc: fmtCuit(c27) };
    const h1run = async (src) => { const out = []; for (const holder of ['PEREZ JUAN CARLOS', 'JUAN C. PEREZ', null, 'Juan Carlos Pérez']) { const Z = h1(src ? { src } : {}); const cf = await Z.X._dniCbuActive(); await Z.X._dniCbuLearnFromComprobante(cf, payoutComp(holder), docsP); out.push(Z.W.users.find((x) => x.id === 'u-none').dni || null); } return out; };
    const h1res = await h1run();
    t('H1: comprobante de un PAGO NUESTRO reenviado por el cliente (titular leído en otro orden / con inicial / sin nombre / igual) ⇒ nunca se guarda nuestro DNI [' + JSON.stringify(h1res) + ']', h1res.every((x) => x === null));
    // el mismo dato con SOLO una defensa en pie cada vez
    let Z = h1(); let cf = await Z.X._dniCbuActive();
    await Z.X._dniCbuLearnFromComprobante(cf, Object.assign(payoutComp('OTRO NOMBRE'), { originCbu: null, destCbu: CBU_ALL }), docsP);
    t('H1 (control): con destino nuestro, origen ajeno, otro nombre y sin documentos propios conocidos SÍ se aprende (las defensas son las que frenan, no un apagón)', Z.W.users.find((x) => x.id === 'u-none').dni === '45700800');
    Z = h1({ ownAgg: { Inbound: [[fmtCuit(OURP), 'JUAN CARLOS PEREZ']], Outbound: [] } }); cf = await Z.X._dniCbuActive();
    await Z.X._dniCbuLearnFromComprobante(cf, Object.assign(payoutComp('OTRO NOMBRE'), { originCbu: null, destCbu: CBU_ALL }), docsP);
    t('H1.2: el `toCUIT` de las ENTRANTES del banco se toma solo como documento NUESTRO (sin cargarlo a mano)', !Z.W.users.find((x) => x.id === 'u-none').dni && JSON.stringify(Z.W.aggSeen) === JSON.stringify([['Inbound', '$toCUIT', '$toName'], ['Outbound', '$fromCUIT', '$fromName']]) && Z.W.aggOpt.maxTimeMS > 0);
    Z = h1({ ownAgg: { Inbound: [], Outbound: [[OURP, null]] } }); cf = await Z.X._dniCbuActive();
    await Z.X._dniCbuLearnFromComprobante(cf, Object.assign(payoutComp('OTRO NOMBRE'), { originCbu: null, destCbu: CBU_ALL }), docsP);
    t('H1.2: el `fromCUIT` de las SALIENTES (pagos nuestros) también', !Z.W.users.find((x) => x.id === 'u-none').dni);
    Z = h1({ ownAgg: { Inbound: [[null, 'Perez Juan Carlos']], Outbound: [] } }); cf = await Z.X._dniCbuActive(); Z.W.cfgs.cbu.titular = 'CUENTA SIN NOMBRE';
    await Z.X._dniCbuLearnFromComprobante(cf, Object.assign(payoutComp('JUAN C. PEREZ'), { originCbu: null, destCbu: CBU_ALL }), docsP);
    t('H1.2: y el NOMBRE con que el banco nos informa como destinatario', !Z.W.users.find((x) => x.id === 'u-none').dni);
    // el banco también: el documento nuestro detectado solo frena un entrante que lo trae como origen
    Z = h1({ movs: [mvIn({ fromCUIT: fmtCuit(OURP) })], ownAgg: { Inbound: [[OURP, 'X']], Outbound: [] } });
    await Z.X._dniCbuLearnFromMovement('mv-1', 'u-none');
    t('H1.2: banco — un entrante cuyo origen es un documento detectado como NUESTRO no enseña', !Z.W.users.find((x) => x.id === 'u-none').dni);
    Z = h1(); await Z.X._dniCbuOwnAuto(); await Z.X._dniCbuOwnAuto(); await Z.X._dniCbuOwn(await Z.X._dniCbuActive());
    t('H1.2: los documentos propios del banco van con memoria (una sola pasada de 2 consultas)', Z.W.aggs === 2);
    Z = h1({ aggDown: true }); const oa = await Z.X._dniCbuOwnAuto();
    t('H1.2: si esa consulta falla no rompe nada (queda lo anterior y se anota)', Array.isArray(oa.docs) && oa.docs.length === 0 && Z.W.logs.some((l) => /documentos propios del banco/.test(l)));
    // #242c — sin haber podido leer del banco qué documentos son NUESTROS, del comprobante NO se aprende (ante la duda, sin DNI)
    {
      const okComp = { id: 'cpC', userId: 'u-none', username: 'sindni', originHolder: 'ANA GOMEZ', originCbu: CLI, destHolder: 'Juan Carlos Perez', destCbu: CBU_ALL };
      const okDocs = { originDoc: fmtCuit(mkCuit('27', 45333444)), destDoc: null };
      const dniOf = (Y) => Y.W.users.find((x) => x.id === 'u-none').dni || null;
      const runC = async (o) => { const Y = h1(o); const c2 = await Y.X._dniCbuActive(); const out = await Y.X._dniCbuLearnFromComprobante(c2, okComp, okDocs); return { Y, out, c2 }; };
      let q = await runC({ aggDown: true });
      t('#242c: lectura de los documentos propios del banco FALLIDA (base caída / tiempo agotado) ⇒ el comprobante NO enseña y contesta `own_unknown`', q.out && q.out.op === 'none' && q.out.skip === 'own_unknown' && dniOf(q.Y) === null && q.Y.W.writes.length === 0 && (await q.Y.X._dniCbuOwn(q.c2)).autoOk === false && q.Y.W.logs.some((l) => /todavía no se pudieron leer los documentos propios/.test(l)));
      q = await runC({});
      t('#242c: el MISMO comprobante con la lectura hecha (aunque el banco no tenga ningún movimiento: lista vacía) SÍ enseña', q.out && q.out.op === 'set' && dniOf(q.Y) === '45333444' && (await q.Y.X._dniCbuOwn(q.c2)).autoOk === true && (await q.Y.X._dniCbuOwn(q.c2)).autoDocs === 0);
      t('mutación (#242c): `if (!own.autoOk)` → `if (false)` → se nota', await (async () => { const m = await runC({ aggDown: true, src: mut(block, 'if (!own.autoOk) { logger.info(`[dni-cbu] comprobante', 'if (false) { logger.info(`[dni-cbu] comprobante') }); return dniOf(m.Y) === '45333444' && (!m.out || m.out.skip !== 'own_unknown'); })());
      t('mutación (#242c): `_dniCbuOwn` dice siempre `autoOk:true` → se nota', await (async () => { const m = await runC({ aggDown: true, src: mut(block, 'autoOk: auto.ok === true,', 'autoOk: true,') }); return dniOf(m.Y) === '45333444'; })());
      t('mutación (#242c): una lectura fallida se anota como buena → se nota', await (async () => { const m = await runC({ aggDown: true, src: mut(block, '_dniCbuOwnAutoCache = Object.assign({}, prev, { at:', '_dniCbuOwnAutoCache = Object.assign({}, prev, { ok: true, at:') }); return dniOf(m.Y) === '45333444'; })());
      // el fallo NO queda 15 minutos: se reintenta al minuto, y una lectura buena posterior destraba la fuente
      const clock = { t: 1800000000000 };
      const Y = h1({ aggDown: true, clock }); const c2 = await Y.X._dniCbuActive();
      const r1 = await Y.X._dniCbuLearnFromComprobante(c2, okComp, okDocs); const a1 = Y.W.aggs;
      clock.t += 30 * 1000; const r2 = await Y.X._dniCbuLearnFromComprobante(c2, okComp, okDocs); const a2 = Y.W.aggs;
      Y.W.aggDown = false; clock.t += 31 * 1000; const r3 = await Y.X._dniCbuLearnFromComprobante(c2, okComp, okDocs); const a3 = Y.W.aggs;
      t('#242c: tras un fallo no se reintenta antes del minuto (sigue `own_unknown`), al minuto se vuelve a leer y, si sale bien, el comprobante enseña', r1.skip === 'own_unknown' && r2.skip === 'own_unknown' && a2 === a1 && a3 > a2 && r3.op === 'set' && dniOf(Y) === '45333444');
      // una lectura buena seguida de un fallo conserva lo leído (y sigue valiendo como leída)
      const clock2 = { t: 1800000000000 };
      const Y2 = h1({ clock: clock2, ownAgg: { Inbound: [[fmtCuit(OURP), 'X']], Outbound: [] } }); const c3 = await Y2.X._dniCbuActive();
      await Y2.X._dniCbuOwnAuto(); Y2.W.aggDown = true; clock2.t += 16 * 60 * 1000; const o2 = await Y2.X._dniCbuOwn(c3);
      t('#242c: si una lectura posterior falla, queda la lista anterior y la fuente no se bloquea', o2.autoOk === true && o2.autoDocs === 1 && o2.docs.has('45700800'));
      const cardOf0 = async () => (await h1({ aggDown: true }).call('GET /api/admin/dni-cbu/config', { user: { role: 'admin', username: 'jefe' } })).body.warnings;
      // ---- #242d (A): la fuente BANCO lleva la MISMA defensa
      const Y3 = h1({ aggDown: true, movs: [mvIn()] }); const rb = await Y3.X._dniCbuLearnFromMovement('mv-1', 'u-none');
      t('#242d-A: lectura de los documentos propios FALLIDA ⇒ la transferencia tampoco enseña (`own_unknown`), sin escribir nada', rb && rb.op === 'none' && rb.skip === 'own_unknown' && dniOf(Y3) === null && Y3.W.writes.length === 0 && Y3.W.logs.some((l) => /movimiento mv-1: documento NO tomado \(todavía no se pudieron leer/.test(l)));
      const Y4 = h1({ movs: [mvIn()] }); const rb4 = await Y4.X._dniCbuLearnFromMovement('mv-1', 'u-none');
      t('#242d-A: la MISMA transferencia con la lectura hecha sí enseña', rb4 && rb4.op === 'set' && dniOf(Y4) === '45111222');
      const mutMov = (src0) => mut(src0, 'if (!own.autoOk) { logger.info(`[dni-cbu] movimiento', 'if (false) { logger.info(`[dni-cbu] movimiento');
      t('mutación (#242d-A): `if (!own.autoOk)` → `if (false)` en la fuente banco → se nota', await (async () => { const Y = h1({ aggDown: true, movs: [mvIn()], src: mutMov(block) }); const x = await Y.X._dniCbuLearnFromMovement('mv-1', 'u-none'); return dniOf(Y) === '45111222' && x.op === 'set'; })());
      // con `opts.own` (como lo llama la recorrida) también frena: la defensa mira el `own` que le pasan
      const Y5 = h1({ aggDown: true, movs: [mvIn()] }); const c5 = await Y5.X._dniCbuActive(); const own5 = await Y5.X._dniCbuOwn(c5);
      const rb5 = await Y5.X._dniCbuLearnFromMovement('mv-1', 'u-none', { cfg: c5, movement: mvIn(), own: own5, noLookup: true, quiet: true });
      t('#242d-A: con `opts.own` (recorrida) y `autoOk:false` también frena', own5.autoOk === false && rb5.skip === 'own_unknown' && dniOf(Y5) === null);
      // la recorrida: no recorre NADA ni avanza (no se pierde ninguna transferencia), y lo dice en claro
      const Y6 = h1({ aggDown: true, movs: [mvIn({ movementId: 'b1' }), mvIn({ movementId: 'b2', fromCUIT: c27 })] });
      const bf = await Y6.call('POST /api/admin/dni-cbu/backfill', { user: { role: 'admin', username: 'jefe' }, body: {} });
      t('#242d-A: recorrida sin la lista de documentos NUESTROS ⇒ 503 `OWN_UNKNOWN` con texto claro, sin `next` (no avanza) y sin tomar ningún DNI', bf.code === 503 && bf.body.code === 'OWN_UNKNOWN' && /documentos NUESTROS/.test(bf.body.error) && /probá de nuevo en un minuto/.test(bf.body.error) && !('next' in bf.body) && !('summary' in bf.body) && dniOf(Y6) === null && Y6.W.writes.length === 0);
      const bf2 = await Y6.call('POST /api/admin/dni-cbu/backfill', { user: { role: 'admin', username: 'jefe' }, body: {} });
      t('#242d-A: la recorrida no queda trabada después de ese corte', bf2.code === 503);
      const Y7 = h1({ movs: [mvIn({ movementId: 'b1' })] }); const bf7 = await Y7.call('POST /api/admin/dni-cbu/backfill', { user: { role: 'admin', username: 'jefe' }, body: {} });
      t('#242d-A: con la lectura hecha la recorrida trabaja como siempre', bf7.code === 200 && bf7.body.summary.set === 1 && dniOf(Y7) === '45111222');
      const noGate = mut(block, "if (!own.autoOk) return res.status(503).json({ code: 'OWN_UNKNOWN',", "if (false) return res.status(503).json({ code: 'OWN_UNKNOWN',");
      t('mutación (#242d-A): la recorrida sin su corte ⇒ igual no aprende (frena la defensa del movimiento) y lo cuenta en `skipped`', await (async () => { const Y = h1({ aggDown: true, movs: [mvIn({ movementId: 'b1' })], src: noGate }); const x = await Y.call('POST /api/admin/dni-cbu/backfill', { user: { role: 'admin', username: 'jefe' }, body: {} }); return x.code === 200 && x.body.summary.skipped === 1 && x.body.summary.set === 0 && dniOf(Y) === null; })());
      t('mutación (#242d-A): la recorrida sin NINGUNA de las dos defensas → se nota', await (async () => { const Y = h1({ aggDown: true, movs: [mvIn({ movementId: 'b1' })], src: mutMov(noGate) }); await Y.call('POST /api/admin/dni-cbu/backfill', { user: { role: 'admin', username: 'jefe' }, body: {} }); return dniOf(Y) === '45111222'; })());
      t('#242d-A: el enganche de la carga automática sigue SIN await (la defensa no demora la carga)', /\n    _dniCbuLearnFromMovement\(movement\.movementId, user\.id\)\.catch\(\(\) => \{\}\);/.test(between(srv, 'async function _hgcashCreditToPlatform(', '\n}\n')) && !/await _dniCbuLearnFromMovement\(/.test(srv.replace(block, '')));

      // B5: se mira ANTES de buscar la tanda
      t('#242d-B5: la recorrida frenada ni siquiera busca la tanda de transferencias', (Y6.W.movFinds || 0) === 0 && Y7.W.movFinds === 1);
      t('mutación (#242d-B5): sin el corte la tanda sí se busca → se nota', await (async () => { const Y = h1({ aggDown: true, movs: [mvIn({ movementId: 'b1' })], src: noGate }); await Y.call('POST /api/admin/dni-cbu/backfill', { user: { role: 'admin', username: 'jefe' }, body: {} }); return Y.W.movFinds === 1; })());
      // B4b: UNA sola lectura de los documentos nuestros por tanda (el `own` viaja en `opts`)
      const ownReads = async (n, src0) => { const mv = []; for (let k = 0; k < n; k++) mv.push(mvIn({ movementId: 'c' + k, createdAt: new Date(1700000000000 + k * 1000) })); const Y = h1(Object.assign({ movs: mv }, src0 ? { src: src0 } : {})); const x = await Y.call('POST /api/admin/dni-cbu/backfill', { user: { role: 'admin', username: 'jefe' }, body: {} }); return { n: Y.W.reads.cfg.filter((k) => k === 'hgcash').length, seen: x.body.summary.seen }; };
      const or1 = await ownReads(1), or4 = await ownReads(4);
      t('#242d-B4: la recorrida arma la lista de documentos NUESTROS una sola vez por tanda (1 transferencia o 4: las mismas lecturas)', or4.seen === 4 && or1.seen === 1 && or4.n === or1.n && or1.n >= 1);
      t('mutación (#242d-B4): la recorrida sin pasar `own` (relee en cada transferencia) → se nota', await (async () => { const m4 = await ownReads(4, mut(block, '{ cfg, movement: m, comp: compBy.get(m.matchedComprobanteId) || null, own, noLookup: true, quiet: true }', '{ cfg, movement: m, comp: compBy.get(m.matchedComprobanteId) || null, noLookup: true, quiet: true }')); return m4.n > or1.n; })());

      // ---- #242d (B3): fallo SOSTENIDO después de una lectura buena ⇒ la tarjeta lo dice (sin tocar `autoOk`)
      {
        const ck = { t: 1800000000000 }; const adminU = { user: { role: 'admin', username: 'jefe' } };
        const mk = (src0) => h1(Object.assign({ clock: ck, ownAgg: { Inbound: [[fmtCuit(OURP), 'X']], Outbound: [] } }, src0 ? { src: src0 } : {}));
        const stale = (b0) => b0.warnings.filter((w) => /que no se pueden releer/.test(w));
        const run = async (src0) => { ck.t = 1800000000000; const Y = mk(src0); const out = {}; const card = async () => (await Y.call('GET /api/admin/dni-cbu/config', adminU)).body;
          out.c0 = await card(); Y.W.aggDown = true; ck.t += 16 * 60 * 1000; out.c1 = await card(); const first = ck.t;
          for (let k = 0; k < 50; k++) { ck.t += 61 * 1000; await Y.X._dniCbuOwnAuto(); } out.c2 = await card(); out.first = first;
          ck.t = first + 3 * 3600 * 1000 + 5 * 60 * 1000; out.c3 = await card(); out.own3 = await Y.X._dniCbuOwn(await Y.X._dniCbuActive());
          Y.W.aggDown = false; ck.t += 61 * 1000; out.c4 = await card(); out.Y = Y; return out; };
        const o = await run();
        t('#242d-B3: lectura buena ⇒ sin aviso y `failSince` vacío', stale(o.c0).length === 0 && o.c0.own.failSince === null && o.c0.own.autoOk === true);
        t('#242d-B3: recién empezó a fallar ⇒ `failSince` anotado, todavía sin aviso, `autoOk` sigue true', stale(o.c1).length === 0 && o.c1.own.failSince === new Date(o.first).toISOString() && o.c1.own.autoOk === true);
        t('#242d-B3: 50 reintentos fallidos (~51 min) ⇒ `failSince` sigue siendo el PRIMER fallo y todavía no avisa', stale(o.c2).length === 0 && o.c2.own.failSince === new Date(o.first).toISOString());
        t('#242d-B3: más de 1 hora fallando ⇒ aviso "Hace 3 h…" y se sigue usando la última lista (`autoOk` true, documento conservado)', stale(o.c3).length === 1 && /^Hace 3 h que no se pueden releer/.test(stale(o.c3)[0]) && /última lista leída/.test(stale(o.c3)[0]) && o.c3.own.autoOk === true && o.own3.autoOk === true && o.own3.docs.has('45700800') && !o.c3.warnings.some((w) => /NO se toma ningún DNI solo/.test(w)));
        t('#242d-B3: vuelve a leer bien ⇒ el aviso se va y `failSince` se limpia', stale(o.c4).length === 0 && o.c4.own.failSince === null);
        t('#242d-B3: el log distingue "última lista" de "todavía no hay lista"', o.Y.W.logs.some((l) => /se sigue usando la última lista leída/.test(l)) && !o.Y.W.logs.some((l) => /todavía no hay ninguna lista/.test(l)) && Y3.W.logs.some((l) => /todavía no hay ninguna lista leída, no se toma ningún DNI solo/.test(l)) && !Y3.W.logs.some((l) => /última lista leída/.test(l)));
        t('mutación (#242d-B3): sin el aviso → se nota', stale((await run(mut(block, 'if (cfg.enabled && own && own.autoOk === true && staleMs > DNI_CBU_OWN_STALE_MS) warnings.push(', 'if (false) warnings.push('))).c3).length === 0);
        t('mutación (#242d-B3): `failSince` se pisa en cada reintento (nunca llega a la hora) → se nota', stale((await run(mut(block, 'failSince: prev.failSince || Date.now() });', 'failSince: Date.now() });'))).c3).length === 0);
        t('mutación (#242d-B3): una lectura buena no limpia `failSince` → se nota', (await run(mut(block, "names: [...names], ok: true, failSince: 0 };", "names: [...names], ok: true, failSince: _dniCbuOwnAutoCache.failSince };"))).c4.own.failSince !== null);
      }
      t('#242d-B1: el aviso de la tarjeta distingue banco (recorrida) de comprobantes (no se recuperan solos)', (await cardOf0()).some((w) => /NO se toma ningún DNI solo/.test(w) && /Tomar DNI de transferencias anteriores/.test(w) && /comprobantes de este rato NO se recuperan solos/.test(w)));

      // ---- #242d (B): la tarjeta lo avisa
      const cardOf = async (o) => (await h1(o).call('GET /api/admin/dni-cbu/config', { user: { role: 'admin', username: 'jefe' } })).body;
      let cd = await cardOf({ aggDown: true });
      t('#242d-B: función activa + lectura fallida ⇒ la tarjeta avisa que no se está tomando ningún DNI solo', cd.own.autoOk === false && cd.warnings.some((w) => /NO se toma ningún DNI solo/.test(w)));
      cd = await cardOf({});
      t('#242d-B: con la lectura hecha (aunque vacía) ese aviso no aparece', cd.own.autoOk === true && !cd.warnings.some((w) => /NO se toma ningún DNI solo/.test(w)));
      { const Y = h1({ aggDown: true }); Y.W.cfgs.dniCbu.enabled = false; const b0 = (await Y.call('GET /api/admin/dni-cbu/config', { user: { role: 'admin', username: 'jefe' } })).body;
        t('#242d-B: con la tarjeta sin activar no se avisa nada', b0.warnings.length === 0); }
      t('mutación (#242d-B): sin el aviso → se nota', await (async () => { const b0 = await cardOf({ aggDown: true, src: mut(block, 'if (cfg.enabled && own && own.autoOk === false) warnings.push(', 'if (false) warnings.push(') }); return !b0.warnings.some((w) => /NO se toma ningún DNI solo/.test(w)); })());

      // ---- #242d (C): una sola lectura en curso, compartida
      const unhandled = []; const onUnh = (e) => unhandled.push(e); process.on('unhandledRejection', onUnh);
      const conc = async (src0, down) => {
        let release; const gate = new Promise((res) => { release = res; });
        const ck = { t: 1800000000000 };
        const Y = h1(Object.assign({ aggWait: gate, clock: ck, aggDown: !!down, ownAgg: { Inbound: [[fmtCuit(OURP), 'X']], Outbound: [] } }, src0 ? { src: src0 } : {}));
        const ps = [1, 2, 3, 4, 5].map(() => Y.X._dniCbuOwnAuto());
        await new Promise((r2) => setImmediate(r2)); const during = Y.W.aggs;
        release(); const rs = await Promise.all(ps.map((p2) => p2.then((v) => v, () => 'TIRÓ')));
        return { Y, during, rs, ck };
      };
      let cc = await conc();
      t('#242d-C: 5 pedidos a la vez ⇒ UNA lectura (2 consultas), y los 5 reciben el mismo resultado', cc.during === 2 && cc.Y.W.aggs === 2 && cc.rs.every((v) => v && v.ok === true && v.docs.length === 1));
      await cc.Y.X._dniCbuOwnAuto();
      t('#242d-C: después queda en memoria (no relee)', cc.Y.W.aggs === 2);
      cc.ck.t += 16 * 60 * 1000; await cc.Y.X._dniCbuOwnAuto();
      t('#242d-C: vencida la memoria se vuelve a leer (la promesa no quedó pegada)', cc.Y.W.aggs === 4);
      cc = await conc(null, true);
      t('#242d-C: si esa lectura FALLA, los 5 reciben `ok:false` sin que nadie tire', cc.during === 2 && cc.rs.every((v) => v && v !== 'TIRÓ' && v.ok === false));
      cc.Y.W.aggWait = null; cc.Y.W.aggDown = false; cc.ck.t += 30 * 1000; await cc.Y.X._dniCbuOwnAuto(); const mid = cc.Y.W.aggs;
      cc.ck.t += 31 * 1000; const okAfter = await cc.Y.X._dniCbuOwnAuto();
      t('#242d-C: tras el fallo la promesa se suelta: no relee antes del minuto, al minuto relee y queda bien', mid === 2 && cc.Y.W.aggs === 4 && okAfter.ok === true);
      await new Promise((r2) => setTimeout(r2, 20)); process.removeListener('unhandledRejection', onUnh);
      t('#242d-C: ningún `unhandledRejection`', unhandled.length === 0);
      t('mutación (#242d-C): sin compartir la lectura en curso → se nota', (await conc(mut(block, 'if (!_dniCbuOwnAutoBusy) _dniCbuOwnAutoBusy = _dniCbuOwnAutoRead().finally(() => { _dniCbuOwnAutoBusy = null; });\n  return _dniCbuOwnAutoBusy;', 'return _dniCbuOwnAutoRead();'))).during === 10);
      t('mutación (#242d-C): sin soltar la promesa al terminar → se nota', await (async () => { const m = await conc(mut(block, '_dniCbuOwnAutoRead().finally(() => { _dniCbuOwnAutoBusy = null; });', '_dniCbuOwnAutoRead();')); m.ck.t += 16 * 60 * 1000; await m.Y.X._dniCbuOwnAuto(); return m.Y.W.aggs === 2; })());
    }
    // comprobante entre terceros y con destino ilegible, por el camino del server
    for (const [nm, c] of [['entre terceros', { originCbu: CLI, destCbu: mkCbu('0110000', '3300000099999'), destHolder: 'UN TERCERO' }], ['destino ilegible', { originCbu: CLI, destCbu: null }], ['origen = nuestra cuenta especial', { originCbu: CBU_SP, destCbu: CBU_ALL }]]) {
      Z = h1(); cf = await Z.X._dniCbuActive();
      await Z.X._dniCbuLearnFromComprobante(cf, Object.assign(payoutComp('ANA GOMEZ'), c), { originDoc: fmtCuit(c20), destDoc: null });
      t('H1: comprobante ' + nm + ' ⇒ no se aprende', !Z.W.users.find((x) => x.id === 'u-none').dni && Z.W.writes.length === 0);
    }
    Z = h1(); cf = await Z.X._dniCbuActive();
    await Z.X._dniCbuLearnFromComprobante(cf, Object.assign(payoutComp('ANA GOMEZ'), { originCbu: CLI, destCbu: CBU_SP }), { originDoc: fmtCuit(mkCuit('27', 45333444)), destDoc: null });
    t('H1: una transferencia HACIA la cuenta especial sí enseña (también es nuestra)', Z.W.users.find((x) => x.id === 'u-none').dni === '45333444');
    t('mutación (H1): el server no le pasa el ORIGEN del comprobante a la regla → se nota', await (async () => { const Y = h1({ src: mut(block, 'originCbu: comp.originCbu, destCbu: comp.destCbu }, own);', 'originCbu: null, destCbu: comp.destCbu }, own);') }); const c2 = await Y.X._dniCbuActive(); await Y.X._dniCbuLearnFromComprobante(c2, Object.assign(payoutComp('OTRO NOMBRE'), { destCbu: CBU_SP }), docsP); return Y.W.users.find((x) => x.id === 'u-none').dni === '45700800'; })());
    t('mutación (H1.2): sin sumar los documentos detectados en el banco → se nota', await (async () => { const Y = h1({ src: mut(block, 'docs.push(...auto.docs); names.push(...auto.names);', ''), ownAgg: { Inbound: [[OURP, 'X']], Outbound: [] } }); const c2 = await Y.X._dniCbuActive(); await Y.X._dniCbuLearnFromComprobante(c2, Object.assign(payoutComp('OTRO NOMBRE'), { originCbu: null, destCbu: CBU_ALL }), docsP); return Y.W.users.find((x) => x.id === 'u-none').dni === '45700800'; })());

    // H1.5 — la tarjeta avisa si se activa sin ningún documento nuestro
    Z = h1(); let rr = await Z.call('GET /api/admin/dni-cbu/config', { user: { role: 'admin', username: 'jefe' } });
    t('H1.5: activado sin documentos NUESTROS (ni cargados ni detectados) ⇒ la tarjeta lo avisa', rr.code === 200 && rr.body.own.total === 0 && rr.body.warnings.length === 1 && /Documentos NUESTROS/.test(rr.body.warnings[0]));
    Z = h1({ ownAgg: { Inbound: [[OURP, 'X']], Outbound: [] } }); rr = await Z.call('GET /api/admin/dni-cbu/config', { user: { role: 'admin', username: 'jefe' } });
    t('H1.5: con uno detectado solo no avisa, y la tarjeta dice cuántos hay', rr.body.warnings.length === 0 && rr.body.own.auto === 1 && rr.body.own.manual === 0);
    Z = base(); rr = await Z.call('GET /api/admin/dni-cbu/config', { user: { role: 'admin', username: 'jefe' } });
    t('H1.5: con uno cargado a mano tampoco', rr.body.warnings.length === 0 && rr.body.own.manual === 1);

    // H2 — forma de las consultas (la que usa el índice parcial `$exists`) y que aprender no rompe nada
    Z = base({ movs: [mvIn()] }); await Z.X._dniCbuLearnFromMovement('mv-1', 'u-none');
    t('H2: el chequeo cruzado consulta { dni: X, id: { $ne } } con tiempo máximo', JSON.stringify(Z.W.counts) === JSON.stringify([['{"dni":"45111222","id":{"$ne":"u-none"}}', 8000]]));
    Z = base(); await Z.call('GET /api/admin/dni-cbu/config', { user: { role: 'admin', username: 'jefe' } });
    t('H2: los contadores de la tarjeta usan las formas con índice ({dni:{$exists:true}}, {cbuMode:…}) y tiempo máximo', JSON.stringify(Z.W.counts.map((x) => x[0]).sort()) === JSON.stringify(['{"cbuMode":"normal"}', '{"cbuMode":"special"}', '{"dni":{"$exists":true}}']) && Z.W.counts.every((x) => x[1] > 0));
    const umSrc = read('src/models/User.js');
    t('H2: índices parciales por EXISTENCIA y con nombre propio (el de `$type` no lo usaba el planificador)', /userSchema\.index\(\{ dni: 1 \}, \{ name: 'dni_exists_1', partialFilterExpression: \{ dni: \{ \$exists: true \} \} \}\);/.test(umSrc) && /userSchema\.index\(\{ cbuMode: 1 \}, \{ name: 'cbuMode_exists_1', partialFilterExpression: \{ cbuMode: \{ \$exists: true \} \} \}\);/.test(umSrc) && !/\$type: 'string'/.test(umSrc.replace(/\/\/[^\n]*/g, '')));
    t('H2: nada del #242 escribe `dni: null` (el índice por existencia lo contaría)', !/dni: null[ ,}]/.test(block.replace(/cond\.dni = null/g, '')) && /\$unset: \{ dni: 1/.test(block));
    Z = base({ movs: [mvIn()], countDown: true }); let lr = await Z.X._dniCbuLearnFromMovement('mv-1', 'u-none');
    t('H2: si la consulta del chequeo cruzado se pasa de tiempo, no tira, no guarda a ciegas y queda en el log', lr && lr.op === 'none' && !Z.W.users.find((x) => x.id === 'u-none').dni && Z.W.logs.some((l) => /no se pudo aplicar el DNI/.test(l)));
    Z = base({ userDown: true }); cf = await Z.X._dniCbuActive();
    lr = await Z.X._dniCbuAfterComprobante(cf, { id: 'cpX', userId: 'u-none', username: 'sindni', originHolder: 'ANA GOMEZ', destCbu: CBU_ALL }, null, { originDoc: fmtCuit(c20), destDoc: null }).then(() => 'ok', () => 'tiró');
    t('H2: lo que corre después de crear el comprobante nunca tira (la base caída no afecta el matcheo)', lr === 'ok');

    // H3 — la marca la pone quien consultó a Coelsa; un segundo aviso no deja dato y marca de avisos distintos
    const fnIng = between(srv, 'async function _finproIngestIncoming(', '\n// Movimiento de Finpro que NO se matchea');
    const mkIng = (src) => {
      const st = { docs: [] };
      const BM = {
        findOne: (f) => ({ select() { return this; }, lean: async () => st.docs.find((d) => MM.matches(d, f)) || null }),
        create: async (d) => { if (st.docs.some((x) => x.movementId === d.movementId)) { const e = new Error('dup'); e.code = 11000; throw e; } st.docs.push(JSON.parse(JSON.stringify(d))); },
        updateOne: async (f, upd) => { const d = st.docs.find((x) => MM.matches(x, f)); if (!d) return; for (const [k, v] of Object.entries(upd.$set || {})) d[k] = v; for (const k of Object.keys(upd.$unset || {})) delete d[k]; if (upd.$addToSet) d.processedEvents = [...new Set([...(d.processedEvents || []), upd.$addToSet.processedEvents])]; }
      };
      const f = new Function('_dniCbuKeyOn', 'BankMovement', 'dniCbu', '_fpAccountForCvu', '_bankFromKey', '_fpHolderOf', '_emitHgcashUpdate', '_fpAccountLabel', 'logger', (src || fnIng) + '\nreturn _finproIngestIncoming;')(async () => { if (st.keyDown) throw new Error('sin base'); return st.keyOff !== true; }, BM, D, () => null, (n) => String(n || '').toUpperCase(), () => 'NUESTRA SALA SA', () => {}, () => 'c', { info() {}, warn() {} }); // eslint-disable-line no-new-func
      return { st, ing: f };
    };
    t('H3: el bloque de ingreso de Finpro se pudo recortar', fnIng.length > 1500);
    let I = mkIng();
    await I.ing({ id: 'n1', amount: 1000, coelsaId: 'CO1', fromCvu: CBU_HG, fromName: 'ANA GOMEZ', fromCuit: c20, fromCuitSource: 'coelsa', raw: { transaction_data: { cbu_from: CBU_HG } } }, 'webhook', {});
    let d0 = I.st.docs[0];
    t('H3: aviso con el documento consultado a Coelsa ⇒ el movimiento nace con la marca de ESE documento y enseña', d0.fromCUIT === c20 && d0.fromCUITSource === 'coelsa:' + c20 && D.docFromMovement(Object.assign({}, d0, { matchStatus: 'auto_charged', chargeSource: 'auto', matchedUserId: 'u1' }), 'u1', new Set()).dni === '12345678');
    await I.ing({ id: 'n1', amount: 1000, coelsaId: 'CO1', fromCvu: CBU_HG, fromName: 'OTRO', fromCuit: c27, raw: { transaction_data: { destination: { cuit: c27 } } } }, 'verify', {});
    d0 = I.st.docs[0];
    const afterSecond = D.docFromMovement(Object.assign({}, d0, { matchStatus: 'auto_charged', chargeSource: 'auto', matchedUserId: 'u1' }), 'u1', new Set());
    t('H3: un SEGUNDO aviso del mismo movimiento que trae otro documento (sin marca) ⇒ se va la marca en la misma escritura y ese documento NO enseña', I.st.docs.length === 1 && d0.fromCUIT === c27 && !('fromCUITSource' in d0) && !afterSecond.dni && afterSecond.needLookup === true);
    await I.ing({ id: 'n1', amount: 1000, coelsaId: 'CO1', fromCvu: CBU_HG, fromCuit: c24, fromCuitSource: 'coelsa', raw: {} }, 'webhook', {});
    t('H3: y si después llega el consultado a Coelsa, dato y marca quedan del MISMO aviso', I.st.docs[0].fromCUIT === c24 && I.st.docs[0].fromCUITSource === 'coelsa:' + c24);
    I = mkIng();
    await I.ing({ id: 'n2', amount: 1000, coelsaId: 'CO2', fromCvu: CBU_HG, fromCuit: c20, raw: { transaction_data: { destination: { cuit: c20 } } } }, 'webhook', {});
    t('H3: documento levantado de un objeto ANIDADO de destino (sin consulta a Coelsa) ⇒ sin marca ⇒ no enseña', !('fromCUITSource' in I.st.docs[0]) && !D.docFromMovement(Object.assign({}, I.st.docs[0], { matchStatus: 'auto_charged', chargeSource: 'auto', matchedUserId: 'u1' }), 'u1', new Set()).dni);
    await I.ing({ id: 'n2', amount: 1000, coelsaId: 'CO2', fromCvu: CBU_HG, raw: {} }, 'verify', {});
    t('H3: un aviso repetido SIN documento no toca ni el dato ni la marca', I.st.docs[0].fromCUIT === c20 && !('fromCUITSource' in I.st.docs[0]));
    t('mutación (H3): el segundo aviso no saca la marca → se nota', await (async () => { const J = mkIng(mut(fnIng, 'if (doc.fromCUIT) { if (_dcMark) set.fromCUITSource = _dcMark; else upd.$unset = { fromCUITSource: 1 }; }', '')); await J.ing({ id: 'n1', coelsaId: 'CO1', amount: 1, fromCuit: c20, fromCuitSource: 'coelsa', raw: {} }, 'webhook', {}); await J.ing({ id: 'n1', coelsaId: 'CO1', amount: 1, fromCuit: c27, raw: {} }, 'verify', {}); return J.st.docs[0].fromCUITSource === 'coelsa:' + c20 && J.st.docs[0].fromCUIT === c27; })());
    t('H3: la marca se pide SOLO donde se consultó a Coelsa y con la llave prendida (apagada no se escribe el campo nuevo)', (srv.match(/fromCuitSource = 'coelsa'/g) || []).length === 1 && /if \(fromCuit && await _dniCbuKeyOn\(\)\.catch\(\(\) => false\)\) fromCuitSource = 'coelsa';/.test(srv) && /fromCUITSource: \{ type: String \},/.test(read('src/models/BankMovement.js')));
    // por el server: un Finpro con marca enseña sin consultar; sin marca consulta a Coelsa
    Z = base({ movs: [mvIn({ provider: 'finpro', fromCUIT: mkCuit('20', 45222333), fromCUITSource: 'coelsa:' + mkCuit('20', 45222333), fromCBU: CBU_HG, raw: {} })] });
    lr = await Z.X._dniCbuLearnFromMovement('mv-1', 'u-none');
    t('H3: Finpro con marca ⇒ se aprende sin volver a consultar', lr.op === 'set' && Z.W.lookups.length === 0);

    // H4(a) — el MISMO documento distinto que se repite ⇒ alerta al admin general (una vez)
    Z = base({ movs: [mvIn({ matchedUserId: 'u-in', fromCUIT: mkCuit('27', 33444555) })] });
    const seen = []; for (let i = 0; i < D.OTHER_ALERT_AT + 1; i++) { const x = await Z.X._dniCbuLearnFromMovement('mv-1', 'u-in'); seen.push(x.count); }
    let ui = Z.W.users.find((x) => x.id === 'u-in'); const al = (Z.W.cfgs.dnicbualerts || { items: [] }).items;
    t('H4a: el mismo documento distinto llega ' + (D.OTHER_ALERT_AT + 1) + ' veces ⇒ no pisa, cuenta, y a la ' + D.OTHER_ALERT_AT + 'ª deja UNA alerta para el admin general + nota', ui.dni === '45000000' && JSON.stringify(seen) === JSON.stringify([1, 2, 3, 4]) && al.length === 1 && al[0].kind === 'other' && al[0].count === D.OTHER_ALERT_AT && al[0].username === 'enrango' && !JSON.stringify(al).includes('33444555') && Z.W.notes.length === 2 && /MISMO documento distinto/.test(Z.W.notes[1][2]));
    Z.W.movs.push(mvIn({ movementId: 'mv-9', matchedUserId: 'u-in', fromCUIT: mkCuit('20', 41222333) }));
    lr = await Z.X._dniCbuLearnFromMovement('mv-9', 'u-in'); ui = Z.W.users.find((x) => x.id === 'u-in');
    t('H4a: si llega OTRO distinto, el contador arranca de nuevo (no se mezclan documentos)', lr.count === 1 && ui.dniOther === '41222333' && ui.dniOtherCount === 1 && ui.dni === '45000000');
    t('mutación (H4a): sin la alerta → se nota', await (async () => { const Y = base({ src: mut(block, "await _dniCbuAlert({ kind: 'other',", "void ({ kind: 'other',"), movs: [mvIn({ matchedUserId: 'u-in', fromCUIT: mkCuit('27', 33444555) })] }); for (let i = 0; i < D.OTHER_ALERT_AT; i++) await Y.X._dniCbuLearnFromMovement('mv-1', 'u-in'); return !Y.W.cfgs.dnicbualerts; })());
    // H4(b) — por el server: lo asignado a mano no enseña; la recorrida tampoco lo toma
    Z = base({ movs: [mvIn({ matchStatus: 'manual_charged', chargeSource: 'assigned' })] }); lr = await Z.X._dniCbuLearnFromMovement('mv-1', 'u-none');
    t('H4b: transferencia ASIGNADA desde la bandeja ⇒ no enseña DNI', lr.op === 'none' && !Z.W.users.find((x) => x.id === 'u-none').dni && Z.W.writes.length === 0);
    Z = base({ movs: [mvIn({ movementId: 'b1', matchStatus: 'manual_charged', chargeSource: 'assigned' }), mvIn({ movementId: 'b2', matchStatus: 'manual_charged', chargeSource: 'manual_link', fromCUIT: c27 }), mvIn({ movementId: 'b3', matchStatus: 'manual_charged', chargeSource: 'legacy_amount', fromCUIT: c24 })] });
    rr = await Z.call('POST /api/admin/dni-cbu/backfill', { user: { role: 'admin', username: 'jefe' }, body: {} });
    t('H4b: la recorrida no toma vínculos hechos a mano', rr.code === 200 && rr.body.summary.set === 0 && !Z.W.users.find((x) => x.id === 'u-none').dni);

    // comunidad — las notas internas no llevan el DNI; la marca `special` del botón CBU solo a quien ve el cartel
    const noteTexts = (block.match(/_emitAdminOnlyChatNote\([^;]*;/g) || []).join('\n');
    t('notas internas (las ve todo el panel, también `comunidad`): ninguna lleva el DNI, ni enmascarado', (block.match(/_emitAdminOnlyChatNote\(/g) || []).length >= 9 && !/\$\{[^}]*(masked|maskDni|Dni\b)|\$\{\s*(\w+\.)?dni\w*\s*\}/.test(noteTexts));
    t('botón CBU: `special:true` solo para los roles que ven el cartel', /res\.json\(\(_cfu\.special && dniCbu\.canView\(req\.user\.role\)\) \? \{ success: true, message: 'CBU ESPECIAL enviado', special: true \} : \{ success: true, message: 'CBU enviado' \}\);/.test(srv));
    // dependencias: un repo sin Finpro / sin varias cuentas hgcash no puede fallar en silencio
    const depSrc = mut(block, 'for (const a of _fpList()) { cbus.push(..._fpAccountCvus(a));', 'for (const a of _fpListQueNoExiste()) { cbus.push(..._fpAccountCvus(a));');
    const envBefore = process.env.NODE_ENV;
    process.env.NODE_ENV = 'test'; Z = base({ src: depSrc }); const thrown = await Z.X._dniCbuTaken().then(() => false, (e) => e instanceof ReferenceError);
    process.env.NODE_ENV = 'production'; Z = base({ src: depSrc }); const quiet = await Z.X._dniCbuTaken().then((x) => Array.isArray(x.cbus), () => false); const logged = Z.W.logs.filter((l) => /FALTA una dependencia/.test(l)).length; await Z.X._dniCbuTaken();
    if (envBefore === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = envBefore;
    t('dependencias: si falta una función del resto de server.js, fuera de producción CORTA; en producción sigue pero lo grita en el log (una vez)', thrown === true && quiet === true && logged === 1 && Z.W.logs.filter((l) => /FALTA una dependencia/.test(l)).length === 1);
    const DEPS = ['_cfgStrict', 'Comprobante', '_isPanelOwner', '_bankAccountForCbu', 'getConfig', 'setConfig', 'User', 'BankMovement', 'Config', 'Transaction', 'logger', '_emitAdminOnlyChatNote', '_fpList', '_fpCuitOf', '_fpHolderOf', '_fpAccountCvus', '_hgAccounts', '_digits', '_fpAccountOfMovement', '_fpActiveAccount', '_fpEnvAccount', '_fpCtx', 'finpro', 'authMiddleware', 'adminMiddleware'];
    const rest = srv.replace(block, '');
    t('dependencias: todo lo que el bloque usa de server.js existe en ESTE repo (lista de la guía de réplica)', DEPS.every((d) => new RegExp('(^|\\n)\\s*(async function|function|const|let|var) ' + d.replace(/\$/g, '\\$') + '\\b|\\b' + d + '\\b[^\\n]*= require\\(|\\{[^}\\n]*\\b' + d + '\\b[^}\\n]*\\} = require\\(|\\n  ' + d + ',?\\n').test(rest)));
  }

  // =====================================================================================================================
  // 8) ENGANCHES en el resto de server.js (texto)
  // =====================================================================================================================
  const cutRoute = (head) => { const i = srv.indexOf(head); if (i < 0) return ''; const j = srv.indexOf('\n});\n', i); return j > i ? srv.slice(i, j + 5) : ''; };
  const rSend = cutRoute("app.post('/api/admin/send-cbu'"), rGet = cutRoute("app.get('/api/config/cbu'"), rReq = cutRoute("app.post('/api/cbu/request'"), rWel = cutRoute("app.post('/api/messages/welcome'");
  t('enganche: el botón CBU del panel usa la función central y avisa si mandó el especial', /await _cbuForUser\(userId\)/.test(rSend) && !/getConfig\('cbu'\)/.test(rSend) && /special: true/.test(rSend));
  t('enganche: GET /api/config/cbu usa la función central con el usuario de la SESIÓN', /_cbuForUser\(req\.user\.userId\)/.test(rGet) && !/getConfig\('cbu'\)/.test(rGet) && !/req\.(body|query)/.test(rGet));
  t('enganche: POST /api/cbu/request usa la función central con el usuario de la SESIÓN', /_cbuForUser\(req\.user\.userId\)/.test(rReq) && !/getConfig\('cbu'\)/.test(rReq));
  t('enganche: la bienvenida ({cbu}) usa la función central', /_cbuForUser\(userId\)/.test(rWel) && !/getConfig\('cbu'\)/.test(rWel));
  t('enganche: las respuestas al CLIENTE no llevan la marca "special" ni el DNI', !/special|dni/i.test(rGet) && !/special|\bdni\b/i.test(rReq.replace(/_cbuForUser\([^)]*\)\)\.cbu; \/\/ #242/g, '')));
  const lectores = (srv.match(/getConfig\('cbu'[^)]*\)/g) || []).length;
  t("enganche: los getConfig('cbu') que quedan son los del panel / banco, más los 3 del bloque #242: función central, nombres propios y CBU ocupados (ninguno nuevo sin revisar)", lectores === 10); // PICAROJA: 7 del panel / banco + 3 del bloque
  const fnAna = between(srv, 'async function analyzeComprobanteFromMessage(', '\n// ============================================\n// BANCO AUTOMÁTICO');
  t('enganche comprobante: a la IA se le piden los documentos SOLO con la función activa', /analyzeComprobante\(content, _dcCfg \? \{ payerDoc: true \} : undefined\)/.test(fnAna));
  t('enganche comprobante: el que va al CBU especial NACE fuera del matcheo y no llama al matcheo del banco', /bankMatchStatus: 'special_cbu', toApiBank: false/.test(fnAna) && fnAna.indexOf('if (_dcSpecial) {') > 0 && /if \(_dcSpecial\) \{\n(      \/\/[^\n]*\n)*      try \{ await _depositReviewEscalate\(\{ \.\.\.base, status \}, 'va a la CUENTA ESPECIAL \(sin carga automática\)'\); \} catch \(e\) \{[^\n]*\}\n      return;\n    \}\n/.test(fnAna) && fnAna.indexOf('if (_dcSpecial) {') < fnAna.indexOf('hgcashMatchFromComprobante({ ...base, status })'));
  // PICAROJA: además de nacer fuera del matcheo, los dos caminos que reclaman un comprobante para cargarlo solo lo excluyen a propósito
  t('enganche comprobante (PICAROJA): `hgcashMatchFromComprobante` corta ante special_cbu y `hgcashAutoCarga` no lo reclama', /if \(comprobante\.bankMatchStatus === 'special_cbu'\) return;/.test(between(srv, 'async function hgcashMatchFromComprobante(', '\n}\n')) && /bankMatchStatus: \{ \$nin: \['claiming', 'auto_charged', 'shadow_matched', 'special_cbu'\] \}/.test(srv));
  t('enganche comprobante: un comprobante REPETIDO no enseña DNI (los enganches están después del corte por duplicado)', fnAna.indexOf('_dniCbuComprobanteDest(_dcCfg, base)') > fnAna.indexOf('// No es duplicado.') && fnAna.indexOf('_dniCbuAfterComprobante(') > fnAna.indexOf('// No es duplicado.') && (fnAna.match(/_dniCbu\w+\(/g) || []).length === 3);
  // H2: aprender el DNI no demora ni puede romper el matcheo / la carga automática
  t('H2 enganche comprobante: el DNI se aprende DESPUÉS de crear el comprobante y SIN await (antes del matcheo solo se lee configuración)', fnAna.indexOf('_dniCbuAfterComprobante(_dcCfg, base, _dcSp, result.payerDocs || null).catch(() => {});') > fnAna.indexOf('await Comprobante.create(_dcSpecial') && !/await _dniCbu(AfterComprobante|LearnFromComprobante|ComprobanteNotes|Apply|Own)\(/.test(fnAna) && fnAna.indexOf('_dniCbuAfterComprobante(') < fnAna.indexOf('hgcashMatchFromComprobante({ ...base, status })'));
  t('H2: antes de crear el comprobante no se consulta a ningún usuario (solo configuración)', !/User\.|_dniCbuOwn\(|_dniCbuApply\(/.test(between(block, 'async function _dniCbuComprobanteDest(', '\n}\n')));
  t('matcheo desde el banco: solo toma comprobantes none / pending (special_cbu queda afuera)', (srv.match(/bankMatchStatus: \{ \$in: \['none', 'pending'\] \}/g) || []).length >= 6 && !/\$in: \[[^\]]*'special_cbu'/.test(srv) && /'special_cbu'/.test(read('src/models/Comprobante.js')));
  t('enganche del banco: UN solo punto — la carga automática (no la asignada a mano), sin await', (srv.replace(block, '').match(/_dniCbuLearnFromMovement\(/g) || []).length === 1 && /\n    await Comprobante\.updateOne\(\{ id: comprobante\.id \}, \{ \$set: \{ bankMatchStatus: 'auto_charged', matchedMovementId: movement\.movementId, autoCharged: true,[^\n]*\n    _dniCbuLearnFromMovement\(movement\.movementId, user\.id\)\.catch\(\(\) => \{\}\);/.test(between(srv, 'async function _hgcashCreditToPlatform(', '\n}\n')));
  // rotación / activar cuenta: nunca tocan el especial
  const fnHg = between(srv, 'async function _hgApplyActiveToConfigs(', '\n}\n'), fnFp = between(srv, 'async function _fpApplyShownToCbu(', '\n}\n'), fnRot = between(srv, 'async function _bankRotationTick(', '\n}\n');
  t('rotación / "USAR ESTA": reescriben Config[cbu] y NO conocen el CBU especial', /setConfig\('cbu'/.test(fnHg) && /setConfig\('cbu'/.test(fnFp) && fnRot.length > 200 && ![fnHg, fnFp, fnRot].some((f) => /dniCbu|DNI_CBU/.test(f)));
  t('el bloque #242 nunca escribe Config[cbu] ni las cuentas / la rotación de los bancos', !/setConfig\(\s*'(cbu|hgcash|hgcashAccounts|finproAccounts|bankRotation|bankShown|bankProvider)'/.test(block) && (block.match(/setConfig\(/g) || []).length === 1);
  const rotFns = srv.match(/function _rot(Slots|Probe|SlotBlocked)[\s\S]{0,1500}/g) || [];
  t('el CBU especial no entra en la rotación ni figura como cuenta de un banco', rotFns.length >= 1 && !rotFns.some((f) => /dniCbu/.test(f)) && !/dniCbu/.test(between(srv, 'function _comprobanteToOurBank(', '\n}\n')) && !/dniCbu/.test(between(srv, 'async function getHgcashConfig(', '\n}\n')));
  // privacidad
  t('privacidad: en el bloque ningún log ni nota lleva el DNI en claro (siempre maskDni)', !/\$\{\s*(u\.|plan\.|r\.)?dni\s*\}/.test(block) && !/\$\{\s*u\.dni(Other|Prev)\s*\}/.test(block));
  const um = read('src/models/User.js');
  const umBlock = between(um, '// ── #1173 CBU POR DNI', '// Bono one-time por instalar la app');
  t('privacidad: los 19 campos nuevos (16 del #242 + 3 del #244 / #1177) de User son select:false y SIN valor por defecto', HIDDEN.every((f) => new RegExp('\\n  ' + f + ': \\{ type: (String|Date|Number), select: false \\}').test(umBlock)) && !/default/.test(umBlock.replace(/\/\/[^\n]*/g, '')));
  t('privacidad: ninguna ruta de cliente recibe DNI ni modo (solo las /api/admin/dni-cbu/* los escriben)', (srv.match(/cbuMode: mode|\{ dni, dniSource: 'manual'/g) || []).length === 2 && !/req\.body\.(dni|cbuMode)/.test(srv.replace(block, '')));
  t('publicistas: las rutas nuevas NO están en su lista de permitidas', !/dni-cbu/.test(between(srv, 'const PUBLISHER_ADMIN_ALLOWED_PATHS = [', '];')));
  t('TDZ: las rutas nuevas están después de authMiddleware', srv.indexOf('// ===== #242 CBU POR DNI') > srv.indexOf('const authMiddleware = async'));

  // =====================================================================================================================
  // 9) Pedido a la IA de comprobantes: sin la función es el de siempre
  // =====================================================================================================================
  {
    const aiPath = path.join(root, 'src', 'services', 'comprobanteAiService.js');
    const posts = [];
    let aiMode = null; const fakeAxios = { post: async (url, b) => { posts.push(b); if (aiMode === 'broken') return { data: { stop_reason: 'end_turn', model: 'm', content: [{ type: 'text', text: 'no es json: documento_origen 20-12345678-6' }] } }; return { data: { stop_reason: 'end_turn', model: 'm', content: [{ type: 'text', text: JSON.stringify(Object.assign({ es_comprobante: true, confianza: 0.9, numero_operacion: '123456', numero_operacion_etiqueta: 'Nro', codigo_coelsa: null, monto: 1000, titular_origen: 'JUAN PEREZ', cbu_origen: null, titular_destino: 'NUESTRA SALA SA', cbu_destino: CBU_SP, banco: 'X', fecha: '01/12/2026', hora: null }, /documento_origen/.test(b.messages[0].content[1].text) ? (aiMode === 'garbage' ? { documento_origen: [fmtCuit(c20)], documento_destino: { cuit: fmtCuit(e30) } } : { documento_origen: fmtCuit(c20), documento_destino: fmtCuit(e30) }) : {})) }] } }; } };
    const m = { exports: {} };
    new Function('module', 'exports', 'require', read('src/services/comprobanteAiService.js'))(m, m.exports, (id) => (id === 'axios' ? fakeAxios : (id.endsWith('logger') ? { info() {}, warn() {}, error() {}, debug() {} } : require(id.startsWith('.') ? path.join(path.dirname(aiPath), id) : id)))); // eslint-disable-line no-new-func
    const AI = m.exports;
    process.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || 'test-key';
    const img = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const a = await AI.analyzeComprobante(img), b0 = await AI.analyzeComprobante(img, undefined), c = await AI.analyzeComprobante(img, { payerDoc: true }), d = await AI.analyzeComprobante(img, { payerDoc: 'true' });
    t('IA: sin pedirlo, el pedido no menciona documentos (texto y esquema de siempre) y la respuesta no trae `payerDocs`', a.ok && posts.length === 4 && !JSON.stringify(posts[0]).includes('documento_') && JSON.stringify(posts[0]) === JSON.stringify(posts[1]) && JSON.stringify(posts[0]) === JSON.stringify(posts[3]) && !('payerDocs' in a) && !('payerDocs' in d) && posts[0].messages[0].content[1].text === AI._docsRequest.PROMPT && typeof AI._docsRequest.PROMPT_DOCS === 'string' && !('output_config' in posts[0])); // PICAROJA: un solo texto, sin esquema de salida
    t('IA: con la función activa pide por separado documento_origen y documento_destino (obligatorios, pueden ser null)', c.ok && /documento_origen/.test(posts[2].messages[0].content[1].text) && /documento_destino/.test(posts[2].messages[0].content[1].text) && /"documento_origen": string\|null, "documento_destino": string\|null\}$/.test(posts[2].messages[0].content[1].text) && posts[2].messages[0].content[1].text === AI._docsRequest.PROMPT_DOCS && c.payerDocs.originDoc === fmtCuit(c20) && c.payerDocs.destDoc === fmtCuit(e30));
    t('IA: lo demás del pedido no cambia (mismo system, mismo modelo, mismo texto base al principio)', JSON.stringify(posts[2].system) === JSON.stringify(posts[0].system) && posts[2].model === posts[0].model && (() => { const B = posts[0].messages[0].content[1].text.split('\n'), Dl = posts[2].messages[0].content[1].text.split('\n'); return Dl.filter((l) => B.includes(l)).join('\n') === B.slice(0, -1).join('\n') && Dl[Dl.length - 1].startsWith(B[B.length - 1].slice(0, -1)) && Dl.length === B.length + 5; })() && posts[2].max_tokens === posts[0].max_tokens && Object.keys(posts[2]).join() === Object.keys(posts[0]).join()); // PICAROJA: los campos se intercalan (5 renglones) y se suman al final de la lista de claves
    t('IA: lo que decide hoy (monto, destino, N° de operación) sale igual con y sin documentos', ['amount', 'destCbu', 'destHolder', 'originHolder', 'operationNumber', 'isComprobante', 'confidence', 'paymentDate'].every((k) => JSON.stringify(a[k]) === JSON.stringify(c[k])));
    t('IA: los documentos NO quedan en el texto que se guarda con el comprobante', !/documento_|20-?12345678/.test(c.rawText) && /numero_operacion/.test(c.rawText));
    aiMode = 'garbage'; const g9 = await AI.analyzeComprobante(img, { payerDoc: true });
    t('IA: una lista o un objeto en documento_* no se toma como documento (solo texto o número entero)', g9.ok && g9.payerDocs.originDoc === null && g9.payerDocs.destDoc === null);
    aiMode = 'broken'; const e9 = await AI.analyzeComprobante(img, { payerDoc: true }), e9b = await AI.analyzeComprobante(img);
    t('IA: si la respuesta no se pudo leer, con documentos pedidos NO se devuelve el texto crudo (podría traer un documento); sin pedirlos, como siempre', e9.ok === false && e9.rawText === null && e9b.ok === false && /no es json/.test(e9b.rawText));
    aiMode = null;
  }

  // ---- 9b) #1173b: pedir documentos NUNCA puede dejar en error un comprobante que sin pedirlos se leía
  {
    const aiPath = path.join(root, 'src', 'services', 'comprobanteAiService.js'), aiSrc = read('src/services/comprobanteAiService.js');
    const good = { es_comprobante: true, confianza: 0.9, numero_operacion: '123456', monto: 1000, titular_origen: 'JUAN {PEREZ} "EL \\\\ JEFE"', cbu_origen: null, titular_destino: 'NUESTRA SALA SA', cbu_destino: CBU_SP, banco: 'X', fecha: '01/12/2026' };
    const withDocs = Object.assign({}, good, { documento_origen: fmtCuit(c20), documento_destino: fmtCuit(e30) });
    const loadAi = (src, reply) => { const st = { posts: [], warns: [] }; const m = { exports: {} };
      const ax = { post: async (url, b) => { st.posts.push(b); return { data: { stop_reason: 'end_turn', model: 'm', content: [{ type: 'text', text: reply(/documento_origen/.test(b.messages[0].content[1].text)) }] } }; } };
      new Function('module', 'exports', 'require', src)(m, m.exports, (id) => (id === 'axios' ? ax : (id.endsWith('logger') ? { info() {}, warn: (x) => st.warns.push(x), error() {}, debug() {} } : require(id.startsWith('.') ? path.join(path.dirname(aiPath), id) : id)))); // eslint-disable-line no-new-func
      return { AI: m.exports, st }; };
    const img = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
    const J = (docs) => JSON.stringify(docs ? withDocs : good);
    const shapes = {
      'dos objetos': (d) => J(d) + '\n' + JSON.stringify({ documento_origen: '27-99999999-9', documento_destino: null }),
      'objeto + frase': (d) => J(d) + '\nEl documento del ordenante figura como {CUIL} 27-99999999-9.',
      'frase + objeto en ```json + frase': (d) => 'Acá va:\n```json\n' + J(d) + '\n```\nListo {ok}.',
      'llaves y comillas dentro de strings + otro objeto': (d) => J(d) + ' {"nota": "a } b { c"}'
    };
    for (const [nombre, reply] of Object.entries(shapes)) {
      const on = loadAi(aiSrc, reply), off = loadAi(aiSrc, reply);
      const x = await on.AI.analyzeComprobante(img, { payerDoc: true }), y = await off.AI.analyzeComprobante(img);
      t('IA (#1173b) ' + nombre + ': con documentos pedidos se lee el PRIMER objeto (monto, destino y documentos del primero; nada del resto queda guardado)', x.ok === true && x.amount === 1000 && x.operationNumber === '123456' && x.payerDocs.originDoc === fmtCuit(c20) && x.payerDocs.destDoc === fmtCuit(e30) && !/documento_|99999999|12345678/.test(String(x.rawText)) && x.originHolder === good.titular_origen);
      const mutd = loadAi(mut(aiSrc, 'if (!parsed && wantDocs) parsed = firstJsonObject(raw);', ''), reply); const z = await mutd.AI.analyzeComprobante(img, { payerDoc: true });
      t('IA (#1173b) ' + nombre + ': mutación sin la lectura del primer objeto → se nota', z.ok === false && z.rawText === null);
      t('IA (#1173b) ' + nombre + ': SIN pedir documentos el resultado es el de siempre (el camino apagado no usa la lectura nueva)', JSON.stringify(y) === JSON.stringify(await loadAi(mut(aiSrc, 'if (!parsed && wantDocs) parsed = firstJsonObject(raw);', ''), reply).AI.analyzeComprobante(img)) && !('payerDocs' in y));
    }
    const F = loadAi(aiSrc, () => '').AI._docsRequest.firstJsonObject;
    const okO = '{"es_comprobante":true,"monto":1,"titular_origen":"a } b { c \\" d"}';
    t('IA (#1173c) lector: primer objeto de PRIMER NIVEL con `es_comprobante`; ignora llaves sueltas, objetos sin la clave, listas y texto sin objeto', JSON.stringify(F('x {no json} {"a":{"b":"}"}} ' + okO + ' {"es_comprobante":false}')) === okO && F('{"a":1} {"b":2}') === null && F('[1,2]') === null && F('sin nada') === null && F(null) === null && F('{"es_comprobante": "sin cerrar') === null);
    t('IA (#1173c) lector: externo TRUNCADO ⇒ null (nunca el objeto anidado, aunque traiga la clave)', F('{"borrador": {"es_comprobante": true, "monto": 5}, "resto": "se cortó') === null && F('{"x": 1, "dentro": {"es_comprobante": true}') === null && F('{"envuelto": {"es_comprobante": true}}') === null);
    t('IA (#1173c) lector: borrador sin la clave + corrección ⇒ la corrección; dos lecturas completas ⇒ la primera', JSON.stringify(F('{"borrador": "monto 5"}\n{"es_comprobante": true, "monto": 7}')) === '{"es_comprobante":true,"monto":7}' && F('{"es_comprobante": true, "monto": 1}{"es_comprobante": true, "monto": 2}').monto === 1);
    const srcNoKey = mut(aiSrc, " && Object.prototype.hasOwnProperty.call(o, 'es_comprobante')) return o;", ') return o;');
    t('mutación (#1173c): sin exigir `es_comprobante` → se nota (devuelve el borrador)', JSON.stringify(loadAi(srcNoKey, () => '').AI._docsRequest.firstJsonObject('{"borrador": "monto 5"}\n{"es_comprobante": true, "monto": 7}')) === '{"borrador":"monto 5"}');
    // rawText por LISTA BLANCA con documentos pedidos
    const S = loadAi(aiSrc, () => '').AI._docsRequest.safeRawText;
    t('IA (#1173c) rawText: solo claves conocidas con valores escalares; lista / envuelto / anidado ⇒ null', S({ es_comprobante: true, monto: 5, titular_origen: 'A', documento_origen: '20-1', nota: 'dni 12345678', cualquiera: 1, banco: null }) === '{"es_comprobante":true,"monto":5,"titular_origen":"A","banco":null}' && S([{ es_comprobante: true }]) === null && S({ comprobante: { es_comprobante: true } }) === null && S({ es_comprobante: true, monto: 5, extra: ['20-12345678-6'] }) === null && S(null) === null && S('texto') === null && S({ es_comprobante: true, monto: NaN }) === '{"es_comprobante":true}');
    const rawCase = async (src, reply) => (await loadAi(src, reply).AI.analyzeComprobante(img, { payerDoc: true }));
    const extraReply = () => JSON.stringify(Object.assign({}, withDocs, { observacion: 'el DNI del ordenante es 12345678', documentos: null }));
    const r1 = await rawCase(aiSrc, extraReply), r2 = await rawCase(aiSrc, () => JSON.stringify([withDocs])), r3 = await rawCase(aiSrc, () => JSON.stringify({ comprobante: withDocs })), r4 = await rawCase(aiSrc, () => JSON.stringify(Object.assign({}, withDocs, { detalle: { documento: fmtCuit(c20) } })));
    t('IA (#1173c) rawText (pedido real): una clave que NO es de las de siempre (con un DNI adentro) no se guarda; lo demás sí', r1.ok && !/observacion|12345678|documento/.test(r1.rawText) && /"numero_operacion":"123456"/.test(r1.rawText) && r1.payerDocs.originDoc === fmtCuit(c20));
    t('IA (#1173c) rawText (pedido real): lista, envuelto o con algo anidado ⇒ rawText null (nunca el crudo)', r2.rawText === null && r3.rawText === null && r4.rawText === null && r4.amount === 1000);
    const srcRaw = mut(aiSrc, 'rawOut = safeRawText(parsed);', 'rawOut = JSON.stringify(parsed);');
    t('mutación (#1173c): rawText sin lista blanca → se nota', /12345678/.test((await rawCase(srcRaw, extraReply)).rawText) && /12345678/.test(String((await rawCase(srcRaw, () => JSON.stringify({ comprobante: withDocs }))).rawText)));
    t('IA (#1173c) rawText: SIN documentos pedidos queda el texto crudo de siempre', (await loadAi(aiSrc, extraReply).AI.analyzeComprobante(img)).rawText === extraReply());
    // ancla faltante ⇒ NO tira al arrancar: degrada (no pide documentos) y avisa UNA vez
    const noAnchor = mut(aiSrc, "const _DOCS_A2 = ' \"banco\": string|null, \"fecha\": string|null}';", "const _DOCS_A2 = ' \"banco\": OTRO TEXTO}';");
    const dg = loadAi(noAnchor, () => J(false)); const g1 = await dg.AI.analyzeComprobante(img, { payerDoc: true }), g2 = await dg.AI.analyzeComprobante(img, { payerDoc: true }), g3 = await dg.AI.analyzeComprobante(img);
    t('IA (#1173b) ancla faltante: el módulo carga, NO pide documentos (pedido de siempre, byte a byte), lee el comprobante y avisa una sola vez', dg.AI._docsRequest.PROMPT_DOCS === null && g1.ok === true && g1.amount === 1000 && !('payerDocs' in g1) && g2.ok === true && JSON.stringify(dg.st.posts[0]) === JSON.stringify(dg.st.posts[2]) && !/documento_/.test(JSON.stringify(dg.st.posts[0])) && dg.st.warns.filter((w) => /no se encontraron las anclas/.test(w)).length === 1 && g3.ok === true);
    const P = loadAi(aiSrc, () => J(true)).AI._docsRequest; const tail = P.PROMPT_DOCS.slice(P.PROMPT_DOCS.indexOf('Respondé ÚNICAMENTE'));
    t('IA (#1173b) pedido coherente: las dos viñetas van ANTES de la instrucción final, UNA sola instrucción final y la lista de claves con todas', P.PROMPT_DOCS.indexOf('- documento_origen:') > 0 && P.PROMPT_DOCS.indexOf('- documento_destino:') < P.PROMPT_DOCS.indexOf('Respondé ÚNICAMENTE') && P.PROMPT_DOCS.indexOf('- documento_origen:') < P.PROMPT_DOCS.indexOf('- documento_destino:') && (P.PROMPT_DOCS.match(/Respondé ÚNICAMENTE/g) || []).length === 1 && /"documento_origen": string\|null, "documento_destino": string\|null\}$/.test(tail) && /"cbu_destino"/.test(tail) && !/además|sumá/i.test(P.PROMPT_DOCS.replace(P.PROMPT, '')));
  }

  // =====================================================================================================================
  // 10) Llave, panel y versiones
  // =====================================================================================================================
  // PICAROJA: no hay `featureFlags`. La llave es `Config['dniCbu'].enabled`; sin nada guardado = apagada (de fábrica).
  { const Z = mkWorld({ cfgs: { cbu: JSON.parse(JSON.stringify(NORMAL)) }, users: [{ id: 'u-in', username: 'x', role: 'user', dni: '45000000', dniSource: 'bank', cbuMode: 'special' }] });
    t('llave: APAGADA de fábrica (sin Config[dniCbu] nadie ve el especial, ni forzado a mano) y sin archivo de llaves', (await Z.X._dniCbuKeyOn()) === false && (await Z.X._cbuForUser('u-in')).special === false && Z.W.reads.user === 0 && !fs.existsSync(path.join(root, 'src', 'services', 'featureFlags.js')) && D.normalizeConfig(null).enabled === false); }
  const adm = read('public/adminprivado2026/admin.js'), html = read('public/adminprivado2026/index.html');
  const admBlock = between(adm, '// ====== #242 CBU por DNI', '// ====== fin #242 CBU por DNI ======');
  t('panel: bloque delimitado; con la llave apagada el cartel no pide nada', admBlock.length > 3000 && /if \(!_dniCbuUi\(\) \|\| !_dniCbuCanView\(\)\) return;/.test(admBlock) && /if \(!form \|\| !\(currentAdmin && currentAdmin\.role === 'admin'\)\) \{ hide\(\); return; \}/.test(admBlock)); // PICAROJA: la tarjeta ES la llave ⇒ el admin general la ve siempre
  t('panel: nada del cliente dentro de un onclick (botones por data-*) y todo dato pintado con escapeHtml', !/onclick=/.test(admBlock) && /data-dc-user="\$\{uid\}"/.test(admBlock) && /const uid = escapeHtml\(c\.userId\)/.test(admBlock) && !/\$\{c\.(dni|modeBy|username)\}/.test(admBlock) && !/\$\{a\.(username|dniMasked)\}/.test(admBlock));
  t('panel: el cartel dice CBU ESPECIAL y por qué; la tarjeta y el cartel nacen ocultos', /🏦 CBU ESPECIAL/.test(admBlock) && /asignado A MANO/.test(admBlock) && /su DNI entra en el rango/.test(admBlock) && /id="dniCbuForm" style="display:none;margin-bottom:14px;"/.test(html) && /id="chatDniCbuBanner" style="display:none;"/.test(html));
  t('panel: enganches (cartel al abrir el chat, se limpia al cambiar, distintivo en Usuarios, tarjeta con la llave)', /renderDniCbuBanner\(userId\);/.test(adm) && /getElementById\('chatDniCbuBanner'\); if \(_db\)/.test(adm) && /\$\{vipBadge\}\$\{dniCbuBadgeHtml\(user\)\}/.test(adm) && /try \{ loadDniCbuCard\(\); \} catch \(_\) \{\}/.test(adm) && /const role = currentAdmin\?\.role;\n    try \{ loadDniCbuState\(\); \} catch \(_\) \{\}/.test(adm));
  t('panel: funciones del HTML exportadas a window', ['saveDniCbuCard', 'dniCbuBackfill'].every((f) => new RegExp('onclick="' + f + '\\(\\)"').test(html) && new RegExp('window\\.' + f + ' = ' + f).test(adm)));
  {
    // el bloque del panel EJECUTADO con un DOM mínimo
    const esc = (x) => String(x || '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const mkPanel = (features, role) => {
      const st = { fetches: [], banner: { style: { display: 'x' }, innerHTML: 'x', querySelector: () => null, contains: () => false } };
      const doc = { addEventListener() {}, getElementById: (id) => (id === 'chatDniCbuBanner' ? st.banner : null) };
      const card = { userId: 'u"><img src=x onerror=alert(1)>', username: 'x', active: true, special: true, why: 'dni', mode: 'special', modeBy: 'depositor:<script>alert(2)</script>', modeAt: null, dni: '45111222', dniSource: 'bank', dniAt: null, inRange: true, prev: { dni: '41000000', source: 'comprobante' }, other: { dni: '33444555', source: '<b>x</b>', count: 2 }, range: { desde: 40000000, hasta: 60000000 }, specialLast4: '20"19', can: { mode: true, admin: true } };
      const X = new Function('document', 'window', 'escapeHtml', 'authFetch', 'showToast', 'currentAdmin', 'activeConversationId', '_featuresCache', 'confirm', 'prompt', admBlock + '\nreturn { _dniCbuBannerHtml, dniCbuBadgeHtml, _dniFmt, renderDniCbuBanner, loadDniCbuCard, loadDniCbuState };')(doc, {}, esc, async (u) => { st.fetches.push(u); return { ok: true, json: async () => (u === '/api/admin/dni-cbu/state' ? { success: true, on: features.dniCbu === true } : (u === '/api/admin/dni-cbu/config' ? { config: {} } : { card })) }; }, () => {}, { role }, 'u1', undefined, () => true, () => null); // eslint-disable-line no-new-func
      return { X, st, card };
    };
    // PICAROJA: el panel pregunta UNA vez al entrar (`/state`); después, apagado, abrir chats no pide nada.
    let Pn = mkPanel({ dniCbu: false }, 'admin'); await Pn.X.renderDniCbuBanner('u1');
    t('panel (ejecutado): antes de saber si está prendido, el cartel no pide nada', Pn.st.fetches.length === 0);
    await Pn.X.loadDniCbuState(); await Pn.X.renderDniCbuBanner('u1'); await Pn.X.renderDniCbuBanner('u1');
    t('panel (ejecutado): con la llave apagada, una sola consulta al entrar (/state); el cartel no pide nada y queda oculto', Pn.st.fetches.join() === '/api/admin/dni-cbu/state' && Pn.st.banner.style.display === 'none' && Pn.st.banner.innerHTML === '');
    for (const rol of ['comunidad', 'publisher_admin', 'rolnuevo']) { Pn = mkPanel({ dniCbu: true }, rol); await Pn.X.loadDniCbuState(); await Pn.X.renderDniCbuBanner('u1'); await Pn.X.loadDniCbuCard();
      t('panel (ejecutado): un rol que no lo ve (' + rol + ') no pide nada (ni el estado, ni el cartel, ni la tarjeta)', Pn.st.fetches.length === 0); }
    Pn = mkPanel({ dniCbu: true }, 'cajero'); await Pn.X.loadDniCbuState(); await Pn.X.renderDniCbuBanner('u1'); await Pn.X.loadDniCbuCard();
    t('panel (ejecutado, PICAROJA): el rol `cajero` ve el cartel pero no pide la tarjeta de configuración', Pn.st.fetches.join() === '/api/admin/dni-cbu/state,/api/admin/dni-cbu/user/u1' && Pn.st.banner.style.display === 'block');
    Pn = mkPanel({ dniCbu: true }, 'depositor'); await Pn.X.loadDniCbuState(); Pn.st.fetches.length = 0; await Pn.X.renderDniCbuBanner('u1');
    const htmlB = Pn.st.banner.innerHTML;
    t('panel (ejecutado): el cajero ve el cartel con el motivo, el DNI con puntos, el "otro documento" y los 3 botones de modo', Pn.st.fetches.join() === '/api/admin/dni-cbu/user/u1' && Pn.st.banner.style.display === 'block' && /🏦 CBU ESPECIAL<\/strong> — su DNI entra en el rango/.test(htmlB) && /45\.111\.222/.test(htmlB) && /33\.444\.555/.test(htmlB) && (htmlB.match(/data-dc-mode="/g) || []).length === 3 && /Borrar DNI/.test(htmlB));
    t('panel (ejecutado): nada de lo que viene del server se pinta sin escapar', !/<img|<script|<b>x/.test(htmlB) && /data-dc-user="u&quot;&gt;&lt;img/.test(htmlB));
    {
      const info = { innerHTML: '' };
      const Xc = new Function('document', 'window', 'escapeHtml', 'authFetch', 'showToast', 'currentAdmin', 'activeConversationId', '_featuresCache', 'confirm', 'prompt', admBlock + '\nreturn { _dniCbuCardInfo };')({ addEventListener() {}, getElementById: (id) => (id === 'dniCbuInfo' ? info : null) }, {}, esc, async () => ({}), () => {}, { role: 'admin' }, 'u1', { dniCbu: true }, () => true, () => null); // eslint-disable-line no-new-func
      Xc._dniCbuCardInfo({ config: { enabled: true, complete: true }, own: { manual: 0, auto: 0 }, warnings: ['No hay ningún documento NUESTRO <b>'], sharedMax: 3, alerts: [{ kind: 'other', at: null, username: 'pepe<', dniMasked: '••.•••.555', count: 3 }, { kind: 'shared', at: null, username: 'ana', dniMasked: '••.•••.999', count: 3, source: 'bank' }] });
      t('panel (ejecutado): la tarjeta muestra el aviso de documentos NUESTROS, cuántos hay y los dos tipos de alerta, todo escapado', /No hay ningún documento NUESTRO &lt;b&gt;/.test(info.innerHTML) && /0<\/b> cargados acá \+ <b>0<\/b> detectados solos/.test(info.innerHTML) && /pepe&lt;<\/b> le llegó 3 veces el mismo documento DISTINTO/.test(info.innerHTML) && /ya está en 3 cuentas: no se le asignó solo a <b>ana/.test(info.innerHTML));
    }
    t('panel (ejecutado): distintivo de la lista solo con `cbuSpecial` válido', /CBU ESPECIAL/.test(Pn.X.dniCbuBadgeHtml({ cbuSpecial: 'dni' })) && /Asignado a mano/.test(Pn.X.dniCbuBadgeHtml({ cbuSpecial: 'manual' })) && Pn.X.dniCbuBadgeHtml({ cbuSpecial: '<x>' }) === '' && Pn.X.dniCbuBadgeHtml({}) === '' && Pn.X.dniCbuBadgeHtml(null) === '' && Pn.X._dniFmt('9500000') === '9.500.000');
  }
  {
    // #242d: la recorrida que el server corta (503 OWN_UNKNOWN) muestra ESE texto y no un "Listo: 0 transferencias"
    const escB = (x) => String(x || '');
    const runBf = async (src0) => { let calls = 0; const toasts = []; const stEl = { textContent: '' }; const Xb = new Function('document', 'window', 'escapeHtml', 'authFetch', 'showToast', 'currentAdmin', 'activeConversationId', '_featuresCache', 'confirm', 'prompt', (src0 || admBlock) + '\nreturn { dniCbuBackfill };')({ addEventListener() {}, getElementById: (id) => (id === 'dniCbuState' ? stEl : null) }, {}, escB, async (u) => (/backfill/.test(u) ? (calls++, { ok: false, status: 503, json: async () => ({ code: 'OWN_UNKNOWN', error: 'Todavía no se pudieron leer del banco los documentos NUESTROS', more: true, next: 'n' + calls }) }) : { ok: false, json: async () => ({}) }), (m, k) => toasts.push([m, k]), { role: 'admin' }, 'u1', undefined, () => true, () => null); await Xb.dniCbuBackfill(); return { toasts, stEl, calls }; }; // eslint-disable-line no-new-func
    const bfp = await runBf();
    t('#242d panel: recorrida cortada por el server ⇒ se ve el motivo (aviso de error + estado) y NO un "Listo"', bfp.toasts.length === 1 && bfp.toasts[0][1] === 'error' && /documentos NUESTROS/.test(bfp.toasts[0][0]) && /La recorrida se cortó/.test(bfp.stEl.textContent) && !bfp.toasts.some((x) => /^Listo/.test(x[0])));
    t('#242d-B4 panel: tras un error NO se sigue pidiendo aunque la respuesta traiga `more` / `next` (un solo pedido)', bfp.calls === 1);
    t('mutación (#242d-B4 panel): sin el `break` tras el fallo sigue pidiendo → se nota', (await runBf(mut(admBlock, "failed = j.error || 'No se pudo recorrer'; break; }", "failed = j.error || 'No se pudo recorrer'; }"))).calls > 1);
    const bfm = await runBf(mut(admBlock, "if (failed) { if (st)", "if (false) { if (st)"));
    t('mutación (#242d panel): sin ese corte el "Listo" tapa el error → se nota', bfm.toasts.some((x) => /^Listo/.test(x[0])));
  }
  t('panel: versión del SW del panel v341', /CACHE_VERSION = 'v341'/.test(read('public/admin-sw.js')));
  // #1176 (owner 2026-12-15): TODO lo de BANCO / CBU en 🏛️ Bancos — Configuración (CBU que ve el cliente, hgcash, reenvío, movimientos, banco con fallas).
  {
    const iBanks = html.indexOf('<section id="banksConfigSection"'), iCmd = html.indexOf('<section id="commandsSection"');
    const secEnd = (i) => html.indexOf('</section>', i);
    const inSec = (id, i0) => { const k = html.indexOf('id="' + id + '"'); return k > i0 && k < secEnd(i0); };
    const moved = ['cbuBank', 'cbuTitular', 'cbuNumber', 'cbuAlias', 'hgcashConfigForm', 'hgcashFanoutBox', 'hgcashMovementsPanel', 'hgcashMovBody', 'hgcashBalanceVal', 'bankOutageForm', 'bankOutageHistory'];
    t('#1176: las tarjetas de banco / CBU están dentro de 🏛️ Bancos — Configuración, una sola vez y fuera de COMANDOS', moved.every((id) => inSec(id, iBanks) && !inSec(id, iCmd) && html.split('id="' + id + '"').length === 2));
    t('#1176: la API de 1girox (plataforma de juego) sigue en COMANDOS', inSec('giroxCredBox', iCmd) && !inSec('giroxCredBox', iBanks));
    const ord = ['cbuBank', 'dniCbuForm', 'banksForm', 'hgAccountsForm', 'hgcashConfigForm', 'finproForm', 'hgcashMovementsPanel', 'bankOutageForm'].map((id) => html.indexOf('id="' + id + '"'));
    t('#1176: orden en Bancos: CBU → 🪪 CBU por DNI → Bancos automáticos → hgcash → Finpro → movimientos → banco con fallas', ord.every((x, i) => x > 0 && (i === 0 || x > ord[i - 1])));
    const bLoader = (adm.match(/async function loadBanksConfigSection\(\) \{[\s\S]*?\n\}/) || [''])[0];
    const iLoader = (adm.match(/async function loadInstallBonusPct\(\) \{[\s\S]*?\n\}/) || [''])[0];
    const cLoader = (adm.match(/async function loadCBUConfig\(\) \{[\s\S]*?\n\}/) || [''])[0];
    t('#1176: el cargador de Bancos carga CBU, hgcash y banco con fallas; COMANDOS ya no', /loadCBUConfigOnly\(\)/.test(bLoader) && /loadHgcashConfig\(\)/.test(bLoader) && /loadBankOutage\(\)/.test(bLoader) && !/loadBankOutage\(/.test(iLoader) && !/loadHgcashConfig\(|cbuBank/.test(cLoader) && /loadGiroxCredentials\(\)/.test(cLoader));
    t('#1176: el refresco en vivo de los movimientos mira 🏛️ Bancos — Configuración', /function _hgcashPanelVisible\(\) \{\s*const sec = document\.getElementById\('banksConfigSection'\)/.test(adm));
    t('#1176: ningún texto del server manda a COMANDOS para el banco automático', !/Comandos → Banco automático/.test(read('server.js')));
  }
  // #1175 (réplica #245, owner): todo lo de BANCO / CBU se activa en 🏛️ Bancos — Configuración, no en COMANDOS.
  {
    const iBanks = html.indexOf('<section id="banksConfigSection"'), iCmd = html.indexOf('<section id="commandsSection"');
    const secEnd = (i) => html.indexOf('</section>', i);
    const iForm = html.indexOf('id="dniCbuForm"');
    t('#1175: la tarjeta 🪪 CBU por DNI está dentro de 🏛️ Bancos — Configuración (y una sola vez)', iBanks > 0 && iForm > iBanks && iForm < secEnd(iBanks) && html.split('id="dniCbuForm"').length === 2);
    t('#1175: COMANDOS ya no tiene la tarjeta (solo el aviso 🆕 que apunta a Bancos)', iCmd > 0 && !(iForm > iCmd && iForm < secEnd(iCmd)) && /se prende en la tarjeta <b>🪪 CBU por DNI<\/b> de <a href="#" onclick="switchSection\('banksConfig'\)/.test(html));
    const bLoader = (adm.match(/async function loadBanksConfigSection\(\) \{[\s\S]*?\n\}/) || [''])[0];
    const cLoader = (adm.match(/async function loadInstallBonusPct\(\) \{[\s\S]*?\n\}/) || [''])[0];
    t('#1175: el cargador de Bancos — Configuración carga la tarjeta; el de COMANDOS ya no (solo el estado del aviso)', /try \{ loadDniCbuCard\(\); \} catch \(_\) \{\}/.test(bLoader) && !/loadDniCbuCard\(/.test(cLoader) && /try \{ loadDniCbuNewState\(\); \} catch \(_\) \{\}/.test(cLoader));
    t('#1175: Bancos — Configuración solo para el admin general', /section === 'banksConfig'\) \{ if \(currentAdmin\?\.role !== 'admin'\)/.test(adm));
    t('#1175: ningún texto manda a COMANDOS para el CBU por DNI', !/COMANDOS → 🪪 CBU por DNI/.test(read('server.js')) && /apagado \(🏛️ Bancos — Configuración → 🪪 CBU por DNI\)/.test(read('server.js')));
  }
  t('PWA: no se tocó (sigue en v758 y no conoce el DNI ni el modo en NINGÚN archivo de la app)', /CACHE_VERSION = 'v758'/.test(read('public/firebase-messaging-sw.js')) && !/dniCbu|cbuMode|cbuSpecial|dni-cbu/.test(fs.readdirSync(path.join(root, 'public', 'js')).filter((x) => x.endsWith('.js')).map((x) => read('public/js/' + x)).join('\n') + read('public/index.html') + read('public/firebase-messaging-sw.js')));
  // =====================================================================================================================
  // 11) #1177 (réplica #244) — HASTA 3 CUENTAS ESPECIALES con tope diario / mensual y rotación
  // =====================================================================================================================
  {
    const CBU_S2 = mkCbu('0110599', '4000000123456'), CBU_S3 = mkCbu('0720001', '8800000777771');
    const acc = (o) => Object.assign({ titular: 'TIT', banco: 'B' }, o);
    const good3 = { enabled: true, desde: '40000000', hasta: '60000000', onAllFull: 'normal', accounts: [acc({ cbu: CBU_SP, alias: 'cuenta.especial', limitDay: '3.000.000' }), acc({ cbu: CBU_S2, limitDay: 1000, limitMonth: '20000' }), acc({ cbu: CBU_S3, alias: 'tercera.cta' })] };
    let p = D.parseConfig(good3);
    t('#1177 config: 3 cuentas con claves s1..s3, topes leídos ("3.000.000" = 3000000), sin tope = null, y la 1ª repetida arriba', p.ok && p.value.accounts.map((a) => a.key).join() === 's1,s2,s3' && p.value.accounts[0].limitDay === 3000000 && p.value.accounts[0].limitMonth === null && p.value.accounts[1].limitMonth === 20000 && p.value.cbu === CBU_SP && p.value.onAllFull === 'normal');
    p = D.parseConfig(Object.assign({}, good3, { accounts: [acc({ cbu: CBU_SP }), { cbu: '', titular: '', banco: '', alias: '' }, acc({ cbu: CBU_S3 })] }));
    t('#1177 config: una fila vacía en el medio NO corre la clave de la de abajo (la fila 3 sigue siendo s3)', p.ok && p.value.accounts.map((a) => a.key).join() === 's1,s3');
    all('#1177 config: rechazos', [
      !D.parseConfig(Object.assign({}, good3, { accounts: [acc({ cbu: CBU_SP }), acc({ cbu: CBU_SP })] })).ok,                                  // mismo CBU dos veces
      !D.parseConfig(Object.assign({}, good3, { accounts: [acc({ cbu: CBU_SP, alias: 'mismo.alias' }), acc({ cbu: CBU_S2, alias: 'Mismo.Alias' })] })).ok,
      !D.parseConfig(Object.assign({}, good3, { accounts: [acc({ cbu: CBU_SP, limitDay: 'abc' })] })).ok,
      !D.parseConfig(Object.assign({}, good3, { accounts: [acc({ cbu: CBU_SP, limitDay: -5 })] })).ok,
      !D.parseConfig(Object.assign({}, good3, { accounts: [acc({ cbu: CBU_SP, limitMonth: 1.5 })] })).ok,
      !D.parseConfig(Object.assign({}, good3, { accounts: [acc({ cbu: CBU_SP, paused: true })] })).ok,                                          // todas pausadas y activado
      !D.parseConfig(Object.assign({}, good3, { onAllFull: 'otra' })).ok,
      !D.parseConfig(Object.assign({}, good3, { accounts: [acc({ cbu: CBU_SP }), acc({ cbu: CBU_S2 }), acc({ cbu: CBU_S3 }), acc({ cbu: CBU_HG })] })).ok, // 4 cuentas
      !D.parseConfig(Object.assign({}, good3, { accounts: [acc({ cbu: CBU_SP }), acc({ cbu: CBU_S2, titular: '' })] })).ok,                     // sin titular
      !D.parseConfig(Object.assign({}, good3, { accounts: [acc({ cbu: CBU_SP }), acc({ cbu: CBU_ALL })] }), { taken: [CBU_ALL] }).ok,             // una es el CBU de todos
      !D.parseConfig(Object.assign({}, good3, { accounts: 'x' })).ok,
      !D.parseConfig(Object.assign({}, good3, { accounts: [acc({ cbu: CBU_SP, paused: 'si' })] })).ok
    ]);
    t('#1177 config: pausar una (no todas) se puede, y lo que queda ARRIBA es la 1ª sin pausar (lo que lee un server viejo)', (() => { const q = D.parseConfig(Object.assign({}, good3, { accounts: [acc({ cbu: CBU_SP, paused: true }), acc({ cbu: CBU_S2 })] })); return q.ok && q.value.cbu === CBU_S2; })());
    all('#1177 (auditoría L1 del origen): tope — puntos solo de miles; decimales rechazados', [D.parseLimit('3.000.000') === 3000000, D.parseLimit('3000000') === 3000000, D.parseLimit('$ 500') === 500, Number.isNaN(D.parseLimit('3000000.00')), Number.isNaN(D.parseLimit('1.5')), Number.isNaN(D.parseLimit('30.00')), D.parseLimit('') === null, D.parseLimit(0) === null]);
    t('#1177 (auditoría L7 del origen): una fila sin CBU ni alias es vacía (titular / tope sueltos se ignoran; así se saca una cuenta)', (() => { const q = D.parseConfig(Object.assign({}, good3, { accounts: [acc({ cbu: CBU_SP }), acc({ cbu: '', limitDay: 5 })] })); return q.ok && q.value.accounts.length === 1; })());
    t('#1177 config: forma vieja apagada con titular y sin CBU se sigue pudiendo guardar', D.parseConfig({ enabled: false, titular: 'X' }).ok);

    const C = D.normalizeConfig(D.parseConfig(good3).value);
    t('#1177 lectura: cuentas y "al tope"; lo de arriba = la 1ª sin pausar', C.active && C.accounts.length === 3 && C.onAllFull === 'normal' && C.cbu === CBU_SP);
    const Cp = D.normalizeConfig(Object.assign({}, D.parseConfig(good3).value, { accounts: D.parseConfig(good3).value.accounts.map((a, i) => Object.assign({}, a, { paused: i === 0 })) }));
    t('#1177 lectura: con la 1ª pausada, lo de arriba es la 2ª (y la 1ª sigue en la lista)', Cp.cbu === CBU_S2 && Cp.accounts.length === 3);
    const Cl = D.normalizeConfig({ enabled: true, desde: 40000000, hasta: 60000000, cbu: CBU_SP, titular: 'T', banco: 'B' });
    t('#1177 lectura: lo guardado con la forma vieja (#1173) es la cuenta s1, sin topes', Cl.active && Cl.accounts.length === 1 && Cl.accounts[0].key === 's1' && Cl.accounts[0].limitDay === null);
    t('#1177 lectura: una cuenta rota se descarta y todas pausadas ⇒ no activa', D.normalizeConfig(Object.assign({}, D.parseConfig(good3).value, { accounts: [{ key: 's1', cbu: '1', titular: 'T', banco: 'B' }] })).active === false && D.normalizeConfig(Object.assign({}, D.parseConfig(good3).value, { accounts: D.parseConfig(good3).value.accounts.map((a) => Object.assign({}, a, { paused: true })) })).active === false);

    // rotación (sin estado)
    const U = (day, month) => ({ day: day || {}, month: month || {} });
    all('#1177 rotación: cuál se muestra', [
      D.pickAccount(C, U()).acct.key === 's1',
      D.pickAccount(C, U({ s1: 2999999 })).acct.key === 's1',
      D.pickAccount(C, U({ s1: 3000000 })).acct.key === 's2',                         // llegó al tope diario ⇒ la siguiente
      D.pickAccount(C, U({ s1: 3000000 }, { s2: 20000 })).acct.key === 's3',          // la 2ª llegó al tope MENSUAL
      D.pickAccount(C, U({ s1: 3000000, s2: 1000, s3: 1e9 })).acct.key === 's3',      // la 3ª no tiene tope: nunca se llena
      D.pickAccount(C, null).acct.key === 's1' && D.pickAccount(C, null).unknown === true, // sin lectura ⇒ la primera
      D.pickAccount(Cp, U()).acct.key === 's2'                                        // pausada: se saltea
    ]);
    const C2 = D.normalizeConfig(Object.assign({}, D.parseConfig(good3).value, { accounts: D.parseConfig(good3).value.accounts.slice(0, 2) }));
    let pk = D.pickAccount(C2, U({ s1: 3000000, s2: 1000 }));
    t('#1177 todas al tope + "CBU de todos" ⇒ ninguna (full)', pk.acct === null && pk.full === true);
    const C2r = Object.assign({}, C2, { onAllFull: 'restart' });
    pk = D.pickAccount(C2r, U({ s1: 3000000, s2: 1000 }));
    t('#1177 todas al tope + "otra vuelta" ⇒ vuelve la 1ª en la vuelta 2', pk.acct.key === 's1' && pk.lap === 2);
    pk = D.pickAccount(C2r, U({ s1: 6000000, s2: 1500 }));
    t('#1177 vuelta 2: la 1ª llena otra vez ⇒ la 2ª (que todavía no completó su 2º tope)', pk.acct.key === 's2' && pk.lap === 2);
    pk = D.pickAccount(C2r, U({ s1: 3000000, s2: 1000 }, { s2: 20000 }));
    t('#1177 (auditoría M2 del origen): con "otra vuelta", una cuenta con el MES lleno no vuelve (va la que tiene mes libre)', pk.acct.key === 's1' && pk.lap === 2);
    const C2m = Object.assign({}, C2r, { accounts: C2r.accounts.map((a) => Object.assign({}, a, { limitMonth: 1000 })) });
    pk = D.pickAccount(C2m, U({ s1: 3000000, s2: 1000 }, { s1: 1000, s2: 1000 }));
    t('#1177 (auditoría M2 del origen): todas con el MES lleno ⇒ ninguna aunque esté elegido "otra vuelta" (monthFull)', pk.acct === null && pk.full === true && pk.monthFull === true);
    t('mutación (M2): multiplicar el mensual por la vuelta → se nota', loadSvc(mut(svcSrc, "  const cand = usable.filter((a) => !monthFull(a, usage));", "  const cand = usable;")).pickAccount(C2m, U({ s1: 3000000, s2: 1000 }, { s1: 1000, s2: 1000 })).acct !== null);
    t('mutación: rotación que no saltea las pausadas → se nota', loadSvc(mut(svcSrc, "filter((a) => a && a.cbu && !a.paused)", "filter((a) => a && a.cbu)")).pickAccount(Cp, U()).acct.key === 's1');
    t('mutación: rotación que ignora el tope mensual → se nota', loadSvc(mut(svcSrc, "  return a.limitMonth != null && month >= a.limitMonth;", '  return false;')).pickAccount(C, U({ s1: 3000000 }, { s2: 20000 })).acct.key === 's2');

    // a qué cuenta cuenta una carga (reglas puras; acá el server pasa origen null)
    const at = (o) => D.attributeDeposit(Object.assign({ cfg: C, origin: null, special: true, shownKey: 's2' }, o));
    all('#1177 a qué cuenta va una carga manual', [
      at() === 's2',
      at({ movementId: 'm1' }) === null,                       // vinculada a una transferencia de un banco con API
      at({ origin: 'hgcash' }) === null,
      at({ compKey: 's3' }) === 's3',                           // el comprobante manda
      at({ special: false }) === null,                          // no le corresponde el especial y no mandó comprobante al especial
      at({ special: false, compKey: 's1' }) === 's1',           // pero si mandó comprobante a una especial, cuenta
      at({ shownKey: null }) === 's1' && at({ shownKey: 's9' }) === 's1',
      at({ compKey: 's9' }) === 's2',                           // comprobante a una cuenta que ya no existe: no vale
      D.attributeDeposit({ cfg: Object.assign({}, C, { active: false }), origin: null, special: true }) === null
    ]);
    t('mutación: contar las cargas vinculadas a un banco con API → se nota', loadSvc(mut(svcSrc, '  if (x.movementId) return null;\n', '')).attributeDeposit({ cfg: C, origin: null, special: true, shownKey: 's1', movementId: 'm' }) === 's1');
    const raw = { day: { ['s1|' + CBU_SP]: 100, 's1|': 5, ['s1|' + CBU_HG]: 999, ['s2|' + CBU_S2]: 7 }, month: { ['s1|' + CBU_SP]: 300 }, nDay: {} };
    const uf = D.usageForCfg(raw, C);
    t('#1177 lo cargado: por CBU — si a la fila se le cambió el CBU arranca de cero (lo del CBU viejo no cuenta)', uf.day.s1 === 105 && uf.day.s2 === 7 && uf.day.s3 === 0 && uf.month.s1 === 300 && D.usageForCfg(null, C) === null);
    const Csw = D.normalizeConfig(Object.assign({}, D.parseConfig(good3).value, { accounts: [Object.assign({}, D.parseConfig(good3).value.accounts[1], { key: 's1' }), Object.assign({}, D.parseConfig(good3).value.accounts[0], { key: 's2' })] }));
    const usw = D.usageForCfg({ day: { ['s1|' + CBU_SP]: 2900, ['s2|' + CBU_S2]: 7 }, month: {}, nDay: {} }, Csw);
    t('#1177 (auditoría M1 del origen): reordenar las filas NO pierde lo cargado — sigue a la cuenta por su CBU', usw.day.s2 === 2900 && usw.day.s1 === 7);
    t('#1177 (auditoría M1 del origen): la carga va a la cuenta por el CBU mostrado / del comprobante, aunque haya cambiado de fila', D.attributeDeposit({ cfg: Csw, origin: null, special: true, shownKey: 's1', shownCbu: CBU_SP }) === 's2' && D.attributeDeposit({ cfg: Csw, origin: null, special: false, compKey: 's1', compCbu: CBU_SP }) === 's2' && D.attributeDeposit({ cfg: Csw, origin: null, special: true, shownKey: 's1', shownCbu: CBU_HG }) === 's1');
    t('mutación (M1): sumar por la clave de la fila → se nota', loadSvc(mut(svcSrc, "if (c && c === a.cbu) v += Number(src[id]) || 0;", "if (id.startsWith(a.key + '|') && c) v += Number(src[id]) || 0;")).usageForCfg({ day: { ['s1|' + CBU_SP]: 2900 }, month: {}, nDay: {} }, Csw).day.s1 === 2900);
    t('#1177 comprobante: reconoce cualquiera de las 3 cuentas (CBU recortado o alias) y dice cuál', D.destSpecialAccount('...' + CBU_S2.slice(-8), C).key === 's2' && D.destSpecialAccount('Tercera.Cta', C).key === 's3' && D.destSpecialAccount(CBU_SP, C).key === 's1' && D.destSpecialAccount(CBU_ALL, C) === null && D.destIsSpecial('tercera.cta', C) === 'alias tercera.cta');
    t('#1177 comprobante: una cuenta PAUSADA sigue siendo nuestra (lo que llega ahí también va al especial)', D.destSpecialAccount(CBU_SP, Cp).key === 's1');
    const ab = D.artBounds(Date.UTC(2026, 11, 15, 2, 0)); // 14/12 23:00 en Argentina
    t('#1177 día y mes en hora ARGENTINA (las 23 h del 14 todavía son el 14)', ab.dayKey === '2026-12-14' && ab.dayStart.toISOString() === '2026-12-14T03:00:00.000Z' && ab.monthStart.toISOString() === '2026-12-01T03:00:00.000Z');

    // ---- bloque del server con dobles
    const cfg3 = () => JSON.parse(JSON.stringify(D.parseConfig(Object.assign({}, good3, { accounts: [acc({ cbu: CBU_SP, alias: 'cuenta.especial', limitDay: 1000 }), acc({ cbu: CBU_S2, limitDay: 500 })] })).value));
    const now = Date.now();
    const tx = (k, amount, o) => Object.assign({ id: 'tx-' + Math.random().toString(36).slice(2), type: 'deposit', amount, timestamp: new Date(now - 60000), metadata: { dniCbuAcct: k, dniCbuCbu: k === 's1' ? CBU_SP : CBU_S2 } }, o || {});
    const mk3 = (o) => { const Z = base(o); Z.W.cfgs.dniCbu = Object.assign(cfg3(), (o && o.cfgPatch) || {}); return Z; };
    let Z = mk3();
    let x = await Z.X._cbuForUser('u-in');
    t('#1177 server: sin cargas ⇒ la cuenta 1, y se anota en el cliente cuál se le mostró', x.special === true && x.cbu.number === CBU_SP && x.acctKey === 's1' && await new Promise((r) => setTimeout(r, 5)).then(() => Z.W.users.find((u) => u.id === 'u-in').cbuShownKey === 's1' && Z.W.users.find((u) => u.id === 'u-in').cbuShownCbu === CBU_SP));
    Z = mk3({ txs: [tx('s1', 600), tx('s1', 400)] });
    x = await Z.X._cbuForUser('u-in');
    t('#1177 server: la cuenta 1 llegó a su tope diario ⇒ la 2', x.special === true && x.cbu.number === CBU_S2 && x.acctKey === 's2');
    t('#1177 server: la consulta de lo cargado tiene tope de tiempo y deja afuera lo anulado / fallido / vinculado a un banco con API', Z.W.txAggOpt && Z.W.txAggOpt.maxTimeMS === 8000 && JSON.stringify(Z.W.txAggPipe[0].$match.status) === JSON.stringify({ $nin: ['failed', 'cancelled'] }) && Z.W.txAggPipe[0].$match['metadata.movementId'] === null);
    Z = mk3({ txs: [tx('s1', 600), tx('s1', 400, { metadata: { dniCbuAcct: 's1', dniCbuCbu: CBU_SP, movementId: 'mv1' } })] });
    t('#1177 server: una carga vinculada a una transferencia del banco con API NO cuenta', (await Z.X._cbuForUser('u-in')).acctKey === 's1');
    Z = mk3({ txs: [tx('s1', 600), tx('s1', 400, { status: 'cancelled' })] });
    t('#1177 server (PICAROJA): una carga ANULADA (cancelled) no cuenta', (await Z.X._cbuForUser('u-in')).acctKey === 's1');
    Z = mk3({ txs: [tx('s1', 1000, { timestamp: new Date(D.artBounds(now).dayStart.getTime() - 3600000) })] });
    t('#1177 server: lo de AYER no cuenta para el tope diario (sí para el mensual)', D.artBounds(now).dayStart.getDate() === 1 || (await Z.X._cbuForUser('u-in')).acctKey === 's1');
    Z = mk3({ txs: [tx('s1', 1000), tx('s2', 500)] });
    x = await Z.X._cbuForUser('u-in');
    t('#1177 server: todas al tope + "CBU de todos" ⇒ ve el CBU de todos (why full)', x.special === false && JSON.stringify(x.cbu) === JSON.stringify(NORMAL) && x.why === 'full');
    Z = mk3({ txs: [tx('s1', 1000), tx('s2', 500)], cfgPatch: { onAllFull: 'restart' } });
    x = await Z.X._cbuForUser('u-in');
    t('#1177 server: todas al tope + "otra vuelta" ⇒ vuelve la cuenta 1', x.special === true && x.acctKey === 's1');
    Z = mk3({ txs: [tx('s1', 1000)], txDown: true });
    x = await Z.X._cbuForUser('u-in');
    t('#1177 server: si no se puede leer lo cargado ⇒ la primera cuenta (sigue separando a esos clientes), nunca error', x.special === true && x.acctKey === 's1');
    Z = mk3({ txs: [tx('s1', 1000)], txDown: true }); await Z.X._cbuForUser('u-in'); await Z.X._cbuForUser('u-in'); await Z.X._cbuForUser('u-in');
    t('#1177 (auditoría L5 del origen): tras un fallo de lectura no se vuelve a consultar la base por 5 s (una sola consulta)', Z.W.txAggs === 1);
    Z = mk3({ txs: [tx('s1', 600)] }); await Z.X._cbuForUser('u-in'); Z.W.txs.push(tx('s1', 400));
    t('#1177: con la memoria vigente no relee (20 s)…', (await Z.X._cbuForUser('u-in')).acctKey === 's1' && Z.W.txAggs === 1);
    Z.X._dniCbuUsageTouch();
    t('#1177 …y tras marcar una carga relee y rota', (await Z.X._cbuForUser('u-in')).acctKey === 's2' && Z.W.txAggs === 2);
    Z = mk3({ txs: [tx('s1', 1000)] }); Z.W.cfgs.dniCbu.accounts[0].cbu = CBU_S3;
    t('#1177 server: a la fila 1 se le cambió el CBU ⇒ lo cargado en el CBU viejo no cuenta (se muestra la nueva)', (await Z.X._cbuForUser('u-in')).cbu.number === CBU_S3);
    Z = mk3();
    t('#1177 server: fuera del rango sigue viendo el de todos (sin leer lo cargado)', (await Z.X._cbuForUser('u-out')).special === false && !Z.W.txAggs);
    Z = mk3({ flag: false });
    t('#1177 server: llave apagada ⇒ ni lee lo cargado ni anota nada', (await Z.X._cbuForUser('u-in')).special === false && !Z.W.txAggs && Z.W.writes.length === 0);

    // carga manual: a qué cuenta va (PICAROJA: origen null; lo del banco con API sale por el comprobante confirmado)
    Z = mk3(); Z.W.users.find((u) => u.id === 'u-in').cbuShownKey = 's2';
    const uIn = Z.W.users.find((u) => u.id === 'u-in');
    all('#1177 server: carga manual → cuenta especial', [
      JSON.stringify(await Z.X._dniCbuDepositAcct(uIn, null, null)) === JSON.stringify({ key: 's2', cbu: CBU_S2 }),
      await Z.X._dniCbuDepositAcct(uIn, 'hgcash', null) === null,
      await Z.X._dniCbuDepositAcct(uIn, null, 'mv-1') === null,
      await Z.X._dniCbuDepositAcct(Z.W.users.find((u) => u.id === 'u-out'), null, null) === null,
      await Z.X._dniCbuDepositAcct(Z.W.users.find((u) => u.id === 'u-staff'), null, null) === null,
      await Z.X._dniCbuDepositAcct(null, null, null) === null
    ]);
    Z = mk3({ comps: [{ id: 'cx1', userId: 'u-out', bankMatchStatus: 'special_cbu', dniCbuAcct: 's1', createdAt: new Date() }, { id: 'cx2', userId: 'u-in', bankMatchStatus: 'special_cbu', dniCbuAcct: 's1', createdAt: new Date(Date.now() - 30 * 3600000) }] });
    Z.W.users.find((u) => u.id === 'u-in').cbuShownKey = 's2';
    t('#1177 server: un comprobante reciente al especial manda (aunque el cliente no esté en el rango); uno de hace 30 h no', (await Z.X._dniCbuDepositAcct(Z.W.users.find((u) => u.id === 'u-out'), null, null)).key === 's1' && (await Z.X._dniCbuDepositAcct(Z.W.users.find((u) => u.id === 'u-in'), null, null)).key === 's2');
    // PICAROJA: confirmar en "Cargas pendientes" (reviewId)
    t('#1177 server (PICAROJA): confirmar un comprobante special_cbu ⇒ SU cuenta, aunque tenga más de 24 h', (await Z.X._dniCbuDepositAcct(Z.W.users.find((u) => u.id === 'u-in'), null, null, { reviewId: 'cx2' })).key === 's1');
    Z.W.comps.push({ id: 'cx3', userId: 'u-in', bankMatchStatus: 'needs_review', matchedMovementId: 'mv-9', createdAt: new Date() }, { id: 'cx4', userId: 'u-in', bankMatchStatus: 'none', createdAt: new Date() });
    t('#1177 server (PICAROJA): confirmar un comprobante vinculado a una transferencia del banco con API ⇒ NO cuenta; uno común ⇒ como una carga a mano', await Z.X._dniCbuDepositAcct(Z.W.users.find((u) => u.id === 'u-in'), null, null, { reviewId: 'cx3' }) === null && (await Z.X._dniCbuDepositAcct(Z.W.users.find((u) => u.id === 'u-in'), null, null, { reviewId: 'cx4' })).key === 's2');
    t('#1177 server (PICAROJA): el comprobante de OTRO cliente no se usa', (await Z.X._dniCbuDepositAcct(Z.W.users.find((u) => u.id === 'u-in'), null, null, { reviewId: 'cx1' })).key === 's2');
    t('mutación: no mirar si el comprobante confirmado vino por el banco con API → se nota', await (async () => { const Y = mk3({ src: mut(block, '    if (rc && rc.matchedMovementId) return null; // la plata entró por un banco con API\n', ''), comps: [{ id: 'cx3', userId: 'u-in', bankMatchStatus: 'needs_review', matchedMovementId: 'mv-9', createdAt: new Date() }] }); return (await Y.X._dniCbuDepositAcct(Y.W.users.find((u) => u.id === 'u-in'), null, null, { reviewId: 'cx3' })) !== null; })());
    Z = mk3({ userDown: true });
    t('#1177 server: si la base falla, la carga NO se frena (no cuenta y listo)', await Z.X._dniCbuDepositAcct({ id: 'u-in', role: 'user', username: 'x' }, null, null) === null);
    Z = mk3({ flag: false });
    t('#1177 server: llave apagada ⇒ la carga no lleva marca y no se leen comprobantes', await Z.X._dniCbuDepositAcct({ id: 'u-in', role: 'user' }, null, null) === null && !Z.W.compReads);
    // la carga consumió una transferencia hgcash ⇒ deja de contar
    Z = mk3({ txs: [tx('s1', 600, { id: 'tx-a' }), tx('s1', 400, { id: 'tx-b' })] });
    t('#1177 (PICAROJA) antes: con las dos cargas la cuenta 1 está llena', (await Z.X._cbuForUser('u-in')).acctKey === 's2');
    await Z.X._dniCbuUntagDeposit('tx-b');
    t('#1177 (PICAROJA): sacarle la marca a una carga que consumió una transferencia hgcash ⇒ deja de contar y se relee', (await Z.X._cbuForUser('u-in')).acctKey === 's1' && Z.W.txAggs === 2 && Z.W.txs.find((y) => y.id === 'tx-b').metadata.dniCbuSkip === 'hgcash');
    await Z.X._dniCbuUntagDeposit({ $ne: null });
    t('#1177 (PICAROJA): sacar la marca solo con un id de texto', Z.W.writes.filter((w) => w[0] === 'tx').length === 1);
    // cuenta del cierre al confirmar (#1173c) con varias cuentas
    Z = mk3({ bankAcct: (cbu) => ({ [CBU_SP]: 'acc-1', [CBU_S2]: 'acc-2', [CBU_S3]: 'acc-3' }[String(cbu).replace(/\D/g, '')] || 'main') });
    all('#1177 cierre: confirmar un comprobante special_cbu va a la cuenta especial a la que FUE', [
      await Z.X._dniCbuReviewAccount({ bankMatchStatus: 'special_cbu', destCbu: 'x', dniCbuAcct: 's2', dniCbuCbu: CBU_S2 }) === 'acc-2',
      await Z.X._dniCbuReviewAccount({ bankMatchStatus: 'special_cbu', destCbu: 'x', dniCbuAcct: 's1', dniCbuCbu: CBU_S3 }) === 'acc-3', // manda el CBU anotado (después se cambió la fila)
      await Z.X._dniCbuReviewAccount({ bankMatchStatus: 'special_cbu', destCbu: '...' + CBU_S2.slice(-8) }) === 'acc-2',            // de antes del #1177: por el destino
      await Z.X._dniCbuReviewAccount({ bankMatchStatus: 'special_cbu', destCbu: 'cuenta.especial' }) === 'acc-1',
      await Z.X._dniCbuReviewAccount({ bankMatchStatus: 'special_cbu', destCbu: null }) === 'acc-1',                                  // no se reconoce ⇒ la 1ª sin pausar
      await Z.X._dniCbuReviewAccount({ bankMatchStatus: 'none', dniCbuCbu: CBU_S2 }) === null
    ]);
    // tarjeta
    Z = mk3({ txs: [tx('s1', 1000), tx('s2', 120)] });
    const st = await Z.X._dniCbuPanelState();
    t('#1177 tarjeta: lo cargado hoy / mes por cuenta y cuál está EN USO', st.usage.day.s1 === 1000 && st.usage.day.s2 === 120 && st.usage.nDay.s1 === 1 && st.inUse.key === 's2' && st.inUse.lap === 1 && st.config.accounts.length === 2);
    t('#1177 tarjeta: avisa cuál cuenta especial NO está en "Cuentas del cierre" (la 2, …' + CBU_S2.slice(-4) + ')', st.warnings.filter((w) => /NO está cargada como cuenta secundaria/.test(w)).length === 1 && st.warnings.some((w) => w.includes('especial 2 (…' + CBU_S2.slice(-4) + ')')));
    Z = mk3({ txs: [tx('s1', 1000), tx('s2', 500)] });
    t('#1177 tarjeta: todas al tope ⇒ aviso claro', (await Z.X._dniCbuPanelState()).warnings.some((w) => /llegaron a su tope/.test(w)));
    Z = mk3();
    const cf = await Z.X._dniCbuActive();
    t('#1177 comprobante: el destino es la 2ª cuenta especial ⇒ especial (con su texto)', await Z.X._dniCbuComprobanteDest(cf, { id: 'c1', destCbu: CBU_S2 }) === '…' + CBU_S2.slice(-4));
    const own = await Z.X._dniCbuOwn(cf);
    t('#1177 lo NUESTRO incluye todas las cuentas especiales (CBU y titular)', own.cbus.includes(CBU_S2) && own.cbus.includes(CBU_SP));
    Z = mk3(); Object.assign(Z.W.users.find((u) => u.id === 'u-in'), { cbuShownKey: 's2', cbuShownCbu: CBU_S2, cbuShownAt: new Date() });
    { const r2 = await Z.call('GET /api/admin/dni-cbu/user/:userId', { user: as('depositor'), params: { userId: 'u-in' } });
      t('#1177 cartel del chat: dice la cuenta especial que se le mostró', r2.code === 200 && r2.body.card.shown && r2.body.card.shown.n === 2 && r2.body.card.specialLast4 === CBU_S2.slice(-4)); }

    // ---- #1177b (auditoría independiente): la cuenta ELEGIDA al cargar manda; correcciones
    {
      const closeAccts = [{ id: 'sec-sp2', name: 'Especial 2', cbu: CBU_S2, active: true }, { id: 'sec-sp1', name: 'Especial 1', cbu: CBU_SP, active: true }, { id: 'sec-fw', name: 'Fiwind', cbu: CBU_ALL, active: true }, { id: 'sec-off', name: 'Vieja', cbu: CBU_S2, active: false }];
      const mkB = (o) => { const Y = mk3(Object.assign({ closeAccts: JSON.parse(JSON.stringify(closeAccts)) }, o || {})); const yu = Y.W.users.find((u) => u.id === 'u-in'); yu.cbuShownKey = 's1'; yu.cbuShownCbu = CBU_SP; return Y; };
      let B = mkB(); const bu = () => B.W.users.find((u) => u.id === 'u-in');
      t('#1177b M1: el cajero eligió la secundaria de la cuenta especial 2 ⇒ va a la 2 (segura) aunque se le haya mostrado la 1', JSON.stringify(await B.X._dniCbuDepositAcct(bu(), null, null, { bankAccount: 'sec-sp2' })) === JSON.stringify({ key: 's2', cbu: CBU_S2, sure: true }));
      t('#1177b M1: también con el prefijo "sec:" y para un cliente FUERA del rango (la plata entró en la especial)', (await B.X._dniCbuDepositAcct(B.W.users.find((u) => u.id === 'u-out'), null, null, { bankAccount: 'sec:sec-sp2' })).key === 's2');
      t('#1177b M1: eligió una secundaria que NO es especial ⇒ no cuenta', await B.X._dniCbuDepositAcct(bu(), null, null, { bankAccount: 'sec-fw' }) === null);
      all('#1177b M1: principal / sin elegir / una cuenta inactiva o inexistente ⇒ lo de antes (la última mostrada)', [
        JSON.stringify(await B.X._dniCbuDepositAcct(bu(), null, null, { bankAccount: 'main' })) === JSON.stringify({ key: 's1', cbu: CBU_SP }),
        JSON.stringify(await B.X._dniCbuDepositAcct(bu(), null, null, {})) === JSON.stringify({ key: 's1', cbu: CBU_SP }),
        JSON.stringify(await B.X._dniCbuDepositAcct(bu(), null, null)) === JSON.stringify({ key: 's1', cbu: CBU_SP }),
        (await B.X._dniCbuDepositAcct(bu(), null, null, { bankAccount: 'sec-off' })).key === 's1',
        (await B.X._dniCbuDepositAcct(bu(), null, null, { bankAccount: 'no-existe' })).key === 's1'
      ]);
      B = mkB({ comps: [{ id: 'cr1', userId: 'u-in', bankMatchStatus: 'special_cbu', dniCbuAcct: 's1', dniCbuCbu: CBU_SP, createdAt: new Date() }, { id: 'cr2', userId: 'u-in', bankMatchStatus: 'needs_review', matchedMovementId: 'mv-7', createdAt: new Date() }] });
      t('#1177b M1: la elección del cajero le gana al comprobante de las últimas 24 h', (await B.X._dniCbuDepositAcct(bu(), null, null, { bankAccount: 'sec-sp2' })).key === 's2' && await B.X._dniCbuDepositAcct(bu(), null, null, { bankAccount: 'sec-fw' }) === null);
      t('#1177b M1: un comprobante confirmado vinculado al banco con API sigue sin contar aunque se elija la especial', await B.X._dniCbuDepositAcct(bu(), null, null, { reviewId: 'cr2', bankAccount: 'sec-sp2' }) === null);
      t('#1177b M1: confirmar un special_cbu sin elegir cuenta ⇒ SU cuenta, segura', JSON.stringify(await B.X._dniCbuDepositAcct(bu(), null, null, { reviewId: 'cr1' })) === JSON.stringify({ key: 's1', cbu: CBU_SP, sure: true }));
      B = mkB({ closeReads: 0 }); B.W.closeAccts = null;
      t('#1177b M1: si no se pueden leer las cuentas del cierre (lista vacía) ⇒ lo de antes, nunca error', (await B.X._dniCbuDepositAcct(bu(), null, null, { bankAccount: 'sec-sp2' })).key === 's1');
      B = mkB({ comps: [{ id: 'cn1', userId: 'u-in', bankMatchStatus: 'none', destCbu: CBU_ALL, createdAt: new Date() }, { id: 'cn2', userId: 'u-in', bankMatchStatus: 'none', destCbu: 'todos.alias', createdAt: new Date() }, { id: 'cn3', userId: 'u-in', bankMatchStatus: 'none', destCbu: '...' + CBU_S2.slice(-8), createdAt: new Date() }, { id: 'cn4', userId: 'u-in', bankMatchStatus: 'none', destCbu: 'x', createdAt: new Date() }] });
      all('#1177b M1: comprobante confirmado (no special_cbu, sin transferencia) con destino reconocible', [
        await B.X._dniCbuDepositAcct(bu(), null, null, { reviewId: 'cn1' }) === null,        // CBU de todos ⇒ no cuenta
        await B.X._dniCbuDepositAcct(bu(), null, null, { reviewId: 'cn2' }) === null,        // alias de otra cuenta ⇒ no cuenta
        (await B.X._dniCbuDepositAcct(bu(), null, null, { reviewId: 'cn3' })).key === 's2',  // destino = la especial 2 ⇒ esa
        (await B.X._dniCbuDepositAcct(bu(), null, null, { reviewId: 'cn4' })).key === 's1',  // no se reconoce ⇒ lo de antes
        !(await B.X._dniCbuDepositAcct(bu(), null, null, { reviewId: 'cn3' })).sure
      ]);
      t('mutación (M1): ignorar la cuenta elegida → se nota', await (async () => { const Y = mkB({ src: mut(block, "if (chosenId && chosenId !== 'main') {", "if (false) {") }); return (await Y.X._dniCbuDepositAcct(Y.W.users.find((u) => u.id === 'u-in'), null, null, { bankAccount: 'sec-sp2' })).key !== 's2'; })());
      t('mutación (M1): una secundaria NO especial cae a lo de antes → se nota', await (async () => { const Y = mkB({ src: mut(block, "return sp ? { key: sp.key, cbu: sp.cbu, sure: true } : null;", "if (sp) return { key: sp.key, cbu: sp.cbu, sure: true };") }); return (await Y.X._dniCbuDepositAcct(Y.W.users.find((u) => u.id === 'u-in'), null, null, { bankAccount: 'sec-fw' })) !== null; })());
      t('mutación (M1): no mirar el destino del comprobante confirmado → se nota', await (async () => { const Y = mkB({ src: mut(block, "if (rc && rc.bankMatchStatus !== 'special_cbu' && (", "if (false && rc && ("), comps: [{ id: 'cn1', userId: 'u-in', bankMatchStatus: 'none', destCbu: CBU_ALL, createdAt: new Date() }] }); return (await Y.X._dniCbuDepositAcct(Y.W.users.find((u) => u.id === 'u-in'), null, null, { reviewId: 'cn1' })) !== null; })());
      B = mkB({ userDown: true });
      t('#1177b M1: con la base caída la carga sigue sin frenarse (null) aunque se haya elegido la especial', await B.X._dniCbuDepositAcct({ id: 'u-in', role: 'user', username: 'x' }, null, null, { bankAccount: 'sec-sp2' }) === null);
      // B1: segura ⇒ el consumo de una transferencia hgcash no le saca la marca
      const depR1 = between(srv, 'async function _agentDepositHandler(', '\n}\n');
      t('#1177b B1: la carga SEGURA en la cuenta especial no pierde la marca por el consumo hgcash', /if \(!_dcDepAcct\.sure\) _hgConsumeP\.then/.test(depR1) && !/dniCbuSure|sure: _dcDepAcct/.test(depR1));
      t('#1177b B1: "sure" no se guarda en la Transaction (solo clave + CBU)', depR1.includes('_dcDepAcct ? { dniCbuAcct: _dcDepAcct.key, dniCbuCbu: _dcDepAcct.cbu } : {}'));
      // B5: la carga de prueba del tester no marca y el flag no lo puede mandar un agente
      t('#1177b B5: /api/test/deposit manda _testDeposit y el handler no marca esas cargas', /description: 'Carga de PRUEBA \(botón test, #708\)', _testDeposit: true/.test(cutRoute("app.post('/api/test/deposit'")) && depR1.includes('(body && body._testDeposit) ? null :'));
      t('#1177b B5: /api/admin/deposit sigue sacando los campos con "_" (un agente no puede mandar _testDeposit)', /for \(const k of Object\.keys\(req\.body \|\| \{\}\)\) if \(k\[0\] !== '_'\) _b\[k\] = req\.body\[k\];/.test(cutRoute("app.post('/api/admin/deposit'")));
      // B4: cartel del chat con una cuenta mostrada que ya no está
      all('#1177b B4: dniCbu.shownAccount', [
        D.shownAccount(C, CBU_S2, 's1').acct.key === 's2',
        D.shownAccount(C, CBU_HG, 's1').gone === true && !D.shownAccount(C, CBU_HG, 's1').acct,
        D.shownAccount(C, null, 's3').acct.key === 's3',
        D.shownAccount(C, null, 's9').gone === true,
        D.shownAccount(C, null, null) === null
      ]);
      B = mk3(); Object.assign(B.W.users.find((u) => u.id === 'u-in'), { cbuShownKey: 's1', cbuShownCbu: CBU_HG, cbuShownAt: new Date() });
      { const r3 = await B.call('GET /api/admin/dni-cbu/user/:userId', { user: as('depositor'), params: { userId: 'u-in' } });
        t('#1177b B4: la cuenta mostrada ya no está configurada ⇒ "gone", sin la cuenta que hoy ocupa su fila ni sus últimos 4', r3.code === 200 && r3.body.card.shown && r3.body.card.shown.gone === true && r3.body.card.shown.n === undefined && r3.body.card.specialLast4 === null); }
      t('mutación (B4): volver a caer en la clave → se nota', await (async () => { const Y = mk3({ svc: loadSvc(mut(svcSrc, "return a ? { acct: a } : { gone: true }; }\n  if (typeof shownKey", "if (a) return { acct: a }; }\n  if (typeof shownKey")) }); Object.assign(Y.W.users.find((u) => u.id === 'u-in'), { cbuShownKey: 's1', cbuShownCbu: CBU_HG }); const r4 = await Y.call('GET /api/admin/dni-cbu/user/:userId', { user: as('depositor'), params: { userId: 'u-in' } }); return !(r4.body.card.shown && r4.body.card.shown.gone); })());
      t('#1177b B4: el panel dice "ya no está configurada" en el cartel', /c\.shown\.gone \? 'una cuenta que ya no está configurada'/.test(adm) && /c\.shown && c\.shown\.gone\) \? 'una cuenta especial que ya no está configurada'/.test(adm));
    }

    // enganches en el resto del server
    const depR = between(srv, 'async function _agentDepositHandler(', '\n}\n');
    t('#1177 enganche: la carga manual (_agentDepositHandler) pregunta a qué cuenta especial va ANTES de crear la Transaction y la anota (clave + CBU)', depR.indexOf('const _dcDepAcct = (body && body._testDeposit) ? null : await _dniCbuDepositAcct(user, null, null, { reviewId: body && body._fromReviewId, bankAccount: body && body.bankAccount });') > 0 && depR.indexOf('_dcDepAcct ? { dniCbuAcct: _dcDepAcct.key, dniCbuCbu: _dcDepAcct.cbu } : {}') > depR.indexOf('const _dcDepAcct') && depR.indexOf('const _dcDepAcct') < depR.indexOf("type: 'deposit',"));
    t('#1177 enganche: la memoria se invalida DESPUÉS de crear la Transaction y la carga que consumió una transferencia hgcash pierde la marca', depR.indexOf('_dniCbuUsageTouch();') > depR.indexOf("type: 'deposit',") && /const _hgConsumeP = hgcashConsumeOnManualDeposit\(/.test(depR) && /if \(!_dcDepAcct\.sure\) _hgConsumeP\.then\(\(hit\) => \(hit === true \? _dniCbuUntagDeposit\(_depTxId\) : null\)\)\.catch\(\(\) => \{\}\);/.test(depR) && !/_dniCbuUsageCache\.(at|freshUntil) = 0/.test(between(block, 'async function _dniCbuDepositAcct(', '\n}\n')));
    t('#1177 enganche: "Cargas pendientes" y la carga de prueba siguen pasando por el MISMO handler (no hay otra carga a mano que marcar)', (srv.match(/_agentDepositHandler\(/g) || []).length === 4);
    t('#1177 enganche: el comprobante al especial guarda a qué cuenta fue', /bankMatchStatus: 'special_cbu', toApiBank: false, \.\.\.\(_dcAcct \? \{ dniCbuAcct: _dcAcct, dniCbuCbu: _dcAcctCbu \} : \{\}\)/.test(srv));
    t('#1177 modelos: Transaction con índice PARCIAL por la marca; Comprobante.dniCbuAcct sin default', /'metadata\.dniCbuAcct': 1, timestamp: 1 \}, \{ name: 'dniCbuAcct_ts', partialFilterExpression/.test(read('src/models/Transaction.js')) && /dniCbuAcct: \{ type: String \}/.test(read('src/models/Comprobante.js')));
    t('#1177 privacidad: la cuenta mostrada (cbuShownKey) no sale en ninguna respuesta al cliente', !/cbuShownKey|acctKey/.test(cutRoute("app.get('/api/config/cbu'") + cutRoute("app.post('/api/cbu/request'")) && cutRoute("app.get('/api/config/cbu'").length > 0);
    t('#1177 panel: 3 filas por cuenta, topes y "cuando todas llegan al tope"', /id="dniCbuAccounts"/.test(html) && /id="dniCbuOnAllFull"/.test(html) && /value="restart"/.test(html) && /dniCbuAcc\$\{i\}LimitDay/.test(admBlock) && /dniCbuAcc\$\{i\}LimitMonth/.test(admBlock) && /dniCbuAcc\$\{i\}Paused/.test(admBlock) && !/id="dniCbuNumber"|'dniCbuNumber'/.test(html + adm));
    t('#1177 panel: el aviso 🆕 de COMANDOS sigue leyendo "activo" de la config nueva', /nw\.textContent = c\.active \?/.test(between(adm, 'async function loadDniCbuNewState() {', '\n}\n')) && D.normalizeConfig(D.parseConfig(good3).value).active === true);
  }

  const dupS = (txt) => { const m = txt.match(/^(async )?function [A-Za-z0-9_$]+/gm) || []; const n = m.map((x) => x.split(' ').pop()); return n.filter((x, i) => n.indexOf(x) !== i); };
  t('sin funciones duplicadas en server.js ni en admin.js', dupS(srv).length === 0 && dupS(adm).length === 0);

  console.log(`\n${ok} OK · ${bad} fallas`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('ERROR del test:', e); process.exit(1); });
