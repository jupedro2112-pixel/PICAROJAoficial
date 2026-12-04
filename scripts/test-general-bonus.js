/**
 * #1171 Bono general de carga (réplica #267/#268/#270/#270b de BUFFALOGIROX) — test en frío (sin DB ni API).
 * Recorta de server.js la fecha de fin, el cálculo del monto y `_generalBonusFor` (con 1girox / DB simulados) y verifica
 * los candados en el código: va el mayor, el perdedor no se consume, notas después de acreditar, duplicado incierto, panel.
 * Uso: node scripts/test-general-bonus.js
 */
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
function cut(name, from = src) {
  const re = new RegExp('(async )?function ' + name.replace(/\$/g, '\\$') + '\\(');
  const m = re.exec(from); if (!m) throw new Error('no encontré ' + name);
  const i = m.index;
  // salteo la lista de parámetros (puede traer {…} por defecto) y busco la llave del cuerpo
  let p = 0, k = from.indexOf('(', i);
  for (; k < from.length; k++) { if (from[k] === '(') p++; else if (from[k] === ')') { p--; if (!p) break; } }
  let d = 0, j = from.indexOf('{', k);
  for (let q = j; q < from.length; q++) { if (from[q] === '{') d++; else if (from[q] === '}') { d--; if (!d) return from.slice(i, q + 1); } }
  throw new Error('sin cierre: ' + name);
}
let ok = 0, bad = 0;
const t = (name, cond) => { if (cond) ok++; else { bad++; console.log('✗ ' + name); } };

// ── 1) fecha y monto (funciones puras) ─────────────────────────────────────
const ctx = {};
vm.createContext(ctx);
vm.runInContext(cut('_generalBonusUntilMs') + '\n' + cut('_generalBonusAmount') + '\n' + cut('_generalBonusRuleText'), ctx);
const until = ctx._generalBonusUntilMs, amt = ctx._generalBonusAmount;
t('fin del día 30-nov en hora argentina', until('2026-11-30') === Date.UTC(2026, 11, 1, 3, 0, 0) - 1);
t('el último minuto del día todavía vale', new Date('2026-12-01T02:59:00Z').getTime() < until('2026-11-30'));
t('pasada la medianoche argentina ya no vale', new Date('2026-12-01T03:00:00Z').getTime() > until('2026-11-30'));
t('31 de noviembre no existe', until('2026-11-31') === null);
t('30 de febrero no existe', until('2026-02-30') === null);
t('29 de febrero de 2028 (bisiesto) sí existe', until('2028-02-29') === Date.UTC(2028, 2, 1, 3, 0, 0) - 1);
t('mes 13 no existe', until('2026-13-01') === null);
t('texto roto', until('30/11/2026') === null && until('') === null && until(null) === null && until('2026-1-5') === null);
t('31 de diciembre vale (cruza de año)', until('2026-12-31') === Date.UTC(2027, 0, 1, 3, 0, 0) - 1);
t('20% sin tope', amt(10000, { pct: 20, capArs: 0, excessPct: 0 }) === 2000);
t('20% hasta 50.000 y 5% del resto', amt(100000, { pct: 20, capArs: 50000, excessPct: 5 }) === 12500);
t('con tope y resto en 0 el bono se frena en el tope', amt(100000, { pct: 20, capArs: 50000, excessPct: 0 }) === 10000);
t('carga menor al tope', amt(1000, { pct: 20, capArs: 50000, excessPct: 5 }) === 200);
t('redondeo al peso', amt(1234, { pct: 15, capArs: 0, excessPct: 0 }) === 185);
t('carga 0 / negativa / inválida no da bono', amt(0, { pct: 20 }) === 0 && amt(-5000, { pct: 20 }) === 0 && amt('x', { pct: 20 }) === 0);
t('texto de la regla', ctx._generalBonusRuleText({ pct: 20, capArs: 50000, excessPct: 5 }).includes('20% hasta $') && ctx._generalBonusRuleText({ pct: 20, capArs: 0 }) === '20% sobre toda la carga');

