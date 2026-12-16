# CLAUDE.md — Contexto del proyecto VIPCARGASANTINO

> ⚠️ **LEER PRIMERO (continuidad entre sesiones).** El owner trabaja en **Tails sin
> almacenamiento persistente**: al reiniciar la PC se borra TODO lo local y vuelve a
> clonar este repo desde GitHub. Por eso el contexto vive ACÁ (en el repo), no en la
> memoria local del asistente.
>
> **REGLA PERMANENTE (los 3 docs vivos):** tras cada cambio significativo (feature,
> fix importante, decisión de diseño) mantené actualizados:
>   1. `WORKLOG.md` — QUÉ se hizo y por qué (diario de sesiones, entrada numerada).
>   2. `docs/ARCHITECTURE.md` — CÓMO funciona (si el cambio altera un flujo, modelo,
>      endpoint o agrega una trampa nueva, reflejalo ahí; corregí lo que quede stale).
>   3. `CLAUDE.md` (este archivo) — solo si cambió algo del CONTEXTO de arranque
>      (estructura, gotchas de primer nivel, reglas de trabajo).
> Commiteá y pusheá a GitHub para que la próxima sesión pueda seguir donde se dejó.
> Esta regla aplica siempre, sin que el owner tenga que pedirlo cada vez. El objetivo:
> que una sesión nueva en Tails sepa TODO leyendo estos docs, sin re-analizar el repo.
>
> Al iniciar una sesión nueva: leé `WORKLOG.md` (estado actual) y `docs/ARCHITECTURE.md`
> (mapa completo de modelos, flujos, front y trampas — actualizado 2026-07-09 tras una
> lectura de punta a punta del repo). Antes de modificar un flujo central, leé además
> el código puntual del área. El código es la verdad; los docs son el mapa.

---

## Qué es

Backend de una **sala de juegos** (mercado argentino) que opera como wrapper sobre la
plataforma externa **1girox** (Partner API REST/JSON; panel en `admin.1girox.com`).
Capta usuarios, los crea en la plataforma por API, gestiona cargas/retiros vía CBU,
reembolsos, ruleta, fueguito, referidos y campañas/publicistas. UX en PWA con
notificaciones push (FCM).

