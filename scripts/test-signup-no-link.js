#!/usr/bin/env node
// #1180 (réplica #279c de BUFFALOGIROX): alta pública ⇒ nunca vincular un jugador de la plataforma que ya existe.
// Chequeo de texto sobre server.js: cada ruta pública de alta rechaza `alreadyExists` ANTES de crear el User local, y el
// login sigue creando la cuenta local (vinculada) solo DESPUÉS de validar la clave contra 1girox.
'use strict';
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');

let fails = 0;
function ok(cond, msg) { if (cond) console.log('  ok  ' + msg); else { fails++; console.log('  FAIL ' + msg); } }

function block(startRe, endRe) {
  const m = startRe.exec(src);
  if (!m) return '';
  const rest = src.slice(m.index);
  const e = endRe.exec(rest.slice(10));
  return e ? rest.slice(0, e.index + 10) : rest;
}
const NEXT_ROUTE = /\napp\.(get|post|put|delete|patch)\(|\nasync function |\nfunction /;

function checkRoute(name, startRe, rejectRe) {
  const b = block(startRe, NEXT_ROUTE);
  ok(b.length > 0, `${name}: ruta encontrada`);
  const iReject = b.search(rejectRe);
  const iCreate = b.indexOf('User.create(');
  ok(iReject >= 0, `${name}: rechaza alreadyExists`);
  ok(iCreate > iReject, `${name}: el rechazo va ANTES de User.create`);
  const iChat = b.search(/ChatStatus\.(create|findOneAndUpdate|updateOne)/);
  ok(iChat < 0 || iChat > iReject, `${name}: el rechazo va ANTES de ChatStatus`);
  const iRef = b.search(/ReferralEvent\.create/);
  ok(iRef < 0 || iRef > iReject, `${name}: el rechazo va ANTES de ReferralEvent`);
  return b;
}

console.log('/api/auth/register');
checkRoute('register', /app\.post\('\/api\/auth\/register',/,
  /if \(jgResult\.alreadyExists\) \{[\s\S]{0,300}?return res\.status\(400\)\.json\(\{ error: 'Ese nombre de usuario ya está en uso\. Elegí otro\.' \}\)/);

console.log('/api/auth/register-quick (cerrada con 410)');
checkRoute('register-quick', /app\.post\('\/api\/auth\/register-quick',/,
  /if \(jgResult\.alreadyExists\) return res\.status\(400\)\.json\(\{ error: 'Ese nombre de usuario ya está en uso\. Elegí otro\.' \}\)/);

console.log('/api/landing/signup (+ quick-entry, que usa el mismo handler)');
const land = checkRoute('landing', /async function _landingSignupHandler\(/,
  /if \(r\.alreadyExists\) \{[\s\S]{0,300}?return res\.status\(409\)\.json\(\{ error: 'No pudimos crear tu cuenta con ese nombre\. Probá de nuevo\.' \}\)/);
ok(/app\.post\('\/api\/landing\/signup', landingIpLimiter, _landingSignupHandler\)/.test(src), 'landing: la ruta usa el handler revisado');
ok(/_landingSignupHandler\(req, fake\)/.test(src), 'quick-entry: usa el handler revisado');
ok(/createUserAsPublisher\([\s\S]{0,200}?if \(!r\.success\)/.test(land), 'landing: la rama con key de publicista rechaza todo !success (alreadyExists incluido)');
ok(!/giroxSyncStatus:\s*'linked'/.test(land), 'landing: no marca linked en 1girox');

console.log('/api/auth/login (sí vincula, pero tras validar la clave)');
const login = block(/app\.post\('\/api\/auth\/login',/, NEXT_ROUTE);
const iVal = login.indexOf('girox.validateCredentials(username, password)');
const iInvalid = login.search(/if \(!gxAuth\.valid\)/);
const iLinked = login.search(/giroxSyncStatus: 'linked'/);
const iCreate = login.indexOf('User.create(');
ok(iVal >= 0 && iInvalid > iVal, 'login: valida la clave contra 1girox y corta si no vale');
ok(iCreate > iInvalid && iLinked > iInvalid, 'login: crea / vincula la cuenta local DESPUÉS de validar');

// Lib sin cambios: syncUserToPlatform sigue devolviendo success+alreadyExists para un jugador existente
// (el rechazo es de las rutas públicas; staff / login / SSO siguen vinculando).
const gx = fs.readFileSync(path.join(__dirname, '..', 'src', 'services', 'giroxService.js'), 'utf8');
ok(/return \{ success: true, alreadyExists: true,/.test(gx), 'giroxService.syncUserToPlatform: contrato intacto');

if (fails) { console.log(`\n${fails} FALLA(S)`); process.exit(1); }
console.log('\nOK test-signup-no-link');