// ── 2) _generalBonusFor con 1girox y DB simulados ───────────────────────────
function mkCtx(o) {
  const c = {
    console, Promise, setTimeout, Number, Math, Array, String, Object, Date,
    logger: { info() {}, warn() {}, error() {} },
    GENERAL_BONUS_BALANCE_TIMEOUT_MS: 50,
    _giftMax: o.giftMax == null ? 0 : o.giftMax,
    getGeneralDepositBonusConfig: async () => Object.assign({ active: true, pct: 20, capArs: 0, excessPct: 0, rolloverX: null, maxBalanceArs: 0 }, o.cfg || {}),
    User: { findOne: () => ({ select: () => ({ lean: async () => (o.user === undefined ? { fraudFlags: [] } : o.user) }) }) },
    _isFlagged: (u) => Array.isArray(u && u.fraudFlags) && u.fraudFlags.length > 0,
    _refreshGiftMax: async () => c._giftMax,
    _capGift: (a) => { const x = Math.max(0, Math.round(Number(a) || 0)); return c._giftMax > 0 ? Math.min(x, c._giftMax) : x; },
    girox: {
      getPlatformConfig: async () => (o.platform === null ? { success: false } : { success: true, config: { bonus: Object.assign({ fixed_min: 0, fixed_max: 0, multipliers: [0, 1, 3, 5, 10] }, o.platform || {}) } }),
      getUserBalance: async () => { c.balanceReads = (c.balanceReads || 0) + 1; if (o.balanceDelay) await new Promise((r) => setTimeout(r, o.balanceDelay)); return o.balance === undefined ? { success: true, balance: 0 } : o.balance; }
    }
  };
  vm.createContext(c);
  vm.runInContext(cut('_generalBonusAmount') + '\n' + cut('_generalBonusRuleText') + '\n' + cut('_generalBonusFor'), c);
  return c;
}
const U = { id: 'u1', username: 'pepe' };
(async () => {
  let c, r;
  c = mkCtx({}); r = await c._generalBonusFor(U, 10000, 0);
  t('sin otros bonos: gana el general 20% de 10.000 = 2.000', r && r.win === true && r.amount === 2000 && r.mult === null);
  c = mkCtx({}); r = await c._generalBonusFor(U, 10000, 3000);
  t('otro bono MAYOR (3.000) ⇒ no gana el general', r && r.win === false);
  c = mkCtx({}); r = await c._generalBonusFor(U, 10000, 2000);
  t('empate ⇒ queda el de la cadena', r && r.win === false);
  c = mkCtx({ cfg: { active: false } }); r = await c._generalBonusFor(U, 10000, 0);
  t('apagado / vencido ⇒ null', r === null);
  c = mkCtx({}); r = await c._generalBonusFor(U, 10000, 0, { blocked: true });
  t('señales de multicuenta (bienvenida frenada) ⇒ null', r === null);
  for (const [lbl, u] of [['marcado por anti-estafa', { fraudFlags: ['cbu_reuse'] }], ['bloqueado', { isBlocked: true }], ['cuenta secundaria', { duplicateOf: { username: 'otro' } }], ['en observación', { fraudReview: { status: 'watch' } }], ['inexistente', null]]) {
    c = mkCtx({ user: u }); r = await c._generalBonusFor(U, 10000, 0); t(lbl + ' ⇒ null', r === null);
  }
  c = mkCtx({ giftMax: 15000 }); r = await c._generalBonusFor(U, 200000, 0);
  t('tope único por regalo: 20% de 200.000 = 40.000 → 15.000', r && r.win && r.amount === 15000 && /tope único/.test(r.notes.rangeClip || ''));
  c = mkCtx({ platform: { fixed_max: 8000 } }); r = await c._generalBonusFor(U, 100000, 0);
  t('máximo de bono de 1girox: recorta a 8.000 y avisa', r && r.win && r.amount === 8000 && /máximo/.test(r.notes.rangeClip || ''));
  c = mkCtx({ platform: { fixed_min: 500 } }); r = await c._generalBonusFor(U, 1000, 0);
  t('debajo del mínimo de 1girox ⇒ sin general + aviso', r && r.win === false && /mínimo/.test(r.notes.rangeMin || ''));
  c = mkCtx({ platform: { fixed_min: 500 } }); r = await c._generalBonusFor(U, 1000, 300);
  t('debajo del mínimo pero ganaba otro bono ⇒ sin aviso de mínimo', r && r.win === false && !r.notes.rangeMin);
  c = mkCtx({ platform: null }); r = await c._generalBonusFor(U, 10000, 0);
  t('config de 1girox ilegible ⇒ sigue sin límites', r && r.win && r.amount === 2000);
  c = mkCtx({ cfg: { rolloverX: 3 } }); r = await c._generalBonusFor(U, 10000, 0);
  t('rollover propio permitido ⇒ mult 3', r && r.win && r.mult === 3);
  c = mkCtx({ cfg: { rolloverX: 7 } }); r = await c._generalBonusFor(U, 10000, 0);
  t('rollover propio NO permitido ⇒ el global (mult null)', r && r.win && r.mult === null);
  c = mkCtx({ cfg: { rolloverX: 3 }, platform: null }); r = await c._generalBonusFor(U, 10000, 0);
  t('rollover propio sin poder confirmarlo ⇒ el global', r && r.win && r.mult === null);
  c = mkCtx({ cfg: { maxBalanceArs: 500 }, balance: { success: true, balance: 800 } }); r = await c._generalBonusFor(U, 10000, 0);
  t('saldo ≥ tope ⇒ sin general + aviso', r && r.win === false && /tenía \$800/.test(r.notes.skipped || ''));
  c = mkCtx({ cfg: { maxBalanceArs: 500 }, balance: { success: true, balance: 499 } }); r = await c._generalBonusFor(U, 10000, 0);
  t('saldo < tope ⇒ con general', r && r.win && !r.notes.skipped && !r.notes.unchecked);
  c = mkCtx({ cfg: { maxBalanceArs: 500 }, balanceDelay: 300 }); const t0 = Date.now(); r = await c._generalBonusFor(U, 10000, 0);
  t('saldo que no llega a tiempo ⇒ con general + aviso "sin revisar", sin esperar de más', r && r.win && /no respondió a tiempo/.test(r.notes.unchecked || '') && Date.now() - t0 < 250);
  c = mkCtx({ cfg: { maxBalanceArs: 500 }, balance: { success: false } }); r = await c._generalBonusFor(U, 10000, 0);
  t('saldo ilegible ⇒ con general + aviso "no informó"', r && r.win && /no informó/.test(r.notes.unchecked || ''));
  c = mkCtx({ cfg: { maxBalanceArs: 500 } }); r = await c._generalBonusFor(U, 10000, 5000);
  t('si el general no iba a ganar, NO se lee el saldo', r && r.win === false && !c.balanceReads);
  c = mkCtx({}); r = await c._generalBonusFor(U, 10000, 0);
  t('sin saldo máximo NO se lee el saldo', r && r.win && !c.balanceReads);

  // ── 3) candados en el código ─────────────────────────────────────────────
  const rab = cut('resolveAutoBonus'), gf = cut('_generalBonusFor'), notes = cut('_emitGeneralBonusNotes'), dwb = cut('_depositWithBonus');
  t('el general compite DESPUÉS de calcular la cadena y antes de liquidarla (settle)', rab.indexOf('_generalBonusFor(') > rab.indexOf('bonusCap.bonusWithCap') && rab.indexOf('_generalBonusFor(') < rab.indexOf('c.settle(chain.bonus)'));
  t('si gana el general, la cadena se devuelve sin consumir (y un lote "todas las cargas" no)', /if \(chain && c\.reserved !== false\) await chain\.revert\(\);/.test(rab));
  t('el general usa las mismas señales de multicuenta que la bienvenida', /blocked: blockWelcome/.test(rab));
  t('la cuenta secundaria corta antes de todo (return none)', rab.indexOf('duplicateOf') < rab.indexOf('_generalBonusFor('));
  t('el general no reserva nada (revert vacío)', /source: 'general_deposit_bonus'[\s\S]{0,300}revert: async \(\) => \{\}/.test(rab));
  t('un lote de "todas las cargas" se marca reserved:false', /reserved: false/.test(cut('claimPromoBonusPercent')));
  t('las notas no se emiten adentro de _generalBonusFor', !/_emitAdminOnlyChatNote/.test(gf));
  t('tope de espera de la revisión de saldo ≤ 3 s', (() => { const m = /GENERAL_BONUS_BALANCE_TIMEOUT_MS = (\d+)/.exec(src); return !!m && Number(m[1]) <= 3000; })());
  t('el general pasa por el tope único por regalo', /_capGift\(g\)/.test(gf));
  t('límites de 1girox ANTES de comparar', gf.indexOf('bMax > 0 && g > bMax') < gf.indexOf('!(g > other)'));
  t('requiere fecha de fin para estar activo', /c\.active = c\.enabled === true && c\.pct > 0 && !!c\.untilMs && Date\.now\(\) < c\.untilMs/.test(src));
  t('aviso de recorte / sin revisar sólo si el general es el que entró', /n\.rangeClip && isGen && applied/.test(notes) && /n\.unchecked && isGen && applied/.test(notes));
  t('_depositWithBonus acepta el rollover propio sólo para 1girox', /opts\.bonusMultiplier != null/.test(dwb) && /adapter\.id === 'girox' \|\| adapter === girox/.test(dwb));
  t('los 3 caminos de carga mandan el rollover propio', (src.match(/bonusMultiplier: (_auto|auto)\.(mult|bonus > 0 \? (_auto|auto)\.mult : null)/g) || []).length >= 3);
  t('los 3 caminos de carga emiten las notas del general', (src.match(/_emitGeneralBonusNotes\(user, (_auto|auto), (bonusApplied|_hgBonusApplied|bonusActuallyApplied)\)/g) || []).length === 3);
  const _hgI = src.indexOf('async function _hgcashCreditToPlatform('); // acá se acredita la carga del banco (hgcashAutoCarga la llama)
  const hgBody = _hgI > 0 ? src.slice(_hgI, src.indexOf('\nasync function ', _hgI + 10)) : '';
  t('duplicado con el MISMO bono informado ⇒ camino normal', /Math\.abs\(_known - Number\(_auto\.bonus\)\) < 1 \|\| Math\.abs\(_known - _sent\) < 1/.test(hgBody));
  t('duplicado incierto ⇒ el informado (o $0), nunca uno fallido, y se devuelve la reserva', /_hgBonusAmt = \(_known != null && !result\.bonusFailed\) \? Math\.min\(_known, Number\(_auto\.bonus\)\) : 0;/.test(hgBody) && /_hgDupUnsure = true;[\s\S]{0,1200}if \(_auto\.claimed\) \{ try \{ await _auto\.revert\(\); \} catch \(_\) \{\} \}/.test(hgBody));
  t('duplicado incierto ⇒ aviso interno y sin notas del general', /if \(_hgDupUnsure\) await _emitAdminOnlyChatNote\(user\.id, user\.username, _hgDupNote\)/.test(hgBody));
  t('carga manual: un bono MAYOR del agente le gana al general', /_auto\.source === 'general_deposit_bonus' && _agentBonus > Number\(_auto\.bonus\)/.test(src));
  t('carga manual: el general no gasta el premio del fueguito', /bonusActuallyApplied && _auto\.source !== 'general_deposit_bonus'\) \{ \/\/ #1171/.test(src));
  t('carga manual: la Bonificación del general queda con su origen', /_auto\.source === 'general_deposit_bonus' \? \{ source: 'general_deposit_bonus'/.test(src));
  t('el POST es sólo del admin general', /app\.post\('\/api\/admin\/general-deposit-bonus'[\s\S]{0,200}req\.user\.role !== 'admin'/.test(src));
  t('el POST está en STAFF_DENY_MUTATIONS', /\/\^\\\/api\\\/admin\\\/\(general-deposit-bonus\|/.test(src));
  t('el POST limita tope y saldo máximo', /capArs > 100000000\) return res\.status\(400\)/.test(src) && /maxBalanceArs > 100000000\) return res\.status\(400\)/.test(src));
  t('el POST valida el rollover contra 1girox', /app\.post\('\/api\/admin\/general-deposit-bonus'[\s\S]{0,3000}allowed\.includes\(rolloverX\)/.test(src));
  t('las rutas van después de authMiddleware (TDZ)', src.indexOf("app.get('/api/admin/general-deposit-bonus'") > src.indexOf('const authMiddleware'));
  t('el tablero del negocio conoce el origen', /general_deposit_bonus: 'Bono general de carga'/.test(src));
  // panel
  const html = fs.readFileSync(path.join(root, 'public/adminprivado2026/index.html'), 'utf8');
  const js = fs.readFileSync(path.join(root, 'public/adminprivado2026/admin.js'), 'utf8');
  t('panel: tarjeta con todos los campos', ['genBonusBox', 'gbEnabled', 'gbPct', 'gbUntil', 'gbCap', 'gbExcess', 'gbRollover', 'gbMaxBal', 'gbPreview', 'gbSaveBtn'].every((id) => html.includes('id="' + id + '"')));
  t('panel: onclick con funciones en window', /window\.saveGeneralDepositBonusCfg = saveGeneralDepositBonusCfg/.test(js) && /window\._gbPreview = _gbPreview/.test(js));
  t('panel: se carga junto con los bonos automáticos', /loadGeneralDepositBonusCfg\(\); \} catch \(_\) \{\} \/\/ #1171/.test(js));
  const dups = (src.match(/^(async )?function [A-Za-z0-9_$]+/gm) || []).map((s) => s.split(' ').pop());
  t('ninguna función declarada dos veces en server.js', new Set(dups).size === dups.length);
  console.log(`\n${bad ? '❌' : '✅'} bono general: ${ok} OK, ${bad} con error`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