> **Migración 2026-07-31:** antes el wrapper era sobre **JUGAYGANA** (`admin.agentesadmin.bet`). Los clientes viejos
> (`jugaygana.js`, `jugaygana-movements.js`, `jugayganaService.js`, `jugayganaPublisherSessions.js`,
> `referralRevenueService.js`, `jugayganaUserLinkService.js`) se **ELIMINARON del repo el 2026-10-18 (#410)**: están en el
> historial de git si hiciera falta mirarlos. No confundir con `src/platforms/jugaygana.js` (adaptador nuevo, #378).

**Stack:** Node 20 · Express · MongoDB (Atlas) · Mongoose · Socket.IO (+ Redis adapter
para multi-instancia en AWS EB) · Firebase Admin (FCM) · AWS SNS (SMS OTP).
Deploy: AWS Elastic Beanstalk (despliegue INMUTABLE sin caída, `.ebextensions/01-sin-caidas.config`, #1083 — no sacarlo). **El MISMO zip corre en VARIAS AWS (#1136/#1172): picaroja.com, rapidogirox.com y (próxima) picarojaok.com**; cada uno con env `SITE_URL` (su dominio). Un link absoluto NUEVO que vea el cliente sale de `getPublicBaseUrl()` o, si responde a un pedido, de `_reqSiteUrl(req)`; nunca picaroja.com fijo. **Dominio público de ESTE backend: picaroja.com** (#570; vipcargas.com es OTRA página, VIPCARGAS).
Landing de pauta en Vercel: grupospicaroja.com (carpeta `landing/`). Git user: jupedro2112-pixel.

## Estructura

- `src/services/sharedLedger.js` + bloque `#251 REGISTRO COMPARTIDO` de `server.js` — 🔗 registro compartido de transferencias entre apps (#1181, APAGADO de fábrica).
- `src/services/dniCbu.js` + bloque `#242 CBU POR DNI` de `server.js` — 🪪 CBU por DNI (#1173, réplica #242 de AUTOREEMBOLSOS; llave
  `Config['dniCbu'].enabled`, APAGADA de fábrica; hasta 3 cuentas especiales con tope desde #1177). Detalle en `docs/ARCHITECTURE.md` → "🪪 CBU por DNI".
- `server.js` (~15.7k líneas) — entry point. ~180 rutas, authMiddleware inline (~L2477),
  Socket.IO (~L7325), motores cron por setInterval (~L14100+), bootstrap async con SSM
  (final del archivo). Comentario dice "en migración" pero en la práctica sigue
  creciendo acá. (Los números de línea derivan con cada cambio — usar grep.)
- `config/database.js` — el `connectDB` que server.js realmente usa (TTL de mensajes,
  proxy a /src/models). **OJO: hay DOS connectDB** (este y `src/models/index.js`); el
  segundo NO se usa desde server.js. No tocar schemas en config/database.js (sólo
  define ExternalUser y UserActivity; el resto es proxy a /src/models).
- `src/services/giroxService.js` — **cliente ÚNICO de la Partner API** (altas, saldo,
  cargas, retiros, bonos, cambio de clave y login único/SSO).
- `src/services/giroxUserLinkService.js` — resuelve y cachea `User.giroxUserId`.
- `src/services/giroxPublisherKeys.js` — alta de jugadores con la API key del publicista.
- `src/utils/periodRanges.js` — rangos de fecha (ayer / semana / mes) en hora argentina.
- `src/platforms/` — **multi-plataforma (2026-10-16):** registro (`index.js`), adaptador girox
  (envoltura de giroxService), **esqueleto de Ganamos** (`ganamos.js`, mismo contrato, sin API
  hasta cargar `GANAMOS_API_URL`/`GANAMOS_API_KEY`) **y de JUGAYGANA** (`jugaygana.js`, #378, ídem con `JUGAYGANA_*`;
  logo en `public/images/jugaygana.png`). Checklist para conectarla: `docs/PLATFORMS.md`.
- `src/models/` — schemas Mongoose canónicos (fuente de verdad). `Story.js` (#361) = HISTORIAS de la app que
  publica el admin (panel → Historias; PWA `js/stories.js`, anillo arriba a la derecha al lado de Perfil; vencen por
  horas, `Config['storiesConfig']`). No confundir con `InfluencerStory` (placements de publicistas).
- `src/services/` — lógica (referidos, notificaciones, otp, metaCapi, fbAds, hgcash,
  comprobantes IA, analítica publicistas…).
- `public/` — PWA del cliente (namespace global `window.VIP`, SW único
  `firebase-messaging-sw.js`). **Tema visual (#370):** `css/pin.css` se carga ÚLTIMO y re-pinta todo en estilo
  "Pinterest" (blanco/grises/rojo) salvo la Carga manual (chat WhatsApp): cualquier color nuevo en la PWA va ahí
  COMO TOKEN `--p-*` (en `:root` + override en `html[data-theme="dark"]`, **modo nocturno #392**, `localStorage vip_theme`,
  botón 🌙 en la barra y en Perfil), nunca un color fijo ni en chat.css con neón. `public/adminprivado2026/` — panel admin (~12k líneas
  de admin.js, cookie httpOnly, SW propio `admin-sw.js` con scope /adminprivado2026/). **Tema (#383):** `pin-admin.css`
  se carga último y pisa el tema oscuro (mismo estilo que la app). **Modo nocturno (#388):** `html[data-theme="dark"]`
  redefine los tokens `--p-*` (default dark, `localStorage admin_theme`, botón en el pie del menú): cualquier color nuevo
  del panel va como token en `:root` + override en el bloque dark, nunca fijo. COMANDOS se arma por sectores con
  `initCommandsAccordion` (#389: tarjetas abiertas con color/icono/descr. desde `CMD_ACC_DESC`; mueve nodos, no cambia ids).

## Cosas que NO hay que romper (gotchas)

- **Alta pública = nunca vincular (#1180, réplica #279c de BUFFALOGIROX):** `/api/auth/register`, `register-quick` (cerrada con 410) y
  `_landingSignupHandler` (landing + entrada rápida) RECHAZAN si `syncUserToPlatform` dice `alreadyExists` (400 "Ese nombre de usuario ya está
  en uso" / landing 409) ANTES de crear User / ChatStatus / ReferralEvent: el alta no prueba la clave del jugador, vincularlo era robarle la
  cuenta y el saldo. Solo vinculan el login (valida la clave en 1girox), el staff y el SSO. Un alta pública NUEVA hace lo mismo. Test:
  `node scripts/test-signup-no-link.js`.
- **SEGURIDAD (#956, 2026-10-24):** `adminMiddleware` deja pasar a todo el staff, pero `STAFF_DENY_MUTATIONS` (server.js) rechaza a depositor/withdrawer/
  comunidad las mutaciones de sólo-admin (fichas, historias, bonos, config, clientes); una ruta admin NUEVA que mute algo sensible va a esa lista o
  chequea `req.user.role === 'admin'`. Las cuentas de landing nacen con clave ALEATORIA (ya no "asd123"); entrar con "asd123" fuerza el cambio.
  Staff: sesión de 8 h y logout revoca (tokenVersion). Login con bloqueo por cuenta (10 fallos / 15 min) y claves de Datos/INICIO con 6 intentos.
  **#995:** el chequeo compara la ruta sin barras finales (no sacarlo); antifraude del retiro fail-closed (`level:'unchecked'` ⇒ revisión);
  bono de historia una vez por historia (`User.storyBonusUsed`); carga manual repetida en 90 s pide confirmar (`DUP_DEPOSIT`). Detalle: ARCHITECTURE "#995".
- **🚨 SEGURIDAD #1117 (intrusión 2026-11-11):** bloqueo de emergencia por variables de entorno de AWS (`STAFF_LOCKDOWN` código nuevo, `STAFF_LOCKDOWN_KEEP`
  usuario del dueño, `STAFF_LOCKDOWN_PASS`, `STAFF_LOCKDOWN_PIN`): cierra sesiones de TODO el staff y desactiva a todos menos al dueño (jugadores intactos).
  `PANEL_OWNER` (**#1130: uno o VARIOS usuarios separados por coma**; `_isOwnerName(u)` / `_panelOwnerTokens()`; `PANEL_OWNER_PASS` sólo restaura al PRIMERO): sólo el dueño toca roles / cuentas de staff / claves del panel (`_isPanelOwner`; una ruta NUEVA que toque staff o permisos lo usa). El ROL se lee de
  la BASE (authMiddleware y socket), nunca del token. Las respuestas firman con el nombre de TURNO; la cuenta real está en `metadata.agent`.
  `STAFF_LOCKDOWN_TEMP` = clave temporal del staff con cambio obligatorio (`staffMustChangePw`). Test `scripts/test-security-1117.js`.
- **SÓLO EL DUEÑO #1124:** `_isPanelOwner` falla CERRADO (sin `PANEL_OWNER` nadie es dueño); `OWNER_ONLY_MUTATIONS` (adminMiddleware) = credenciales de 1girox/hgcash, CBU, cuentas,
  webhooks, píxeles, Telegram, claude-dev: una ruta NUEVA de esa clase va ahí. Cuentas de prueba ya no se promueven a admin. `_cronClaim` falla cerrado. Eventos del socket con try/catch global.
- **🛡️ AUDITORÍA DEL STAFF #1125 (réplica BUFFALOGIROX #245/#246):** todo ingreso, cambio de clave y escritura en `/api/*` de una cuenta de staff queda en `StaffAudit`
  (permanente) con IP REAL (`_reqIp`, a prueba de `x-forwarded-for`/`cf-connecting-ip` falsos) + huella del dispositivo (`X-Device-Id`/`X-Device-Fp` del panel). Panel → 🛡️
  Seguridad (sólo el dueño). Avisos al grupo privado de Telegram. Un camino NUEVO que cambie una clave llama `_auditPasswordChange(req, target, via)`; una ruta nueva que
  reciba un secreto con nombre raro lo suma a `_AUDIT_SECRET_RX` (si no, queda en el registro). Detalle: ARCHITECTURE "#1125".
- **DUEÑO SIEMPRE ADENTRO #1119:** `_ownerGuardTick` restaura cada 2 min la cuenta de `PANEL_OWNER` (admin, activa, clave `PANEL_OWNER_PASS` de AWS). No sacarlo.
- **RESCATE #1118:** `/admnuevo` (env `ADMIN_RESCUE_USER` / `ADMIN_RESCUE_PASS`, nunca en el código) maneja cuentas de STAFF sin el panel; registro `Config['adminRescueLog']`.
- **SEGURIDAD #1053:** link de acceso de un depositor sólo para clientes SIN cargas; push masivas / plantillas sólo admin (agentes: `/send` a uno);
  login por código SMS sólo `role:'user'`; "asd123" en cuenta con cargas ⇒ `DEFAULT_PASSWORD_REVOKED`; bono que tipea el agente pasa por `_capGift`; el bono de
  1ª carga se reserva con `_reserveFirstDepositBonus` (un camino NUEVO de bono de 1ª carga tiene que usarla). Test `scripts/test-security-1053.js`.
- **EL REPO ES PÚBLICO en GitHub (#413).** Nunca escribir claves, hashes, tokens ni API keys en código ni en docs (ni en el
  WORKLOG al citar pedidos del owner: reemplazar por "[clave]"). Credenciales siempre por env/SSM o por el panel (cifradas).
  La clave del admin `iginte1000` se rotó el 2026-10-18 y vive sólo en manos del owner.

- **JWT_SECRET y otros secrets** se cargan desde AWS SSM en el bootstrap async, NO al
  `require()`. Por eso hay lazy getters en `src/middlewares/auth.js` y rutas.
- **IDEMPOTENCIA POR `reference` (lo más importante de la plataforma nueva).** Cargas,
  retiros y bonos llevan una `reference` única por operación. Reintentar con la MISMA
  no duplica (la API devuelve `duplicate:true`). Se rompe plata en las dos direcciones:
  si dos operaciones DISTINTAS comparten reference, la segunda **no se acredita** (el
  cliente transfiere y no recibe fichas); si la reference **cambia** entre reintentos
  del mismo pago, se paga **dos veces**. Por eso cada flujo la deriva de una llave que
  ya es única y estable (id de Transaction, periodKey del reembolso, movimiento
  bancario, id del giro/payout). Ver la tabla de prefijos `vip-*` en ARCHITECTURE §.
- **Rate limit: 60 req/min** en la Partner API. Hay un limitador local (`GIROX_MAX_RPM`,
  default 55) pero es **por proceso** → con N instancias en EB el techo real es N×55 y
  el 429 sigue siendo posible (se reintenta respetando `Retry-After`).
  **#1139-#1141:** el techo de cada key se ajusta SOLO (sube sin 429, baja con 429; `_effLimit`, nunca `_laneLimit` para el techo vigente) y los logs
  `[girox-uso]` (uso por key y por minuto) y `[limite-propio]` (corte del límite del servidor: clientes 300/min por IP, staff `STAFF_RATE_MAX` 1500) son
  lo PRIMERO que hay que mirar ante "todo saturado".
- **Rollover ACTIVO en la plataforma:** el jugador puede tener saldo que NO puede
  retirar. Validar retiros contra `wagering.available`, **nunca** contra `balance`.
- **El netwin sale de la Partner API** (`GET /players/{username}/stats`, v1.8), por
  username y con la misma API key. ⚠️ `netwin` POSITIVO = el jugador PERDIÓ (es la base
  del reembolso); negativo = ganó. Máximo 92 días por consulta, y el rango se evalúa
  en hora argentina del lado de la plataforma. Para varios jugadores está el batch
  (`POST /players/stats/batch`, hasta 100) — es lo que hace viable el cálculo de
  comisiones de referidos sin comerse el límite de 60 req/min.
- **Reembolsos por RANGO**, según lo perdido EN EL PERÍODO que se reclama — no un acumulado.
  Ver `src/utils/refundTiers.js`. **Desde #349 (2026-10-17) hay TRES períodos: DIARIO (sobre lo
  perdido ayer, todos los días) · SEMANAL · MENSUAL**; desde #833 (2026-10-22) el DIARIO es 10% (antes 25% / 20%), planos (un solo rango sin techo),
  editables en Comandos → Rangos de reembolso. El diario había sido eliminado el 2026-08-07 (#153).
  Cartel "NOVEDAD" del Inicio: `/sys_entry_news` ({pct} = % diario).
  **Desde 2026-09-11 la base es la pérdida sobre plata REAL** (`netwin −
  bonus.granted` del período) y además existe el **reembolso ACUMULATIVO de por
  vida** (`_cashbackStateToday`, `src/utils/cashbackFormula.js`, modelo
  `CashbackClaim`) que sigue `docs/ESPEC-REEMBOLSO-1GIROX.md` de la gemela (ese doc vive en el repo gemelo, acá NO está): pct% de
  (neto de por vida − TODO lo regalado, reembolsos cobrados incluidos) − cobrado.
  Un tipo nuevo de regalo ⇒ sumarlo a `CASHBACK_GIFT_TX_TYPES`. Validar cambios con
  `node scripts/test-cashback-spec.js`. Detalle: ARCHITECTURE §5.
- **#659 (owner 2026-10-20): TODOS los regalos van con el ROLLOVER GLOBAL (`Config['bonusRolloverX']`, ×5; panel → Estrategia →
  rollover): bonos de carga, fueguito, ruleta, misiones, código de bienvenida, extra por instalar, REEMBOLSOS (los tres períodos y el
  acumulativo), bono de nivel VIP y rakeback. **#991 (2026-10-28):** las comisiones de REFERIDOS también son BONO, con rollover ×`Config['referralRolloverX']` (1) vía `creditGift` (si 1girox no acepta ×1 como bono, entran como carga ×1, misma reference). Misiones y reembolso acumulativo usan SIEMPRE el global (`_giftRolloverX`), no su propio número. Validar con `node scripts/test-gift-rollovers.js`.
  **#1040 (2026-11-09):** un bono nuevo con cliente que YA tiene bono activo va como BONO con el resto del viejo SUMADO (`bonusCarryOver`; 1girox pisa
  el viejo): antes caía a CARGA y figuraba como "Carga" en 1girox (reclamo del owner). Un bono NUEVO con rollover tiene que pasar por `creditGift` o por
  `creditUserBalance(..., {multiplier, carryOver:true})`, nunca un `/bonus` directo. Un regalo que igual entre como carga se marca `metadata.creditedAs:'deposit'`
  (el cierre vs 1girox lo cuenta en cargas); los arrastres quedan en `bonus_carry_log`.
  **#1167 (2026-11-25):** el arrastre tiene CONTROL DE PLATA: si tras arrastrar el saldo sube bastante más que el regalo, se pone solo EN PAUSA
  (`Config['bonusCarryPause']`; se reactiva en Transacciones, sólo admin general) y los regalos a quien tiene bono activo salen por depósito. Un
  camino NUEVO que arrastre tiene que llamar `girox.checkBonusCarry(...)` con el `balBefore` de `bonusCarryOver` y respetar
  `girox.bonusCarryPaused()`. Toda acreditación NUEVA manda a 1girox una `description` que empieza con el TIPO en mayúsculas (`REEMBOLSO …`,
  `REGALO — …`, `BONO — …`, `COMISIÓN …`, `DEVOLUCIÓN …`) y guarda `..._giftMeta(resultado)` en el `metadata` de su Transaction (el monto de la
  Transaction es SIEMPRE el regalo pedido, nunca regalo + resto). Test: `node scripts/test-gift-carry-check.js`.
  **#882/#883 → #976:** TODA carga real (hgcash y manual) va con rollover propio ×`Config['depositRolloverX']` (**1** desde 2026-10-24, antes 3) en
  `_depositWithBonus`; el bono ×5. Retiro mínimo `Config['withdrawMinArs']` $5.000 (#976). Registro abierto (`noWelcomeGifts`): sin fichas gratis ni 2ª
  carga hasta ser CLIENTE FIEL (**#1039:** `Config['trustRule']` = 3 cargas reales + 7 días desde la primera, `_isTrustedClient` / `_noWelcomeActive`;
  recorrido `retentionJourney.isTrusted`); recién ahí entra a toda la estrategia, sin regalo especial (#977). Un gate de bienvenida NUEVO usa `_noWelcomeActive(u)`, nunca el flag crudo.
  Devoluciones de retiro rechazado: libres (no pasan por ahí). Un flujo nuevo de carga real tiene que usar `_depositWithBonus`.
  El texto de abajo describe el estado anterior (regalo directo ×0): hoy ya no aplica a ningún regalo.
- **Regalos = BONO 0 "regalo directo" (2026-09-07, v1.10+):** reembolsos, ruleta,
  rakeback, nivel VIP, referidos e instalación se acreditan con `creditUserBalance`
  → `/bonus` con `multiplier: 0` (figura como Bono en 1girox, retirable al instante,
  no pisa el bono en curso), con precheck contra GET /config y fallback automático a
  depósito libre (misma reference) si el bono rebota por negocio. Kill switch:
  `GIROX_GIFT_AS_BONUS=0`. El **fueguito** con rollover >0 va por `/bonus` con ese
  multiplier (si el jugador ya tiene bono activo cae a depósito con multiplier — no
  pisarle el bono). La **devolución de retiro rechazado** sigue como depósito (no es
  regalo). La ruleta ahora escribe Transaction type 'roulette'. Detalle: ARCHITECTURE §4.5.
- **Bonos AUTOMÁTICOS en la carga con TOPE (2026-09-18):** todo bono en % pendiente
  (app, código de bienvenida, ruleta diaria, lote) lo aplica `resolveAutoBonus` en la
  carga manual y en hgcash — X% hasta `Config['bonusCap'].capArs` ($20.000) y `restPct`
  (20%) sobre el resto (`src/utils/bonusCap.js`, test `scripts/test-bonus-cap.js`). Pisa
  el bonus del agente y deja nota interna. Registro manual (`createdByAgent` /
  `acquisitionSource:'manual'`) = sin bonos de bienvenida. **#290:** la PRIMERA carga real lleva
  `Config['firstDepositBonusPct']` (50%, panel) si no hay otro bono pendiente. Ruleta diaria: premios en
  `Config['dailyRoulette']` (panel), % pendiente en `User.dailyRoulettePendingPct`.
- **BONO GENERAL DE CARGA (#1171, réplica #267/#268/#270 de BUFFALOGIROX):** `Config['generalDepositBonus']` (COMANDOS → Bonos automáticos, fecha de
  fin obligatoria, se apaga solo) compite al FINAL de `resolveAutoBonus` con lo que dio la cadena: **va el mayor** y el perdedor se devuelve con
  `revert()` (por eso la cadena se calcula SIN `settle` hasta saber quién gana). Una fuente nueva de % en la carga va en la cadena, ANTES de
  `_generalBonusFor`; si no reserva nada, que traiga `reserved:false`. Un efecto nuevo de "la carga salió con bono" en la carga manual tiene que
  saltearse con `_auto.source === 'general_deposit_bonus'` (como el fueguito). Un camino de carga nuevo pasa `{ platform }` a `resolveAutoBonus` (#1171b: el general es sólo de 1girox), `{ bonusMultiplier: auto.mult }` a
  `_depositWithBonus` y llama `_emitGeneralBonusNotes` ya acreditada. Test: `node scripts/test-general-bonus.js`.
- **Roles:** `user`, `admin` (todo), `depositor` (solo cargas), `withdrawer` (solo
  retiros), **`cajero` (#1126) = cargas + retiros a la vez (la UNIÓN de depositor y withdrawer, nunca más que eso)**, `comunidad`,
  `publisher_admin` (solo crea usuarios de su publicista — lockdown via
  `PUBLISHER_ADMIN_ALLOWED_PATHS`). Un chequeo de rol NUEVO que admita a depositor o a withdrawer tiene que admitir también a `cajero`
  (`ADMIN_ROLES` ya lo tiene; las listas sueltas `['admin', 'depositor']` / `['admin', 'withdrawer']` se completan a mano).
- **Auth:** JWT por header Authorization O por cookie httpOnly `admin_api_session`
  (el panel admin usa cookie).
- **Mensajes automáticos al usuario** son editables desde la sección COMANDOS
  (comandos `/sys_*`). Usar el helper `renderSystemCommand(name, fallback, vars)` para
  cualquier mensaje automático nuevo. **Ningún % de bono hardcodeado en textos**
  (owner 2026-09-17, varían por mes/día): va a Config + variable (ej. `{pct}` del bono
  por instalar la app, `Config['installBonusPct']`, editable en COMANDOS).
- **API de 1girox desde el panel (#310, 2026-10-17):** Base URL + key en Config['giroxCredentials'] (cifradas con
  `JWT_SECRET`, panel > env/SSM, `giroxService.setCredentialsOverride`). Sin API, `connected:false` ⇒ la landing no
  crea cuentas y el casino no abre; se arregla cargándola en COMANDOS → "🎰 API de 1girox (plataforma de juego)" (#1176: el banco automático hgcash ya no está en COMANDOS).
- **hgcash desde el panel (2026-10-07 → #1160):** token de API y secreto del webhook se cargan en **🏛️ Bancos configuración** (hasta 3
  cuentas, cifradas con `JWT_SECRET` en `Config['hgcashAccounts']`; lo viejo de `Config['hgcashCredentials']` se migra solo a `a1`;
  **panel > SSM**; el webhook acepta la firma de cualquiera de las cuentas). El reenvío de avisos a otras páginas sale de
  `Config['hgcashFanout']` (si existe) o de `HGCASH_FANOUT_URL`. Rotar `JWT_SECRET` ⇒ recargar las credenciales en el panel.
- **PAGOS DE RETIROS: candado anti pago doble (#1163–#1165, réplica de AUTOREEMBOLSOS #219–#221; detalle en ARCHITECTURE "🛑 Pagos de retiros"):**
  la idempotencia del banco sólo vale dentro de UNA cuenta. Todo camino que mande un retiro al banco (hoy sólo `_payPendingPayout` y
  `_payPayoutViaFinpro`, que también usa el pago AUTOMÁTICO) respeta `_payoutVerifyBlock`, llama a `_payoutResendGuard(...)` ANTES de
  reclamarlo, `_payoutNoteSend(...)` justo antes del envío y `_payoutNoteResult(...)` con la respuesta. En hgcash el token va EXPLÍCITO
  (`createCashOut({ token })`, cuenta fijada al empezar el pedido). Un pago automático NUNCA manda `confirmOtherBank`: si el candado pide
  confirmación queda para una persona (`_payoutGuardAutoHold`). No aflojar la espera de 2 minutos ni dar por "rechazado" un envío sin
  respuesta clara (queda VERIFICANDO 3 min: no se paga, no se marca pagado, no se rechaza). Un flujo propio nuevo que saque plata por hgcash
  suma su prefijo de externalID a `_CAJA_OUR_EXT`. Test: `node scripts/test-payout-guard.js`.
- **DOS BANCOS CON API: hgcash y Finpro (#1160, réplica de AUTOREEMBOLSOS #194–#216; detalle en ARCHITECTURE "🏛️ Bancos"):** tres llaves en
  "Bancos automáticos": por dónde ENTRAN las cargas (`hgcash.enabled` / `Config['finpro'].enabled`), por dónde SALEN los retiros
  (`getBankProvider()`) y qué cuenta VE el cliente (`getBankShown()`: sólo ese banco reescribe `Config['cbu']`, sin heredar nada de la cuenta
  anterior). Reglas: **un pago recuerda su banco y su cuenta** (`paidVia`, `hgAccountKey` / `fpAccountKey`) y se consulta SIEMPRE con
  `_hgTokenFor(x.hgAccountKey)` / `_fpCtxFor(p.fpAccountKey)`, nunca con la cuenta en uso (la rotación `_bankRotationTick` la cambia SOLA); todo
  flujo nuevo que pague guarda esa clave; **nunca se reenvía un lote de Finpro sin respuesta** (se consulta con `_finproSyncPayout`);
  `_hgMovementAutoOff(m)` es el único punto de "no se carga solo" y cubre los dos bancos; un `BankMovement` sin `provider` es de hgcash; un texto
  nuevo sobre una carga usa `_bankLabel(m.provider)`; "¿el banco puede pagar?" = `_payoutBankReady()`, no `hgcashPay.isEnabled()`. Las cuentas y
  la rotación se leen/guardan ESTRICTO (`_cfgStrict` / `_cfgSetStrict`) y `Config['hgcash']` sólo con `_hgcashSetFields` (#1012). Cargar/borrar
  cuentas, las tres llaves y la rotación son del dueño (`OWNER_ONLY_MUTATIONS`). Las alertas de bancos van por `bankAlert` (panel). Un banco o
  cuenta nuevos se suman a `_rotSlots()` / `_rotProbe` / `_rotSlotBlocked`. Carga adelantada, saldo/arqueo, gastos por API y devolución bajo
  el mínimo siguen siendo SÓLO hgcash. Las credenciales NO van en el repo. Tests: `node scripts/test-finpro-accounts.js`,
  `test-finpro-webhook.js`, `test-bank-rotation.js`.
- **¿DE QUÉ CUENTA SALEN LOS RETIROS? (#1168, réplica #223 de AUTOREEMBOLSOS; detalle en ARCHITECTURE "💸 ¿De qué CUENTA…"):** un token de hgcash
  puede ver VARIAS cuentas: la de un perfil sale de `_hgPickApiAccount` (fijada `payAccountId` > única > CBU > titular igual > titular contenido por palabras enteras > id > adivinar; la etiqueta nunca para "contiene"), nunca
  `acc.data[0]` ni "la primera en pesos". El retiro sale por lo que diga `_payoutPickSource` (`Config['payoutSource']`: `active` por defecto /
  `fixed` / `richest`, o `source` del pedido), resuelto UNA vez en `_payPendingPayout` → `req._paySrc`. Un camino nuevo que pague un retiro pasa
  por `_payPendingPayout`; si no puede, usa `req._paySrc.key`, le pasa esa MISMA key al candado y la guarda (`hgAccountKey` + `hgDebitAccountId`
  / `fpAccountKey`). Nunca caer en silencio a otra cuenta si la elegida no está, ni dejar que el pago automático cambie solo de cuenta
  (`_payoutAutoJump`). **#1168c (réplica #223c):** la cuenta REAL del envío es UN solo campo, `hgDebitAccountId` (no crear `lastSendAccountId`);
  todo envío por hgcash le pasa su `accountId` real a `_payoutResendGuard` y a `_payoutNoteSend` (mismo perfil + otra cuenta real = espera +
  confirmación). `resolveHgcashAccountId({ acct })` no tiene respaldo "último movimiento": si devuelve null, el pago NO sale. En `richest` un
  reintento vuelve por la misma cuenta (`retry-same`) y una cuenta sin secreto de webhook no se elige sola (`_paySlotNoWebhook`). Antes de
  declarar una función en server.js / admin.js, verificar que el nombre no exista (el test lo controla).
  Devoluciones bajo el mínimo, gastos por API y bajadas NO siguen esta regla. Tests: `node scripts/test-payout-source.js` y `test-payout-guard.js`.
- **Transaction** (cargas/retiros) es permanente (sin TTL). **Message** tiene TTL de 3
  días. La analítica de clientes se basa en Transaction.
- **Montos en PESOS.** ⚠️ Ojo si mirás código o docs viejos: JUGAYGANA trabajaba en
  centavos y todo se multiplicaba ×100. **1girox NO** — se manda el monto tal cual, con
  decimales si hace falta. Multiplicar por 100 sería cargar 100 veces de más.
- **No hay NINGUNA sesión que renovar.** Auth por `X-Api-Key` fija en todo, incluido
  el netwin. Se fueron `ensureSession`, el mutex de login, `isHtmlBlocked` y el Bearer
  del panel (con `giroxReportsService`, eliminado el 2026-07-31).
- **Bonos automáticos APAGADOS por flags** (owner 2026-06-24): `INACTIVIDAD_DISABLED`
  y `BONUS_STRATEGY_DISABLED` (server.js) + `CHARGE_BONUSES_DISABLED`
  (notificationRulesService) + bonos de encuesta con `bDays=[]`. Tope 30% en TODO lo
  automático (cap de lectura en `_getActivePromoBonus` incluido).
- **Ruleta diaria: GIRO GRATIS + DORADO (#1010).** Gratis = sólo % EXTRA para la carga de HOY (vence 00 h) a quien tiene ≥1 carga real,
  app y sin cuenta secundaria/marcas (`_rouletteFreeEligible`); dorado = con la carga del día. El guard `isRouletteText` (notificationService)
  SIGUE bloqueando toda push con texto de ruleta salvo `data.allowRoulette='1'` (sólo el aviso diario `_rouletteNudgeTick`). Los avisos de
  reembolso calculan el monto igual que el reclamo: si se cambia el cálculo del reclamo, cambiar `_refundRemindRun`. Test `scripts/test-roulette-free.js`.
- **Multi-instancia (AWS EB):** los crons son `setInterval` en CADA instancia; su
  idempotencia depende de índices únicos (EncuestaFire.slotKey, InactividadFire.fireKey,
  HgcashCharge.chargeKey, DailyRouletteSpin userId+dateKey). No quitar esos índices.
- **Front frágil:** cientos de `onclick` inline dependen de funciones en `window.*`
  (no renombrar exports sin actualizar el HTML/strings). Tabla de usuarios del panel
  acoplada a `USERS_LIST_FIELDS` del backend (columna nueva ⇒ sumar campo al select).
  Detalle completo de trampas en `docs/ARCHITECTURE.md` §7.

- **CBU por DNI (#1173, réplica #242 de AUTOREEMBOLSOS; APAGADO de fábrica, llave = `Config['dniCbu'].enabled` — acá no hay `featureFlags`; tarjeta en 🏛️ Bancos — Configuración desde #1175):**
  todo lugar NUEVO que le muestre o le valide el CBU a un cliente pasa por `_cbuForUser(userId)` (nunca `getConfig('cbu')` directo). El especial
  vive solo en `Config['dniCbu']`: no sumarlo a `Config['cbu']`, a la rotación ni a las cuentas de un banco (es una cuenta SIN carga automática).
  `User.dni` guarda SIEMPRE el DNI (nunca CUIT/CUIL), sale solo de `dniCbu.dniFromIdDoc` sobre un campo de ORIGEN, jerarquía manual > banco >
  comprobante, sin pisar. **Defensas que no se aflojan sin el owner:** el banco enseña solo con la carga AUTOMÁTICA contra el comprobante leído
  de ese cliente (`_dniCbuAutoLinked`: nunca cliente de confianza sin leer, carga adelantada, lo hecho a mano ni un saliente); el comprobante
  solo si el DESTINO leído es una cuenta nuestra y el ordenante no somos nosotros; Finpro solo con la marca `fromCUITSource` o consultando a
  Coelsa. Aprender el DNI va SIN `await` y con `.catch` en los flujos de carga. Toda lectura de la llave en un camino de siempre va por
  `_dniCbuKeyOn()` (memoria de 30 s): apagada no se leen usuarios ni se escribe nada. Los campos `dni*` / `cbuMode*` son `select:false`: no
  mandarlos a la app, a publicistas ni a un log en claro (`maskDni`); las notas del chat no llevan el DNI; `dni` / `ownDocs` siguen en
  `_AUDIT_SECRET_RX`. Guardar la config es del dueño (`OWNER_ONLY_MUTATIONS`). Con documentos pedidos a la IA, un comprobante que apagado se
  leía nunca puede quedar en error (`PROMPT_DOCS` por anclas que degradan + `firstJsonObject`) y `rawText` sale por lista blanca (`safeRawText`).
  Sin la lista automática de documentos NUESTROS (`own.autoOk === false`) ninguna fuente automática aprende (`own_unknown`, #242c/d): toda
  fuente nueva lo mira. Una ruta nueva que ESCRIBA lee la llave con `_dniCbuKeyOnFresh()` (sin memoria) y chequea rol / dueño ADENTRO de la
  ruta. Un comprobante `special_cbu` se confirma en Cargas pendientes y su cuenta del cierre sale de `_dniCbuReviewAccount` (#1173c). No renombrar `// ===== #242 CBU POR DNI` /
  `// ===== fin #242 CBU POR DNI =====`. **#1177 (réplica #244):** hasta 3 cuentas especiales (`Config['dniCbu'].accounts`, clave = fila del panel
  `s1`–`s3`) con tope diario / mensual que rotan (`dniCbu.pickAccount`, sin estado); lo cargado sale de las cargas a mano marcadas con
  `_dniCbuDepositAcct` (`metadata.dniCbuAcct` / `dniCbuCbu`, antes del `Transaction.create`, nunca frena la carga): hoy todo pasa por
  `_agentDepositHandler`; **un flujo NUEVO de carga a mano que no use ese handler tiene que marcar su Transaction con `_dniCbuDepositAcct`**.
  **#1177b: la cuenta elegida en "¿En qué cuenta entró la plata?" manda** (pasarla en `opts.bankAccount`): secundaria con CBU especial ⇒ esa
  (segura: no se le saca la marca por el consumo hgcash), secundaria no especial ⇒ no cuenta; principal ⇒ comprobante / última mostrada. Una
  carga de prueba no se marca (`_testDeposit`). Test: `node scripts/test-dni-cbu.js`.
- **Registro compartido entre apps (#1181, réplica #251 de AUTOREEMBOLSOS; APAGADO de fábrica, `Config['sharedledger']`):** todo camino NUEVO que acredite una
  transferencia del banco llama a `_sharedClaim` (a mano: `_sharedManualGate`) UNA vez antes de la plataforma, y suelta con `await _sharedRelease` SOLO si la
  carga seguro no salió (`_sharedNotCharged` y sin un intento dudoso antes, `sharedDoubt`; un timeout, 5xx o excepción NO suelta).
  Devolver plata de una transferencia también reclama (`_sharedRefundClaim`: ya cargada en otra app ⇒ no se devuelve, tampoco en aviso). Una adelantada con
  `advance.sharedTaken` no se rechaza sola: la decide una persona (#1181b). `src/services/sharedLedger.js` y la normalización del titular son
  IGUALES en todas las apps: no tocarlas en una sola. `BANK_SHARED_URI` nunca en un log, el panel ni el repo. Cada AWS necesita su nombre (`SITE_URL` o
  `BANK_SHARED_APP`). Una adelantada con `advance.shSent` distinto de `false` pudo salir: no frenarla. No renombrar `// ===== #251 REGISTRO COMPARTIDO =====` / su
  `fin`. Detalle en `docs/ARCHITECTURE.md` → "🔗 Registro compartido". Test: `node scripts/test-shared-ledger.js`.
- **Devolución / carga sin respuesta (#1182 / #1182b; SIEMPRE activo, sin llave):** todo camino NUEVO que cargue o devuelva una transferencia del banco llama a
  `_opDoubtMark(movementId, 'charge' | 'refund', quién, reference)` justo ANTES de llamar y mira lo que devuelve en `prev` (cómo estaba ANTES de marcar): si ahí
  apareció el otro lado, `_opDoubtBack` y no se llama. Después: `_opDoubtUndo` con un rechazo claro, `_opDoubtLost` sin respuesta, limpiar solo con éxito. Lo
  automático nunca cruza (va a revisión). A mano contesta 409 `REFUND_UNCERTAIN` / `CHARGE_UNCERTAIN` y se confirma con `doubtForce` = lista de movementId
  confirmados (nunca `true`; no mezclarlo con `sharedForce`). **El modal de carga usa una reference NUEVA cada vez: reintentar ahí NO deduplica** (por eso pregunta);
  solo deduplican la automática y Confirmar por el mismo monto (`vip-hg-…`) y la devolución (`refund-<id>`). No renombrar `// ===== #1182 INTENTO SIN
  RESPUESTA =====` / su `fin`, ni acortar `OD_FLY_MS`. Test: `node scripts/test-shared-ledger.js`.
- **Listas por URL del `adminMiddleware` (#1173c / #1173d):** `OWNER_ONLY_MUTATIONS` / `STAFF_DENY_MUTATIONS` se comparan contra
  `_authzPath(req)` (= `baseUrl + path`, lo que Express usó para RUTEAR), nunca contra el texto de `req.originalUrl`: con `#x`, una URL
  absoluta o una barra invertida el texto no coincidía y Express atendía la ruta igual (un admin que no era el dueño cambiaba el CBU de todos).
  No volver a leer `originalUrl` para un candado, y en una ruta sensible nueva poner además el chequeo de rol / dueño ADENTRO de la ruta.
  Test: `node scripts/test-dni-cbu.js`.
- **Landing ÚNICA para todas las páginas (#1172):** la landing de Vercel elige el servidor por el código de campaña (`GET /api/landing/campaign-exists`
  en cada uno; gana el primero de `BACKENDS` que la tenga activa). **Página nueva = agregarla a `BACKENDS` en `landing/index.html` (y volver a subir
  la landing) + env `SITE_URL` en su AWS + `siblingSites`** (panel 🔗 Otras páginas / env `SIBLING_SITES`, para que el alta de campaña no repita códigos).
  Todo uso nuevo de `API_BASE` en la landing va dentro de `onApi(fn)`; lo guardado en el navegador va POR servidor (`girox_signed` = `[{ base, username }]`,
  #1172b). Test: `node scripts/test-landing-multisite.js`.
- **Landing de pauta en el repo (#224):** `public/landing/index.html` servida en `GET /l/:code` (y `/ingreso` = campaña
  orgánica `INGRESO` que crea el boot, #306; `/l/demo` = vista previa sin cuentas); el alta
  crea el usuario en TODAS las plataformas con API conectada. **Plataforma fija (#225):**
  `User.preferredPlatform` evita la pregunta al cargar. **#781:** nace en `'girox'` y, si está vacía, la app y `decideForDeposit`
  usan la default (Girox con el tilde): nunca se pregunta salvo que el cliente fije otra. ⚠️ En scripts de edición usar
  `s.replace(from, () => to)`: un `$'` en el texto nuevo rompe el archivo (pasó con server.js).
- **Bono por instalar la app APAGADO por flag (#221, 2026-10-16):** `Config['installBonusEnabled']`
  (default false; panel → COMANDOS). Sin flag no hay cartel ni claim; lo ya reclamado se honra. El
  cartel dorado y las tarjetas del modal Info se ELIMINARON de la PWA. `/sys_install_app` es neutro
  (sin regalo) y una migración al boot pisa el texto viejo con "$5.000".
- **HOME 2.0 de la PWA (#220, 2026-10-16) + chat principal (#266, 2026-10-17):** hay CUATRO modos
  (`VIP.home.setHomeMode`, `sessionStorage vip_home_mode`). **easy (#366, MENÚ FÁCIL):** `#easyView` con saldo,
  CARGAR AHORA, reembolso / ruleta / referidos / ver la plataforma, ayuda por chat; **desde #1041 la app SIEMPRE arranca en Girox directo** (si está activo en el panel, aunque hayan elegido/fijado otro menú; "‹ Volver" del casino ⇒ Inicio; lo de abajo queda de respaldo). Antes: desde #836 se entraba a Girox directo salvo que la persona haya elegido otro menú (#937: en la app INSTALADA, Girox; el manifest manda `menu=girox`; **#980: COMPLETO hasta la primera carga y Girox directo después**, flag `localStorage vip_has_dep`; el manifest marca "elegido" sólo con `&picked=1`) (`localStorage vip_menu_user='1'` +
  `vip_menu_pref` = 'easy'|'full'|'basic'|'girox'; ya no se pregunta al arrancar ni a los 10 min; #670: 'girox' = "Girox directo", modo play + casino embebido abierto al toque con Carga rápida y Retirar adentro; menús activos por panel `Config['menusEnabled']`, #635) y "Inicio" (`goHome`) lo respeta. **play (entrada, #267):** `#entryView` con
  tabs Girox/Ganamos y la web pública de la plataforma embebida + botones Carga manual (→ mini) /
  Carga automática (→ full). **mini (= SOPORTE desde #373; antes "Carga manual"):** se entra al CHAT
  (`#supportPanel` inline con cabecera `#waHead` "Soporte" y la presentación de Martín `#supportIntro`, textos
  `/sys_support_*`; estilo de la página, ya no WhatsApp; sin botón CBU ni CBU automático) y el home completo
  (`#homeFull`: carga automática `js/autoload.js`, plataformas, VIP, reembolsos…) queda plegado arriba
  bajo el cartel "⭐ SERVICIO COMPLETO · Ver todo" (texto `/sys_home_banner`, `{pct}` =
  `Config['autoLoadBonusPct']` — desde #274 es también el bono REAL de toda carga hgcash sin otro bono
  pendiente, con tope, vía `resolveAutoBonus`). **full:** el home desplegado y el chat
  como burbuja/overlay. Los ids del chat (`chatMessages`, `messageInput`, `attachBtn`…) siguen siendo
  los mismos: no moverlos.

- **Niveles VIP = escalera de 1win editable (#292, 2026-10-17):** 19 niveles en `src/utils/vipLevels.js`
  (Bronce II US$5k … Black V US$5.000M × tasa 1500; bono al subir 0,1% del umbral). Overrides por idx en
  `Config['vipLevelsConfig']` (panel → Niveles VIP → escalera), recargados por `vipLevels.refreshFromConfig`.
  Los idx se persisten en `User.vipLevel` y en las references `vip-lvl-*`: sólo agregar niveles AL FINAL.

- **📣 CANAL DE TELEGRAM (#1044):** toda historia pública de la app se publica sola en el canal (una cada `gapMin`, nada de noche salvo con bono) y arriba queda un
  panel del mes fijado (premios, regalado, premio más grande con usuario TAPADO, sorteo). Token del bot sólo cifrado en el panel o env `TELEGRAM_BOT_TOKEN`. Una historia que
  no deba ir al canal (personal, código, interna) ⇒ `_tgStoryQuery`. Nunca publicar usuarios completos ni montos de un cliente puntual en el canal. **#1055:** el canal es INFORMATIVO y para gente ya registrada: NINGÚN botón con link (todo termina "Entrá desde tu app PICA ROJA"), sin montos de premios pagados/regalados; sólo historias del admin + partidos / bono / servicio. **#1056:** tope de 1 foto + 2 textos por día (`_tgBudget`): todo posteo NUEVO del canal pasa por ahí; el gasto en pauta se carga también desde el grupo privado (`/gasto`). **#1044-d:** al canal va 1 automática por día (partidos y bono siempre); código exclusivo `CodeDrop createdBy:'telegram'` ($5.000×10 cada 15 días, mismo canje que el código sorpresa) y sorteo los lunes.
- **#1043 EXTRA POR INSTALAR = $5.000 SIEMPRE (no se limita a la carga) con ROLLOVER ×10 PROPIO (`_installGiftRolloverX`, el ÚNICO regalo ×10; el resto ×5).**
  Si un cliente reclama que le llegó de menos, la IA del chat pide `fix:'install_gift_topup'` y el servidor completa la diferencia (una vez). Textos y datos de la IA
  tienen que decir siempre lo mismo que el sistema hace (owner: "que sea acorde").
- **% EXTRA por instalar la app (#283/#290, 2026-10-17 → #974 MONTO FIJO):** en la PRIMERA carga de un cliente sin la app se le
  ofrece `Config['installGift'].fixedArs` ($5.000; 0 = pct% con tope) como EXTRA si la instala; el bono de 1ª carga tiene TOPE propio
  `Config['firstDepositCapArs']` ($15.000, 0 = libre) y `_welcomeAbuseOf` niega TODA la bienvenida (sin bloquear) si el teléfono / celular /
  notificaciones ya están en otra cuenta; queda como botón grande pendiente abajo hasta que reclame
  desde la app instalada (`User.installGift`, rutas `/api/install-gift/*`, `Config['installGift']`, ref
  `vip-igift-<userId>`, Transaction `install_gift` — un tipo de regalo nuevo va SIEMPRE a
  `CASHBACK_GIFT_TX_TYPES`). Detalle: ARCHITECTURE Home 2.0 (#283).

- **#1090 CORRECCIONES POR PÉRDIDAS:** Bonificación manual de agentes (no admin) con tope $15.000 c/u + $30.000/día y sin secundarias/marcas (`_staffBonusCheck`);
  regalos SEMANALES (historia con bono, regalo al azar, giro gratis, códigos) sólo para CLIENTE FIEL (`_isTrustedClient` / `_trustedIdsAmong`; uno nuevo igual);
  lotes de fichas con rollover ≥ global (`_batchRolloverX`); caja: una entrada sólo se cruza sola si `_cajaInboundRisk` da null; gasto por API ambiguo ⇒ 'paying' +
  `_gastoPayingTick` (nunca re-enviar). Test `scripts/test-loss-fixes-1090.js`.

- **Ganamos "Próximamente" hasta tener la API (#298, 2026-10-17):** sigue habilitada y visible, pero con
  `connected:false` no se puede elegir ni se ofrece al cargar (`decideForDeposit` filtra por API). Se vuelve
  seleccionable sola al configurar `GANAMOS_API_URL/KEY`. El tilde de COMANDOS la esconde del todo si hace falta.
  El usuario `lalodj` recibe `role:'admin'` en cada arranque **sólo en el entorno de prueba** (`RENDER=true`, que Render
  pone solo, o `TESTER_ADMIN_PROMOTE=1`; en AWS/producción NO — #355 seguridad). La clave la pone el owner, nunca en
  el código. Es el único que ve los botones "test" de la PWA (`TESTER_USERNAMES` en home.js).

- **Multi-plataforma (#219, 2026-10-16):** con 2+ plataformas habilitadas en Configuración →
  "Plataformas de juego", la auto-carga hgcash **pregunta al cliente dónde jugar** (botones en el
  chat) y deja el movimiento en `awaiting_platform`; elige / el agente elige / timeout → se carga en
  esa plataforma con su adaptador (`platforms.getAdapter`). Ganamos sin API ⇒ el cliente va al
  link externo (www.ganamosvip.me) y el movimiento queda `redirected` (NO hay Transaction acá).
  Todo lo que mueva plata "a la plataforma" en un flujo nuevo resuelve el adaptador y escribe
  `Transaction.platform`; reembolsos/VIP/lotes/referidos siguen `girox.*` directo a propósito.

- **Planes de estrategia e impacto real (#293, 2026-10-17):** `StrategyPlan` (plantilla del mes) se aplica
  creando ScheduledCampaign con `notes = 'Plan "<nombre>" …'` (el reporte agrupa por eso: no cambiar el formato).
  `_batchImpact` mide primera carga + cargas siguientes (mismo día / 7 d) + recuperados por antigüedad sin
  cargar; lo usan el detalle del lote y `cronograma-report`. El envío manual de lotes sigue intacto.

- **Soporte paralelo (#377, 2026-10-18):** el cliente ve el chat sólo desde `Config['supportChannelSince']` (el historial
  viejo queda para el panel). Respuestas desde la columna Soporte → `channel:'support'` y firmadas por la persona de turno
  (`/sys_support_names`, rota cada 8 h). No borres ese Config: volvería a mostrar todo el chat viejo a los clientes.
  **#380 → #814:** el cliente ve SOLO canal support + mensajes de sistema. Desde #814 TODO lo que un agente le escribe (sección
  "Chats · Soporte", la principal, o la columna vieja de Soporte, que quedó abajo en Interno) va con `channel:'support'` firmado con el
  nombre de turno, salvo el texto de un comando ("/cbu"); las respuestas de comandos del agente también van al canal.
  **#459:** "Datos IA" (`src/services/datosIaService.js`, rutas `/api/admin/datos-ia/*`, medidor `POST /api/activity/ping` →
  `AppSession`). Todo por reglas sobre Transaction/User/AppSession/RefundClaim/DailyRouletteSpin/Message; sin IA externa.
  Gasto en pauta y números de la otra página viven en `Config['adSpend']` / `Config['otherPageStats']`; gasto total desde el
  inicio en `Config['adSpendTotal']`, cotización en `Config['usdtRate']`. **#477:** TODO por agregaciones de Mongo (nunca bajar
  movimientos sueltos: 30 d son 30.000 cargas) y el "Panorama" (`project`) tiene la lógica explicada en el comentario del código:
  regalos futuros se CALCULAN con los % futuros, no se copian los de hoy.
  **#770 GASTOS:** `Expense` (panel → Gastos, clave de Datos) se descuenta del RESULTADO del cierre y explica salidas del banco; un pago
  nuevo "por fuera" que salga de la cuenta hgcash debería registrarse ahí para que la conciliación no lo marque como "otras salidas".
  **#762:** `Config['closeSince']` (YYYY-MM-DD) = desde qué día valen los cierres (lo fija "Limpiar datos de prueba"); `_closeTick` y
  `GET /api/admin/cierres` ignoran días anteriores. Las cargas/retiros de PRUEBA se reconocen por "PRUEBA" en la descripción / titular
  "PRUEBA TEST": un flujo de prueba nuevo tiene que mantener esa marca para que la limpieza y Cargas automáticas los excluyan.
  **#913/#948 CIERRE:** INGRESOS = depósitos + retiros pagados por BANCO EXTERNO (`paidVia:'other_bank'`) + fondeos · GASTOS = retiros + comisión del banco +
  $ por transferencia (`closeConfig.perDepositFee`, 50 × cargas) + gastos · RESULTADO (plata) = ingresos − gastos; NETO (fichas) aparte; caja: saldo 00 hs +
  resultadoCaja = esperado vs real. USDT ya no es parte del cierre. INICIO mide la aceptación de la app sobre los que CARGARON alguna vez.
  **#500/#744 CIERRES AUTOMÁTICOS:** `DailyClose` (uno por día ART, cron `_closeTick` cada 20 min, idempotente por `dateKey`). Desde #744 se
  FINALIZAN SOLOS (día anterior a hoy, `finalizedBy:'auto'`; los últimos 3 días se recalculan en cada pasada; USDT opcional) y
  `_closeReconcile` guarda en `detalle` la conciliación sistema vs banco con las posibles causas de la diferencia. Un flujo nuevo que
  acredite cargas o pague retiros por fuera del banco tiene que dejar rastro (`adminUsername` / `paidBy`) para que la conciliación lo marque.
  **#504 ESTRATEGIA:** `Config['strategyClientes']` (segunda carga + misiones). Bono de 2ª carga = `User.secondDepositOffer`, lo consume
  `resolveAutoBonus` (orden: instalar → código → **segunda carga** → ruleta → lote → 1ª carga → auto). Misiones: Transaction tipo `mission`
  (está en `CASHBACK_GIFT_TX_TYPES`), `MissionClaim` único por usuario/misión/semana. Un tipo de regalo nuevo va a esa lista SIEMPRE.
  **#1039 REFERIDOS APAGABLES:** `Config['referralsEnabled']` (APAGADO desde 2026-11-08 por el owner; tilde en Registro de clientes): la app esconde todo
  con `body.no-ref`, `/api/referrals/*` da 403, el alta ignora el código y no se paga el mes. Un acceso NUEVO a referidos en la PWA lleva la clase `ref-only`.
  **#529 REFERIDOS 2.0:** para PAGAR o MOSTRAR un % de referidos usar SIEMPRE `referralTierService.resolveReferralRate(user)`
  (override > niveles > plano). `utils/referralRate` es sólo el % plano (fuente única `Config['referralCommissionPct']`). Nada de premios
  en plata por cantidad de referidos (estafable). Pago automático el día 1 (`_runMonthlyReferralPayout`); niveles apagados por defecto.
  **#881 → #1010:** ya NO hay regla de "cliente de confianza" ni de monto para retirar (owner: "todo libre para todos"); el modal de retiro usa
  `available` y muestra el rollover (`_rolloverSummary`). Nunca mostrar/validar contra `balance`.
  **#879 RETIRO:** el teléfono se verifica por SMS UNA vez; después no hay código por retiro (`Config['withdrawOtpRequired']=false`, owner).
  **#1023 SMS APAGABLES:** `Config['smsEnabled']` (panel → Registro de clientes → 📲 Usar SMS, default ON). Todo código pasa por el envoltorio
  `generateAndSendOTP` (nunca `_otpSendRaw`); un chequeo NUEVO de teléfono verificado tiene que saltearse con `!(await getSmsEnabled())` o la gente queda trabada.
  **#1028:** con SMS apagados el celular sigue OBLIGATORIO para retirar pero sin código (`_phoneConfirmNoSms`, `User.phoneNoSms`, app: "¿Es correcto?");
  un número cargado sin código NUNCA queda `phoneVerified` (si cambia, se pierde la verificación) y "mismo teléfono" en `_dupPairReason` sólo cuenta
  si la cuenta más vieja lo verificó por SMS; todo número que un cliente deja pasa por `_phoneLog()` → `PhoneLog` (panel → 📒 Historial de números, abajo de todo, clave propia `phoneLogPinHash`).
  **#566/#814 → #1010 RETIROS 100% AUTOMÁTICOS:** todo retiro se paga SOLO por hgcash al pedirlo vía `_payPendingPayout` (misma función que el
  botón Pagar). Sólo va a Confirmación de pagos lo que frena el ANTIFRAUDE (`_fraudCheckUser`: bloqueo / observación / 'unchecked' / bono, retiro
  grande tras un regalo, juego espejo) o si `payoutReview.autoBelow` está apagado / hgcash sin configurar. Al frenarse: `_notifyWithdrawHold`
  (cliente, `/sys_withdraw_review`), cartel en la app (`GET /api/withdrawal/hold`) y en el chat del panel (`chatPayoutHoldBanner`), y nota interna
  si el cliente escribe (`_payoutHoldSupportNote`). Un freno NUEVO de retiros tiene que avisar igual.
  Chequeo antifraude sin respuesta ⇒ `_payoutFraudRecheckTick` (3 × 10 min) antes de ir a una persona; el chequeo vive en `_withdrawFraudGate`
  (una regla NUEVA de retiros va ahí, así la usan el pedido y el reintento). 👀 Para revisar (Pagos a confirmar) = control del de turno sobre lo
  que salió solo (`/api/admin/shift-review`); saldo bajo del banco `Config['bankLowBalance']`.
  y, si falla por algo pasajero, `_payoutAutoRetryTick` lo reintenta cada 10 min (6 veces, sólo casos que no pueden descontar dos veces).
  **#562 WEBHOOKS SALIENTES** (`docs/ESPEC-WEBHOOKS-SALIENTES.md`): todo flujo NUEVO de registro o de carga acreditada llama
  `outboundWebhook.notify('registro'|'carga', user, {amount, firstDeposit, transactionId})` (y `'retiro'` al pagar un retiro). Secretos de los
  destinos cifrados con `JWT_SECRET` (rotarlo ⇒ recargarlos en Configuración → Webhooks salientes).
  **Al entrar, el chat de cargas abierto con los datos (#1170, pedido del owner):** `_entryLoadChat` (home.js) abre la burbuja de Girox con
  el recuadro de CARGAR una vez por entrada (y de nuevo tras 10 min en segundo plano); el saludo `/sys_support_greet` usa `{saludo}`
  (Buenos días / tardes / noches, hora de Argentina). No volver al "datos solo al tocar CARGAR" del #1137 sin que el owner lo pida.
  **Último acceso por campaña (#1169):** `attribution.last_touch_*` sale de `User.lastTouchUrl/At/Code` (PWA con sesión
  `POST /api/attribution/touch`, landing `POST /api/landing/touch` y su alta). Es informativo: no cambia campaña / publicista / `source`.
  Un acceso cuenta solo si la URL MUESTRA la campaña (`_touchClean`): el código que la PWA recuerda en la cookie y reinyecta en cada
  apertura no cuenta (movería la fecha sola). **No crear
  un campo `lastTouchCampaign` en `User`** (`metaCapi.resolveEventScope` lo lee y le cambiaría el publicista al jugador); la ruta de la
  landing no tiene sesión, así que no debe escribir nada más que esos campos. Test: `node scripts/test-last-touch.js`.
  **#532:** `executePayoutsForPeriod` RESERVA las comisiones (`status:'paying'`+`payingToken`) antes de acreditar: un flujo nuevo que pague
  comisiones debe pasar por ese servicio, nunca leer `calculated` y acreditar por su cuenta. Las rutas que leen netwin en vivo van con
  `referralLiveLimiter` (comparten los 60 req/min de 1girox con cargas y retiros).
  **#442:** `Config['bankOutage']` (banco con fallas): si está activa A MANO, `POST /api/withdrawal/request` responde 503 `BANK_OUTAGE`
  (#814: la alerta automática ya no frena solicitudes; se dispara con 3 fallas seguidas).
  Un flujo nuevo de pago por banco debe llamar `_bankPayoutFailed()` / `_bankPayoutOk()` para que la detección automática siga.
  **#975 (2026-10-24): registro ABIERTO sin regalos.** `User.noWelcomeGifts=true` para quien se registra sin link de publicidad ni referido (salvo
  `Config['organicWelcomeGifts']`): `_welcomeAbuseOf` lo devuelve como motivo ⇒ ningún bono de bienvenida (manual y hgcash), ni ofertas de bienvenida,
  ni pasos del recorrido con `needsWelcome`. Un regalo de bienvenida NUEVO tiene que respetar ese flag (vía `_noWelcomeActive`, #1039). Modo actual
  (#1039, 2026-11-08): 'quick' + celular por SMS, `entryLogin` (Iniciar sesión + Crear mi cuenta), hero premium `#lgHero` y tarjeta PRÓXIMAMENTE
  (`/sys_entry_soon`). Sorteo: requisito `week` (cuenta con 7 días).
  **#421/#748:** `Config['registrationMode']` ('sms' | 'quick' | 'invite', Configuración → Registro de clientes). `'invite'` = SÓLO CON
  INVITACIÓN: `_inviteOnlyBlocks()` rechaza registros sin `referralCode` real ni `campaignCode` activo (texto `/sys_register_invite`); el
  login sigue abierto. Un flujo nuevo de alta tiene que pasar por ese chequeo. En 'quick' la pantalla
  de ingreso pide sólo el nombre y `POST /api/auth/quick-entry` reutiliza `_landingSignupHandler` (campaña INGRESO) + link de
  acceso = autologin. Cambios en el alta de la landing afectan también a la entrada rápida.
  **#414:** hay un SOPORTE PARA VISITANTES sin cuenta (pantalla de ingreso → `GuestThread`, rutas `/api/public/support/*`
  con token secreto; panel → columna "Visitantes" de Soporte, `/api/admin/guest-support/*`). No mezcla con `Message`.
  **#401/#916:** además cada cliente tiene `User.supportSessionSince`: el cron `_supportAutoCloseTick` (5 min) lo pone a "ahora" cuando
  respondimos y el cliente no contestó en `Config['supportAutoCloseMinutes']` (30 min, owner #916) ⇒ le llega `/sys_support_autoclosed`
  ({min}), para él el chat arranca de cero (vuelve la presentación) y el chat pasa a CERRADO en el panel. Un filtro nuevo de mensajes del
  cliente debe respetar ese campo.
- **🤖 El bot NUNCA llama al cliente con el nombre del turno (#1174):** regla en el pedido + red sin IA `supportBot.stripAgentVocative` dentro de
  `generateReply`. Un camino nuevo que mande al cliente un texto escrito por la IA pasa por `generateReply` (o por esa función). Test: `node scripts/test-support-bot.js`.
- **🤖 BOT DE SOPORTE CON IA (#1042):** `src/services/supportBot.js` (prompt + llamada por axios, `ANTHROPIC_API_KEY`) + `_supportBot*` en server.js;
  `Config['supportBot']` (panel → Configuración → 🆕 NUEVO). Contesta texto libre en Soporte (no chips, no imágenes) a los 10–15 s firmado con el turno;
  se calla si una persona escribió (mensajes con `metadata.bot:true` NO cuentan como persona); handoff ⇒ nota `bot_handoff` y el chat queda ABIERTO en SOPORTE con 🆘 (no en Chats, #1045; el cierre de 30 min no lo toca hasta que conteste una persona). **#1138-c:** ya NO hay respuesta básica primero: todo texto libre lo contesta la IA a los 5-10 s (sin IA ⇒ respuestas fijas); reclamo de carga ⇒ botón "Ver ejemplo y enviar comprobante" (`receipt_example`) → agente; IA sin saldo ⇒ respuestas fijas (`aiMaxReplies`); fuera de tema o molesta ⇒ silencio (`ignore` ⇒ `support_bot_mutes`, `muteHours`). Chat de Soporte con cara de WhatsApp: tokens `--p-wa-*` (pin.css, sólo `#supportPanel`). **BURBUJA DE GIROX = chat nuevo (#1042-m):** la burbuja del casino muda `#supportPanel` a `#casinoOverlay` (`casinoChatToggle` → `_supportIntoCasino`/`_supportOutOfCasino`) como tarjeta flotante; TODO estilo nuevo del chat va scopeado a `#supportPanel.sp-in-casino` (Soporte normal queda como antes); un botón del chat que lleve a cargar usa `VIP.home.spDeposit()`. **#1042-r SÓLO GIROX TODO EN UNO:** con `menusEnabled` = sólo girox (`body.menus-one.no-menu-*`) la barra del casino no tiene Volver/Menú (`ct-multi`) y muestra Telegram (`ct-one`); el menú se elige también desde la tarjeta del bot (`#sbAppMenu`). Una ventana nueva que se abra desde el chat de la burbuja va por `VIP.home.spInfo` / `VIP.ui.showModal` (se muda adentro del casino). **APRENDE (#1042-g):** respuestas generales de la IA ⇒ `support_bot_learned` (pending); las APROBADAS (panel → 🧠 Responder para IA) las contesta el bot sin IA; `learnedOnly` = todo sin IA; reclamos de plata nunca se contestan con lo aprendido (`COMPLAINT_RE`). **Chat clásico = MODO NORMAL (#1042-c/s):** `Config['supportBot'].classic` ⇒ sin bot, `body.sp-classic` y el MENÚ de antes (`_menusEnabledEffective` ⇒ `menusEnabledBefore1042r`); todo lo nuevo tiene que apagarse con ese tilde; **#1042-u/v:** la IA contesta LIBRE (`aiMaxReplies` 20) y pasa a una persona por handoff (lo aprendido no cuenta); el costo de cada llamada va a `support_bot_stats` (`_supportBotCost`, precios `SB_PRICES`; INICIO lo muestra día a día); un chequeo de "agente reciente" cuenta SÓLO personas (`senderId $nin ['support-bot','system','admin']`, nunca el bot ni los automáticos), 'Tengo otro problema' ⇒ `_supportHandoffNow`, y lo que contestan los agentes se guarda para aprobar (`_supportLearnFromAgent`). **#1042-y:** retención por menú/chat en INICIO abajo: la app manda `menu`/`chat` en el ping (`AppSession`), cron `_menuRetTick` ⇒ `Config['menuRetention']` (un menú nuevo ⇒ `menuNow`, lista del ping, `IN_MENU_LBL`). **#1138-k:** en Soporte del panel un chat se ABRE sólo si el cliente tocó "hablar con una persona" (nota `bot_handoff`) o si ya lo atiende una persona; nunca por un reclamo sin respuesta del bot (fricción). **#1042-x:** IA = Haiku 5.5; el bot NUNCA pasa solo a una persona (handoff ⇒ `/sys_support_to_button` con botón "👤 Hablar con un agente"; **#1134:** el acceso es 🎧 Soporte arriba a la izquierda, ya no "Otro problema" en la fila, y el CBU se muestra una vez por apertura); saludo local `/sys_support_greet` al entrar; el cliente ve su historial (#1137-m: sin corte de 24 h salvo env `SUPPORT_CHAT_24H=1`; la app pide 60 mensajes). **#1042-t:** con el chat nuevo y Girox abierto, un aviso NUEVO al cliente (carga, retiro, pago…) va ESCRITO en el chat (`spNewCasino()` ⇒ `spShowChat()`), nunca como cartel; la guía del comprobante es la excepción; CSS nuevo del chat SIEMPRE con `body:not(.sp-classic)`. Un dato
  nuevo del servicio que el bot deba saber va a `_supportBotFacts`; nunca hacerle negar que es un bot ni empujar a cargar a quien muestra juego
  problemático. Test `scripts/test-support-bot.js`.
- **CLAVE DE INICIO (#876 → #982):** Principal (INICIO, Centro de avisos, Revisión semanal, Sorteos: ¿sirven?) usa `Config['inicioPinHash']` y, si no
  existe, la CLAVE DE DATOS (`datosIaPinHash`): una sola clave para todo (header `x-inicio-pin`; el panel comparte `datos_pin`/`inicio_pin`). Se carga
  desde el panel; nunca escribirla en código ni docs. **AGENTES (#982):** depositor/withdrawer ven sólo 5 secciones (`AGENT_SECTIONS`).
- **CLAVE DE DATOS (#590/#743):** `Config['datosIaPinHash']` protege Datos IA, Datos, Datos 2.0, Ingresos diarios, Usuarios con app (header
  `x-datos-pin`, gates `app.use` ANTES de esas rutas) y abre SMS masivo. Una sección nueva "de datos" se suma a `_datosPinGate` (server) y a
  `datosIaGate(label)` + la regex de `authFetch` (panel). La clave vive sólo en la DB (se carga en Configuración), nunca en código ni docs.
- **CUENTAS DEL CIERRE (#1001):** secundarias en `Config['bankAccounts']`; toda carga a mano lleva `metadata.bankAccount` y todo retiro pagado a mano
  `paidVia` 'same_bank_manual' | 'secondary' (+`paidAccount`) | 'other_bank'. `_closeCheck` da el ✅ OK del cierre (el de hoy se recalcula cada 20 min).
  Test `scripts/test-close-accounts.js`.
- **📒 ANOTAR MOVIMIENTOS (#1038, 2026-11-08):** pie del Chat completo (todo el staff): ingresos/egresos del banco que NO son cargas ni retiros (fondeo,
  pago externo, comisión) ⇒ `Expense` con `account` ('main' | 'external' | secundaria), `source:'caja'`, comprobante y `bankMatch` (`_cajaBankVerify`:
  cruza con `BankMovement` o con la API del banco; entrada cruzada ⇒ `matchStatus:'caja'`, ya no es carga de nadie). Rutas `/api/admin/caja-movimientos*`.
  El cierre toma por cuenta: sólo lo de la principal explica entradas/salidas del banco; lo externo va al resultado. Un pago o ingreso NUEVO por fuera de
  cargas/retiros se anota ahí (si no, "Otras salidas" / "sin acreditar"). Nunca leer `Expense` sin considerar `account` (`_expAccount`). Test `scripts/test-caja-movimientos.js`.
- **CIERRE vs 1GIROX (#888):** `_closeGiroxSide` (cierre → "🎰 1girox"): fichas movidas por la app + caja de 1girox (`listChipRequests`) vs los
  totales del panel de 1girox que carga el owner (`DailyClose.giroxPanel`). Un flujo NUEVO que mueva fichas tiene que dejar Transaction con
  `platform` y el `type` correcto (si no, el cierre con 1girox no cuadra). **AGENTES (#889):** depositor/withdrawer ven 8 secciones
  (`AGENT_SECTIONS` en admin.js). (La clave temporal del panel de #889 se revirtió en #892.)
- **ANTIFRAUDE CENTRAL (#1000, owner: "todo en un lugar"):** panel → 🛡️ Antifraude con pestañas (Casos · Retiros frenados · Cuentas secundarias ·
  Historial · Ajustes · Cómo funciona). Una herramienta antifraude nueva va como pestaña ahí (`fxTab`), nunca como sección suelta del menú.
- **PUSH CORTAS (#997, owner):** toda push pasa por `src/utils/pushText.js` (título ≤ 45 con "🎁 BONO +N%" adelante, cuerpo ≤ 100). Un texto
  nuevo de push nace así (test `scripts/test-push-text.js`); el detalle largo va al mensaje del chat, no a la push.
- **FRAUDE CON BONOS + BLOQUEO MANUAL (#996):** reglas `bonus_flat_play` / `sports_flat` / `mirror_group` / `bonus_hunter` en `fraudRadar.bonusRules`
  (test `scripts/test-bonus-fraud.js`; 1girox NO da apuesta por apuesta: se detecta el rastro y cada señal dice QUÉ VERIFICAR en admin.1girox.com).
  El antifraude NO bloquea solo salvo `Config['fraudAuto'].autoBlock` (owner: "que sea manual"): deja observación PRIORIDAD ALTA + `PendingPayout.fraudEvidence`.
  Todo bloqueo / desbloqueo / rechazo de retiro queda en `BlockEvent` (sólo admin, sin borrado) y pide MOTIVO. Pedido a 1girox: `docs/PEDIDO-1GIROX-BONOS.md`.
- **CUENTA SECUNDARIA (#992):** mismo teléfono / celular / notificaciones / CBU que envía que una cuenta más vieja ⇒ `User.duplicateOf` + fraudFlag
  `dup_account` (`_dupAccountCheck`; la IP NO cuenta). Sin NINGÚN regalo: guard central `girox.setGiftGuard` en `creditGift`/`creditUserBalance` (un regalo
  NUEVO tiene que pasar por esas funciones; sólo devoluciones de plata propia o la Bonificación manual van con `noGiftGuard`) y `resolveAutoBonus` sin bono.
  Carga y retira normal; la app muestra arriba la cuenta principal (`dupMain`). Desmarcar: caso del cliente en Alertas de estafa. Test `scripts/test-dup-account.js`.
  **#1022:** también por MISMO TITULAR de la transferencia (CUIT de persona o nombre completo, `_personCuit`/`_personName`). La secundaria sale de los
  números de publicidad: `acquisitionCampaign` ⇒ `acquisitionDupCampaign` (vuelve al desmarcar). Un conteo nuevo de publicidad sigue usando `acquisitionCampaign`.
- **ALERTAS DE ESTAFA (#873):** `src/services/fraudRadar.js` (reglas + puntaje + caso). Una señal nueva de estafa va como regla ahí (con
  evidencia). **#993 ANTIFRAUDE AUTOMÁTICO:** `_fraudAutoApply` (server.js) bloquea solo con puntaje ≥ `Config['fraudAuto'].blockScore` (90) Y una regla
  de CONDUCTA (`FRAUD_BEHAVIOR_RULES`; una regla nueva de conducta va a esa lista), y deja en observación (retiros sin pago automático) desde 60.
  Corre cada 30 min y en cada pedido de retiro. Todo bloqueo pasa por `_blockUserAccount` (cierra la sesión en vivo: tokenVersion + socket
  `account_blocked`). Desbloquear o revisar a mano ⇒ `fraudAutoSkip` (el motor no lo vuelve a tocar). Test `scripts/test-fraud-auto.js`.
  **Registro cerrado (#994):** `registrationMode:'closed'` corta la página principal (app, entrada rápida) y los referidos; la LANDING de un publicista
  (campaña activa ≠ INGRESO, `_closedAllowsCampaign`) y el panel siguen creando cuentas.
- **REVISIÓN #1159:** pendientes delicados de plata SIN arreglar listados en WORKLOG #1159 (retiro cancelado tras descuento, reference de la
  carga manual, sorteo mensual que no cierra solo…): leerlos antes de tocar esas áreas. Nunca un comentario `//` en medio de una cadena
  (`.find() // … .sort()`): pasó dos veces y la sintaxis era válida. `easyLoad()` con el casino abierto carga ADENTRO de Girox.
- **MENÚ SÓLO GIROX BLOQUEADO (#1158):** `MENU_GIROX_ONLY_UNTIL` (server.js) fuerza sólo Girox hasta esa fecha (pisa panel, Chat clásico y errores de base;
  el panel da 409). Si "no se puede cambiar el menú", es eso. Cartel de Telegram + sorteo del 208: `tgPromo` en `/api/config/community` + `_tgCarSchedule` (app).
- **HISTORIAS #1156:** partidos sólo importantes (`IMPORTANT_SCORE`, hasta 4), Top 10 que rota y lugar fijo "por qué elegirnos / pagos sin límites"
  (`WHY_KEYS`). El botón `app:<sección>` de una historia tocada con Girox abierto se abre ADENTRO del casino (mapa `IN` en `stories.js`): un destino
  nuevo va a `APP_LINKS` y a `IN`; nunca cerrar el casino ni `setHomeMode('full')` desde ahí (owner: "siempre dentro del menú Girox").
- **HISTORIAS AUTOMÁTICAS (#827 → #931):** `src/services/storyAutopilot.js` (contenido) + `_storyAutoTick` (publica 5/día JUNTAS a las 00:05-00:09 y apaga
  las del día anterior; la primera es SIEMPRE Soporte/atención; `Story.autoKey` único; fotos estilo de la página `style:'page'`).
  Partidos de ESPN (1girox no expone eventos; su Deportes es Digitain sin deep link). Textos de SERVICIO, nunca "ruleta" ni plata/sueldos.
  **#834:** con FOTO (`src/services/storyImage.js`, SVG con el estilo de las manuales, `GET /api/stories/:id/auto.svg`); partidos a las 00:05
  (slots `m0..m2`). En Render no se arman fotos (comparte la base: producción se las agrega).
- **HISTORIAS: PARTIDOS con LLAVE (#909, 2026-10-24):** los partidos del día salen sólo con `Config['storyAutoMatches']` (panel → Historias
  automáticas → ⚽; #968: ENCENDIDA por pedido del owner el 2026-10-24). Rotación de temas: cursor ×5 por día +
  redacciones alternativas `ALTS` (un tema nuevo va a `THEMES` y a `ALTS`). Cada historia se publica aislada; diagnóstico `Config['storyAutoDiag']`.
- **INICIO CON CARGAR/RETIRAR ADENTRO (#1032):** en el menú completo (`play`) CARGÁ AQUÍ y RETIRAR son paneles desplegables (`#pvActions`, `playToggle`);
  nada del Inicio salta a `setHomeMode('full')`. Una ventana (`.modal`) que deba verse con el casino abierto se mueve adentro de `#casinoOverlay` (ver `_rgMoveIn`).
- **SONDEO DE SEGURIDAD (#1033, 2026-11-08):** toda carga A MANO que conozca al pagador pasa `_payer {cbu,cuit,name}` a `_agentDepositHandler`
  (llega a `_dupAccountCheck`, que también cruza `Comprobante` acreditados). Confirmar un comprobante cuya transferencia el banco YA acreditó da
  409 `BANK_ALREADY_CHARGED` (el panel pide "¿es otra?" y manda `force`). `_withdrawFraudGate(user, amount, dest)`: un chequeo nuevo que falle
  tiene que poner `unchecked=true` (fail-closed). `pay-other-bank` nunca pisa un `paying` ajeno. Referidos: base `netwin − bonusGranted`, sin
  secundarias. Historias: nada con `titular:'PRUEBA TEST'` ni cuentas de staff. Lo señalado y NO cambiado está en WORKLOG #1033.
- **GUÍA ANTES DE ADJUNTAR EL COMPROBANTE (#1030, 2026-11-08):** todo botón que adjunte un comprobante llama `VIP.autoload.pickReceipt(src)`
  (muestra `#rcptGuideModal` con 3 pasos + ejemplo y abre `#fileInput` en el mismo toque), nunca `fileInput.click()` directo. Los avisos
  `receipt_unreadable`/`receipt_to_agent` del chat llevan el botón "Reenviar el comprobante bien" (`guideOpen('resend')`).
- **COMPROBANTES REPETIDOS (#908):** la cola de Cargas pendientes agrupa reenvíos (`_sameReceipt`) y al resolver una ficha
  `_depositReviewCloseRepeats` cierra los demás como `duplicate`. Un flujo nuevo que confirme/rechace un comprobante pendiente tiene que llamarla.
- **SORTEOS (#915 → #981 v2):** `src/services/sorteos.js` (reglas puras, test `scripts/test-sorteos-rules.js`) + `_sorteoTickOne` (20 min, stats batch
  de 1girox; apuesta POR DÍA vía `SorteoScore.cum`) + `SorteoEntry`/`SorteoScore`/`SorteoTicket`/`SorteoCounter`. **1° premio por TICKETS** (números
  correlativos que el cliente ve; sorteo = 1 + sha256(semilla|sorteo) mod total, huella publicada al cierre, revelado manual o automático a las 48 h),
  2° y 3° por ranking (puntos con techo diario $300.000 + constancia). Tickets NUNCA se quitan ni se reasignan (índice único).
  **#1037:** `Config['sorteoDraws']` se escribe POR CAMPO (`_sorteoDrawSave`, commit atómico, reveal con lock): nunca leer→mezclar→guardar. Huella 6 h
  después del cierre ⇒ período CONGELADO (no más tickets/puntos); semilla 48 h después del mediodía del día 1. Ganadores (tickets, ranking, extra) sin
  bloqueados / secundarias / marcas / staff. **#1138-i:** `comingSoon` por sorteo (default el `gran` = PRÓXIMAMENTE: se ve, sin inscripción; panel → Sorteos → 🔜) y la inscripción va PASO A PASO (`joinBlock`). Requisitos para anotarse:
  app, notificaciones, Telegram, **celular cargado** y una carga. Premios se entregan a mano (push + nota al ganador). Panel → App → Sorteos (🎟️ / 🎲)
  y Principal → "Sorteos: ¿sirven?". Un cambio en las reglas de puntos/tickets pasa por `computePoints` y sus tests, nunca por el motor.
- **TABLERO DEL NEGOCIO (#1009):** Principal → 📈 Negocio (`/api/admin/inicio/negocio`, lógica en `src/services/businessBoard.js`, test
- **ANÁLISIS SEMANAL + CIERRE SEMANAL (#1010):** Negocio → 📋 Análisis semanal (`/api/admin/inicio/weekly-analysis`, sólo admin, lógica pura en
  `businessBoard.weeklyAnalysis`, test `scripts/test-business-board.js`): números, gente con señales de estafa, trabas, cómo va el proyecto y alertas. Sólo
  LEE. `_weeklyCloseTick` guarda cada lunes (06 h ART) el cierre de lunes a domingo en `Config['weeklyCloses']` (52, idempotente por `weekKey`); no borrarlo.
  `scripts/test-business-board.js`). Todo por agregaciones; un tipo de regalo nuevo ⇒ etiqueta en `GIFT_LABELS`.
- **RETIRO SIN CLASIFICAR (#1042-j):** un error al clasificar un retiro lo manda al re-chequeo automático (`fraudRecheck`) y `_payoutFraudRecheckTick` barre los huérfanos; un paso NUEVO en la clasificación no puede dejar el retiro con los valores por defecto. Test `scripts/test-payout-auto.js`.
- **RETIROS EN PROCESO (#1014):** Pagos a confirmar muestra también los `paying` de +10 min; para esos sólo se CONSULTA al banco (nunca pagar/rechazar: hg puede haberlo enviado).
- **UN RETIRO POR CLIENTE (#1008):** pagar un retiro llama `_closeOtherPayouts` (anula los otros pendientes seguros del cliente); un flujo nuevo
  que marque un retiro pagado tiene que llamarla. Pagos a confirmar muestra una tarjeta por cliente.
- **MENSAJE TRAS CADA CARGA (#1029):** `/sys_recover_100` se manda después de TODA carga (manual y hgcash) si tiene texto; nunca prometer ahí
  un % "en la próxima carga" (el 50% real es el de SEGUNDA carga, a las 24 h con aviso). Vacío = no se manda.
- **BONOS SÓLO EN SLOTS (#1007):** los textos viejos aclaran "se juega en slots"; desde #1010 el owner pidió NO agregarlo en los avisos nuevos.
- **OFICINA (#1013) ELIMINADA (#1015):** saturó la base al cambiar el día (armaba informes pesados en cada refresco). Nunca hacer cálculos pesados dentro de una ruta de lectura: sólo cron con lock.
- **`Config.collection.*` = key EN MINÚSCULAS (revisión #1046):** el modelo Config baja la key a minúsculas en `getConfig`/`set`; un `updateOne({ key: 'telegramBot' })`
  por la colección cruda escribe un doc que nadie lee (le pasó al canal de Telegram y a migraciones del bot). Test `scripts/test-telegram-admin.js`.
- **🧾 BOT DE COMPROBANTES (#1079):** bots de Telegram APARTE por ESTRUCTURA (`Config['rcptbot'].structs/bots/groups`, webhook `/api/rcptbot/webhook/<botId>`,
  modelos `RcptFwd`/`RcptClose`): destino por los CENTAVOS, suma por origen→destino + suma del mes, cierre A MANO desde el grupo 1 (#1089: el de las 13 h sólo con `autoClose13`), `/cotizado` y `/enviado` en el destino. **#1089:** el grupo 1 ve SÓLO sumas; el detalle (pendientes, cotizar, enviar) va al grupo 2.
  Toda ruta `/api/admin/rcptbot*` lleva `_rbPinGate` (clave propia). **#1127:** `/restart` en un grupo (sólo admins del grupo, confirma con `/restart si`) = "Empezar de cero" de ESE grupo (`_rbRestartCmd`). **#1128/#1129:** cada GRUPO 2 se configura en el panel
  (`st.destCfg`, leer SIEMPRE con `_rbDestCfg`: modo cotiza/envía/sólo cuenta/fichas, cierre, hora, mes, foto USDT, margen %); NADA cierra solo por defecto: la gente escribe "Cierre de día!" (`_RB_CLOSE_RX`),
  en el grupo 2 el precio del USDT solo cotiza (− margen) y la foto sola marca ENVIADO. Un chequeo nuevo de "qué hace este destino" usa `_rbDstMode` / `_rbDestCfg`, nunca los campos crudos de la estructura. **#1132:** `Config['rcptbot'].paused` (panel → 🛑 Borrar todo y apagar / ▶️ Volver a encender) apaga TODO el bot: un camino nuevo del bot (webhook, tick, envío automático) sale con `c.paused`. No mezclar con el bot del canal (`telegramBot`). Tests `test-rcptbot*.js`.
  **#1084/#1085:** lo que hace el grupo de DESTINO queda ahí (no se avisa al que manda, salvo CBU); botones del menú = cartel (show_alert ≤200), nunca mensaje;
  Cotizar = precio USDT + comisión por force_reply (`_rbQuote`), Enviado = foto (`_rbSentPhoto`). **#1087:** un grupo que pasa a supergrupo cambia de ID ⇒ `_rbGroupMigrate` mueve todo (no guardar IDs de grupo en otro lado sin sumarlo ahí). CBU de bajada (#1079-n) en `Config['rcptbotcbu']` (escribir POR CAMPO, nunca el objeto entero); la terminación vigente se cambia sólo vía `_rbCbuActivate`.
- **🤖 CRONOGRAMA DEL CANAL (#1078):** con `Config['tgSchedule'].on` (default) lo AUTOMÁTICO del canal sale SÓLO por `_tgSchedTick` (panel → 🤖 Chatbot);
  un posteo automático NUEVO del canal es un tipo más en `TG_SCHED_KINDS` + `_tgSchedPost`, nunca otro cron suelto (se duplicaría).
- **📊 GRUPO PRIVADO DE REPORTES (#1046):** Telegram, vinculado con código de un solo uso desde el panel; sólo `telegramBot.adminChats` recibe datos; números de
  `Config['tgadminsnap']` (cron), nunca cálculos en el webhook. Por privado y en el canal, los links van SÓLO a la app (owner).
- **⚡ CARGA ADELANTADA (#1149):** SÓLO con el banco caído (`_bankInboundState`: consulta fallando / silencio con clientes esperando / marcado a mano) el
  comprobante ya leído de un cliente con 1+ carga verificada y sin marcas se acredita ANTES de ver la transferencia (`_advanceTick`, reference
  `vip-adv-<comprobanteId>`, `Comprobante.advance`, tope = lo máximo que ya cargó con techo `Config['advanceLoad'].capArs`). Se verifica sola al volver el
  banco (`_advanceReconcile`) o a mano en panel → 🔌 Cargas sin verificar (Llegó ⇒ `User.receiptTrusted`; No llegó ⇒ observación + `autoLoadOff`). Con una
  adelantada sin verificar los retiros van a revisión. Un camino NUEVO que acredite sin ver la transferencia deja `Comprobante.advance`; nunca sacar el
  `autoCharged:true` de la reserva (evita la doble carga). Rechazo `duplicado` en Cargas pendientes ⇒ `autoLoadOff`. **Soporte adelantado:** "Hablar con una
  persona" pasa primero por la IA (`support_pre`, `_supportPayoutDiagnose`); si no puede, handoff DIRECTO. Test `scripts/test-advance-load.js`.
  **#1150:** el cierre separa las adelantadas (`adv_pend` / `adv_perdida` / `adv_otro_dia` / `adv_entro_hoy`; `DailyClose.adelantadas*`) y no da OK
  con una sin verificar o perdida: un cambio en `Comprobante.advance` tiene que seguir cuadrando con `_closeReconcile`. "No llegó" de un cliente con
  OTRA cuenta (o botón ⛔ Trucho) ⇒ cuenta cerrada + celular en `phone_bans`; un camino NUEVO que acepte un celular consulta `_phoneBanned`.
  **#1151:** un camino NUEVO que acredite una transferencia entrante pasa antes por `_advanceTakeMovement` (la adelantada tiene prioridad) y uno
  que tome comprobantes pendientes respeta `advance` / `matchedMovementId` (si no: una transferencia, dos cargas).
  **#1152 (5 revisores):** el SILENCIO sólo avisa (`silenceAuto` false): adelanta sola únicamente la consulta al banco fallando o el botón del DUEÑO
  (ruta en `OWNER_ONLY_MUTATIONS`). Una transferencia verifica sola sólo si su fecha del banco es ANTERIOR a la acreditación y viene de una cuenta
  conocida (`_advanceMovementFits`); nunca aflojar eso (es la "apuesta gratis": juego y pago sólo si gano). "Llegó" pide nota y, sin movimiento
  enganchado, el cierre no da OK (`adv_mano`). Trucho (`close`) sólo admin.
  **#1153 (owner: "es algo interno que nadie tiene que saber"):** NINGÚN texto que vea el cliente (chat, IA, push, app, descripción en 1girox) nombra
  ni insinúa que una carga se acreditó sin revisar; para el cliente es una carga normal. La IA lo recibe como dato interno (`advancePending`).
- **BANCO AUTOMÁTICO BLINDADO (#1012):** `getConfig` devuelve el default si la base falla ⇒ NUNCA leer→mezclar→guardar `Config['hgcash']` entero
  (lo apagaba solo). Cambios puntuales con `_hgcashSetFields`; sólo el panel guarda el objeto (con `confirmOff` para apagar). `_hgcashGuardTick`
  restaura `Config['hgcashLastGood']` si aparece apagado sin `manualOff`. Misma trampa para cualquier Config crítica: usar $set de campo.
- **COMPROBANTE SIN LECTURA (#1010):** si la IA de comprobantes falla y el cliente es de CONFIANZA (`_receiptTrust`: 7+ días, 5+ cargas en 3+ días distintos (#1020), sin marcas
  ni comprobantes repetidos/rechazados), `_receiptTrustedFallback` acredita con la transferencia que llegue de una cuenta que ya usó (`_knownSendersOf`,
  sólo si hay UNA) y `_receiptAiRecheckTick` re-lee la imagen cuando vuelve la IA (si no coincide ⇒ cliente en observación + nota PRIORIDAD ALTA).
  El guard de carga duplicada (`duplicateGuardMinutes`) sólo frena si la carga reciente del mismo monto fue MANUAL.
  **#1020:** imagen repetida sin IA = duplicado (nunca carga). Re-lectura que no coincide ⇒ `User.autoLoadOff` (sin carga automática: `hgcashAutoCarga`
  manda todo a Cargas pendientes; se devuelve con Legítimo / borrar revisión en Antifraude). Retiro demorado por banco o antifraude sin respuesta ⇒
  `_notifyWithdrawDelayed` (`/sys_withdraw_delayed`, "en hasta 20 minutos", una vez por retiro). Los reintentos (banco cada 3 min ×6, antifraude 3 min ×6)
  están medidos para ese plazo: si se alargan, cambiar el texto. Re-verificación de comprobantes sin leer: `_receiptAiRecheckTick` (2 min + disparo al leer uno OK).
  Panel → 🔌 Comprobantes sin API a verificar (`/api/admin/api-failures*`, también agentes): cargas sin leer para verificar en el banco ("🏦 Lo vi en el banco").
- **BONO DE 1ª CARGA POR PUBLICISTA (#1024):** `Config['publisherWelcome']` (panel → Configuración → 🆕 NUEVO, una regla por campaña). Leer el % / tope de
  1ª carga SIEMPRE con `getFirstDepositBonusPct(user)` / `getFirstDepositCapArs(user)` (cliente o código de campaña) cuando hay un cliente en juego.
  Lo nuevo de cada sesión va también a la tarjeta `#cfgNewCard` (arriba de Configuración, pedido del owner).
- **TOPE ÚNICO POR REGALO (#1010):** `Config['giftMaxArs']` ($15.000). Un regalo NUEVO pasa su monto por `_capGift` ANTES de grabar y acreditar
  (reembolsos: `_calcRefundCapped`, nunca `refundTiers.calcRefund` directo). Fuera del tope: Bonificación manual, devoluciones, referidos.
- **SESIÓN Y BASE LENTA (#1006):** `authMiddleware` devuelve 401 SÓLO por errores del JWT; un error de la base es 503 `DB_BUSY` (si no, el panel y la
  app cierran la sesión cuando Mongo tarda). `checkAdminSession` (panel) reintenta ante 5xx. No volver a poner un 401 genérico en el catch.
- **JUEGO ESPEJO (#1004):** `src/services/mirrorScan.js` + `_mirrorTick` (de noche, 15 req/min) cruzan a TODOS los apostadores por franjas de 3 h
  (uno gana lo que pierden 1-2 cuentas, repetido). Pestaña 🪞 de Antifraude; sólo manda retiros a revisión. APAGADO por defecto (#1006). Test `scripts/test-mirror-scan.js`.
- **HISTORIAS #1030-b:** la historia "cómo mandar el comprobante" es FIJA (2ª de los nuevos todos los días; activos cada 3 días) y los activos tienen
  premio grande de la semana (`ctx.weekTop`), fueguito y sorteos (con llave) con redacciones y fotos que rotan. Tema nuevo ⇒ THEMES/ACTIVE_THEMES + ALTS (+ glyph).
- **HISTORIAS POR SEGMENTO + CÓDIGO SORPRESA (#1003):** `Story.audience` ('new' = sin carga real, 'active', 'all'); consultas nuevas de historias filtran
  audience. Código sorpresa (`CodeDrop`, `Config['codeDrop']`, $2.000 × primeros 10, 2-3/semana) sólo para quien ya cargó; regalos al azar personales sin
  push (`Config['storyGifts']`). Un tipo de regalo nuevo ⇒ `CASHBACK_GIFT_TX_TYPES` (ya está `code_drop`). Test `scripts/test-story-segments.js`.
- **HISTORIAS PERSONALES (#886):** `Story.audienceUserId` = sólo la ve ese cliente (bono de bienvenida día 5/15/30, `_newbieOffersTick`,
  `Config['newbieOffers']`). Toda consulta NUEVA de historias para clientes o públicas tiene que filtrar `audienceUserId: null` (o el propio id).
- **HISTORIAS CON BONO (#742, 2026-10-21):** una historia puede llevar `bonusPct` por `bonusHours` (+ push a todos). **#978:** la automática es SEMANAL (miércoles 12:30, +100 % por 3 h, `STORY_AUTO_BONUS`, `bonusDays=[3]`); ese día el autopiloto no manda campaña. El cliente que toca
  "Reclamar ahora" queda con `User.storyBonus` (pct, expiresAt) y `claimStoryBonusPercent` lo consume PRIMERO en `resolveAutoBonus` en su
  próxima carga. Un bono nuevo que deba aplicarse a la carga va a esa cadena (no a `creditUserBalance`); el cliente que no reclamó no ve nada.
- **PÍXELES DE META (#797/#990):** por publicista en SSM `META_PIXEL_ID_n` + `META_CAPI_ACCESS_TOKEN_n` + `META_PIXEL_PUBLISHER_n` (n = 2..9; códigos de
  campaña / nombre del publicista / `*`). Navegador (landing) = `pixelIdsForCampaign`; CAPI = `_capiDestinations(scope)` manda a cada píxel sólo los
  eventos de SUS clientes (el `_2` de SSM es picarojaok; sin `META_PIXEL_PUBLISHER_n` = recibe todo). picaroja2026 es OTRA pauta con su propio píxel, fuera
  de este server: no mezclar. Sin token = sólo navegador. También se cargan
  desde el panel (Configuración → Píxeles de Meta por publicista, `Config['metaPixels']`, token cifrado). **#1025:** TODA carga acreditada (también la automática del banco)
  manda `Purchase`; la landing de pauta carga el píxel del navegador (`/api/meta-pixel-id`) y manda `fbc`/`fbp` al alta. Un flujo nuevo de carga tiene que llamar `metaCapi.track('Purchase', …)`. Diagnóstico: `GET /api/admin/meta-pixels[?campaign=]` y `/api/admin/meta-pixels/:n/test`.
- **LINK DE RESULTADOS DEL PUBLICISTA (#805):** `Campaign.statsToken` ⇒ `/r/<token>` muestra números agregados de esa campaña sin login
  (sólo lectura). Generar uno nuevo invalida el anterior; desactivar = `statsToken:null`. Nunca agregar ahí datos de usuarios ni retiros.
- **KEY POR PUBLICISTA (#699, 2026-10-21):** un usuario que se registró por el link de un publicista (`User.giroxOwnerCampaign`) se opera
  en 1girox con la API key de ESE publicista (`Campaign.giroxApiKey`, resolver `girox.setKeyResolver` en server.js), no con la principal.
  Si a unos clientes les falla el casino/saldo y a otros no: mirar "Creado por" en 1girox y la key del publicista en el panel. Nunca
  responder 502/504 desde la app: Cloudflare los reemplaza por su página y el front no ve el mensaje (usar 503, #697).
- **MARGEN SUPERIOR por teléfono (#823):** usar SIEMPRE `var(--sat, env(safe-area-inset-top, 0px))` (nunca `env(safe-area-inset-top)` solo):
  `--sat` lo calcula index.html por dispositivo (muchos Android informan mal el env). Clases `dev-ios/dev-android/is-app/scr-xs|s|m|l` para ajustes por pantalla.
- **iPHONE instalada CON SESIÓN (#673, 2026-10-20):** iOS no comparte storage entre Safari y la PWA instalada; la sesión viaja por el
  `start_url` del manifest: `GET /manifest.json?a=<token>&menu=…` (ruta dinámica ANTES de `express.static`) + `POST /api/auth/install-link`
  (token de acceso de un solo uso con `accessLinkPurpose:'install'`, no fuerza cambio de clave) + home.js `installManifestSync` + auth.js
  `tryAccessLink` (ignora `?acceso=` si ya hay `userToken`). No mover la ruta del manifest después del static ni tocar `start_url` a mano.
  **#826:** el token de instalación va en `User.installLinks` (NO en `accessLinkHash`, que es del link del agente) y también en la cookie
  `vip_inst` (Path=/manifest.json, el link del manifest va con `crossorigin="use-credentials"`); start_url lleva `&u=` para dejar el usuario escrito si falla. **#1138-o:** la llave también va en la cookie `vip_inst2` (Path=/api/auth/access-link): la app instalada sin sesión ni `?acceso=` hace `POST /api/auth/access-link` sin token y la canjea; y antes de la guía de iPhone se recarga UNA vez si la página cargó sin la llave (`installNeedsReload`, `localStorage vip_inst_ck`).
- **FUEGUITO: PLAZO por hito (#885):** `milestone.depositDays` = días para llegar a los fueguitos Y completar el rollover (día×2 por defecto);
  vencido, el premio pendiente se pierde y arranca un tramo nuevo (`_fireDeadline`, gracia desde `Config['firePlazoSince']`).
- **FUEGUITO por ROLLOVER (#654, 2026-10-20):** el premio de cada hito se cobra habiendo APOSTADO `milestone.rollover` (stats de la
  plataforma) desde `FireStreak.rolloverSince`; ese campo vuelve a "ahora" al cobrar, al pasar al hito siguiente sin cobrar (el premio
  pendiente se limpia) o al reiniciar la racha. Ya no hay requisito de cargas (`requireDeposits`/`fireMinDeposits` sin efecto).
- **🚨 RENDER COMPARTE LA BASE DE DATOS CON PRODUCCIÓN (#779, 2026-10-21).** Todo lo que se haga en `fabrioctubre.onrender.com`
  (panel, limpiezas, historias con push, resets, cargas de prueba) toca datos REALES. Nunca cargar la key de 1girox/hgcash desde el
  panel de Render (pisa el registro cifrado con el secreto de producción); Render usa la API real sólo por env (`GIROX_API_URL/KEY`).
  Las comodidades de prueba (OTP 000000, admin de prueba, altas sin API, testers de ruleta) sólo con flags explícitos
  (`OTP_TEST_BYPASS=1`, `TESTER_ADMIN_PROMOTE=1` + `TESTER_PASSWORD`), nunca por `RENDER=true`.
- **ENTORNO DE PRUEBA = casino simulado + OTP de prueba (#616/#617, 2026-10-20):** en Render (`RENDER=true`) sin API real de
  1girox, `src/services/giroxSimulator.js` responde la Partner API (alta, saldo, cargas, retiros, regalos, stats; estado en
  `Config['giroxSimState']`; `GET/POST /api/admin/girox-sim`) y `giroxService.isSimulated()` es true (`source:'simulado'`). El OTP acepta `000000`
  además del real (`OTP_TEST_BYPASS=0` lo apaga). Con API/SNS reales se apagan solos; en AWS/producción nunca aplican.
  **#775:** el SSO simulado abre `/casino-sim?u=…` (página propia embebible, saldo + apuesta simulada), no 1girox.com.
- **BANCO AUTOMÁTICO CON RESPALDO (#902):** además del webhook, `_hgcashPollTick` consulta la API del banco cada minuto y acredita lo que
  falte (sólo entradas con COELSA/externalID; la doble carga la frena `HgcashCharge.chargeKey`). Diagnóstico: Cargas automáticas → 🩺.
- **CHATS QUE SE CIERRAN SOLOS (#895):** un aviso automático nuevo que resuelva lo del cliente (carga, comprobante) llama
  `_chatAutoCloseIfHandled(userId, why)`; el chat sólo queda abierto si el cliente escribió texto sin respuesta. Los chats nuevos nacen cerrados.
- **CENTRO DE AVISOS (#971, 2026-10-24):** TODO lo automático que le llega al cliente sale de un solo lugar (panel → Cronograma → 🧭 Centro de avisos,
  `Config['notifCenter']`): RECORRIDO por cliente (`src/services/retentionJourney.js` + `_journeyTick` al mediodía: nuevos / enfriando / inactivos /
  perdidos / lejanos, un paso por día, regalos crecientes, fichas según valor del cliente; marca `User.journey.sent`), autopiloto, aviso del reembolso,
  ofertas de bienvenida, historia con bono (ahora a las 12:30; ese día el autopiloto no manda), historia "pagos de la semana" (lunes), **aviso semanal del
  sorteo (#1036: lunes 10 h historia para activos + push 12 h/19 h a quien cargó en 30 días y no se anotó, `_sorteoNudgeTick`, tilde `sorteoNudge`)**. Reglas viejas
  (NotificationRule) APAGADAS por defecto. **Tope único:** `monthlyCap` (cuenta todos los lotes) + `dailyCap: 1` en `_resolveNotifBatchAudience`
  (`_notifDayCounts`). **Excepción (owner 2026-11-01):** los avisos de reembolso y del giro gratis van `kind:'system'` y salen aunque el cliente
  haya elegido "ninguno" (retención). Un aviso automático NUEVO tiene que salir por `_createNotifBatchFromBody` (hereda topes) o, si es push directa, pasar
  `data.kind` ('promo' | 'personal' | 'system') para que `User.notifPrefs` (Perfil → "Qué avisos querés recibir": todos / sólo lo mío / ninguno, +
  fatiga: 10 promos sin abrir la app pausan las masivas) se respete en `sendPushIfOffline` y en `notificationService.prefsFilter`. Historias: `clicks` y
  `reactions` (`POST /api/stories/:id/click|react`). INICIO muestra cohortes (`_inicioCohorts`); Cierres el semáforo regalos/depósitos del mes.
  **#973 REVISIÓN SEMANAL:** `src/services/weeklyReview.js` + `_weeklyReviewTick` (lunes 10 h) mide la semana y AJUSTA SOLA el nivel
  `Config['journeyTuning']` (−2…+3 ⇒ multiplicadores del recorrido y ± puntos del autopiloto); informe en `Config['weeklyReview']`. Panel → PRINCIPAL 🔒
  (INICIO · Centro de avisos · Revisión semanal, todas con la clave de INICIO: rutas bajo `/api/admin/inicio/*`). Si cambiás una regla de regalos,
  probá `node scripts/test-weekly-review.js` y `test-retention-journey.js`. Aviso del reembolso: diario, semanal (lun/jue) y mensual (1 y 8).
- **Cargas pendientes (#376, 2026-10-18):** la carga manual del panel vive en `_agentDepositHandler(req, res, body)`
  (la ruta `POST /api/admin/deposit` sólo la llama) porque "Confirmar" de la cola de comprobantes la reusa. Todo comprobante
  válido queda `Comprobante.reviewStatus='pending'` hasta que se acredita (auto o manual) o se rechaza; si tocás el flujo de
  comprobantes/hgcash, mantené esos cierres (`reviewStatus`), si no el cliente ve "carga pendiente" para siempre.
- **AUTOPILOTO DE RETENCIÓN (#817/#821):** FIJO y siempre encendido (config en el código, `getAutopilotConfig`; frena sólo con
  `AUTOPILOT_DISABLED=1`). Textos de SERVICIO/producto: nunca sueldos, aguinaldo ni "ya cobraste" (owner). Programa solo el mes en curso + el siguiente (una campaña por día,
  `ScheduledCampaign.autoKey` único `ap-YYYY-MM-DD`, grupos que rotan por `rotGroup`, feriados de `src/utils/arCalendar.js`). No quitar el índice
  único de `autoKey` (multi-instancia). Si cambiás las reglas, el tope por cliente tiene que seguir cerrando (probar con el generador aislado).
- **Lotes y Cronograma (#218):** el POST `/api/admin/notif-batches` es un wrapper de
  `_createNotifBatchFromBody(body, user)`; cualquier validación/efecto nuevo del lote va en esa
  función (así lo heredan las campañas programadas). Las rutas del cronograma son
  `/api/admin/cronograma*` porque `/api/admin/campaigns` YA es de publicistas: no reusar ese path.

## Flujo de trabajo del asistente

1. Leer `WORKLOG.md` al iniciar.
2. Hacer el cambio. Validar sintaxis (`node --check` en archivos tocados — no hay
   node_modules local, así que no se puede correr el server; sólo syntax check).
   **Si tocás un objeto de exports de la PWA (`VIP.x = {…}` / `return {…}`), correr `node scripts/test-vip-exports.js` (#1034: un `//`
   al frente de la línea de exports de `VIP.home` dejó sin funcionar Cambiar menú y medio home; la sintaxis era válida).**
   En cambios de la PWA: bumpear `CACHE_VERSION` de `public/firebase-messaging-sw.js` **y** el texto
   `app vNNN` de `#appBuildTag` en `public/index.html` (mismo número; es la versión visible en Perfil, #309).
   **El bump del SW es OBLIGATORIO en cualquier cambio de js/css (#634):** `server.js` sirve `/js/bundle.js?v=<CACHE_VERSION>` y
   `/css/bundle.css?v=…` (concatenación en memoria de las etiquetas de index.html) con caché inmutable; sin bump, el navegador y el
   SW siguen usando el bundle viejo. Un js/css nuevo se agrega sólo como etiqueta en index.html (la lista se lee de ahí).
3. Actualizar `WORKLOG.md`.
4. Commitear y pushear a `main` cuando el owner lo pida (o si pidió "todo seguido").

## Reglas permanentes del owner (valen en TODOS sus repos)

- **Todo lo de BANCO / CBU se activa desde 🏛️ Bancos — Configuración (owner, 2026-12-15):** "quiero que todo lo que sea BANCO, CBU, etc. se active desde BANCOS CONFIGURACION así está todo separado correctamente". Una tarjeta o llave nueva de banco / CBU va en esa sección, nunca en COMANDOS. Hoy (#1175/#1176/#1181): CBU que ve el cliente, CBU por DNI, registro compartido entre apps, banco automático hgcash + reenvío de avisos, movimientos del banco y banco con fallas (la API de 1girox es la plataforma de juego: sigue en COMANDOS).
- **CBU por DNI (owner, 2026-12-06):** el DNI del cliente se guarda SIEMPRE como DNI (nunca CUIT/CUIL) y solo del documento de QUIEN
  ENVÍA (nunca del titular / banco que recibe); ante la duda no se guarda nada. El comprobante es fuente válida y activa el CBU especial
  por sí solo ("no va a pasar nunca q fingan un dni falso"). Sin DNI conocido ⇒ el CBU de todos. No cambiarlo sin que el owner lo pida. Y nunca
  se le anota a un cliente el documento de una cuenta NUESTRA ni el de un tercero por un vínculo hecho a mano ("que no sea un descontrol").
- **Bono general de carga: el % lo elige el owner (owner, 2026-12-04):** el bono general NO lleva el tope de 30% de los bonos
  automáticos ni ningún otro tope de % fuera del rango del panel (1–200%): se configura el bono que el owner quiera. Y va en TODA carga
  manual (también correcciones/devoluciones hechas desde el modal de carga): NO agregar un tilde "sin bono general". No cambiar ninguna
  de las dos cosas sin que el owner lo pida.
- **AUDITAR ANTES DE REPLICAR (owner, 2026-11-25):** cuando un cambio se va a replicar a los demás repos con subagentes,
  ANTES se lanza un subagente auditor independiente que revise errores al detalle y en profundidad sobre lo implementado en el
  repo de origen (se le da el diff y el código, no la conclusión). Recién con sus hallazgos corregidos se replica — y conviene
  hacerlo también antes de decirle al owner que despliegue. Motivo: un subagente que replicaba encontró un error ya desplegado
  (una `function` nueva con el mismo nombre que otra existente, que la pisaba por hoisting). Chequeo mínimo propio antes de cerrar
  un cambio en `server.js`: buscar declaraciones `function` duplicadas
  (`grep -oE '^(async )?function [A-Za-z0-9_$]+' server.js | awk '{print $NF}' | sort | uniq -d` tiene que salir vacío);
  ni `node --check` ni los tests lo avisan.
- **El "reembolso en vivo" (cashback acumulativo) NO se usa (owner, 2026-11-25):** está apagado en todas las apps y no se va a
  usar. No plantear riesgos, pendientes ni trabajo sobre ese flujo salvo que el owner lo pida.
- **NADA SOLO EN LA MEMORIA LOCAL (owner, 2026-11-25):** el owner trabaja en Tails y al reiniciar se borra todo lo local,
  incluida la memoria del asistente (`~/.claude/...`). Toda regla, preferencia o dato que el owner pida recordar se escribe
  en ESTE archivo (sección "Reglas permanentes del owner"), se commitea y se pushea en el momento — y si vale para todas sus
  apps, en el `CLAUDE.md` de TODOS sus repos. La memoria local sirve, a lo sumo, de copia dentro de la misma sesión.
