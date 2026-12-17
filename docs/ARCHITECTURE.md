# ARCHITECTURE — Cómo funciona VIPCARGASANTINO

> Mapa arquitectónico para entender el repo y modificarlo sin romper nada.
> **No reemplaza leer el código** del área puntual que vayas a tocar — el código es la
> verdad y este doc puede quedar viejo. Si encontrás algo desactualizado acá, corregilo
> (regla permanente en CLAUDE.md: este doc se actualiza junto con WORKLOG.md).
>
> Última actualización: **2026-10-16** — MULTI-PLATAFORMA (#219): capa `src/platforms/` (girox +
> esqueleto de Ganamos), pregunta "¿dónde querés jugar?" en la auto-carga, derivación por link a la
> plataforma sin API, `platform` en Transaction/PendingPayout/BankMovement (§2, §4.10, §5 AUTO-CARGA,
> §7, §9; detalle operativo en `docs/PLATFORMS.md`). Antes: 2026-10-07 — hgcash desde el panel: credenciales cifradas
> (panel > SSM, firma del webhook: solo el secreto del panel si hay uno (#216)) y reenvío de avisos
> configurable (§5 AUTO-CARGA, §9). Antes: 2026-09-30 — lotes: tope del % en textos, `useHours` (bono
> canjeado vence a las 24 h), resumen por lote (§2 NotifBatch). Antes: 2026-09-18 — bonos AUTOMÁTICOS en la carga con tope
> (`resolveAutoBonus`, `src/utils/bonusCap.js`), registro manual sin bienvenida, ruleta
> diaria con premios configurables (§2, §5, §8, §9). Antes: 2026-09-11 — reembolso ACUMULATIVO de por vida sobre plata
> real (ESPEC-REEMBOLSO-1GIROX, réplica de la gemela): §2 (CashbackClaim + campos
> cashback* de User), §4.4 (reference vip-cbk), §4.5 (creditGift con rollover), §4.6
> (`bonus.granted` del /stats), §5 (flujo nuevo + el período descuenta el bono
> otorgado), §9 (trampas). Antes: 2026-09-07 (regalos como bono 0), 2026-08-03 — niveles VIP por apostado acumulado (réplica de
> Stake): §2 (VipWagerMonth + campos User), §4.4 (references vip-lvl/vip-rake), §4.6
> reescrita (el scraping del panel se ELIMINÓ en la v1.9 — ahora stats por username con
> la Partner API), §4.8 (envs VIP_*, se fueron las GIROX_ADMIN_*), §5 (flujo VIP +
> reembolsos corregido), §7 (crons VIP).
> Antes: 2026-07-31 — migración JUGAYGANA → 1girox (§4, flujos de plata de §5, trampas).
> Lectura integral previa: 2026-07-09 (server.js completo, 28 modelos, servicios, PWA y
> panel). Los números de línea derivan con cada cambio — usalos como referencia
> aproximada y confirmá con grep.

Índice:
1. Visión general del negocio
2. Modelos de datos y relaciones
3. Ciclo de request / autenticación / roles
4. Integración 1girox (Partner API + panel de reportes)
5. Flujos principales (paso a paso)
6. Front-end: PWA cliente y panel admin
7. Motores automáticos / crons
8. Convenciones importantes
9. Trampas / "no rompas esto"

---

## 1. Visión general del negocio

Sala de juegos para Argentina que es un **wrapper sobre 1girox** (plataforma de juego
externa; Partner API REST/JSON, panel de administración `admin.1girox.com`, web del
jugador `1girox.com`). Hasta el 2026-07-31 la plataforma era **JUGAYGANA**
(`admin.agentesadmin.bet` / `jugaygana44.bet`) — ver §4 para la migración.
El sistema VIPCARGAS:
- Capta jugadores (pauta/publicistas/referidos/orgánico) y los crea en 1girox por API.
- Gestiona **cargas** (manuales por agente, o AUTOMÁTICAS vía banco hgcash + IA de
  comprobantes) y **retiros** (self-service con confirmación de agente y pago
  automático por hgcash).
- Da **reembolsos** sobre la pérdida real/NETWIN (DIARIO desde #349 2026-10-17 · semanal/mensual — el diario se había
  eliminó el 2026-08-07), **ruleta
  diaria**, **fueguito** (racha), **bono instalación $5.000**, **referidos** (5% desde #351 — antes 8% — de
  netwin → owner-revenue, y 7% de eso al referidor) y **campañas/publicistas** con
  sub-atribución por influencer.
- El "saldo real" del jugador vive en 1girox; VIPCARGAS guarda atribución, bonos,
  reclamos y el registro permanente de transacciones.
- Al casino se entra por **login único (SSO)**: el botón CASINO pide un link de acceso
  de un solo uso — el cliente ya no tipea usuario ni contraseña de la plataforma.

UX del cliente: PWA (`public/`) con chat en vivo (Socket.IO) + push (FCM). Los
agentes operan desde `public/adminprivado2026/`. Deploy: AWS Elastic Beanstalk
(posible multi-instancia → Redis para socket.io adapter, rate-limits y locks).
Secrets desde AWS SSM cargados async en el bootstrap (final de server.js).

## 2. Modelos de datos y relaciones (`src/models/`)

Todos los modelos canónicos viven en `src/models/`. `config/database.js` los
re-exporta (NO los redefine, salvo **ExternalUser** y **UserActivity** que son
exclusivos suyos) y es el `connectDB` REAL que usa server.js (TTL de mensajes con
autorreparación de índice). `src/models/index.js` tiene OTRO connectDB con las
migraciones de índices de referidos — **NO se usa desde server.js** (solo exporta
modelos); sus migraciones corren únicamente si algo llamara a ese connectDB.

### Núcleo
- **User** — jugadores y staff. Claves: `id` (uuid string — casi todo el código usa
  `id`, NO `_id`), `username` + **`usernameLower`** (copia indexada para búsquedas
  case-insensitive; la mantiene un pre-save + backfill en cada arranque — ver
  `findUserByUsernameCI`), `password` (bcrypt vía pre-save), `role`, `phone` +
  **`phoneKey`** (clave normalizada para unicidad — quita país/0/9 AR), `phoneVerified`,
  `phoneVerificationPending` (bloquea SOLO retiros), `mustChangePassword` (bloquea casi
  todo vía authMiddleware), `tokenVersion` (revocación de sesiones), `isBlocked`/
  `blockReason`. **1girox:** `giroxUserId` (ID numérico del jugador — desde la v1.9 lo
  devuelve el propio `stats` y se persiste "gratis"; ya no bloquea nada, todo va por
  username), `giroxSyncStatus`
  (`pending|synced|linked|error|invalid_username|not_applicable`), `giroxSyncError`,
  `giroxPasswordSynced` (la clave local es bcrypt irrecuperable: los migrados se crearon
  con clave random y la real se replica en el próximo login). Campos `jugaygana*`
  (`jugayganaUserId/Username/SyncStatus/SyncError`) y `source:'jugaygana'` **se conservan
  intactos para poder revertir** — ya no se usan para operar. FCM: `fcmToken` legacy + `fcmTokens[]`
  (multi-dispositivo, `context:'standalone'` = PWA instalada). Atribución:
  `acquisitionCampaign/Source/Influencer/Utm`, `createdByEmployeeId`. Referidos:
  `referralCode`, `referredByUserId`. Meta: `metaFbc/metaFbp/landingUrl`.
  Anti-multicuenta: `registrationIp/UserAgent`. Panel: `tags[]`, `adminNotes`,
  `tagHistory`. **VIP:** `lifetimeWagered` (cache de la suma de VipWagerMonth, sólo se
  actualiza con `$max`), `vipLevel` (0 = sin nivel; NUNCA baja; se avanza recién
  DESPUÉS de acreditar el bono del nivel), `vipLevelUpdatedAt`. Otros:
  `installBonusClaimed`, `notificationPlan`, `notifMonthlyCounts`,
  `loginWithoutPassword`, `withdrawalAccount`, `pendingAccessCode`. **Multi-plataforma (#219):**
  `lastPlatform` (última elegida al cargar; fallback del timeout) y `platforms` (estado de la cuenta
  en cada plataforma ≠ girox).
- **Transaction** — registro PERMANENTE (sin TTL). `type`: deposit|withdrawal|bonus|
  refund|transfer|referral_commission|fire_reward|rakeback|vip_levelup|roulette
  ('roulette' desde 2026-09-07: antes el premio de la ruleta no escribía
  Transaction). `metadata.creditedAs` ('bonus'|'deposit') guarda cómo salió el
  regalo de verdad en 1girox.
  `metadata.source` distingue regalos ('install_bonus','welcome_gift') y devoluciones
  ('payout_refund') que se EXCLUYEN de los reportes de carga real. **Fuente de toda la
  analítica.** `platform` (default 'girox', #219) = plataforma donde se movió la plata.
- **VipWagerMonth** — apostado de casino de un usuario en un mes calendario (ART).
  Base del acumulado VIP (`User.lifetimeWagered` = suma de estos buckets). Único por
  `userId+monthKey`; el motor SIEMPRE escribe con `$set` (nunca `$inc`) → recalcular
  es idempotente y multi-instancia-safe. `closed:true` = mes terminado y recalculado
  completo (no se vuelve a consultar a la plataforma).
- **Message** — chat. **TTL 3 días** (índice sobre `timestamp`, autorreparado en
  connectDB). `senderRole` define el lado; `adminOnly:true` = solo lo ven admins;
  `metadata.kind:'welcome'` = throttle de bienvenida.
- **ChatStatus** — estado de conversación (open/closed/payments/comunidad + category
  cargas/pagos). Se crea recién con ACTIVIDAD del usuario (welcome o primer mensaje),
  no al crear la cuenta. Lleva el reloj SLA (`pendingSince/Preview/Type`).
- **ChatDelay** — snapshot permanente de demoras de atención que superaron el umbral
  (sobrevive al TTL de Message). Umbrales: cargas 2min / pagos 30min (configurables).

### Plata / banco automático (hgcash)
- **BankMovement** — cada movimiento que hgcash notifica por webhook. `matchStatus`:
  pending→claiming→shadow_matched|auto_charged|manual_charged|needs_review|duplicate|
  error|ignored|**awaiting_platform** (esperando que el cliente elija dónde jugar, #219)|
  **redirected** (eligió una plataforma sin API → se lo mandó al link; consumido). Dedupe por
  `movementId` único. Campos `platform`, `platformAskedAt/ChosenAt/ChoiceBy`, `platformChoiceMsgId`,
  `redirectedUrl`.
- **Comprobante** — cada imagen que la IA (Claude vision) clasificó como comprobante.
  `dedupeKey` (N° operación normalizado, descartando CBU/CUIT) + `imageHash` (SHA-256)
  para detectar reutilización. `bankMatchStatus` para la auto-carga.
  **#1162:** un código de 22 alfanuméricos es COELSA aunque el banco lo rotule distinto (BNA+). `originAccount` = "Cuenta débito"
  sin CBU (Santander): cruza con `movement.fromCBU` sólo con mismo monto, destino coherente y fecha impresa ±1 día.
- **HgcashCharge** — candado de idempotencia de la carga automática: índice único por
  `chargeKey` (coelsaCode) — la MISMA transferencia se acredita UNA sola vez entre
  instancias. Si la carga falla en 1girox, el registro se BORRA para permitir retry
  (el retry manda la misma `reference`, así que no puede duplicar del otro lado).
- **PendingPayout** — retiro self-service pendiente de que un agente confirme.
  `deductAtPay:true` (flujo actual) = las fichas se descuentan AL CONFIRMAR, no al
  solicitar. `debitConfirmed` = verificación anti-retiro-fantasma (el saldo tiene que
  haber bajado de verdad). `status`: pending_review→paying→paid|failed|cancelled.

### Captación / marketing
- **Campaign** — publicista/pauta. `code` inmutable (va en la URL). **`giroxApiKey`**
  (`select:false`, texto plano, formato `pk_...`) = la cuenta del publicista en 1girox:
  una key sola reemplaza al par usuario+contraseña de sub-agente que había en JUGAYGANA
  (la jerarquía la define la key). **`hasGiroxKey`** es el espejo booleano SIN
  select:false para que el listado del panel muestre el badge sin traer el secreto —
  mantenerlo en sincronía en TODOS los caminos que escriben o limpian la key. Los campos
  `jugayganaUsername/jugayganaPassword` quedan para revertir. También `influencers[]`
  (lista fija para sub-atribución analítica).
  **⚠️ RUTEO POR DUEÑO (2026-08-05):** la key MASTER NO ve por Partner API a los
  jugadores creados bajo un sub-agente. `User.giroxOwnerCampaign` marca la campaña
  dueña (se setea en el alta del publisher_admin con key OK) y `giroxService` firma
  TODAS las operaciones de ese jugador con la key de esa campaña (keyResolver
  inyectado desde server.js, cache 60s; el batch de stats se agrupa por key).
  Consecuencia: las cargas a esos jugadores salen del SALDO del sub-agente en
  1girox — mantenerlos fondeados.
- **CampaignClick** (TTL 90 días), **InfluencerStory** (placement con costo; la
  atribución de registros es por VENTANA HORARIA calculada a demanda en
  publisherAnalyticsService).
- **Referral**: ReferralEvent (atribución, 1 por referido), ReferralCommission
  (cálculo por período `YYYY-MM`, con liquidación INCREMENTAL/delta —
  `settledOwnerRevenue`), ReferralPayout (pagos, soporta múltiples por período).

### Notificaciones / retención
- **NotificationRule** (+ Suggestion con approval-gate 48h, + NotificationHistory con
  tracking de ROI), **NotifTemplate** (tipos: invitacion|regalo|reembolso — bono_50/100
  ELIMINADOS), **ScheduledNotif** (once/daily/weekly, worker cada 60s), **PromoBonus**
  (bono de carga vigente ≤30%, 1 sola carga, cap de LECTURA a 30% en
  `_getActivePromoBonus` — los bonos de LOTE `sourceRuleCode:'lote'` están EXENTOS
  del cap y pueden ser de $ FIJO vía `montoFijoARS`), **BonusStrategyConfig** +
  **StrategyEnrollment** (estrategia por voto de encuesta — APAGADA),
  **EncuestaVote/EncuestaFire** (motor encuesta — bonos apagados),
  **InactividadFire** (motor inactivos — APAGADO).
- **NotifBatch** (2026-08-10) — LOTE de notificaciones con regalo enviado por un
  agente (roles admin|depositor; withdrawer solo lee el historial): audiencia
  (`audienceType`: 'list' usernames pegados / 'inactive' sin login ≥ N días con
  cupo opcional, los más recientes primero / 'all' lote completo — tope de
  sanidad 20k) + regalo (`percent` próxima carga o `fixed` $) + `validHours`
  (1-168). **El envío lo hace un MOTOR reanudable** (`_processNotifBatchQueue`,
  cron 45s + kick al crear): cada destinatario arranca `delivery:null` y se
  procesa con CLAIM ATÓMICO ($elemMatch delivery:null → 'sending' via
  findOneAndUpdate con proyección posicional) → deploy/reinicio a mitad de lote
  se retoma solo ('sending' colgado >10 min se recupera) y dos instancias EB
  nunca duplican a nadie. El PromoBonus del modo window también lo crea el
  motor (idempotente por promoBonusId). `sendDone:true` cuando no quedan
  pendientes.
  Modo **'code'**: el código (uppercase, exclusivo del lote, sin colisión con el
  código de bienvenida ni con otro lote activo) se canjea en la PWA por el MISMO
  endpoint `/api/community-code/claim` (los lotes se chequean PRIMERO vía
  `_tryClaimNotifBatchCode`; quien no está en el lote recibe "código no válido").
  Modo **'window'**: el bono se activa a todos al enviar. El bono es un
  **PromoBonus** con `expiresAt` del lote → cartel verde del chat + "Marcar usado"
  existentes — **EXCEPTO fichas (`fixed`)**, que SIEMPRE se acreditan
  automáticas como bono girox (por código: al canjear; por tiempo: al enviar,
  las acredita el motor) vía `_creditNotifBatchGift` (`creditUserBalance` con
  `multiplier=rolloverX` del lote validado contra `bonus.multipliers`;
  reference idempotente `vip-nbatch-{batchId}-{userId}`; auto-claim v1.7;
  Transaction `source:'notif_batch'`). **Candados anti-abuso** en toda
  acreditación: topes por usuario cruzando lotes (3 créditos/24h,
  $300k/7d — constantes `NOTIF_BATCH_USER_MAX_*`) → bloqueo + ALERTA URGENTE
  (log ERROR, nota admin-only, socket `security_alert` → toast rojo en el
  panel); guard bono-sobre-bono; fallos transitorios reintentan solos (el
  recipient queda 'sending' y vence a los 10 min); lo no acreditado queda en
  `recipients[].creditError`. **Código PÚBLICO** (`isPublic:true`,
  `audienceType:'public'`): sin destinatarios ni envío (se sube a Telegram/
  redes a mano) — CUALQUIER role:user canjea una vez (append atómico a
  recipients con cupo opcional `maxClaims` vía `$expr $size`), misma mecánica
  de regalo y topes. Envío: Message de chat + `sendPushIfOffline` por destinatario, EN
  SEGUNDO PLANO (la respuesta HTTP no espera); la entrega queda en
  `recipients[].delivery` ('socket'|'push'|'none'|'error') y el canal en
  `recipients[].channel` ('app'|'browser'|'none', misma clasificación que el badge
  del chat). Endpoints: `POST /api/admin/notif-batches` (+ `/preview`),
  `GET /api/admin/notif-batches` (+ `/:id` con estado del bono por usuario, leído
  del PromoBonus). Panel: cards "🎁 Lote con regalo" y "📤 Lotes enviados" en
  Notificaciones. El depósito con bonus marca el PromoBonus activo como usado
  automáticamente (ya existía), aplica también a los de lote.
- **Lotes con regalo — réplica #172/#173 del gemelo (2026-09-30, #212):** `NotifBatch.useHours`
  (default 24): en modo 'code' con %, el PromoBonus vence a `canje + useHours` (en 'window'
  sigue el `expiresAt` del lote). El % de lote lo aplica `resolveAutoBonus` con el tope de
  `bonusCap` vía `_loteBonusAmount`; `_loteCapTxt` arma " (X% hasta $20.000, el resto al
  20%)" para la nota interna, el texto al cliente (`_giftLabelOf`) y el cartel verde del
  chat (`capTxt` de `GET /api/admin/promo-bonus`). `PromoBonus.usesCount/usesTotalBonus`
  registran la carga que lo usó (los setea `settle()` al aplicar, `revert()` los limpia) y
  alimentan el resumen por lote: `GET /api/admin/notif-batches` (usados/activos/vencidos/
  bonoTotal) y `GET /:id` (vencimiento lazy + `outcome` used|active|expired|cancelled +
  `summary`). Código ajeno a la lista → "Este código no es para tu cuenta". **#295:** ahora SÍ hay
  `applyMode` ('auto'|'agent'), `applyScope` ('first'|'all'), `applyFrom/applyTo` (franja HH:mm AR,
  `_inDailyWindowAR`), `giftType:'none'` (sólo aviso) y audiencia `depositors` (cargadores recientes);
  los campos se copian al PromoBonus y `claimPromoBonusPercent` los respeta (agent → no se suma solo;
  fuera de franja → no se suma y sigue activo; all → `$inc usesCount`, no se marca usado). Antes (#210)
  el % de lote era siempre automático y de una sola carga.
- **DailyRouletteSpin** — 1 giro/día (índices únicos userId+dateKey y
  username+dateKey). Auto-crédito en 1girox; `credit_failed` → retry desde panel.
  v2 (2026-09-18): `prizeType` cash|percent|none, `prizePct`, `rolloverX`, status
  `percent_pending`. Los premios viven en `Config['dailyRoulette']` (panel). El % ganado
  queda en `User.dailyRoulettePendingPct/Label/WonAt` hasta que lo consume una carga.
- **CashbackClaim** (2026-09-11) — reclamo del **reembolso ACUMULATIVO de por vida**
  (ESPEC-REEMBOLSO-1GIROX §3/§4, ver §5). Índice ÚNICO `userId+dateKey+seq` (**no
  quitar**): el reintento tras un fallo reusa el `seq` → misma reference
  `vip-cbk-<userId>-<día>-<seq>` → la plataforma dedupe. `status` pending|credited
  (los pending cuentan como cobrado), `creditedAs` bonus|deposit. En **User** viven
  `cashbackAnchorAt` / `cashbackCarryNet` / `cashbackCarryGranted`: acumulador
  PLEGADO del neto de por vida (la API admite 92 días por consulta: tramo vivo > 85
  días → se consolidan 60 en el carry con update atómico condicionado al ancla).
- **Datos 2.0** (2026-08-10, sin modelo nuevo): `GET /api/admin/datos2?days=7..90`
  — análisis por COHORTES: cada día ART es la camada de Users registrados ese
  día; por camada: % con 1+/2+/3+ cargas reales (type deposit sin
  payout_refund), $ depositado, $/nuevo y retención D1/3/7/14/30 (última carga
  ≥ x días post-registro; cohortes sin esa edad → null, el panel muestra "—")
  + breakdown por `acquisitionCampaign` (pauta) vs creados-por-agente vs
  orgánico. Sección "📊 Datos 2.0" del panel (`loadDatos2`, admin.js). Distinta
  de "Datos" (métricas del período) y de publisherAnalytics (por publicista).
- **Review** (1 por user, moderada), **OtpCode** (TTL 5 min, hash bcrypt, 3 intentos),
  **FbAdsWebhookQueue** (cola de reintentos al sistema externo fb-ads),
  **RefundClaim** (índice único userId+type+periodKey contra doble cobro),
  **FireStreak** (racha fueguito + premios pendientes), **Config** (key/value: cbu,
  hgcash, refundPercents, fireMilestones, flags de migración one-shot, etc.),
  **Command** (comandos `/...` y mensajes automáticos `/sys_*`, `isSystem:true`).

## 3. Ciclo de request / autenticación / roles

- `authMiddleware` (server.js ~L2497): JWT del header `Authorization: Bearer` o de la
  cookie httpOnly `admin_api_session` (el panel usa cookie). Valida firma HS256, busca
  el User por `id` con select mínimo (`AUTH_USER_FIELDS` — ⚠️ si un chequeo nuevo
  necesita otro campo, sumarlo ahí), chequea isActive/isBlocked/`tokenVersion`.
  publisher_admin: lockdown contra `PUBLISHER_ADMIN_ALLOWED_PATHS`. mustChangePassword:
  solo deja pasar `MUST_CHANGE_PASSWORD_ALLOWED_PATHS` (admins se auto-limpian).
- Middlewares de rol: `adminMiddleware` (admin/depositor/withdrawer/cajero/comunidad),
  `depositorMiddleware` (admin/depositor/cajero/comunidad), `withdrawerMiddleware`
  (admin/withdrawer/cajero), `publisherAdminMiddleware`. **`cajero` (#1126)** = depositor + withdrawer en una sola cuenta: pasa
  por los dos middlewares, carga y paga, ve Abiertos/Cerrados/Pagos, cambia claves sólo de clientes (como depositor), y las
  restricciones que son SÓLO del withdrawer (no derivar a Abiertos/Comunidad) no le aplican. Sigue siendo staff NO admin:
  `STAFF_DENY_MUTATIONS`, `_staffBonusCheck`, `AGENT_SECTIONS` del panel y la auditoría #1125 lo tratan como a los demás agentes. Acciones sensibles re-chequean
  `req.user.role === 'admin'` explícito (patrón obligatorio — ver #80).
- **`src/middlewares/auth.js` es OTRO sistema de auth** (access 15m + refresh 7d,
  blacklist EN MEMORIA no compartida entre instancias) usado SOLO por las rutas de
  referidos. Lazy getters de JWT_SECRET (SSM carga después del require).
- Secrets: `loadSecretsFromSSM()` en el bootstrap async → NUNCA leer secrets al
  require; leerlos en runtime.
- Cookies admin: `admin_session` (Path=/adminprivado2026) + `admin_api_session`
  (Path=/api), 8h, SameSite=Strict. `GET /api/admin/me` revalida la cookie contra DB
  y devuelve un token fresco para Socket.IO.
- Rate limiting: `generalLimiter` 300/min (keyed por cookie de sesión admin o IP; en
  memoria), `authLimiter` 10/min y `sensitiveLimiter` 10/15min (Redis compartido con
  fallback a memoria — `RedisBackedRateStore`), `smsIpLimiter`/`bulkSmsIpLimiter`/
  `registerIpLimiter` (Redis INCR+EXPIRE con fallback), `platformSessionLimiter`
  (SSO al casino: 20 cada 5 min **por userId, no por IP** — con el CGNAT de las
  telefónicas argentinas limitar por IP dejaría barrios enteros compartiendo cupo;
  además protege el presupuesto de 60 req/min de la Partner API).
- Socket.IO (~L7488): `authenticate` revalida contra DB (isActive/isBlocked/
  tokenVersion). Rooms: `admins`, `user_<id>`, `chat_<id>`. Maps `connectedUsers`/
  `connectedAdmins`. Entrega con ack-timeout 3s → fallback push FCM (socket fantasma).

## 4. Integración 1girox (Partner API + panel de reportes)

Migración hecha el **2026-07-31**. Los archivos de JUGAYGANA (`jugaygana.js`,
`jugaygana-movements.js`, `src/services/jugayganaService.js`,
`jugayganaPublisherSessions.js`, `referralRevenueService.js`,
`jugayganaUserLinkService.js`) **siguen en el repo pero NINGÚN código los importa** —
server.js los sacó de sus requires (~L428 hay una lápida explicando dónde vivían).
Quedan sólo para poder revertir; se borran más adelante. **No los uses para nada nuevo.**

### 4.1 Los módulos vivos

| Módulo | Usa | Para qué |
|---|---|---|
| `src/services/giroxService.js` | server.js (`girox.*`), migración | **Cliente ÚNICO de la Partner API.** Altas (`createPlatformUser`, `syncUserToPlatform`), consulta (`getUserInfoByName`, `getUserBalance(WithRetry)`), credenciales (`validateCredentials`, `changeUserPassword`), SSO (`createSession`) y plata (`depositToUser`, `withdrawFromUser`, `creditUserBalance`). Auth por header `X-Api-Key`. Rate limit + reintentos propios. |
| `src/services/giroxUserLinkService.js` | reembolsos, referidos | `resolveGiroxUserId(userId, username)` — lee `User.giroxUserId` y, si falta, lo backfillea al vuelo (match EXACTO del nombre, doble verificación). (🪦 `giroxReportsService.js` — el que scrapeaba netwin del PANEL — se ELIMINÓ el 2026-07-31 con la v1.9: el netwin sale de `getPlayerStats` de la Partner API, ver §4.6.) |
| `src/services/giroxPublisherKeys.js` | publisher_admin create-user, panel | Alta de jugadores con la **API key de la campaña** (`Campaign.giroxApiKey`). `createUserAsPublisher`, `testKey`. `invalidateSession()` quedó como **no-op** (no hay sesiones que tirar). |
| `src/utils/periodRanges.js` | reembolsos, fueguito | Rangos hoy/semana pasada/mes pasado en hora Argentina. Eran funciones de `jugaygana.js`; son PURAS y se movieron acá para que el cliente viejo se pueda borrar. (La de "ayer" se eliminó junto con el reembolso diario, 2026-08-07.) **No tocar los strings de fecha: alimentan los `periodKey` de RefundClaim.** |
| `scripts/migrate-users-to-girox.js` | one-shot manual | Migración de la base de usuarios (ver §4.7). |

### 4.2 Qué DESAPARECIÓ (el doc viejo insistía con estas cosas)

- ❌ **Los ×100 de centavos.** 1girox trabaja en **PESOS** (admite 2 decimales).
  Multiplicar por 100 en cualquier lado sería cargar 100 veces de más.
- ❌ **Las 4 sesiones independientes / `ensureSession` / mutex de login / pool por
  publicista.** No hay login: la auth es un header `X-Api-Key` fijo. No hay token que
  venza ni sesión que invalidar → un cambio de key desde el panel tiene efecto
  inmediato en TODAS las instancias (con JUGAYGANA cada instancia de EB cacheaba su
  propio pool y sólo se invalidaba la que atendía el PUT: era un bug real).
- ❌ **El HTML de Cloudflare.** La Partner API responde JSON siempre (se pide con
  `Accept: application/json`). Ya no hace falta `isHtmlBlocked()` ni el tri-estado
  found/not_found/error de `lookupUserOrError`. **Ojo:** el PANEL de reportes SÍ está
  detrás de Cloudflare y su cliente conserva la detección de HTML.
- ❌ **`jugayganaUserId` como llave de las operaciones de plata.** Todo va por
  `username`. El ID numérico ahora sólo existe para los REPORTES (ver §4.6).

### 4.3 Rate limit — 60 req/min POR KEY ⚠️ y POR INSTANCIA

La Partner API permite **60 requests por minuto POR API KEY** (confirmado por
soporte de 1girox, 2026-08-15; prometieron subirlo a 180) y devuelve 429 al
pasarse. `giroxService` tiene un limitador local de ventana deslizante **por
key**: `GIROX_MAX_RPM` (default **55**) por cada key usada (master, consultas,
publicistas). Si hay que esperar más de 30s por un lugar en la ventana, falla
rápido con `rate_limited_local` en vez de colgar la request.

**Pool de keys de consultas (`GIROX_API_KEY_CONSULTAS`, opcional, 2026-08-15):**
una o VARIAS keys del MISMO agente que la master, separadas por coma. Si están,
las lecturas de stats (`getPlayerStats` / `getPlayersStatsBatch` → reembolsos,
VIP, referidos, datos) que irían por la master firman con la key del pool con
más lugar libre en el minuto (`_pickReadsKey`), y el tráfico de fondo no
compite con cargas/retiros/SSO. Sin la env, todo va por la master como
siempre. Las keys de PUBLICISTA no se reemplazan nunca (cada una es la única
que ve a sus jugadores).

Como la plataforma puede tener límites DISTINTOS por key (2026-08-15: subió a
180 solo algunas), cada entrada acepta sufijo **`:rpm`** con su techo local
POR INSTANCIA — ej. `pk_aaa:90,pk_bbb:30` (regla: límite de esa key ÷ N
instancias). Sin sufijo, usa `GIROX_MAX_RPM` (el techo de la master). Las keys
de PUBLICISTA tienen techo propio `GIROX_PUBLISHER_MAX_RPM` (default 30 =
60÷2 instancias) — no heredan el de la master, que desde 2026-08-15 corre en
180/min (GIROX_MAX_RPM=90). Un publicista puntual con más volumen puede tener
su override con `GIROX_PUBLISHER_KEY_RPM` (`pk_x:90,...`, 2026-08-16). La
radiografía del boot muestra todo:
`[girox] config: … keys consultas cargadas: 2 (techos 30, 30/min) ·
GIROX_MAX_RPM=90 · publicistas=30 (default)/min · cache jugador=8000ms`.

**Cache corto de saldo (2026-08-16):** `getUserInfoByName` (por donde pasan
TODAS las lecturas de saldo — `getUserBalance` la usa) tiene un cache por
username (`GIROX_PLAYER_CACHE_MS`, default 8s) + coalescing de llamadas en
vuelo. Sin esto, el poll de saldo de la PWA (cada 90s por usuario) + los guards
de bono + el status saturaban la key del publicista (30/min) — era la causa
raíz del lag. Solo cachea lecturas exitosas; se invalida en cada operación de
plata del usuario (deposit/withdraw/bonus/claim), así toda lectura post-cambio
es fresca. El DÉBITO real lo valida girox server-side; el cache es solo lectura.

⚠️ **El limitador local es POR PROCESO.** En AWS EB con N instancias el techo
real es N×GIROX_MAX_RPM por key, así que el 429 sigue siendo posible. Por eso
además se reintenta respetando el header `Retry-After`. Con 2 instancias,
`GIROX_MAX_RPM` = (límite por key)/2: **30** con el límite actual de 60, **90**
si lo suben a 180.

**Medidor `[girox-uso]` (#1139):** una línea de log por minuto y por key (últimos 4 caracteres, tipo de carril) cuando pasó la mitad del techo o hubo
429 / "sin lugar" / cortes de 20 s, con el detalle por tipo de pedido. Es la forma de ver QUÉ gasta el cupo (antes sólo se anotaban los fallos).
`GIROX_USAGE_LOG=0` lo apaga. Una key de publicista igual a la principal (o con espacios) usa el carril principal.

**Techo que se ajusta solo (#1141):** los techos configurados son el punto de partida; cada key sube 15 % cuando llena su ventana sin 429 (hasta
`GIROX_HARD_MAX_RPM`, 480 por instancia) y baja al 80 % cuando 1girox devuelve 429 (`_effLimit`, `_adaptOnFull`, `_adaptOn429`). Usar SIEMPRE `_effLimit`
para saber el techo vigente; `_laneLimit` es sólo el configurado. `GIROX_ADAPTIVE_RPM=0` vuelve al techo fijo.
**Límite propio del servidor (#1140):** `generalLimiter` = 300/min por IP para clientes y `STAFF_RATE_MAX` (1500/min) por cuenta de staff; cada corte se
anota como `[limite-propio]`.

La misma cuota la comparte el script de migración: mientras corre, producción
sigue pidiendo saldos, cargas y retiros contra el mismo cupo de la master.

### 4.4 Idempotencia por `reference` — LA REGLA DE ORO

Cada operación de plata (deposit / withdraw / bonus) lleva una `reference` de hasta
**100 caracteres** que es su llave de idempotencia. Si se repite, 1girox NO vuelve a
mover plata: responde `duplicate:true` con los datos de la operación original.

**Regla de oro: ante timeout o error de red, reintentar SIEMPRE con la MISMA
reference.** Nunca generar una nueva para el mismo pago.

Una reference mal elegida rompe plata **en las dos direcciones**:
- Si **se repite entre operaciones distintas** → la segunda vuelve `duplicate:true` y
  el cliente **NO cobra** (parece exitosa: hay que mirar el flag).
- Si **cambia entre reintentos del mismo pago** → se paga **dos veces**.

Corolario: la reference tiene que salir de algo **estable y persistido** (un id de
Transaction generado ANTES de llamar, el periodKey del reembolso, el id del movimiento
bancario). `giroxService` genera una al vuelo si no se le pasa ninguna, pero **loguea
un warning**: eso cubre sólo los reintentos internos de esa llamada, no un reintento
del usuario o del agente.

Prefijos en uso hoy:

| Prefijo | Flujo | De dónde sale |
|---|---|---|
| `vip-dep-<txId>` | Carga manual del agente | uuid generado antes de llamar y reusado como `Transaction.id` |
| `vip-depbonus-<txId>` | Bonificación de esa misma carga | ídem (Transaction del bonus) |
| `vip-wd-<txId>` | Retiro manual del agente | ídem |
| `vip-sdep-<uuid>` | `POST /api/movements/deposit` (self-service) | uuid al vuelo |
| `vip-swd-<uuid>` | `POST /api/movements/withdraw` (self-service) | uuid al vuelo ⚠️ sin persistir: no protege contra un reintento del cliente |
| `vip-bonus-<txId>` | Bono manual desde el panel | uuid reusado como Transaction.id |
| `vip-rf-<periodKey>-<userId>` | Reembolsos | **derivada del PERÍODO, no del RefundClaim.id** (ver abajo) |
| `vip-hg-<coelsa\|movementId>` | Auto-carga hgcash | identificador del MOVIMIENTO bancario (el mismo `chargeKey` del candado) |
| `vip-roulette-<spinId>` | Premio de ruleta | id del DailyRouletteSpin |
| `vip-fire-<userId>-d<día>-<fecha>` | Premio de fueguito | userId + hito + día ART |
| `vip-install-<userId>` | Bono instalación $5.000 | userId (una sola vez en la vida) |
| `vip-payout-<payoutId>` | Débito al confirmar un retiro | PendingPayout.id |
| `vip-payoutref-<payoutId>` (+ `-chips-` / `-bonus-`) | Devolución de retiro rechazado | PendingPayout.id |
| `vip-refcom-<payoutId>` | Comisión de referidos | ReferralPayout.id (uuid persistido en Mongo ANTES de llamar; si un intento anterior quedó pending/failed se REUSA el documento ⇒ misma reference) |
| `vip-lvl-<userId>-<idx>` | Bono por alcanzar un nivel VIP | userId + índice del nivel (cada nivel se paga UNA vez en la vida; por eso NO se pueden reordenar los idx de vipLevels.js) |
| `vip-rake-<fromDateStr>-<userId>` | Rakeback semanal VIP | lunes de la semana reclamada + userId (derivada del PERÍODO, igual que los reembolsos y por el mismo motivo) |
| `vip-welcome-<userId>` | Bono sorpresa del código de bienvenida (tipo cash) | userId (uno por cuenta para siempre, como el de instalación) |
| `vip-igift-<userId>` | Carga GRATIS por instalar la app (#283, ofrecida en la 1ª carga) | userId (una vez en la vida; Transaction `install_gift`) |
| `vip-adv-<comprobanteId>` | Carga ADELANTADA con el banco caído (#1149) | id del Comprobante (reservado antes de llamar; el reintento usa la misma) |
| `vip-cbk-<userId>-<día>-<seq>` | Reembolso ACUMULATIVO de por vida | userId + día ART + `seq` del índice único de CashbackClaim (un fallo borra el doc y el reintento recalcula el MISMO seq ⇒ misma reference) |

⚠️ **Por qué la del reembolso sale del período y no del id del claim** (`_refundReference`,
server.js ~L6086): si la acreditación falla, el handler BORRA el RefundClaim para que el
usuario pueda reintentar, y el reintento genera un id nuevo. Con una reference derivada
de ese id, un fallo FALSO (se acreditó pero se perdió la respuesta por timeout) pagaría
DOS VECES. Derivándola del `periodKey` (que ya es único por usuario+tipo+período), el
reintento manda la misma reference y la plataforma responde `duplicate:true`.

### 4.5 Rollover y bonos ACTIVOS en la plataforma

> **Cuenta secundaria (#992):** antes de acreditar cualquier regalo, `giroxService` consulta el guard (`setGiftGuard`, inyectado por server.js: `User.duplicateOf`)
> y devuelve `gifts_blocked` si la cuenta es secundaria de otra. `opts.noGiftGuard` lo saltea (devolución de retiro rechazado, Bonificación manual).
> **#1022:** `_dupAccountCheck` también cruza el TITULAR de las transferencias (`BankMovement.fromCUIT` de persona 20/23/24/27 y `fromName` completo de 3+ palabras, normalizado; índices en ambos). Una secundaria marcada pierde la atribución de publicidad: `User.acquisitionCampaign` pasa a `acquisitionDupCampaign` (todos los conteos del publicista la dejan de contar; `giroxOwnerCampaign` queda igual) y `/dup-clear` la devuelve. Migración `mig1022DupAds` para las ya marcadas.

> **Mapa vigente (#991, 2026-10-28):** carga real (comprobante, manual, hgcash) = CARGA ×`depositRolloverX` (1) por `_depositWithBonus`;
> el bono que le toque (1ª carga 100%, historia, 2ª carga, lote, auto) va pegado como BONO ×`bonusRolloverX` (5). Misiones, extra por
> instalar ($5.000 fijo), reembolsos (diario/semanal/mensual y acumulativo), ruleta, VIP, rakeback = BONO ×5 (`_giftRolloverX`, sin número
> propio). Referidos (pago automático del día 1, `referralPayoutService`) = BONO ×`referralRolloverX` (1) vía `creditGift`. `creditGift`
> cae a CARGA con el mismo rollover (misma reference) si el multiplicador no está en `bonus.multipliers` o el jugador ya tiene un bono activo.
> **#1040 (2026-11-09):** con un bono ACTIVO ya NO cae a carga: `bonusCarryOver` (giroxService) reclama lo "a reclamar" y devuelve el
> `bonus_locked`, que se SUMA al bono nuevo (1girox cancela el viejo y debita el resto, pero vuelve adentro del nuevo; el rollover arranca de cero
> sobre el total). Lo usan `creditGift`, `_creditFireReward` (delega en creditGift), `_depositWithBonus` (bono pegado a la carga) y
> `creditUserBalance(..., {multiplier, carryOver:true})` (reembolsos diario/semanal/mensual y bono de nivel VIP). Sigue cayendo a CARGA sólo si el
> total pasa `bonus.fixed_max`, si no se pudo reclamar lo pendiente o si el multiplicador no está permitido. Lo grabado como regalo (Transaction) es
> el monto del regalo, sin el arrastre (`carriedBonus` en el resultado). Desde la 2ª pasada también llevan arrastre el rakeback, el welcome code, los lotes y la Bonificación manual
> (ya no rebotan/saltean por bono activo). Cierre vs 1girox: regalos con `metadata.creditedAs:'deposit'` van a "cargas" esperadas;
> arrastres en la colección `bonus_carry_log` (hook `setBonusCarryHook`), mostrados como `app.arrastreBonos`.
>
> **#1167 (2026-11-25, réplica #236–#239 de CARGASGIROXactivo) — control del arrastre.** `bonusCarryOver` devuelve también `balBefore`;
> tras cada arrastre `giroxService.checkBonusCarry` compara ese saldo con el de la respuesta: si subió más que lo esperado + max($100, 50 %
> del resto) ⇒ `setBonusCarryAnomalyHook` ⇒ server.js guarda `Config['bonusCarryPause'] = { paused:true, at, by, reason, anomaly }`, alerta
> roja (`bankAlert`) y nota interna en el chat. **Con la pausa** (`setBonusCarryPausedResolver`, caché 20 s) un regalo a quien tiene bono
> activo va por DEPÓSITO con rollover y la misma reference (`creditedAs:'deposit'`), y la carga con bono va sin bono pegado + bono aparte
> (`<ref>-bono`). Se reactiva / pausa con `GET/POST /api/admin/strategy/bonus-carry` (sólo admin general; cartel rojo en Transacciones).
> Todo regalo que cae a depósito viaja con `BONO (contar como BONO, NO como carga): … — sale como depósito por una limitación de la API de
> 1girox` (`giftAsDepositDesc`). **Descripciones hacia 1girox:** toda acreditación empieza con el TIPO en mayúsculas (`REEMBOLSO …`,
> `REGALO — …`, `BONO — …`, `BONO manual — …`, `BONO de la carga — …`, `COMISIÓN de referidos — …`, `DEVOLUCIÓN de retiro rechazado — …`);
> la descripción de la Transaction local es OTRA y no cambió. `_giftMeta(r)` (server.js) arma `creditedAs` / `giftFallback` / `carriedBonus`
> para el `metadata` de la Transaction de regalo. `GET /api/admin/transactions` → `summary.giftsAsDeposit(+Count)`,
> `summary.carriedBonus(+Count)` (de `bonus_carry_log`) y `summary.carryPause`. Test: `node scripts/test-gift-carry-check.js`.

1girox tiene el feature "Rollover y Bonos" **activo**. Consecuencias:

- **Los retiros se validan contra `wagering.available`, NO contra `balance`.** El
  jugador puede tener saldo que todavía no puede retirar (objetivo de apuestas
  pendiente). `getUserBalance` devuelve `balance`, `available`, `locked`, `bonusLocked`.
  Validar contra `balance` ⇒ la plataforma rechaza con `rollover_locked` y queda un
  retiro colgado en el panel. El confirm de payouts (~L12898) ya usa `available`.
- **⚠️ #659 (2026-10-20): TODOS los regalos van con el ROLLOVER GLOBAL** `Config['bonusRolloverX']` (×5, panel → Estrategia →
  rollover; `POST /api/admin/strategy/rollover {x}` lo copia también a `fireRolloverMultiplier`, `communityWelcomeRolloverX`,
  misiones, premios en plata de la ruleta e `instantCashback.rolloverX`). En server.js el helper `_giftRolloverX()` lee ese valor y
  los tres reembolsos por período, el bono de nivel VIP y el rakeback lo pasan como `{ multiplier }` a `creditUserBalance`
  (ruleta/misiones/acumulativo ya iban por `creditGift` con su `rolloverX`). **ÚNICA excepción: comisiones de REFERIDOS**
  (`referralPayoutService`, sin multiplier ⇒ bono 0, retirables sin apostar). La devolución de retiro rechazado tampoco lleva
  rollover (no es regalo). El párrafo siguiente describe el mecanismo "bono 0" que hoy aplica sólo a referidos.
- **REGALOS = BONO 0 "regalo directo" (2026-09-07, Partner API v1.10+ — manual
  v1.15 §2.9/§2.12 en `docs/PARTNER-APIv1.15.pdf`).** `creditUserBalance` SIN
  `opts.multiplier` (reembolsos, ruleta, rakeback, bono de nivel VIP, comisiones
  de referidos, bono de instalación, parte "bonus" de una devolución) va por
  `POST /players/{u}/bonus` con `multiplier: 0`: disponible/RETIRABLE al
  instante, sin reclamo, NO pisa el bono en curso, y en el panel de 1girox
  figura como **Bono** (antes iba por `/deposit` y todo aparecía como "Carga").
  **Precheck** contra GET /config (bonos/standalone habilitados, 0 ∈
  bonus.multipliers, monto dentro de fixed_min/fixed_max) + **fallback
  automático a depósito libre con la MISMA reference** en rechazos de negocio
  (422 / feature_disabled / bonus_out_of_range / player_not_found — la
  plataforma no movió plata); errores transitorios se devuelven al caller
  (reintenta con la misma reference). Cinturón `_claimOwnGiftIfLocked`: si el
  regalo quedara "a reclamar", se reclama SOLO ese requirement_id (nunca
  claim-all). El resultado trae `creditedAs: 'bonus'|'deposit'`. **Kill switch:**
  `GIROX_GIFT_AS_BONUS=0` → todo vuelve a depósito libre.
  🪦 La regla vieja "NO usar /bonus, queda a reclamar" valió solo entre la v1.7
  y la v1.10 (2026-07-31 → 2026-08-03).
  **FUEGUITO:** rollover 0 → regalo directo; rollover >0 → **`/bonus` con ese
  multiplier** (`_creditFireReward`, server.js): bloqueado hasta apostar
  multiplier × premio y, con claim_required, el jugador lo libera tocando el
  regalito del casino al completar el objetivo. Condiciones: mult ∈
  bonus.multipliers (el POST de fire-milestones lo valida), monto en
  fixed_min/max y jugador SIN bono activo (leído `fresh`; otorgar otro lo
  PISARÍA) — si algo falla, cae al DEPÓSITO CON multiplier de antes (mismo
  candado, figura como Carga, warn `[FIRE_REWARD]`). El viejo requisito de
  cargas (milestone.requireDeposits) sigue sin chequearse.
  **La devolución de retiro rechazado (vip-payoutref-*) SIGUE por depósito**:
  no es un regalo, es plata real que vuelve.
  **`creditGift(username, amount, {description, reference, rolloverX})`**
  (2026-09-11, giroxService): regalo CON rollover genérico. rolloverX 0 →
  `creditUserBalance` (bono 0). rolloverX > 0 → `/bonus` con ese multiplier
  tras precheck (config) + lectura FRESCA del jugador: con bono activo, desde
  #1040 va igual como BONO con el resto del bono viejo sumado (`bonusCarryOver`;
  antes caía a DEPÓSITO y figuraba como Carga); rechazo de negocio → depósito; transitorio
  → se devuelve al caller. Lo usa el reembolso acumulativo. (El fueguito con
  rollover entero delega en `creditGift` desde #1040.)
  Con `opts.multiplier` explícito (Bonificación del panel, welcome code cash,
  lotes): `/bonus` ESTRICTO sin fallback (un rechazo se ve como error). ⚠️ Ojo
  con "bono sobre bono": un bono con rollover a quien ya tiene uno activo PISA
  el anterior y le debita lo que le quedaba.
- `depositToUser` acepta `wagering` opcional (`multiplier`, `bonus_percent`,
  `bonus_amount`, `bonus_multiplier`). Caso raro documentado: la carga se acredita pero
  el bono falla (`wagering.bonus.status === 'failed'`) → se marca `bonusFailed` y se
  loguea en ERROR. **No reintentar el depósito completo** (la reference devolvería
  duplicate): escalar a soporte de 1girox.

### 4.6 Stats por jugador — netwin y apostado (Partner API v1.8/v1.9)

**Actualizado 2026-08-03.** Desde la v1.8/v1.9 (2026-07-31, WORKLOG #101) los stats
salen de la MISMA Partner API, con la misma `X-Api-Key` y por **username**:

- `GET /players/{username}/stats?from&to` → `girox.getPlayerStats()`.
- `POST /players/stats/batch` (hasta **100 usuarios** por request) →
  `girox.getPlayersStatsBatch()`. Es lo que hace viables los referidos y el motor
  VIP sin comerse el cupo de 60 req/min.
- Devuelven `totals` + `categories.casino/sports`, cada uno con `bets_count`,
  **`wagered` (apostado)**, `payout` y `netwin` — todo en **PESOS**.
- **`bonus: { granted, still_locked }`** (sección 2.10 del manual actualizado, soporte
  1girox 2026-09-10): bono OTORGADO al jugador en el rango (cargas con %, /bonus,
  campañas, bonos dados a mano en el panel de 1girox) y cuánto sigue con rollover.
  A nivel jugador, no por categoría. `getPlayerStats`/batch lo exponen como
  `bonusGranted` / `bonusStillLocked` (0 si la API no lo manda). Es la base de
  "reembolso sobre plata REAL" = netwin − granted. **No existe** el desglose
  bono/real por apuesta (saldo unificado): no pedirlo ni inventarlo.
- ⚠️ `netwin` POSITIVO = el jugador PERDIÓ (base del reembolso); negativo = ganó.
- Rango **máximo 92 días** por consulta, evaluado en **hora argentina** del lado de
  la plataforma (`formatStatsDate` ancla a -03:00).
- **Sólo CASINO** por decisión del owner (2026-07-31): reembolsos y comisiones usan
  `casinoNetwin` (`GIROX_NETWIN_SCOPE=total` incluiría sports); el motor VIP usa
  `categories.casino.wagered` (`VIP_WAGER_SCOPE=total` ídem).
- El `not_found` del batch mezcla "no existe" y "no es tuyo" a propósito (lo aclara
  el manual): se trata igual — sin stats.

**La comisión de referidos no viene del proveedor:** 1girox devuelve todos los campos
`commission` en 0, así que la tasa es NUESTRA: `GIROX_REFERRAL_COMMISSION_PCT`
(default **5%** del netwin desde #351 2026-10-17 — antes 8% —, editable en el panel → Referidos, Config['referralCommissionPct']; env como fallback). Es la ÚNICA tasa.

**`giroxUserId`** — el propio `stats` devuelve el ID numérico del jugador y los flujos
lo persisten "gratis" (update condicional sólo si estaba vacío). Ya NO bloquea nada:
todo va por username.

🪦 **Lo que había acá antes:** `giroxReportsService.js` scrapeaba el panel
`admin.1girox.com` con un Bearer de sesión auto-renovable (base64+deflate) y el ID se
buscaba con `POST /users/fetch` (LIKE ambiguo). Era el punto más frágil de toda la
integración. **ELIMINADO el 2026-07-31** junto con `GIROX_ADMIN_USER/PASS/TOKEN`,
`GIROX_ADMIN_BASE_URL` y `GIROX_AGENT_USER_ID`.

### 4.7 Migración de la base (`scripts/migrate-users-to-girox.js`)

- **Dry-run por default**: sin flags no escribe nada (ni en Mongo ni en 1girox); para
  escribir hay que pasar `--execute`. Un argumento desconocido ABORTA. Otros flags:
  `--limit=N`, `--username=xxx`, `--retry-errors`.
- **Throttling**: cada usuario consume hasta 3 llamadas (existe? + alta + búsqueda del
  ID). Default `GIROX_MIGRATION_DELAY_MS=2500` (~24 usuarios/min). Si aparecen 429,
  **SUBIR** el delay: la cuota es compartida con producción.
- **Reanudable e idempotente**: el estado vive en Mongo (`giroxSyncStatus` /
  `giroxUserId`), no en un archivo. Los `synced`/`linked` con ID se saltean; a los que
  tienen cuenta pero les faltó el ID sólo se les reintenta el ID.
- **Las contraseñas NO se migran**: las locales son bcrypt, irrecuperables por diseño.
  Cada cuenta se crea en 1girox con una clave random fuerte que no se guarda en ningún
  lado, y el usuario queda con `giroxPasswordSynced:false`. No deja a nadie afuera: al
  casino se entra por SSO. La clave real se replica en el próximo login o cambio de
  contraseña en VIPCARGAS (server.js ~L3614) y ahí pasa a `true`.
- **No toca `jugaygana*`**: se conservan para revertir.
- Usernames válidos en 1girox: **3-18 caracteres, sólo `[A-Za-z0-9_]`**. Los que no
  pasan quedan en `giroxSyncStatus:'invalid_username'` y necesitan decisión manual.

### 4.8 Variables de entorno

Todas **lazy**: se leen en runtime, NUNCA en el `require()` (SSM carga después) —
por eso `giroxService`/`giroxReportsService`/`giroxPublisherKeys` usan getters y
construyen el cliente HTTP on-demand. Congelarlas en una const de módulo es el bug que
tenían los 4 clientes viejos.

| Variable | Default | Para qué |
|---|---|---|
| `GIROX_API_URL` | — | Base de la Partner API, sin barra final (ej. `https://api.1girox.com/api/v1`). **#310:** el panel puede pisarla (`Config['giroxCredentials']`, cifrada; `giroxService.setCredentialsOverride`) |
| `GIROX_API_KEY` | — | Header `X-Api-Key` de la cuenta MASTER (`pk_...`). **SSM, nunca en el repo** |
| `GIROX_PLAY_URL` | `https://1girox.com` | Sitio del jugador (fallback si el SSO falla) |
| `GIROX_NETWIN_SCOPE` | `casino` | `casino` \| `total` (incluiría sports) en reembolsos/comisiones |
| `GIROX_MAX_RPM` | `55` | Techo local de requests/min **por instancia** |
| `GIROX_REFERRAL_COMMISSION_PCT` | `8` | % de netwin que es owner-revenue (el proveedor ya no la informa) |
| `GIROX_GIFT_AS_BONUS` | `1` | `0/false/off` = kill switch: los regalos vuelven a acreditarse por depósito libre (como antes del 2026-09-07) |
| `VIP_USD_ARS_RATE` | `1500` | Tasa USD→ARS de los umbrales VIP (los umbrales de Stake están en USD) |
| `VIP_WAGER_SCOPE` | `casino` | Qué apostado suma para el nivel (`casino` \| `total`) |
| `VIP_WAGER_EPOCH` | `2026-07` | Primer mes que se acumula (cuando arrancó 1girox) |
| `VIP_ACTIVE_DAYS` | `3` | Días de `lastLogin` que definen "activo" para el tick de 30 min |
| `REFUND_CLAIM_STATS_TIMEOUT_MS` | `35000` | UN intento de lectura del período al COBRAR un reembolso (5–40 s, cola ≤ 5 s: lectura + crédito antes del corte de 60 s de nginx). La pantalla usa la última lectura buena al instante y una lectura larga de fondo (`staleOk`, nunca para pagar; #1179) |
| `VIP_STATS_TIMEOUT_MS` | `35000` | Espera de las lecturas de stats del VIP (lectura PARCIAL: un grupo cortado no tira la tanda, #1178) |

Opcionales/afinado: `GIROX_TIMEOUT_MS` (20000) y las `GIROX_MIGRATION_*` del script.
🪦 `GIROX_ADMIN_*` y `GIROX_AGENT_USER_ID` se fueron con el scraping del panel (#101).

Si falta la config, el arranque lo grita por consola: `girox.isEnabled()` se chequea
en el bootstrap (y `GET /api/admin/girox/health` es el diagnóstico completo).

### 4.9 Login único (SSO) — el botón CASINO

`POST /api/platform/session` (alias histórico `POST /api/auth/platform-login`,
mismo handler, ~L4250) → `girox.createSession(username)` →
`POST /players/{username}/session` de 1girox → **`redirect_url` con un código de UN
SOLO USO que vence a los 60 segundos**. No se cachea ni se persiste; el front redirige
apenas lo recibe. **No se le pide la contraseña al usuario**: ya está autenticado en
VIPCARGAS con su JWT, y el cliente nunca más necesita conocer su clave del casino.

- ⚠️ **Trampa del bloqueador de pop-ups** (`VIP.ui.enterCasino`, `public/js/ui.js`): el
  link viene de un fetch asíncrono y los navegadores —sobre todo en mobile— bloquean
  `window.open` fuera del gesto del usuario. Por eso **la pestaña se abre PRIMERO,
  vacía** (con un "🎰 Entrando al casino…"), y recién después se le cambia la URL. Si
  igual la bloquearon, se navega en la pestaña actual. Si el SSO falla, se cierra la
  pestaña y se cae al modal de acceso manual. Hay guard anti-doble-click
  (`_casinoOpening`). **No mover el `window.open` después del `await`.**
- **Auto-reparación**: si 1girox responde `player_not_found` (usuario que el script de
  migración no alcanzó, o creado mientras la migración corría), el backend lo crea al
  vuelo con una contraseña random, actualiza `giroxSyncStatus` y reintenta UNA vez.

## 5. Flujos principales

- **Registro**: `POST /api/auth/register` (user+pass; OTP solo si manda teléfono) o
  `register-quick` (link de pauta con campaignCode válido, sin SMS,
  phoneVerificationPending=true → no puede retirar hasta verificar). Crea en 1girox
  PRIMERO (`girox.syncUserToPlatform`); guarda atribución, fbc/fbp, registrationIp.
  Crea ChatStatus solo el flujo público (los usuarios creados por admin/publisher NO —
  evita chats vacíos).
  **Alta pública = nunca vincular (#1180, réplica #279c de BUFFALOGIROX):** si `syncUserToPlatform` devuelve
  `alreadyExists` (el jugador YA existe en 1girox y no en la base), `register` / `register-quick` contestan 400 "Ese
  nombre de usuario ya está en uso. Elegí otro." y `_landingSignupHandler` (landing + `quick-entry`, usuario con sufijo
  al azar) 409 "No pudimos crear tu cuenta con ese nombre. Probá de nuevo." — ANTES de crear User / ChatStatus /
  ReferralEvent. Antes se creaba la cuenta local 'linked' con la clave del que se registraba ⇒ con un SMS propio se
  tomaba la cuenta (y el saldo) de un jugador que nunca entró a la app. Ese jugador entra por el login (valida su clave
  en 1girox) o lo vincula el staff. La rama de la landing con key de publicista ya rechazaba (`createUserAsPublisher`
  devuelve `success:false` con `alreadyExists`). Sin cambios: login, altas del staff / publisher_admin, SSO.
  Test: `node scripts/test-signup-no-link.js`.
- **Login**: `POST /api/auth/login` (~L3361). `findUserByUsernameCI` con
  `critical:true` (fallback regex SIEMPRE disponible — nadie queda afuera). Si no existe
  local pero SÍ en 1girox, se crea la cuenta local al vuelo (cubre jugadores que nunca
  pasaron por VIPCARGAS). Soporta login por teléfono, OTP y `temporaryCode`. Roles staff
  reciben las cookies admin. JWT 30d (registro: 90d). **Efecto lateral importante**: si
  el usuario todavía tiene `giroxPasswordSynced:false`, acá se aprovecha que la clave
  viaja en claro para replicarla en 1girox (fire-and-forget, una sola vez por usuario).
- **Alta por publisher_admin**: `giroxPublisherKeys.createUserAsPublisher(campaignCode)`
  firma el `POST /players` con la **API key de la campaña**, así el jugador queda colgado
  del publicista correcto en la jerarquía. Sin key configurada (o si falla) → fallback a
  `girox.syncUserToPlatform` con la key master. ⚠️ Si el username YA existía en 1girox,
  queda bajo el agente que lo creó primero: recrearlo con otra key NO lo mueve de rama.
  Cargas, retiros y bonos van SIEMPRE por la key master (los depósitos salen del saldo
  del dueño de la key — que es lo que queremos).
  **Multi-publicista (2026-08-07):** una cuenta publisher_admin puede tener VARIAS
  campañas (`User.publisherCampaignCodes`, lista; `publisherCampaignCode` queda como
  "principal"/compat = la primera). Los permitidos se resuelven SIEMPRE con
  `_publisherCodesOf(employee)` (server.js, unión de ambos campos). Con 2+ campañas el
  create-user exige `body.campaignCode` (validado contra su lista — un código ajeno da
  403), el selector del panel lo manda y los influencers se piden por campaña
  (`GET .../influencers?campaign=`). my-stats/users agregan sobre TODAS
  (`acquisitionCampaign: {$in}`); la lista "Mis usuarios" acepta `?campaign=` para
  filtrar y muestra a qué publicista pertenece cada usuario. La gestión del admin
  (POST/PUT `/api/admin/publisher-admins`) acepta `campaignCodes` (lista) o el legacy
  `campaignCode`.
- **Detalle de una pauta con período (#914):** `GET /api/admin/campaigns/:code/stats?from=&to=` y `…/users?from=&to=` aceptan
  fecha Y hora (ISO; el panel manda hora argentina con `-03:00`). Con período: `_campaignStatsRange` (clics, registros, FTD = primera carga de
  la vida dentro del período, cargas, retiros, neto del período); sin período: `computeCampaignStats` (desde el inicio, lo que usa el link
  público `/r/<token>`). El modal "📊 Ver detalle" tiene Desde/Hasta + Hoy/Ayer/7 d/30 d/Todo.
- **Landing de pauta (#224):** `GET /l/:code` (y `/landing/:code`) sirve `public/landing/index.html`
  con el código inyectado; `POST /api/landing/signup` crea el usuario en Girox Y en toda plataforma
  habilitada con API (`User.platforms`), devuelve usuario/clave/access link (sin `ir=casino`);
  `GET /api/landing/info` es público (plataformas + escalera). Plataforma FIJA del cliente (#225):
  `User.preferredPlatform` + `POST /api/platforms/preferred`; `decideForDeposit` no pregunta si hay fija.
- **Pauta / vanity URL**: `GET /:code` matchea Campaign.code exacto (DB directa) o slug
  del publisher (cache 30s). Setea cookie httpOnly `vip_campaign` (60 días) → el server
  reinyecta el código en CADA carga SPA (`renderIndexHtml`) para que "registro sin SMS"
  sea determinístico (las webviews de Meta rompen localStorage).
- **Bienvenida**: `POST /api/messages/welcome` — mensajes de SISTEMA + upsert de
  ChatStatus. Throttle 24h server-side. Guard `_isStaleClientWelcome` descarta
  bienvenidas-fantasma de PWA cacheadas viejas.
- **Chat**: HTTP `POST /api/messages/send` + socket `send_message` (misma lógica
  duplicada: validaciones, comandos `/`, SLA, comprobantes). Imagen de cliente →
  `analyzeComprobanteFromMessage` (IA, fire-and-forget) → aviso adminOnly
  (duplicado/verificado/manual) → `hgcashMatchFromComprobante`.
- **Carga manual**: `POST /api/admin/deposit` → `girox.depositToUser` con
  `reference = vip-dep-<txId>` (el uuid se genera ANTES de llamar y después se reusa
  como `Transaction.id`: así una operación de 1girox se rastrea hasta su fila local y
  viceversa). El bonus va como segunda llamada (`vip-depbonus-<txId>`); el mensaje al
  cliente refleja el resultado REAL y si el bonus falla → alerta adminOnly.
  Consume PromoBonus vigente y movimiento hgcash
  pendiente del mismo monto (`hgcashConsumeOnManualDeposit`). Mensajes `/sys_deposit*`,
  `/sys_reminder`, `/sys_install_app`, `/sys_recover_100`.
- **AUTO-CARGA hgcash** (`POST /api/hgcash/webhook`, firma HMAC sobre rawBody,
  fail-closed en prod): guarda BankMovement → matching contra Comprobantes por
  monto + (N° operación==coelsa/externalID, o nombre de origen + destino consistente)
  dentro de una ventana (60min desde comprobante / 10min desde movimiento). Ambigüedad
  → NO carga. `hgcashAutoCarga`: claims atómicos de movimiento y comprobante → modo
  sombra o real → **mínimo $2.000** (menor → needs_review + aviso) → candado
  HgcashCharge por coelsa → guard anti-duplicado (misma carga <8min → needs_review) →
  `depositToUser` con `reference = vip-hg-<coelsa|movementId>` (**doble candado**: el
  índice único de HgcashCharge de nuestro lado y la idempotencia de 1girox del otro) →
  Transaction + mensaje + SLA. Fallo → se BORRA el HgcashCharge y es reintentable hasta
  3 veces (la reference estable impide que el reintento duplique la carga).
  **Credenciales desde el PANEL (#215, réplica #320 de AUTOGIROXcompartido):** el
  token de API y el secreto del webhook se pueden cargar en 🏛️ Bancos — Configuración →
  🟡 hgcash — cuentas (antes Comandos → Banco automático → card "🔐 Cuenta hgcash conectada") (solo admin general,
  `GET/POST/DELETE /api/admin/hgcash/credentials`). Se guardan CIFRADOS (AES-256-GCM,
  clave derivada de `JWT_SECRET`) en `Config['hgcashCredentials']`; cada instancia los
  carga en memoria a los 8 s del arranque y cada 60 s (`_loadHgcashCredentials` →
  `hgcashPay.setTokenOverride` + `_hgcashPanelSecret`). **Panel > SSM**
  (`HGCASH_API_TOKEN` / `HGCASH_WEBHOOK_SECRET` quedan de respaldo). El webhook acepta
  la firma con CUALQUIERA de los secretos (`_hgcashWebhookSecrets()`), así un cambio de
  cuenta no pierde avisos. El POST prueba el token contra `GET /accounts` de hgcash
  antes de guardar y limpia `Config['hgcash'].accountId` (se resuelve con la cuenta
  nueva). Si `JWT_SECRET` cambia, lo guardado no se descifra → cae a SSM y la card avisa.
  **Fan-out** (#94 → #215/#326): reenvía el webhook crudo+firma a OTRAS páginas que
  comparten la cuenta hgcash. Destinos en `Config['hgcashFanout'].urls` (hasta 5, card
  "🔁 Reenviar los avisos…", `GET/POST/DELETE /api/admin/hgcash/fanout`, cache 30 s);
  si ese Config existe manda el panel (vacío = no reenviar), si no vale
  `HGCASH_FANOUT_URL` (default autoreembolsos.com, 'off' apaga). Anti-círculo: lo que
  llega con `X-Forwarded-By` no se reenvía y nunca se manda a la URL propia. Stats por
  destino en memoria por instancia (`_hgcashFanoutStats`), visibles en la card.
- **Webhook hgcash — secreto exclusivo (#216, 2026-10-13):** si hay secreto cargado en el panel,
  `_hgcashWebhookSecrets()` devuelve SOLO ese: el `HGCASH_WEBHOOK_SECRET` de SSM deja de valer y
  los avisos de la cuenta hgcash vieja se rechazan. Sin secreto en el panel vale el de SSM. ⚠️ Si
  las dos cuentas comparten usuario/secreto de hgcash esto no alcanza (no hay filtro por CBU destino).
- **Retiro self-service**: `POST /api/withdrawal/request` — exige phoneVerified, lock
  anti-doble, chequeo de saldo (UX), dedup 10min → crea PendingPayout
  (`deductAtPay:true`, SIN descontar) → mueve el chat a Pagos. El AGENTE confirma:
  `POST /api/admin/payouts/:id/pay` → `_deductChipsAtConfirm` (saldo **`available`**, no
  `balance` — ver §4.5 → `withdrawFromUser` con `reference = vip-payout-<payoutId>` →
  verificación anti-fantasma de que bajó) → cash-out hgcash (externalID=payout.id =
  idempotencia; retry con accountId fresco ante 403) → webhook/poller confirma DONE →
  aviso `/sys_payout_paid` + comprobante PDF (foto vía mupdf + link permanente
  `/api/payout-receipt/:id`). Rechazo (`/cancel`): si NO se descontó → nada que
  devolver; si se descontó → devolución (split bonus/fichas para pagos legacy).
  `pay-other-bank` = pago manual (descuenta igual). Poller `_pollPayingPayouts` cada
  45s (últimas 2h) cubre webhooks perdidos.
- **Reembolsos**: `POST /api/refunds/claim/{weekly|monthly}` — lock Redis,
  ventanas de `models/refunds.js` (semanal: lunes/martes; mensual: desde día 7),
  rangos en hora ART de `src/utils/periodRanges.js`, NETWIN real de
  `girox.getPlayerStats(username, …)` (**sólo casino**, ver §4.6; por username, sin
  gate de ID). El % sale del RANGO por pérdida del período
  (`src/utils/refundTiers.js`). 🪦 **El reembolso DIARIO se ELIMINÓ el 2026-08-07**
  (decisión del owner): `claim/daily` quedó como stub que responde "ya no está
  disponible" (para PWAs cacheadas), el status manda un stub `daily` en $0 por la
  misma razón, y los RefundClaim históricos `type:'daily'` siguen en la base (el
  enum del modelo conserva 'daily' SOLO por esos docs). **Desde 2026-08-05 los
  rangos son EDITABLES desde el panel y CADA PERÍODO tiene su propia escalera**
  (semanal ≠ mensual): `Config['refundTiersByPeriod']`
  (`{weekly/monthly: [{name,pct,max}]}` — una llave `daily` vieja se ignora),
  leída SIN cache por `getRefundTiersByPeriod()` (server.js) con fallback a
  `DEFAULT_TIERS` (3/6/10%) por período si falta/es inválida. Validación en
  `refundTiers.normalizeTiers` (1-6 rangos, % 0-100, umbrales crecientes, último
  sin techo). Endpoints `GET/POST /api/admin/refund-tiers` (solo admin general);
  el POST devuelve `commandWarnings` = comandos `/sys_*` cuyo texto menciona
  porcentajes (esos se editan A MANO desde COMANDOS). El status manda
  `tiersByPeriod` (+ `tiers` legacy = la del semanal). **Mínimos para COBRAR
  (2026-08-10):** `Config['refundMinimums']` (`{weekly, monthly}`, defaults
  $1.500/$5.000, 0 = sin mínimo), leída SIN cache por `getRefundMinimums()`.
  Si el reembolso calculado da > $0 pero MENOS que el mínimo, el claim rechaza
  ANTES de la reserva atómica (no quema el período) con el mínimo VIGENTE en el
  mensaje (`belowMinimum:true, minAmount`). Se editan en la misma card de
  rangos del panel y viajan en el mismo GET/POST de refund-tiers (`minimums`
  es opcional en el body: un panel cacheado viejo no los pisa). El status
  manda `minAmount` y `belowMinimum` por período. Los viejos
  Config['refundPercents'] quedaron `enUso:false` y su card del panel fue
  reemplazada por el editor de rangos. **El RefundClaim se CREA antes de acreditar** (el índice único
  `userId+type+periodKey` es el candado atómico contra doble cobro; si el crédito
  falla se borra la reserva). El crédito va por `creditUserBalance` con `{ multiplier: _giftRolloverX() }`
  (**#659: rollover global ×5**; antes bono 0 regalo directo — ver §4.5; fallback a depósito si el monto
  queda fuera de los límites del bono) con la reference derivada del período.
  Ver #96 y §4.4. ⚠️ En la UI los reembolsos muestran SOLO el % — los nombres
  Bronce/Plata/Oro son del nivel VIP (abajo). **Desde 2026-09-11 (ESPEC-REEMBOLSO
  §5) la base del período es la pérdida sobre plata REAL:** `netLoss = max(0,
  casinoNetwin − bonusGranted)` del mismo rango, y al monto calculado se le resta
  lo ya cobrado como reembolso ACUMULATIVO dentro del período
  (`_cashbackPaidBetween`). Un bono otorgado la semana anterior y perdido esta
  semana no se descuenta (imprecisión aceptada).
- **Reembolso ACUMULATIVO de por vida** (2026-09-11, `docs/ESPEC-REEMBOLSO-1GIROX.md` (vive en el repo gemelo, NO en este)
  de la gemela; #208): `pct%` de lo que el jugador perdió **con su plata** desde el
  alta, nunca de regalos ni de lo que ganó, sin que el mismo peso se reembolse dos
  veces. `_cashbackStateToday` (server.js) + fórmula pura en
  `src/utils/cashbackFormula.js`:
  `netoDePorVida = carryNet + netwin(ancla→hoy)` (plegado de 60 días cuando el
  tramo vivo pasa los 85 — §2 CashbackClaim/User); `regalado = max(localViejo,
  grantedViejo) + max(localVivo, grantedVivo)` (local = `bonus` de los deposits +
  Transactions `bonus|fire_reward|refund|rakeback|vip_levelup|referral_commission|
  roulette` sin `payout_refund`, matcheadas por userId O username; oficial =
  `bonus.granted`; se toma el MAYOR tramo a tramo — nunca se reembolsa un regalo
  que alguno de los dos vio; **incluye los propios reembolsos cobrados**: perder
  $C de reembolso sube neto y regalado por igual → $0); `reclamable = floor(pct% ×
  max(0, neto − regalado) − cobrado)`, `min(…, topeDiario − cobradoHoy)`, mínimo
  para cobrar. Propiedades: se acumula hasta reclamar (no vence), al reclamar queda
  en 0, una ganancia resta PARA SIEMPRE, el regalo perdido no genera reembolso.
  Endpoints: `GET /api/cashback/status` (`?fresh=1` sin cache, cooldown 30s/usuario),
  `POST /api/cashback/claim` (recalcula fresh → guard 20s → reserva `CashbackClaim`
  → guard 20s → `girox.creditGift` con rollover del panel y reference `vip-cbk-*`
  → fallo definitivo borra la reserva, `duplicate:true` = pagado → Transaction
  `type:'bonus'` + `metadata.source:'instant_cashback'` + nota admin-only),
  `GET/POST /api/admin/instant-cashback` (solo admin general: on/off, %, rollover,
  mínimo, tope diario — `Config['instantCashback']`, arranca APAGADO),
  `GET /api/admin/girox/stats-raw` (diagnóstico). PWA: tarjeta en el perfil
  (`VIP.refunds.showProfileModal`, sólo si está encendido). Panel Transacciones: se
  etiqueta "💸 Reembolso acumulativo", entra en el filtro Reembolsos (no en
  Bonificaciones). Validación: `node scripts/test-cashback-spec.js` (tabla §7).
- **Niveles VIP** (2026-08-03; escalera de **1win** desde #292 2026-10-17, antes Stake): se sube por APOSTADO acumulado de
  por vida (buckets `VipWagerMonth`, ver §2 y el motor en
  `src/services/vipLevelService.js`; lee el batch de stats en modo PARCIAL — un grupo de key de publicista que se corta
  no tira los datos de los demás, solo esos esperan al próximo tick, #1178). Escalera en `src/utils/vipLevels.js`: 19 niveles (Bronce II US$5k … Black V
  US$5.000M) × tasa (1500) — Bronce II $7,5M ARS apostados; bono al subir 0,1% del umbral, rakeback 0,10–0,80%.
  **Editable** desde el panel (Configuración → Niveles VIP → escalera): `Config['vipLevelsConfig']` con overrides
  por idx (nombre, thresholdArs, levelUpBonusArs, rakebackPct) + `usdArsRate`; `POST /api/admin/vip-levels/table`
  (valida umbrales crecientes; `reset:true` = defaults) y `vipLevels.refreshFromConfig(Config)` (boot + 60 s +
  al guardar). Los idx se persisten: sólo AGREGAR niveles al final, nunca reordenar.
  Cada nivel destraba: (a) **bono one-time** al alcanzarlo (lo acredita el motor con
  bono con el rollover global `_giftRolloverX()` (#659; antes bono 0 — §4.5), reference `vip-lvl-<userId>-<idx>`, aviso por chat+push vía
  `/sys_vip_levelup`; `duplicate:true` = otra instancia ya pagó → no re-notificar) y
  (b) **rakeback semanal**: `POST /api/vip/rakeback/claim` paga `rakebackPct` del
  APOSTADO de casino de la semana pasada (gane o pierda) — mismo patrón de reserva
  atómica que los reembolsos (RefundClaim type `rakeback`, periodKey
  `rake:<lunes>`, reference `vip-rake-<lunes>-<userId>`). Estado:
  `GET /api/vip/status` (nivel, progreso, escalera, rakeback). El nivel NUNCA baja;
  `lifetimeWagered` sólo se escribe con `$max`. **On/off desde el panel** (SOLO admin
  general, `GET/POST /api/admin/vip-levels` → flag `vip_levels_disabled` en Config;
  apagado = no acumula, no paga, la PWA oculta la sección; reactivar recupera todo
  solo porque los buckets se recalculan con `$set`).
- **Referidos**: preview/calculate (delta incremental sobre ledger de payouts) /
  payout (acredita con `giroxService.creditUserBalance`, reference
  `vip-refcom-<payoutId>` reusando el documento de intentos fallidos). El revenue sale
  del netwin del panel × `GIROX_REFERRAL_COMMISSION_PCT` (8%) y sobre eso la tasa del
  referidor (7%). Ver §4.6. **Hoy (#351): una sola tasa, 5% por defecto, editable en el panel.**
- **Ruleta diaria** (v2 2026-09-18, premios CONFIGURABLES): gates editables en el panel
  (`Config['dailyRoulette']`: `enabled`, `requireAppInstalled` default sí,
  `minCargas30d` default 10 = "más de 10 cargas reales en 30 días"; default = la tabla
  vieja en $, así que sin guardar nada se comporta como siempre). Premios `percent`
  (X% EXTRA pendiente para la próxima carga → `User.dailyRoulettePendingPct`, lo aplica
  `resolveAutoBonus` con tope), `cash` (plata al instante vía `girox.creditGift` con
  `rolloverX`, reference `vip-roulette-<spinId>`) y `none`; `weight` = probabilidad
  (`probPct` real en status/panel/PWA). **Budget pacing** degrada a "sin premio" o al
  primer % (no gasta plata). `credit_failed` → retry desde el panel con la MISMA
  reference y el rollover del giro. Cada premio en $ escribe una **Transaction type
  'roulette'** (idempotente por metadata.spinId). ⚠️ Sigue el candado de pushes de
  ruleta (#204).
- **Fueguito (#654, 2026-10-20 — por ROLLOVER)**: reclamo diario sin requisitos; el premio de cada hito
  (Config['fireMilestones'], panel columna "Rollover $") se cobra habiendo APOSTADO `milestone.rollover` (default 30× el
  premio: 150k/300k/600k/900k… ) en la plataforma desde `FireStreak.rolloverSince` (stats `wagered` vía
  `_fireWageredSince`, cache 60 s; si la API no responde → 503 `STATS_UNAVAILABLE`, nunca se pierde el premio).
  `rolloverSince` vuelve a "ahora" (contador a 0) al cobrar, al pasar al hito siguiente sin cobrar (el pendiente se
  limpia) y al reiniciar la racha; el premio del hito N queda cobrable hasta el hito siguiente. Ya NO exige cargas
  (`requireDeposits`/`fireMinDeposits` sin efecto). `/api/fire/status` expone `rolloverNeed/Have/Unknown/ForDay/
  ExpiresDay/Since`. Crédito como bono con `fireRolloverMultiplier` (= rollover global, §4.5) vía `_creditFireReward`
  (`vip-fire-<userId>-d<día>-<fecha>`).
- **BONO AUTOMÁTICO EN LA CARGA** (2026-09-18, #210): `resolveAutoBonus(user, amount,
  usedBy)` (server.js) reserva atómico UN bono pendiente por carga, en orden: bono por
  instalar la app (% congelado) → código de bienvenida `next_charge` → % de la ruleta
  diaria → `PromoBonus` activo en % → **#290: `Config['firstDepositBonusPct']` (50%) si es la PRIMERA carga
  real del cliente (`_isFirstRealDeposit`, manual o hgcash)** → #274: `Config['autoLoadBonusPct']` sólo hgcash. Monto con TOPE (`src/utils/bonusCap.js`,
  `Config['bonusCap']` {enabled, capArs 20000, restPct 20}): `pct% × min(carga, cap) +
  restPct% × exceso` cuando pct > restPct. Lo usan la carga MANUAL (`/api/admin/deposit`:
  pisa el bonus tipeado por el agente y deja nota interna con el motivo; sin bono
  pendiente vale el del agente) y la AUTO-CARGA hgcash (bono adjunto al deposit). Si la
  carga o el bono adjunto fallan → `revert()`. Config en COMANDOS → "Bonos automáticos en
  la carga". Nada de esto se aplica a mano: el botón "Marcar como usado" del panel queda
  sólo para bonos dados por otra vía.
- **Registro MANUAL sin bienvenida** (2026-09-18): `_welcomeBonusEligible(u)` = no
  `createdByAgent` ni `acquisitionSource:'manual'`. Sin eso no hay bono por instalar la
  app (cartel oculto, claim `MANUAL_SIGNUP`) ni código de bienvenida (`MANUAL_SIGNUP`).
- **Bono por instalar la app** (🪦 antes "bono instalación $5.000" acreditado; hoy NO
  acredita plata): exige standalone real (token FCM), teléfono verificado (salvo
  cuentas creadas por agente), anti-multicuenta por token FCM compartido, reserva
  atómica (`installBonusClaimed` + `firstChargeBonusStatus:'pending'`). Es un **% EXTRA
  en la PRÓXIMA CARGA que aplica el agente a mano** y marca como usado desde el chat
  del panel (`POST /api/admin/users/:userId/first-charge-bonus/use`). **El % es
  `Config['installBonusPct']`** (default 25; 2026-09-17 — antes 100 fijo), editable en
  COMANDOS (card "Bono por instalar la app", sólo admin general) y se **congela** en
  `User.firstChargeBonusPct` al reclamar. Todos los textos lo leen por la variable
  `{pct}`: `/sys_install_bonus` (mensaje), `/sys_install_bonus_banner` y
  `/sys_install_bonus_banner_note` (cartel dorado de la PWA, que los recibe ya
  renderizados por `GET /api/install-bonus/status`). Migración al boot: "100%" literal
  guardado en esos comandos → `{pct}%`.
- **Link de acceso de un solo uso** (2026-08-03): el admin general o un DEPOSITOR
  generan `?acceso=<token>` para un cliente (`POST /api/admin/users/:userId/access-link`,
  también desde el alta del panel; regenerar pisa el anterior). En `User` vive SOLO
  el sha256 (`accessLinkHash`). El canje (`POST /api/auth/access-link`, público +
  authLimiter) borra el hash EN EL MISMO findOneAndUpdate (single-use a prueba de
  carreras), fuerza `mustChangePassword` y emite el mismo JWT del login → la PWA
  (auth.js `tryAccessLink`, disparado en el arranque por app.js) guarda el token,
  limpia la URL del historial y `verifyToken()` abre el recuadro obligatorio de
  crear contraseña (estilo WhatsApp claro/oscuro; piso front: 8+ chars con letras
  y números). No hay botón de logout en la app (eliminado a pedido del owner).
- **SLA demoras**: reloj en ChatStatus (`delayClockOnUserMessage`/`delayClockResolve`);
  responder (mensaje/comando/carga/retiro/CBU) o cerrar lo resuelve; sobre-umbral →
  ChatDelay. Reporte `GET /api/admin/chat-delays` (solo admin).

## 6. Front-end: PWA cliente y panel admin

### PWA (`public/`)
- Namespace global `window.VIP` (`VIP.config`/`VIP.state` en config.js; módulos IIFE:
  auth, socket, chat, ui, refunds, fire, roulette, reviews, promobonus, notifications,
  withdraw, installbonus, notifsurvey, publisherwelcome, campaign, meta-pixel, apptest,
  app). El orden real de carga está en index.html (el comentario de app.js está viejo).
- **SW único**: `firebase-messaging-sw.js` (CACHE_VERSION se bumpea por release —
  ver el valor actual en el archivo) — FCM + caché: `/js/` y `/css/`
  stale-while-revalidate (deploy llega en la SIGUIENTE carga sin bumpear versión),
  `/app.js` y manifest network-first, API/socket nunca. `user-sw.js` es un stub de
  auto-desregistro (no volver a registrarlo).
- **HOME 2.0 (#220, 2026-10-16):** la pantalla principal ya NO es el chat. Orden: header → barra
  de SOPORTE (`#supportBar`, la vieja `.chat-topbar`, abre `#supportPanel` = el chat a pantalla
  completa con los MISMOS ids) → `#homePanel`: `.dash-top` compacta (reembolsos + usuario) →
  `#autoLoadCard` (carga automática: CBU/alias/banco/titular, usuario, contraseña guardada en el
  dispositivo, link de la app, "enviar comprobante" = attachBtn del chat, "guardar captura" = canvas
  → share/descarga; `js/autoload.js`) → `#platformsCard` (botones por plataforma de /api/platforms,
  Girox por SSO embebido y Ganamos por link mientras no tenga API; reemplaza al botón "PÁGINA CASINO
  AQUÍ") → `#howItWorksCard` (4 pasos, escalera real de reembolsos, plataformas) → carteles de
  bonos. `js/home.js` (VIP.home) envuelve `VIP.ui.showChatScreen` (init), `VIP.refunds.updateRefundButtons`
  y `VIP.chat.addMessageToChat` (no leídos; una pregunta platform_choice abre el chat solo).
  `#homePanelToggle` quedó oculto. ⚠️ Mover `chatMessages`/`messageInput`/`attachBtn` de lugar
  rompe el cableado de app.js/chat.js: dejarlos dentro de `#supportPanel`.
  **#266 (2026-10-17) — el CHAT volvió a ser la pantalla de entrada:** `VIP.home.setHomeMode('mini'|'full')`
  (`localStorage vip_home_mode`, default mini). En **mini** `body.home-mini` pliega `#homeFull` (todo el
  home de #220–#265, max-height 0) y `#supportPanel` se muestra INLINE (position static, flex 1) con la
  cabecera WhatsApp `#waHead` (espejo de `#themeToggleBtn`/`#fireStreak`/`#chatTopbarAvatar`) y el botón
  CBU de la barra de escribir visible; burbuja/círculo de soporte/`.support-head`/`#supportTests` ocultos.
  Arriba de todo, `#serviceBanner` ("⭐ SERVICIO COMPLETO" + "Ver todo ▾") alterna el modo; su texto es
  `/sys_home_banner` con `{pct}` = `Config['autoLoadBonusPct']` (desde #274 también el bono REAL de la carga
  hgcash sin otro bono pendiente: fuente `auto_load` en `resolveAutoBonus`, con tope; la manual no lo lleva),
  ⚠️ si el cartel dice "0%" es que esa Config quedó en 0 (panel → Bonos automáticos → "Servicio completo"); la
  migración `migration_autoloadpct_10_v1_done` (#281) la fuerza a 10 una sola vez,
  **#291/#294:** con la app instalada, junto al saldo va `#homeVipStrip` (nivel VIP + progreso, `_paintInstallStrip`)
  en lugar de "Instalar app" (botón test para simularlo, con datos de ejemplo); tocarlo abre `#vipLevelsModal`
  (`openVipLevels`, escalera de `vipStatus.levels` o `GET /api/vip/levels` público). Regla del fueguito
  `Config['fireMinDeposits']` (10 cargas reales en los últimos N días del hito, si no el premio se pierde y la
  racha se reinicia — se valida en `POST /api/fire/claim-reward`; el modal la explica abajo y "Premios por racha"
  es plegable). El modal Info ya no muestra opiniones ni ruleta (ocultos por CSS).
  **#304:** Perfil con avatar (`#pfUserBox`, `openAvatarPicker`/`pickAvatar`; `User.avatar` vía `GET/POST /api/me/avatar`);
  los íconos de nivel se desbloquean por `vipStatus.levelIndex`.
  **#296 → #695:** `playNow` y todo "jugar" con sesión abren SIEMPRE ADENTRO (`openPlatform` → overlay `#casinoOverlay` con Carga rápida,
  Retirar y 🎁 Reembolsos (#994: Soporte pasó a la barra de arriba del casino, `#ctSupport`), también en navegador); `/jugar.html` (pestaña aparte, barra "‹ Volver a cargas") queda sólo para el modo prueba sin app instalada;
  `body.is-tester` (username en `TESTER_USERNAMES`, home.js) es lo único que muestra los botones test; `_paintPlatformTexts`
  adapta Info/tarjeta de plataformas a la cantidad de plataformas habilitadas (tilde en COMANDOS → "Plataformas
  ofrecidas"). **#298:** una plataforma habilitada SIN API es "Próximamente": visible (pestaña del Inicio y tarjeta
  deshabilitadas) pero no se puede fijar (`/api/platforms/preferred` la rechaza) ni se ofrece al cargar
  (`decideForDeposit` filtra `connected`); en la PWA la default nunca es "próximamente" y la pestaña de Ganamos
  sigue abriendo su página (#300). `.ev-hero` = aviso premium del Inicio. **#299:** `Config['minDepositArs']`
  (carga mínima informativa, `minDeposit` en `GET /api/platforms`, `_paintMinDeposit`). **#297:** Cronograma como hoja del mes
  (panel del día `#cronDayPanel`, `cronPlanDay` → formulario con fecha) y reparto en hasta 60 lotes (`SCHED_MAX_PARTS`).
  **#294:** la oferta del % extra por instalar va ADENTRO de `#playNowCard` (`#pnGift`); `playNowLater` la deja
  pendiente (barra `#installGiftBar` de punta a punta). Ya no existe `#installGiftCard`.
  **#288:** el globo flotante `#supportBubble` está OCULTO por CSS (no borrarlo: contiene `#chatTopbarAvatar`);
  el chat se abre sólo desde "Carga manual" de la barra.
  **#282:** `#autoLoadCard` va centrada y en 2 pasos (1 transferir · 2 adjuntar la foto con el botón verde
  "Cargá aquí (adjuntá la foto aquí)" = `#loadHereBtn` → `VIP.autoload.sendReceipt()`).
  **#283/#290 — % EXTRA por instalar la app (retención en la 1ª carga; antes "carga gratis", hoy 50% extra, `INSTALL_GIFT_DEFAULT`):** al acreditarse la PRIMERA carga real
  (hgcash o manual) de un cliente SIN app instalada, `maybeOfferInstallGift` guarda `User.installGift`
  (status offered, amount = pct% de la carga con tope; `Config['installGift']` {enabled, pct, capArs, days},
  panel → Bonos automáticos) y manda `/sys_install_gift_offer` con `metadata.kind='install_gift_offer'`.
  La PWA (home.js `installGift*`) abre la hoja `#installGiftCard`: "Instalar ahora y reclamar" (navegador →
  `VIP.ui.installApp()` + defer; app instalada → claim) o "Ahora quiero jugar" (`POST /api/install-gift/defer`
  → status deferred + botón grande fijo abajo `#installGiftBar`, body.ig-pending). `GET /api/install-gift/status`
  al iniciar (hoja una vez por apertura si sigue offered; botón si offered/deferred; marca expired al vencer).
  `POST /api/install-gift/claim`: exige token FCM standalone (`_rouletteHasAppInstalled`), no vencida,
  anti-multicuenta por token, reserva atómica, `creditGift` (regalo bono 0) en la plataforma fija/última con
  API o girox, ref `vip-igift-<userId>`, Transaction `install_gift` (en `CASHBACK_GIFT_TX_TYPES`), mensaje
  `/sys_install_gift_credited` con `deposit_credited` (→ "Jugar ahora"). Falla de acreditación ⇒ vuelve al
  status anterior. En la carga manual la oferta reemplaza al cartel genérico `/sys_install_app`.
  **#275:** el mensaje de depósito acreditado (hgcash y manual) lleva `metadata.kind='deposit_credited'`
  (`platform, amount, bonus`); chat.js pinta "🎰 Jugar ahora" y home.js muestra la hoja `#playNowCard` si el
  mensaje es reciente (< 3 min). `VIP.home.playNow` abre la plataforma embebida (SSO si hay API).
  **#277/#278:** el modo LOGO se probó y se descartó: el Inicio carga la web de la plataforma en `#entryFrame`
  al entrar (`entryShowSite`), como en #267.
  servido en `GET /api/platforms` → `homeBanner:{pct,text}` y cacheado en `localStorage vip_home_banner`.
  En **full** el chat vuelve a ser overlay/burbuja; `closeSupport()` en mini = pasar a full.
  **#267:** tercer modo **play** = la ENTRADA (siempre al abrir la app; el modo elegido vive en
  `sessionStorage vip_home_mode`): `body.home-play` muestra `#entryView` (tabs de plataforma
  `renderEntryTabs` + iframe público `#entryFrame` de la plataforma elegida, fallback Girox/Ganamos fijos
  hasta que responda `/api/platforms`, "Abrir la plataforma ›" a los 15 s si no embebe) y abajo
  "Carga manual" (→ mini) / "Carga automática" (→ full). Al salir el iframe se vacía. `openSupport()`
  en play = mini. El cartel tiene el chip "🎰 Plataformas" para volver.
  **#370 (2026-10-17) — TEMA "PINTEREST":** `public/css/pin.css` (último `<link>`) re-mapea `--dx-*`/`--pr-*` y pisa con
  `!important` login, barra, Inicio, Menú fácil, home completo y modales en blanco / gris #f1f1f1 / texto #111 / acento
  rojo #e60023 (verde apagado sólo para plata). Los colores inline del HTML se re-mapean con `[style*=…]` de alcance
  positivo que excluye `#supportPanel` (la Carga manual sigue WhatsApp), `#rouletteModal` y el visor de historias.
  Regla: lo nuevo de la PWA se colorea con `--p-*`; para volver al tema oscuro se quita ese link.
  **#373 — SOPORTE (ex "Carga manual"):** el modo `mini` sigue siendo el chat (`#supportPanel`), pero la barra dice
  "Soporte", la cabecera muestra a Martín y arriba del chat va `#supportIntro` (presentación estilo Stake, chips que
  dejan texto en el campo, plazo de respuesta); textos `/sys_support_name|intro|sla` → `GET /api/platforms.supportIntro`.
  Ya no se manda el CBU solo al entrar ni hay botón CBU en el chat. El chat usa el estilo claro de `pin.css`.
  **#374 — Ruleta:** premios por defecto `ROULETTE_PRIZES_2026_10_18` (20/50/100% · $5.000 · $100.000 1 cada 1.000 ·
  sin premio), migración `migration_roulette_v4_done`; la carga de la semana que desbloquea debe ser ≥ carga mínima;
  `status.minDepositArs` alimenta los textos (`.rl-min`) y el modal muestra el premio mayor con su chance real.
  **#376 — CARGAS PENDIENTES (red de seguridad de la auto-carga):** todo comprobante válido queda
  `Comprobante.reviewStatus='pending'`; la auto-carga hgcash / la carga manual del mismo monto lo cierran
  (`confirmed`, auto | manual). Si el banco automático está apagado/sombra o pasan `Config['depositReview'].escalateMinutes`
  (8) sin acreditar, `_depositReviewEscalate` avisa al cliente ("un agente la está revisando") y el panel lo lista en
  "⏳ Cargas pendientes" (`/api/admin/deposit-reviews*`): Confirmar = `_agentDepositHandler` (la función de
  `POST /api/admin/deposit`, extraída para reusarla) · Rechazar = `/sys_deposit_rejected`. Duplicados → el cliente recibe
  `/sys_receipt_duplicate`. Cliente: `GET /api/deposits/pending` + socket `deposit_review_update` → franja "⏳ Carga pendiente".
  **#1013 — OFICINA (/oficina) — ELIMINADA en #1015 (saturaba la base); queda como historia:** página aparte con un puesto por área (services/office.js = reglas puras; `_officeGather` en server.js junta los
  números de 24 h con las mismas agregaciones de 📈 Negocio). Informe + tareas en `OfficeDay` (se rehace 07 h y cada 6 h, conserva lo tildado). Un puesto
  NUEVO ⇒ entrada en `DESKS` + función en `DESK_BUILD` + datos en `_officeGather` + caso en `scripts/test-office.js`. Sólo lee el negocio.
  **#1012 — `Config['hgcash']` NUNCA se reescribe entero salvo desde el panel:** cambios puntuales con `_hgcashSetFields` ($set sin upsert);
  `getConfig` devuelve el default si la base falla, así que leer→mezclar→guardar puede pisar la config con DEFAULTS (pasó: banco apagado).
  `_hgcashGuardTick` restaura `Config['hgcashLastGood']` si aparece apagada sin `manualOff`. Apagar/sombra desde el panel exige `confirmOff`.
  **#1011 (2026-11-01) — reenvío propio NO es "ya usado":** si el duplicado es del MISMO cliente y ninguna copia se acreditó
  (`autoCharged` / `reviewStatus:'confirmed'`), no se manda `/sys_receipt_duplicate`: nota interna "reenvió… todavía NO se acreditó" y, si el
  envío está completo y el original sigue pendiente, `/sys_receipt_already_pending`. `/sys_receipt_unreadable` y `/sys_receipt_to_agent` explican
  CÓMO sacar el comprobante completo (Movimientos → la transferencia → Ver/Compartir comprobante; la pantalla "Transferencia realizada" no sirve).
  **#1030-b — HISTORIAS: comprobante fija + activos más novedosos (`storyAutopilot.js`):** tema `comprobante` (texto ≤300 detallado, 2 ALTS,
  glyph propio) FIJO en el 2º lugar de los NUEVOS todos los días (fuera de `rot`) y cada 3 días para los ACTIVOS. `planActive`: Soporte → [comprobante]
  → ganadores de ayer o `kind:'premio'` (PREMIO GRANDE de la semana, `ctx.weekTop` de `_storyAutoCtx`, cacheado por día en `Config['storyActiveCtx']`)
  → slot del día → pool (`ACTIVE_KEYS` + `ACTIVE_THEMES`: favoritos, semana, fueguito, sorteos sólo con `ctx.sorteosOn`) con 3-4 redacciones por tema;
  "juegos" rota 3 fotos por día (`GAME_PHOTOS`). Links nuevos de historias en `stories.js`: `app:fueguito`, `app:sorteos`. Un tema nuevo va a THEMES /
  ACTIVE_THEMES + ALTS y, si lleva dibujo propio, a `_glyph` (estilo page) e `ICONS` (premium). Test `scripts/test-story-segments.js`.
  **#1032 (2026-11-08) — INICIO con cargar/retirar adentro:** en modo `play` el bloque `#pvActions` (index.html, fuera de `#entryView`) tiene
  ¿Dónde jugás? plegable (`pvFold('plats')`, chips `#pvPlats` pintados por `_pvPaint`, misma lógica que `_basicPaint`), CARGÁ AQUÍ (`#evCtaTop`, panel
  `#pvLoadPanel`) y RETIRAR (`#pvWdBtn`, panel `#pvWdPanel`) desplegables con `playToggle` (uno a la vez; caché `_bvCbu` compartida con el básico) y
  la explicación `#pvSvcHead` → `#entryServices` plegable (`vip_pv_fold`). `autoTap` en play despliega el panel. Ya nada del Inicio salta a `'full'`
  (el home viejo `#homeFull` sigue existiendo para el menú intermedio). La guía del comprobante se mueve adentro de `#casinoOverlay` mientras el
  casino está abierto (`_rgMoveIn/_rgMoveBack`): cualquier ventana nueva que deba verse dentro del casino tiene que hacer lo mismo o vivir en el overlay.
  **#1030 (2026-11-08) — GUÍA ANTES DE ADJUNTAR (PWA):** TODOS los caminos para adjuntar (botones "Comprobante aquí" / `autoload.sendReceipt`,
  clip del chat en app.js, tarjeta CBU `chat.attachFromCard`, acceso rápido 'comprobante' de ui.js) pasan por `VIP.autoload.pickReceipt(source)`:
  abre `#rcptGuideModal` (3 pasos + ejemplo SVG "así sí / así no" + lista de datos) y "📎 Elegir la foto" (`guideGo`) abre `#fileInput` en el
  MISMO toque (iOS exige gesto del usuario). No traba: casilla "no volver a mostrar" (`localStorage vip_rcpt_guide_off`) y link "es otra foto"
  (`guideOther`, selector directo). Los mensajes de sistema `receipt_unreadable` / `receipt_to_agent` se pintan con pill + botón "Reenviar el
  comprobante bien" (`guideOpen('resend')`) y, si son de las últimas 2 h, marcan `vip_rcpt_guide_force` para que la guía vuelva a salir aunque
  esté desactivada (se limpia al elegir la foto). Un botón NUEVO de adjuntar comprobante llama `pickReceipt`, nunca `fileInput.click()` directo.
  One-shot `mig1030ReceiptText`: `/sys_receipt_unreadable` suma "👇 Tocá «Reenviar el comprobante bien» acá abajo".
  **#908 (2026-10-24) — REENVÍOS del mismo comprobante:** la cola agrupa con `_sameReceipt(a, b)` (mismo cliente y misma imagen /
  misma `dedupeKey` / mismo monto sin un N° de operación distinto / ambos sin monto): la ficha es el primer envío, los otros van en
  `repeats[]` (+`sentTimes`). Al resolver la ficha (auto, Confirmar, Rechazar) `_depositReviewCloseRepeats` cierra los demás como
  `rejected`/`reviewResolution:'duplicate'` sin avisar al cliente; "Es otra carga distinta" confirma un envío aparte (`keepRepeats:true`).
  Un flujo nuevo que resuelva un comprobante pendiente tiene que llamar `_depositReviewCloseRepeats` (si no, los reenvíos quedan
  pendientes, escalan y se pueden cargar dos veces a mano).
  **#377 — SOPORTE paralelo:** `Message.channel='support'` para lo que escribe el cliente y las respuestas de la columna
  "💬 Soporte" del panel (`/api/admin/support/conversations|agent`); el cliente ve sólo mensajes posteriores a
  `Config['supportChannelSince']`. La persona de turno (`getSupportAgentName`, `/sys_support_names`, 8 h por turno en
  hora AR) firma esas respuestas (`senderUsername` público, `metadata.agent` real) y aparece en la presentación de la app.
  **#366 (2026-10-17):** cuarto modo **easy** = MENÚ FÁCIL para quien se pierde con tantos botones. En CADA arranque
  (#367; y de nuevo tras ≥ 10 min en segundo plano, `_menuReaskInit`), `ui.showChatScreen` → `VIP.home.maybeShowMenuChooser` abre `#menuChooser` ("¿Cómo querés ver
  la app?" fácil / completo); la elección vive en `localStorage vip_menu_pref` ('easy' | 'full') y se cambia en
  Perfil ("☰ Menú fácil / completo") o con los links al pie de cada menú (`setMenuPref`). `body.home-easy` muestra
  `#easyView`: saludo + saldo (espejo de `#userBalance`), CARGAR AHORA (→ full), grilla Reembolso (% por período de
  `refundStatus.tiersByPeriod` + badge "¡Tenés $X para cobrar!" con `canClaim/potentialAmount`) · Ruleta · Referidos
  (`.ref-pct` desde `/api/referrals/me`) · Ver la plataforma (`openPlatform`), Carga manual · Ayuda (→ mini).
  `_easyPaint` repinta al entrar, cada 15 s y desde `renderHowItWorks`. "Inicio" llama `goHome()` (easy o play
  según la preferencia) y `_initHomeMode` arranca en easy si así lo eligió. Sin cambios de backend.
  **#268:** la cabecera es la barra `header.topnav`: Inicio (play, destacado) · Carga automática (full) ·
  Carga manual (mini) · Info (`#infoBtn`) · Perfil (`#profileModal`: usuario + clave guardada, Cambiar
  clave, Notificaciones = `#notificationBtn` del inline FCM, Instalar, Código, Canal `#canalTelegramHeaderBtn`,
  Fueguito `#fireBtn`, Soporte `#headerSupportBtn`, Más ajustes = settingsModal). Los círculos de #222 ya no
  existen; sus ids viven dentro del Perfil — no borrarlos.
  **#269:** orden de la barra: Carga automática · Carga manual · │ Inicio (retro, `.tn-retro`) │ · Info · Perfil.
  El Inicio lleva `#entryServices` (Reembolso con % real, Ruleta diaria, Referidos) arriba de las pestañas.
  `body.home-full` = carga automática SENCILLA: CSS esconde `.dash-top`, `#accessCard`, `#vipCard`,
  `.home-bottom-bar` y el cartel; el DOM queda intacto (los módulos siguen pintando ahí).
  **#270/#271:** el Inicio además pinta `#entryReviews` (`VIP.reviews.renderEntrySlider`, carrusel tipo Google).
  Perfil: usuario/clave/link + captura (`VIP.autoload.saveCapture` detecta el modal abierto → `pfCapture*`).
  Carga automática: alias (`#alAlias`) + titular, tarjetas de plataforma sin "Entrar" (tocar la fija la
  suelta), y `#fireHomeCard` (Fueguito diario, desde #272 debajo del saldo a todo el ancho) — es un espejo: el `#fireBtn` real
  sigue en Perfil y fire.js le cuelga el listener ahí. El cartel del chat es una frase (`/sys_home_banner`)
  con "Ir a carga automática".
  **#273:** `#verifyPhoneBanner` oculto por CSS (no borrar: auth.js lo referencia). Reseñas: 33 sembradas al
  boot (`seed-review-NN`, flag `migration_reviews_seed_v1_done`), promedio 4,70; carrusel con "Dejá tu opinión" primero.
  **#222:** cabecera = 5 círculos (Canal/Info/Código/Instalar/Clave), menú desplegable oculto; sin
  acordeón; carga compacta SOLO CBU, clave de solo lectura; barra `#casinoTopBar` dentro del casino
  (volver al menú de cargas + tabs de plataforma, `VIP.home.renderCasinoTabs`); chat = soporte en vivo
  sin CBU (bienvenida sin CBU suelto). Estilo premium negro/dorado al final de chat.css (`--pr-*`),
  pisado por el **tema diamante/futurista #223** (`--dx-*`: vidrio, cian/violeta, clip-path, Montserrat
  vía Google Fonts → CSP style-src/font-src ampliadas en server.js).
  **#221:** "¿Cómo funciona?" iba ARRIBA plegado (quitado en #222); abajo del botón RETIRAR está `.home-bottom-bar`
  (REFERIDOS | INSTALAR APP). El cartel del bono por instalar la app se eliminó de la PWA y el
  bono está APAGADO por flag (`Config['installBonusEnabled']`, panel → COMANDOS). La explicación
  completa del servicio la manda el chat (`/sys_como_funciona`, junto con la bienvenida).
- **Header del chatScreen** (2026-08-03): [botón Información | menú hamburguesa ☰].
  TODAS las acciones (referidos, soporte con ícono de auricular, notificaciones,
  instalar app, canal, configuración, logout) viven en el desplegable `#mainMenu`
  DENTRO del `<header>`. ⚠️ Los IDs de los botones son los históricos — el JS los
  cablea por id; el inline de FCM reescribe el innerHTML de `#notificationBtn`.
- **Barra de escribir estilo WhatsApp** (réplica de foto del owner): íconos SVG de
  trazo fino sin fondo (`.wa-icon-btn`) — tarjeta = CBU, cámara = foto — + send
  verde. El fueguito NO va ahí: vive en la cabecera del chat (`.fire-topbar-btn`
  en `.chat-topbar`, ids fireBtn/fireStreak intactos). Modo oscuro vía `body.wa-dark`.
- **FCM**: todo el manejo real (getToken 3 tiers, refresh, register-token) está en el
  INLINE de index.html; `window.sendFcmTokenAfterLogin` del inline pisa a propósito la
  de notifications.js. Firebase config duplicada en index.html Y en el SW (cambiar
  ambas). iOS: push solo en PWA instalada.
- SPA sin router: `#loginScreen`/`#chatScreen` + modales. Estado de login en globals
  `window._loginMode` etc. Interceptor global de fetch (auth.js) reabre el modal
  obligatorio ante 403 MUST_CHANGE_PASSWORD.
- Server-side rendering mínimo: `renderIndexHtml` reemplaza placeholders
  (`__META_PIXEL_ID_PLACEHOLDER__`, `__VIP_PUBLIC_BASE_URL_PLACEHOLDER__`,
  `__VIP_CAMPAIGN_CODE_PLACEHOLDER__`) con cache en memoria por proceso.
- **Botón CASINO** (`#plataformaBtn` → `VIP.ui.enterCasino()`): login único contra
  1girox. Ver la trampa del pop-up blocker en §4.9. El modal de acceso manual sigue
  existiendo, pero **sólo como camino de respaldo** cuando el SSO falla.
- Duplicados front/back a mantener sincronizados: mínimo retiro $4.999, bono $5.000,
  `VIP.config.PLATFORM_URL` = `https://1girox.com` (respaldo del SSO; también aparece
  hardcodeada en los mensajes `/sys_deposit*`, `/sys_bonus` y `/sys_welcome` sembrados
  en `initializeData()`), defaults de % de reembolso.
- **Perfil del jugador** (recuadro USUARIO → `VIP.refunds.showProfileModal`): nivel
  VIP con barra de progreso + botón de rakeback semanal + reembolsos por período
  (solo %) + escalera completa (viene de `GET /api/vip/status`, no se duplica). El
  rótulo del recuadro muestra la medalla del nivel (`updateDashVipBadge`).

### Panel admin (`public/adminprivado2026/`)
- `admin.js` (~12k líneas), auth mixta: login → Bearer en memoria + cookies httpOnly;
  `checkAdminSession()` (`GET /api/admin/me`) restaura sesión al recargar.
- Roles: admin ve todo; depositor (abiertos/cerrados); withdrawer (solo Pagos); cajero (abiertos/cerrados/Pagos, #1126);
  comunidad (abiertos/cerrados/comunidad); **publisher_admin tiene vista propia**
  (`#publisherAdminSection`, early-return en setupRoleBasedUI, funciones `pa*`).
- Chat: `renderConversations` con coalescing rAF + delegación de eventos (#91);
  `selectConversation` → `loadUserInfo` → banners (bloqueo, fraude/multicuenta,
  fueguito 30%, tags/notas, payout pendiente con botones pay/other-bank/cancel/
  dismiss/sync, promo bonus). Races protegidas por `activeConversationId` +
  AbortController — **no romper ese patrón**. La cabecera muestra el nivel VIP del
  cliente (`user.vipLevelInfo`, resuelto por el backend) y la tabla de Usuarios la
  medalla junto al nombre.
- **Nombres legacy en la API de campañas** (deuda a propósito para no romper el panel):
  el body sigue mandando `jugayganaPassword` y el endpoint se llama
  `POST /api/admin/campaigns/:code/test-jugaygana-creds`, pero adentro se guarda y se
  prueba `giroxApiKey` (el panel valida que empiece con `pk_`). La respuesta del listado
  expone `hasJugayganaCreds` mapeado desde `hasGiroxKey`. El "probar login" ya no
  loguea: consulta un jugador inexistente — 404 = key válida, 401 = key rechazada.
- `public/admin-sw.js` (scope /adminprivado2026/; `CACHE_VERSION` se bumpea por release —
  ver el valor actual en el archivo, v52 al 2026-10-07): network-first no-store para el shell.
- Servido por handlers propios con cache en memoria (`readFileCached`) + ADMIN_HOST
  check opcional; el catch-all bloquea todo otro path bajo /adminprivado2026/.
- Secciones "Automatización" y "Estrategia de bonos" están marcadas "No se usa" en el
  sidebar pero siguen funcionales (candidatas a limpieza con el owner).
- La sección "Base de Datos" fue ELIMINADA por completo (2026-07-09): era inalcanzable.

## 7. Motores automáticos / crons (todos `setInterval` en server.js — corren en CADA instancia)

| Motor | Frecuencia | Estado | Idempotencia |
|---|---|---|---|
| `_runNotifRulesEvaluator` (reglas push) | 5 min | activo (reglas refund/tier inertes: PlayerStats no portado) | lastFiredAt + ventana |
| `_runEncuestaTick` | 5 min | pushes sí, **bonos apagados** (`bDays=[]`); sin mensajes de ruleta (2026-08-30) | EncuestaFire.slotKey único |
| `_runInactividadTick` | 6 h | **APAGADO** (`INACTIVIDAD_DISABLED=true`) | InactividadFire.fireKey único |
| `_runBonusStrategy` | 10 min | **APAGADO** (`BONUS_STRATEGY_DISABLED=true`) | step en StrategyEnrollment |
| `_runDueSchedules` (ScheduledNotif) | 60 s | activo | lastRunAt |
| `_platformChoiceTick` (multi-plataforma, #219) | 60 s | activo — preguntas "¿dónde querés jugar?" vencidas → carga en la última plataforma elegida / default | claim atómico `awaiting_platform → claiming` en BankMovement |
| `_pollPayingPayouts` | 45 s | activo (confirma pagos si el webhook no llegó) | handlePayoutStatusWebhook idempotente |
| `_runVipTick` (niveles VIP) | 30 min | activo (se apaga desde el panel: Config → "Niveles VIP", flag `vip_levels_disabled` en Config, SOLO admin general — sin cache a propósito para que aplique al instante en todas las instancias) | buckets con `$set` idempotente + bono con reference `vip-lvl-*` (la plataforma dedupe) |
| `_runVipSweepCheck` (sweep VIP) | 1 h (corre a las 05 ART) | activo | claim atómico por día en Config (`vip_sweep_day`) → instancia única |
| `_runFcmPrune` | 24 h | activo | flag anti-overlap en memoria |
| `fbAdsWebhook.startWorker` | 5 min | activo | nextRetryAt |
| Limpieza mensajes >3d | 6 h | activo (red de seguridad del TTL) | deleteMany |

Migraciones one-shot: patrón flag en Config (`migration_*_done`) en `initializeData()`.
El backfill de `usernameLower` corre en CADA arranque (idempotente) y setea
`_usernameLowerReady`.

## 8. Convenciones importantes

- **Mensajes automáticos al usuario** → `renderSystemCommand(name, fallback, vars)` y
  sembrar el comando en `systemCmds` de `initializeData()`. Respuesta VACÍA en el panel
  = "no enviar" (null). Variables: montos como `${amount}` en el template y se
  reemplaza `{amount}` (el `$` queda como signo); texto como `{username}` sin `$`.
  **Un % de bono NUNCA va hardcodeado en un texto** (owner 2026-09-17: varía según el
  mes/día): guardarlo en Config, exponerlo como variable (`{pct}`) y, si el cliente lo
  tiene que ver en la PWA, mandar el texto YA renderizado desde el backend (patrón del
  cartel del bono por instalar la app). `_renderVars(template, vars)` renderiza un
  default sin ir a la base.
- **Identidad**: `user.id` (uuid), no `_id`. Username case-insensitive →
  `findUserByUsernameCI` (indexado + fallback), NUNCA regex nuevo.
- **periodKey**: `YYYY-MM` (referidos y VipWagerMonth); RefundClaim usa
  `weekly:YYYY-MM-DD` / `monthly:YYYY-MM` / `rake:YYYY-MM-DD` (lunes de la
  semana del rakeback VIP). (`daily:YYYY-MM-DD` sólo en claims históricos: el
  reembolso diario se eliminó el 2026-08-07.)
- **Montos 1girox: PESOS.** Se envían tal cual (2 decimales), y los balances y el netwin
  del panel vuelven en pesos. **NO multiplicar ni dividir por 100** — el ×100 de
  centavos era de JUGAYGANA y ya no existe.
- **Toda operación de plata lleva `reference`** estable y persistida (§4.4). Reintento
  ⇒ MISMA reference. Chequear `result.duplicate` antes de dar un pago por bueno.
- **Todo lo fire-and-forget** (tracking, comprobantes, fanout, SLA) va en try/catch y
  JAMÁS frena la respuesta al cliente — mantener ese patrón.
- **Crédito de plata al cliente = RESERVAR ATÓMICO ANTES de acreditar** (nunca acreditar
  y limpiar el flag después → TOCTOU/doble cobro). Patrón: `findOneAndUpdate` con guard
  del flag (ruleta, bono instalación, fueguito claim-reward) o `create` con índice único
  (reembolsos). Si el crédito falla, revertir la reserva. Ver #96.
- **Bonos en % NUNCA se aplican a mano** (2026-09-18): todo bono pendiente en % entra por
  `resolveAutoBonus` en la carga (manual y hgcash) con el tope de `bonusCap`. Una fuente
  nueva de bono en % ⇒ sumarla ahí (claim atómico + revert), no un banner para el agente.
- **Endpoints muertos**: se eliminan con comentario-lápida y rollback `git revert`.
- **Validación local**: sólo `node --check` (no hay node_modules en Tails).

## 9. Trampas / "no rompas esto"

- **Multi-plataforma (#219):** la auto-carga hgcash YA NO acredita directo si hay 2+ plataformas
  habilitadas: pregunta y deja el movimiento en `awaiting_platform` (lo resuelve el cliente, el
  agente o el timeout). Un flujo nuevo que mueva plata "a la plataforma" debe resolver el adaptador
  con `platforms.getAdapter(id)` y escribir `Transaction.platform`; lo que sigue llamando `girox.*`
  directo (reembolsos, VIP, lotes, referidos…) es **sólo girox a propósito** (fase 3). El estado
  `redirected` = la plata se cargó en OTRA página (no hay Transaction local). Ver §4.10 y PLATFORMS.md.

- **Usernames de 1girox: únicos GLOBALES, visibilidad POR RAMA** (caso gxdaiana323,
  2026-09-07): un nombre puede estar tomado por un jugador de OTRA estructura que
  nuestras keys no ven ni operan. `syncUserToPlatform` devuelve
  `username_taken_foreign` en ese caso y TODOS los altas (registro, panel,
  publicista) FALLAN sin dejar cuenta local — jamás crear una cuenta 'linked' a un
  jugador que la key no puede leer.
- **DOS `connectDB`**: el real es `config/database.js`; el de `src/models/index.js` NO
  se usa. No definir schemas en config/database.js.
- **Secrets por SSM**: no leer `process.env.X` al require; lazy getters. Los módulos
  `girox*` ya siguen ese patrón (getters + cliente HTTP on-demand); los 4 clientes
  viejos congelaban `process.env` en consts de módulo — no copiar ese patrón.
- **Código muerto de JUGAYGANA**: `jugaygana.js`, `jugaygana-movements.js`,
  `jugayganaService.js`, `jugayganaPublisherSessions.js`, `referralRevenueService.js` y
  `jugayganaUserLinkService.js` siguen en el repo pero **nadie los importa** (sólo se
  importan entre ellos y desde `scripts/_archive/`). Están para revertir. No agregarles
  llamadas nuevas ni "arreglarlos".
- **Montos en PESOS** — el ×100 murió con JUGAYGANA (§8).
- **`reference` = plata** (§4.4): repetida entre operaciones distintas ⇒ la segunda NO
  se acredita (vuelve `duplicate:true`); cambiada entre reintentos del mismo pago ⇒ se
  paga dos veces. La del reembolso sale del **periodKey**, no del RefundClaim.id (si
  saliera del id, el reintento tras un fallo falso pagaría doble).
- **Retiros: validar contra `available`, no `balance`** — el rollover está activo en
  1girox y parte del saldo puede estar bloqueado (§4.5).
- **Regalos = BONO 0, NO depósito** (2026-09-07): para acreditar un regalo usar
  `creditUserBalance` (bono 0 con precheck y fallback — §4.5), NUNCA `depositToUser`
  directo (figuraría como Carga en 1girox). El kill switch es
  `GIROX_GIFT_AS_BONUS=0`. La devolución de retiro rechazado es la excepción
  (plata real que vuelve → depósito). Tipo nuevo de Transaction en el panel ⇒
  etiqueta en getTransactionTypeLabel + botón de filtro + case del resumen (§6).
- **Rate limit 60/min es POR INSTANCIA** (`GIROX_MAX_RPM`, default 55): con N instancias
  el techo real es N×55. Si aparecen 429, BAJAR el valor (§4.3).
- **El netwin sale de la Partner API por username** (§4.6; 🪦 el scraping del panel
  con `giroxReportsService` y el gate por `giroxUserId` se fueron el 2026-07-31). Es
  **sólo casino** (`GIROX_NETWIN_SCOPE`) y POSITIVO = perdió.
- **Reembolsos = sobre plata REAL** (2026-09-11, ESPEC-REEMBOLSO): la base SIEMPRE
  descuenta lo regalado (`bonus.granted` oficial y/o nuestras Transactions de regalo).
  Al agregar un tipo nuevo de regalo (Transaction) sumarlo a `CASHBACK_GIFT_TX_TYPES`
  (server.js) o el acumulativo lo reembolsaría. El reembolso acumulativo cobrado
  cuenta como regalo (sin "reembolso del reembolso") — no excluirlo. El índice
  único de `CashbackClaim` (`userId+dateKey+seq`) y el plegado condicionado al ancla
  son la idempotencia multi-instancia: no tocarlos.
- **Credenciales hgcash: panel > SSM, cifradas con `JWT_SECRET`** (#215): rotar
  `JWT_SECRET` deja ilegible `Config['hgcashCredentials']` (el server cae a SSM y loguea
  ERROR; hay que recargar token+secreto en el panel). El webhook valida contra TODOS los
  secretos disponibles (`_hgcashWebhookSecrets`) — no volver a leer
  `process.env.HGCASH_WEBHOOK_SECRET` directo. `Config` baja las keys a minúsculas y
  Mongoose las castea también en los filtros: `Config.set` / `getConfig` /
  `Config.deleteOne` sobre la misma key coinciden; no cambiar ese `lowercase:true`.
- **Message TTL 3 días; Transaction permanente.** Snapshot en ChatDelay por eso.
- **ChatStatus se crea con actividad**, no al crear el usuario.
- **Atribución de publicista** se fija al registrar; el login NO la cambia. El referido
  (`?ref=`) tiene prioridad sobre publicista en el front.
- **publisher_admin**: endpoint nuevo para ese rol ⇒ sumarlo a
  `PUBLISHER_ADMIN_ALLOWED_PATHS`.
- **`adminMiddleware` deja pasar 4 roles** — todo endpoint sensible re-chequea
  `role==='admin'` explícito (patrón #80; los CRÍTICOS ya están cerrados).
- **Bono automático = una sola fuente por carga y con tope**: `resolveAutoBonus` reserva
  atómico y `revert()` si falla; el bonus tipeado por el agente se pisa cuando hay bono
  pendiente (nota interna). No volver a poner "avisale al agente" en los textos.
- **NADA de RULETA por push** (owner 2026-08-30): la ruleta diaria no está activa.
  `notificationService.isRouletteText()` bloquea en las 5 funciones de envío FCM
  cualquier push cuyo título/cuerpo mencione ruleta/roulette/giro gratis/girá (o
  `data.source` roulette) — venga de un motor, de una regla/plantilla/lote editado
  en el panel o de un envío manual. Al boot, reglas y plantillas guardadas con
  ese texto se corrigen/desactivan. Si se reactiva la ruleta, quitar ese guard.
- **Tope 30% en bonos automáticos** (owner 2026-07-08): cap de lectura en
  `_getActivePromoBonus`, validaciones ≤30 en configs, plantillas bono_50/100
  eliminadas + guard en `_runStrategyLaunch`. Los botones manuales +50/+100 del modal
  de depósito QUEDAN (herramienta del agente).
- **Multi-instancia**: crons corren en cada instancia — la idempotencia vive en los
  índices únicos (slotKey, fireKey, chargeKey, userId+dateKey) — ahora reforzada por la
  `reference` de 1girox del otro lado. No dropearlos. La blacklist JWT de
  src/middlewares/auth.js, `generalLimiter` y el limitador de RPM de `giroxService` son
  por-instancia.
- **USERS_LIST_FIELDS** (`GET /api/admin/users`) y la proyección de
  `AUTH_USER_FIELDS` (authMiddleware): campo nuevo consumido ⇒ sumarlo al select.
- **#831 — entrar logueado tras el registro:** `/api/auth/access-link` tiene 30 min de gracia para links de landing/instalación
  (`accessLinkGraceHash`); la PWA reintenta el canje y `verifyToken` (nunca borrar `userToken` por un corte: sólo con 401/403) y, si
  todo falla, `_loginWithSignupCreds` usa `sessionStorage.vip_signup_creds` que deja la landing del mismo dominio.
- **#862 — SSO de 1girox:** cada `/session` nuevo ANULA el anterior del mismo jugador: el último pedido es el que debe ir al recuadro.
- **#861 — SSO de 1girox:** el código de `/session` es de UN SOLO USO. Si el server lo canjea (`/sso/exchange`), NO pasárselo al recuadro:
  para el recuadro pedir otro `/session`. Recargar el recuadro tras el login pierde la sesión de la web (usar `launch_url` del juego).
- **#846 — jugadores de publicista:** nunca crearlos al vuelo con otra key (`setPublisherOwnedCheck`); toda carga sin bono va con `no_bonus`
  (si no, hereda reglas automáticas del panel de 1girox).
- **#839 — carga con bono:** usar SIEMPRE `_depositWithBonus` (nunca `depositToUser` con bonusAmount directo): maneja el 422 por el bono
  (repite sin bono con `no_bonus`) y el bono fallido (lo acredita aparte con `creditGift`).
- **#837 — OTP:** un `purpose` nuevo de `generateAndSendOTP` va también al enum de `src/models/OtpCode.js` (si no, ValidationError ⇒ 500 sin SMS).
- **#829 — UN error en un js de la PWA tumba TODA la app:** se sirven concatenados en un solo `/js/bundle.js`, así que un throw al cargar
  (ej. `VIP.ui.x = …` DENTRO del IIFE que define `VIP.ui`, cuando todavía es undefined) corta todo lo que viene después (app.js incluido:
  queda colgado "Entrando a tu cuenta…"). Exportar siempre en el `return` del módulo.
- **onclick inline** en panel y PWA dependen de `window.*` — no renombrar exports sin
  actualizar los strings. En `renderUsers` las comillas SIMPLES del onclick con JSON
  son a propósito.
- **CACHE de assets por proceso** (`readFileCached`, `_indexHtmlBase`,
  `_adminHtmlRendered`): index.html/admin.js/css se leen 1 vez por proceso — cambios
  llegan con el redeploy (que reinicia). No agregar contenido dinámico por-request al
  HTML sin pasar por `renderIndexHtml`.
- **Firebase config duplicada** (index.html + firebase-messaging-sw.js) y VAPID key en
  el inline: cambiar en ambos lados.
- **`Campaign.hasGiroxKey` es un espejo** de `giroxApiKey` (que es `select:false`):
  cualquier camino que escriba o limpie la key TIENE que actualizar el booleano, o el
  panel muestra el badge equivocado.
- **Trampa del pop-up blocker en el botón CASINO**: la pestaña se abre ANTES del fetch,
  dentro del gesto del usuario. Mover el `window.open` después del `await` rompe el SSO
  en mobile (§4.9).
- **`GET /api/movements` quedó sin backend**: la Partner API no expone historial de
  apuestas/movimientos, así que `girox.getUserMovements()` devuelve siempre
  `not_supported` (explícito a propósito, para fallar claro en vez de con un TypeError).
  El endpoint responde 400. Si alguien lo necesita, hay que pedirlo a 1girox o sacarlo.
- **`_communityRecommendCard` (roulette.js)**: feature pedida por el owner que nunca
  se conectó — lee `VIP.state.communityLink*` que nadie setea (el wiring real de
  comunidad es `loadCommunity()` inline → `/api/config/community`). Es MEJORA
  PENDIENTE (reconectar seteando VIP.state desde loadCommunity), no código muerto.
- **`checkUsernameAvailability` (PWA)**: existe pero no se dispara — mejora pendiente.
- **vercel.json es un artefacto** de un deploy anterior; el deploy real es AWS EB.
- **Env DB_PASSWORD ya no se usa** (sección Base de Datos eliminada 2026-07-09).

## 4.10 Multi-plataforma (#219, 2026-10-16) — ver `docs/PLATFORMS.md`

- **Registro `src/platforms/index.js`:** adaptadores `girox` (envoltura de giroxService) y `ganamos`
  (esqueleto con el mismo contrato; `isConnected()` = env `GANAMOS_API_URL`+`GANAMOS_API_KEY`).
  Settings en `Config['platforms']` (`askMode` always/first_time/never, `askTimeoutMin`,
  `defaultPlatform`, `items.<id>` {enabled, name, emoji, order, externalUrl}), cache 30 s por proceso.
- **Flujo de carga:** `hgcashAutoCarga` → `platforms.decideForDeposit(user)` → pregunta
  (`_platformAskUser`, movimiento `awaiting_platform`, mensaje con `metadata.kind='platform_choice'`)
  o carga directa → `_hgcashCreditToPlatform({platformId})` (candado coelsa + red de seguridad +
  `adapter.depositToUser` con reference `vip-hg-*` + Transaction.platform + `User.lastPlatform`).
  Plataforma sin API → `_platformRedirectUser` (movimiento `redirected`, link externo, sin Transaction).
  Resolución: `_resolvePlatformChoice` (claim atómico) desde `POST /api/platform-choice` (cliente),
  `POST /api/admin/hgcash/movements/:id/platform` (agente) o `_platformChoiceTick` (timeout).
- **Carga manual / retiros / SSO** aceptan `platform` y resuelven el adaptador (`PendingPayout.platform`).
- **Sólo girox todavía:** reembolsos, acumulativo, VIP, rakeback, ruleta, lotes, referidos, bono app.

## Cronograma de campañas programadas (#218, réplica del #190 de AUTOREEMBOLSOSjygactivo)

- **Modelo `ScheduledCampaign`**: `payload` = body exacto del POST de lotes, `parts[]` (tandas con
  `runAt`/`status`/`usernames`/`batchId`), `paused/cancelled`. Estado de la campaña derivado al leer.
- **`_createNotifBatchFromBody(body, user)`**: el cuerpo del `POST /api/admin/notif-batches` (stub de
  `res` → `{http, body}`). El endpoint y el programador llaman a la misma función: toda validación o
  efecto nuevo del lote va AHÍ.
- **Motor `_schedTick`** (setInterval 60 s en cada instancia): claim posicional
  `parts.$.status scheduled→sending`, crea el lote, marca sent/error; tanda colgada >15 min → error.
  Tandas: audiencia resuelta una vez y repartida sin repetir; cada tanda = lote `list`.
- **Rutas** `/api/admin/cronograma*` (+ `/api/admin/cronograma-report?month=`). `/api/admin/campaigns`
  es de publicistas: no reusar.
- **Rangos de audiencia**: `_notifInactiveRange` sobre la audiencia "inactivos"; campos `audienceDaysMax/dateFrom/dateTo/audienceLabel` en NotifBatch.
- **Panel**: sección 📅 Cronograma (calendario, lista con acciones, edición, comparativo semanal) +
  bloque "📅 Cuándo sale" en el formulario del lote.
- **#293 Planes de estrategia** (`StrategyPlan`: items {day, time, parts, gapHours, name, payload}; rutas
  `/api/admin/cronograma-plans` GET/POST/PUT/DELETE, `/from-month` arma el plan con lo del mes, `/:id/apply`
  programa el mes — ScheduledCampaign.notes = 'Plan "<nombre>" (aplicado a YYYY-MM)' es lo que agrupa el
  reporte por plan). **`_batchImpact(batch, depMatch)`**: primera carga 48 h · todas las cargas 48 h · extra
  del mismo día · 7 días · repetidores vs una sola · recuperados por antigüedad sin cargar (nunca/<10/10-19/
  20-29/30+ → al otro día / 48 h / 7 d / siguen activos). Lo exponen `GET /api/admin/notif-batches/:id`
  (`impact`) y `cronograma-report` (campañas, `weeks`, `days`, `plans`, `bestWeek7d`, recomendaciones).

- **#813 Retención app** (la plantilla de 8 envíos se eliminó en #819; queda el autopiloto #817): filtros de audiencia `appOnly` (token standalone, permiso ≠ denied) y `monthlyCap` (lotes recibidos en el
  mes ART, `_notifMonthCounts`) en el wrapper `_resolveNotifBatchAudience` → aplican a lotes, cronograma y planes. Plantilla
  `_batchImpact` agrega `before48h` (línea base de los mismos clientes) ⇒ `lift48h` en el reporte; el panel lo pinta por día y por lote.
  App: `.promo-live` (CARGAR AHORA + tarjeta de carga) desde `js/promobonus.js`.

## #824 Análisis de la estrategia de notificaciones
`GET /api/admin/cronograma-analysis?day=YYYY-MM-DD|month=YYYY-MM` (default ayer) → `_notifAnalysis` (cache 5 min por rango; `_batchImpact` +
`_notifBatchPeople` por lote + ventas reales totales del rango). Panel: `loadNotifAnalysis` / `_naRender` (tarjeta `#naCard` arriba del Cronograma).

## #820 Robustez de cargas y retiros
- Retiros: externalID `<id>+extSuffix` (nuevo sufijo `-rN` sólo tras rechazo confirmado del banco); timeout ⇒ `hgStatus:'UNKNOWN'` (mismo
  externalID); webhook ignora intentos viejos y no pisa `cancelled`/`other_bank`; poller 48 h por `updatedAt`; `w.duplicate` en el descuento =
  confirmado; `_payoutRetrySafe`; aviso `/sys_withdraw_delayed` (`clientDelayNotifiedAt`).
- Cargas: rematch en `status_change`; `_nameMatch` por palabras; `_depositReviewConsume` sólo mismo monto; Confirm con `_reference` del
  movimiento y exclusión mutua con `claiming`; `_hgcashRecoveryPass` (libera `claiming` >10 min, rematch cada 3 min).

## #816/#817 Cronograma: personas por envío + AUTOPILOTO
- `GET /api/admin/notif-batches/:id` → `recipients[].dep48*`, `summary.recibieron/sinNotis/fallaron/cargaron48`, `timeline {used[], firstDep[]}` (48 h).
  `GET /api/admin/cronograma/:id/audience` = audiencia de una campaña no enviada. Panel: `cronPeopleToggle` / `_cronPeopleRender`.
- Autopiloto: `Config['retentionAutopilot']`, `_autopilotMonthItems` (reglas + `arCalendar.specialDays`), `_autopilotProgramMonth`
  (`ScheduledCampaign.autoKey` único), `_autopilotTick` cada 3 h (mes en curso + siguiente), `_autopilotClearFuture` (sólo campañas con todas las
  tandas 'scheduled'). Filtro `rotGroup {n,k}` en `_resolveNotifBatchAudience` (`_rotGroupOf` FNV-1a). Rutas `GET/POST /api/admin/cronograma-autopilot`.

## #814 Soporte desde Chats + reintento de retiros automáticos
- Todo mensaje de agente a cliente (REST y socket) lleva `channel:'support'` y firma de turno; excepción: el texto del comando en REST. Las
  respuestas de comandos de agente van al canal. El filtro del cliente (`GET /api/messages`, socket.js) no cambió.
- Retiros: `needsReview = amount > payoutReview.minArs` ($100.000). `_payoutAutoFailNote` (nota interna) y `_payoutAutoRetryTick`
  (5 min; casos seguros; `PendingPayout.autoRetries`, tope 6/24 h). Alerta de banco automática: no pausa solicitudes, umbral 3.

## Datos IA (#459 → #477, 2026-10-18) — `src/services/datosIaService.js` + rutas `/api/admin/datos-ia/*`

Análisis del negocio **por reglas, sin IA externa**, a partir de Transaction / User / AppSession / RefundClaim /
DailyRouletteSpin / Message. Panel → "🧠 Datos IA" (pestañas Análisis · Comparativa · Panorama de inversión · Historial).

- **Rendimiento (#477):** NUNCA bajar movimientos sueltos (30 d ≈ 30.000 cargas). Todo se agrupa en Mongo: por período en
  hora argentina (`bucketExpr`: `$dateToString`/`$dateTrunc` con tz −03:00) y por usuario; la cohorte (primera carga en el
  rango) sale de una agregación sobre todas las cargas reales (`$sort` + `$group` por userId con `$push` de fecha+monto sólo
  para la cohorte, `$$REMOVE` para el resto). Cache 5 min por proceso. 90 días ≈ 10 s en Render.
- **Regalos:** tipos `bonus, refund, roulette, fire_reward, rakeback, vip_levelup, install_gift, referral_commission`,
  separados entre **nuevos** del período y **recurrentes**; `netwinNeto = netwin − regalos`; `tasaReclamoReembolso`.
- **Condiciones vigentes** (`_diaPromoConfig` en server.js): bono 1ª carga, carga automática, ruleta (% extra promedio por
  giro), reembolsos por período, extra por instalar, tope del bono.
- **Panorama (`project`)**: la lógica completa está en el comentario del código. Base real (desde el inicio o N días, gasto:
  escrito > `Config['adSpendTotal']` > `Config['adSpend']` prorrateado) → condiciones futuras (los regalos se CALCULAN con los
  % futuros) → inversión X en N días → 3 panoramas (±30 % en nuevos) + base actual + `explicacion[]` (cierre paso a paso).
  Cada cálculo se guarda en `DatosIaSnapshot` (nota del owner, revisión contra lo real, calibración).
- **Moneda:** `Config['usdtRate']` (manual o `?fetch=1` desde criptoya); `cur=usd&usdRate=` en análisis y panorama hace que
  los textos del server salgan en USDT; el panel convierte el resto (`_diaM`, `localStorage dia_cur`).
- **Medidor de uso:** la PWA pinguea `POST /api/activity/ping` cada 60 s (gap > 3 min = sesión nueva) → `AppSession`.


## Referidos 2.0 (#529, 2026-10-19) — réplica del gemelo PAUTANUEVAsantino

- **Tasa:** `referralTierService.resolveReferralRate(user, {activeCount})` → override por usuario > niveles por referidos ACTIVOS
  (`Config['referralMilestones']`: `{enabled, minChargedARS, basePct, tiers:[{count,pct}]}`, apagados por defecto acá) > % plano
  (`Config['referralCommissionPct']`, panel → Referidos). Es la ÚNICA función con la que se calcula (`referralCalculationService`) y se
  muestra (`/api/referrals/dashboard`, panel).
- **Pago automático:** `_runMonthlyReferralPayout` (server.js) el día 1 ART por el mes anterior; reserva idempotente
  `Config referral_autorun_<YYYY-MM>`; Calcular → Pagar con `adminUsername 'auto-referidos'`. El cobro manual (#240) sigue existiendo.
- **Tablero del cliente:** `GET /api/referrals/dashboard` (link `/?ref=CODE`, nivel, tabla por referido con netwin del mes leído de
  1girox vía `getReferredNetwinForRange`, cache 15 min, tope 60). No llamarlo masivamente: consulta la Partner API por referido con cargas.
- **Admin:** `GET /api/referrals/admin/activity` (sin 1girox), `GET /api/admin/referrals/:userId/netwin` (en vivo),
  `GET/POST /api/admin/referrals/milestones-config`, `GET/POST /api/admin/referral-rate`.
- **Front:** `ui.js` bloque Referrals (`openReferralModal`, `maybeShowReferralPromo` 1×/24 h, `shareReferralLink` chooser), `app.js`
  guarda `?ref=` 30 días (`localStorage vip_ref`) y lo fija en el registro; `/linkreferido?ref=` redirige a `/?ref=`.
- **Copy:** "comisión por la ACTIVIDAD de tus referidos", nunca "lo que pierdan". Sin % hardcodeado en HTML (sale del dashboard).

## Webhooks salientes a publicistas (#562, 2026-10-19) — `docs/ESPEC-WEBHOOKS-SALIENTES.md`

- **Qué:** POST JSON firmado (`X-Webhook-Event/Id/Timestamp/Signature`, HMAC-SHA256 de `"{ts}.{body}"`) a hasta 10 destinos
  (`Config['outboundWebhooks'].destinations[]`, secreto cifrado con `_credEncrypt`). Eventos `registro` y `primera_carga` siempre;
  `carga` y `retiro` opcionales por destino; alcance `all` o lista de publicistas/códigos (resuelto por `metaCapi.resolveEventScope`).
  **CAPI por publicista (#990):** `metaCapi.listPixels()` + `_capiDestinations(scopeInfo)`: cada píxel con `META_CAPI_ACCESS_TOKEN_n` recibe por CAPI
  sólo los eventos de los clientes de `META_PIXEL_PUBLISHER_n` (o todo con `*` / sin alcance). Diagnóstico: `GET /api/admin/meta-pixels[?campaign=]`,
  `GET /api/admin/meta-pixels/:n/test`. Test `scripts/test-meta-pixels.js`.
  **Píxel en el navegador de la landing (#797):** `GET /api/meta-pixel-id?c=<campaña>` → `metaCapi.pixelIdsForCampaign` (env/SSM
  `META_PIXEL_ID_n` + `META_PIXEL_PUBLISHER_n` con códigos/publicistas/`*`; `META_PIXEL_CAPIONLY_n=1` = sólo CAPI). La landing carga
  `fbq` con esos ids y el registro dispara `CompleteRegistration` con `eventID = metaEventId` (= `event_id` de la CAPI) para deduplicar.
  El payload NO lleva username (sólo `user.id`).
- **Servicio:** `src/services/outboundWebhookService.js` (`notify(event, user, opts)` fire-and-forget; 3 reintentos 1/4/16 s; cola
  `OutboundWebhookQueue` reintentada cada 5 min hasta 10; 4xx no se reintenta). `_isFirstDeposit(userId, {unrecorded})` decide
  `primera_carga` (= exactamente 1 depósito real; `payout_refund` no cuenta).
- **Hooks:** registro (3 altas), carga manual (A), auto-carga banco (B), self-service (C, `unrecorded`), retiro pagado (D). **Un flujo nuevo
  de registro o de carga acreditada tiene que llamar `outboundWebhook.notify(...)`** con `transactionId` estable (es el `event_id`).
- **Entrada a Girox (#1170, 2026-12-01):** al mostrarse el casino (`_showCasinoFrame`), `_entryLoadChat` (home.js) abre sola la burbuja
  del chat con el recuadro de datos de CARGAR (`spBankMsgShow`), una vez por entrada y otra tras 10 min en segundo plano; no en modo prueba
  ni con el Chat clásico. El saludo local (`spGreetMsg`, texto `/sys_support_greet`) reemplaza `{saludo}` con `_spSaludo()` (hora de Argentina).
- **Último acceso por campaña (#1169, 2026-12-01):** `attribution.last_touch_url` / `last_touch_at` / `last_touch_campaign_code` =
  `User.lastTouchUrl` / `lastTouchAt` / `lastTouchCode`. Los escriben: el alta de la landing externa (`_signupTouch`), la PWA con sesión
  (`campaign.js` → `POST /api/attribution/touch`; también cubre las altas de la PWA) y la landing externa cuando vuelve un dispositivo
  con cuenta (`POST /api/landing/touch`, sin sesión, solo estos campos, límite `touchIpLimiter`). Todo pasa por `_touchClean` (la URL
  tiene que MOSTRAR la campaña: `/CODIGO`, `?p=`, o parámetro de anuncio — el código que la PWA recuerda en la cookie `vip_campaign` y
  reinyecta en cada apertura NO cuenta, o la fecha se movería sola) y `_noteLastTouch` → `_touchResolve` (solo si es más nuevo; código validado en `Campaign`; un enlace por nombre del publicista vale
  para SU campaña). El enlace de campaña (`/:code`) se sirve con `window.__VIP_CAMPAIGN_FRESH__ = true` (`renderIndexHtml({ fresh })`): no
  ponerlo en `/` ni en el catch-all. La app no cuenta recargas, volver atrás, ni el mismo clic de anuncio dos veces. Es INFORMATIVO: `campaign` / `publisher` / `source` siguen siendo los del alta.
  **No llamar a ningún campo `lastTouchCampaign`:** `metaCapi.resolveEventScope` lo lee y cambiaría el publicista del jugador.
  Test: `node scripts/test-last-touch.js`.
- **Panel:** Configuración → "🔗 Webhooks salientes" (`/api/admin/webhooks*`, sólo admin general): alta/edición, prueba, formato para
  pasarle al publicista. Rotar `JWT_SECRET` ⇒ secretos ilegibles ⇒ recargarlos.

## Confirmación de pagos (#566, 2026-10-19)

- `Config['payoutReview']` `{minArs, autoBelow}` (`getPayoutReviewConfig`). En `POST /api/withdrawal/request`, tras crear el `PendingPayout`:
  ≥ umbral ⇒ `reviewRequired:true` (lo revisa una persona en Panel → Confirmación de pagos); < umbral y hgcash configurado ⇒
  `autoPay:true` y `_payPendingPayout(id, PAYOUT_AUTO_ACTOR, getPublicBaseUrl())` en background (misma función que `/api/admin/payouts/:id/pay`).
- `GET /api/admin/payouts/review` (withdrawer+): pendientes/fallidos con `risk` (cargas, retiros, antigüedad, celular, flags, CBU compartido)
  y `warnings`. `POST /api/admin/payouts/review-config` (admin). Aprobar/rechazar reusan `/pay` y `/cancel`.
- ⚠️ Un cambio en el flujo de pago va en `_payPendingPayout` (lo usan el botón y el automático).


## Anexo 2026-10-21 — cambios #666 a #681 (ruleta, menús, iPhone, guías)

- **Ruleta (#677):** el gate "activo" (`_rouletteIsActiveThisWeek`, nombre histórico) suma las cargas reales de HOY (día ART) y
  exige `Config['dailyRoulette'].minDepositArs` (default `ROULETTE_MIN_DEPOSIT_DEFAULT` 10.000; 0 = carga mínima general); `status`
  devuelve `todayLoaded`. Pesos default `ROULETTE_PRIZES_2026_10_18`: +20% 50 · +50% 22 · +100% 3 · $5.000 4,9 · $100.000 0,1 · nada 20
  (#679). **Lista de ganadores (#666/#667):** `/api/roulette/recent-winners` mezcla ganadores reales del día (plata y % extra) con
  entradas de ejemplo determinísticas por `dateKey` (`_rouletteSimWinners`, memo 60 s #681; turnos cada `Config['rouletteFeedSim'].slotMin`
  min sorteados con los pesos reales; `{enabled:false}` las apaga); nombres "***cas12*". Premios resumidos en una línea (#668).
- **Menús (#670/#678):** 4º menú `girox` ("Girox directo") en `MENU_ORDER`/`Config['menusEnabled']`: modo play + `_giroxDirect()` →
  `openPlatform(pref|girox, { embed: true })` (casino embebido con SSO aunque no sea standalone) + Carga rápida con botón **Retirar**
  (`VIP.home.casinoWithdraw` → `#withdrawModal` z-index 100001 sobre el overlay 99999). NO se guarda como `vip_menu_pref` salvo "Dejar fijo".
- **iPhone con sesión (#673):** `GET /manifest.json?a=<token>&menu=…&fixed=1` (ruta ANTES de `express.static`) pone el `start_url`;
  `POST /api/auth/install-link` emite un token de acceso de un solo uso con `User.accessLinkPurpose='install'` (el canje no fuerza
  cambio de clave); home.js `installManifestSync` (sólo iOS no standalone; cache 7 d en `vip_install_tok`); auth.js `tryAccessLink`
  guarda `menu`/`fixed` e ignora `?acceso=` si ya hay `userToken`.
- **Guía de primera carga (#675):** `#firstGuide` (Inicio completo, flecha a `#evCtaTop`) y `#firstGuideBasic` (básico, flecha a
  `#bvLoadBtn`), visibles con `noDeposits` de `/api/first-deposit-promo`, ✕ = `localStorage vip_fguide_off`.
- **Historias (#674/#676/#680):** 8 fotos `st2-*.png` (orden: instalar · cargá · referidos · reembolsos · ruleta · misiones · Telegram ·
  SMS), link `app:instalar` → `VIP.appTest.doInstall()`. Generador: `scratchpad/gen_stories.py` (no está en el repo; cada foto se
  regenera con su argumento `install|sms|ruleta|telegram`).
- **Seguridad (#665):** `app.use('/api/admin/datos-ia', authMiddleware, adminMiddleware, gatePin)` — la clave se pide DESPUÉS del login.
- **Casino (#695):** `ui.js enterCasino` espera 4×30 s y el error dice el motivo (`_fetchCasinoSession` devuelve `status`/`timedOut`);
  en Render el arranque en frío (~50 s) y los redeploys son la causa típica del "No pudimos abrirte el casino".

## Sorteos con ranking en vivo (#915) — `src/services/sorteos.js` + `_sorteoTick` (server.js) + `public/js/sorteos.js`
- **Modelos:** `SorteoEntry` (anotado: userId+key único, checks al anotarse, telegramDeclared) · `SorteoScore` (key+periodKey+userId único; points =
  basePts + dayPts + missionPts, wagered, realShare, deposits, joined, eligible). Config: `Config['sorteos']` (normalizada con defaults),
  `Config['sorteoDraws']` (premio extra sorteado), `Config['sorteoDiag']`.
- **Período:** mensual = mes calendario ART desde `startMonth` (`periodOf` → soon/live/closed, publishAt = día 1 siguiente 12 h); gran = `start`..`end`.
- **Puntos:** `computePoints` — pts por cada ptsPer apostados × realShare (cargas / (cargas + bono otorgado), stats de 1girox); gran suma días con
  cargas ≥ mínimo y % por semanas con `MissionClaim`. Ranking: points desc, wagered desc, primera carga asc.
- **Motor:** cada 20 min; candidatos = clientes con carga real en el período (sin PRUEBA); stats por batch (≤100, tramos ≤85 días); un fallo del batch
  deja los puntajes como estaban. Sólo anotados pueden ganar; el ranking público muestra a todos con nombre tapado (`mask`), el propio completo.
- **Requisitos para anotarse** (`_sorteoChecksOf`): app instalada (token FCM standalone), notificaciones (token), Telegram (declarado), una carga real.
  Toggles en `config.requirements`. Un requisito nuevo va ahí y en `_sorteoMissing` + checklist del front.
- **Fotos de premios (#967):** `SorteoImage` (buffer en la base) + `POST /api/admin/sorteos/prize-image` (base64, ≤600 KB) y `GET /api/sorteos/img/:id`;
  el `img` de un premio puede ser emoji, ruta `/images/...`, URL https o `/api/sorteos/img/<id>`.
- **Front (#928/#933):** tocar una mitad DESPLIEGA el sorteo ahí mismo (`openInline`, panel `.srt-inline` con ✕, Bases adentro); el recuadro de la barra
  del casino abre una HOJA RESUMIDA (`openMini`: contador, 3 premios, 2 líneas, "Ver más en el menú" ⇒ `goMenu` cierra el casino y despliega en el
  menú). La pantalla completa `#srtModal` queda de respaldo.
- **Front:** contenedores `[data-srt-cards]` (básico e intermedio) y `[data-srt-banner]` (Girox directo, sólo `body.home-play`), pantalla `#srtModal`
  con capa `#srtTerms` (Bases, ✕ arriba a la izquierda). Verde: tokens `--srt-*` en pin.css (claro + dark).

## Cierres diarios y arqueo (#500 → #913) — `DailyClose`, `_closeEnsure` / `_closeApply` / `_closeReconcile` (server.js)
- Uno por día ART (`dateKey` único); `_closeTick` cada 20 min recalcula los últimos 3 días y finaliza solo el día anterior (#744). Números del
  sistema salen de `datosIa.dayTotals` (Transaction); lado banco de la API de hgcash (`_bankDayFromApi`) o de los avisos, y saldos 00:00
  (`BankBalanceSnapshot`). `resultado = neto − comisión − gastos` (#770).
- **#948 INGRESOS / GASTOS:** `ingresosTotal = depósitos + pagosExternos + fondeos`; `egresosTotal = retiros + comisión + feeDepositsArs (cargas × perDepositFee, $50) +
  gastos`; `resultado = ingresos − egresos` (plata); `resultadoCaja` = ídem sólo con `gastosBanco`; con saldos 00 hs: `bankBalanceExpectedEnd = inicio + resultadoCaja`,
  `diferencia = real − esperado`. `neto` (fichas) y USDT quedan fuera del resultado (resultadoUsd = null).
- **Arqueo por movimientos (#913):** `diferencia = (bancoEntró − bancoSalió) − (depósitos − retiros) − ingresosExternos`, donde `ingresosExternos = pagosExternos
  (retiros pagados por BANCO EXTERNO, #904 `PendingPayout.paidVia:'other_bank'`) + fondeos (Expense kind 'fondeo')`. Son plata de la cuenta que el
  sistema no tiene como depósito: las fichas del retiro salieron en 1girox pero la plata no salió de este banco. Variante por saldos: igual,
  restando lo mismo. No tocan el RESULTADO. `dayTotals.payoutsPaid` excluye los `other_bank`.
- **Conciliación (`detalle`):** sistema (auto / a mano / prueba / pagos banco / a mano / externos / gastos / fondeos) vs banco (entradas acreditadas,
  sin acreditar, devueltas, dup) y `causas[]` con impacto firmado; `sinExplicar` = lo que queda para revisar. Lado 1girox (#888) en
  `detalle.girox` vs `DailyClose.giroxPanel` que carga el owner.
- **Regla para flujos nuevos:** todo lo que mueva plata por fuera de la API del banco deja rastro (`paidVia`, `adminUsername`, Expense) para que la
  conciliación lo nombre; un pago desde otra cuenta se marca `other_bank` (botón "Pagado por banco externo") y entra solo como ingreso.

## INICIO del panel (#876 → #913) — `GET /api/admin/inicio/stats?day=`
- Clave propia `Config['inicioPinHash']` (header `x-inicio-pin`). Día por defecto hoy; botones Hoy / Ayer / fecha. Grupos: gente en la app
  (AppSession), registros del día, cargas (1ª / retención +72 h / nuevos), **veces que cargaron** (1 / 2 / más de 2 por cliente en el día),
  **volvieron del día anterior** (cargaron ayer y hoy, con nombres; entraron ayer y hoy), retiros y neto, **aceptación de la app sobre los que
  cargaron alguna vez** (instalaron / notificaciones; `totalUsers` sólo de referencia). Todo por agregaciones; no bajar movimientos sueltos.

## Historias automáticas (#827 → #909)

`src/services/storyAutopilot.js` arma el PLAN del día (`planDay(dayKey, matches, ctx)`: determinístico para un mismo día) y `_storyAutoTick`
(server.js, cada 5 min en cada instancia) publica lo que ya pasó de hora con `Story.autoKey = sa-<día>-<slot>` ÚNICO (multi-instancia).
Slots `0..4` = **00:05 · 00:06 · 00:07 · 00:08 · 00:09 (#931: las 5 juntas al cambiar el día; `_storyAutoRetirePrevious` apaga las de días
anteriores en la misma pasada; el slot 0 es SIEMPRE Soporte/atención, los otros 4 rotan)**; lunes el slot favorito, miércoles el bono semanal; `m0..m2` = partidos a las
00:05 (**#909: sólo con `Config['storyAutoMatches']` encendida**, default apagada; panel → Cronograma → Historias automáticas).
**Rotación (#909):** cursor `(dayN*5) % temas` ⇒ los 5 temas de hoy nunca son los de ayer; `cycle = floor(dayN*5/temas)` elige la redacción
(`THEMES[k]` o `ALTS[k][cycle%3 − 1]`). Un tema nuevo va a `THEMES` **y** con 2 alternativas a `ALTS` (texto de servicio: nunca ruleta,
plata ni sueldos). Foto: `storyImage` (SVG, `GET /api/stories/:id/auto.svg?v=STORY_IMG_VER`); si la foto falla la historia sale sin foto.
**Diagnóstico:** cada pasada escribe `Config['storyAutoDiag']` (última pasada, publicadas, salteadas con motivo, error) que el panel muestra
("🛠 Motor…"). Cada historia se publica en su propio try/catch: un error no frena a las demás. Kill switch: `STORIES_AUTOPILOT_DISABLED=1`.
**Republicar (#911):** `_storyWipeForRepublish` + `_storyAutoTick({ force: true })` (one-shot `mig911StoriesRepublish` al deployar y
`POST /api/admin/stories-autopilot/republish-today`): apaga las vigentes (no las personales), borra `sa-<hoy|ayer>-*` y publica las de hoy ya.


## Centro de avisos (#971, 2026-10-24)

**Idea:** un solo lugar para todo lo automático que le llega al cliente, con un solo tope. Panel → Cronograma → 🧭 Centro de avisos; config en
`Config['notifCenter']` = { monthlyCap, journey, refundReminder, winnersStory, legacyRules }.

**Fuentes (todas pasan por la misma cola de lotes o respetan sus topes):**
| Fuente | Cuándo | Cómo sale | Tope |
|---|---|---|---|
| Recorrido por cliente (`retentionJourney.js` + `_journeyTick`) | 12–16 h ART, una vez por día | un NotifBatch por paso ("Recorrido · …"), chat + push `kind:'personal'` | 1/día; mensual sólo en pasos `capped` |
| Autopiloto (campaña masiva) | 20:00, 3 lotes | NotifBatch desde ScheduledCampaign, push `kind:'promo'` | 1/día + mensual |
| Lotes manuales del panel | cuando el agente quiere | NotifBatch | mensual si lo marca |
| Aviso del reembolso diario (#970) | 11 h | `sendNotificationToUsernames` (personal) | 1 por día, propio |
| Ofertas de bienvenida (días 5/15/30) | 18 h | historia personal + push personal | saltea a quien ya recibió un lote hoy |
| Historia con bono | mié (y sáb en el refuerzo) 12:30 | historia + push a todos (promo) | ese día el autopiloto no programa |
| Historia "pagos de la semana" | lunes 12 h | historia sin push | — |
| Reglas viejas (NotificationRule) | — | apagadas salvo `legacyRules` | — |

**Recorrido:** segmento por días desde la última carga real (`SCHED_ADAPTER.realDepositMatch`) o desde el registro: nuevo (0 cargas) · activo 0–6 · enfriando 7–13 · inactivo 14–29 · perdido 30–89 · lejano 90–180 · olvidado (+180, nada). `pickStep` devuelve a lo sumo un paso
(prioridad recuperación > nuevo > sin app; tolerancia de 2 días), con clave "<paso>@<episodio>" guardada en `User.journey.sent` (episodio = día de
la última carga: una carga nueva reinicia el recorrido). Fichas según `valueTier(avgDeposit 90 d)` chico/medio/grande = $2.000/$5.000/$10.000 ×
mult, rollover global. Preview sin enviar: `GET /api/admin/notif-center` (`_journeyScan`, cache 10 min); `POST …/run` fuerza la pasada de hoy.

**Preferencia del cliente:** `User.notifPrefs.level` all/mine/none + `fatigue`. Se aplica en `sendPushIfOffline` (lotes, por `data.kind`) y en
`notificationService.prefsFilter` (masivo = promo, usernames = personal; `kind:'system'` siempre sale). Fatiga: +1 por push promo enviada, 0 al
abrir la app (`/api/activity/ping`); ≥10 ⇒ sin promos.

**Trampas:** un aviso automático nuevo va por `_createNotifBatchFromBody` (hereda `dailyCap`/`monthlyCap`) o lleva `data.kind`; no agregar otro
cron de pushes por fuera. `_notifDayCounts`/`_notifMonthCounts` cuentan NotifBatch (no las pushes directas). Al cambiar el tope mensual el PUT
borra las campañas futuras del autopiloto (`_autopilotClearFuture`) y el tick las rearma.


## Revisión semanal automática (#973, 2026-10-24)

**Qué hace:** cada lunes (10–14 h ART, una vez, `_cronClaim('weeklyreview')`) `_weeklyMetrics(now)` arma las métricas de la semana y
`weeklyReview.decide(metrics, tuningActual)` devuelve impulsar / mantener / frenar con razones y recomendaciones. Si cambia el nivel, se guarda
`Config['journeyTuning']` (= `tuningFor(level)`: pctMult, chipsMult, apPctPlus) y se borran las campañas futuras del autopiloto para que se rearmen.
Informe + historial en `Config['weeklyReview']`. Rutas (clave de INICIO): `GET /api/admin/inicio/weekly-review`, `POST …/run` (fuerza).

**Métricas:** cargadores/cargas/monto de la semana y cargadores de la anterior; `repeatRate` = de los que cargaron la semana anterior, cuántos
también ésta (y `prevRepeatRate` para la semana previa); `giftRatio` = regalos/depósitos de los `DailyClose` de la semana; efectividad de los
NotifBatch enviados hace 7–14 d (recorrido: carga real en 7 d, por paso; masivo: en 48 h); `RefundClaim` por tipo; registrados y primeras cargas;
app instalada entre los que cargaron en 30 d; opt-out y fatiga; cohortes (`_inicioCohorts`); segmentos del último `journeyLast`.

**Dónde se aplica el nivel:** `retentionJourney.pickStep(state, now, tuning)` (bono % ×pctMult redondeado a 5, tope 200; fichas ×chipsMult
redondeadas a 500) y `_autopilotMonthItemsRaw` (`tb`: pct + apPctPlus, entre 10 y 100). El cache `_tuningCache` se refresca en
`getJourneyTuning()` (lo llaman `_journeyScan` y `getAutopilotConfig`).

**Trampas:** la decisión necesita cierres (`giftRatio` null ⇒ se trata como "hay margen") y ≥ 30 contactados para juzgar una conversión; no
cambiar los umbrales sin correr `scripts/test-weekly-review.js`. El informe en texto (`reportText`) es lo que el owner copia para analizar afuera.


## Bienvenida acotada (#974, 2026-10-24)

- **Bono de 1ª carga:** `Config['firstDepositBonusPct']` (100) con tope `Config['firstDepositCapArs']` ($15.000; 0 = libre) y 0 % sobre el resto. Se
  aplica en `resolveAutoBonus` (fuente `first_deposit`) ⇒ manual y hgcash por igual. Panel → Estrategia clientes → 1️⃣ Primera carga.
- **Extra por instalar:** `Config['installGift']` = { enabled, fixedArs ($5.000), pct, capArs, days }. `installGiftAmount` = min(fixedArs, carga) si
  fixedArs > 0; si no, pct con tope. En modo fijo `User.installGift.pct = null` (la app muestra sólo el monto). Textos con {monto}; el cartel de 1ª carga
  (`/api/first-deposit-promo`) devuelve `extraMonto`, `capArs` y renderiza `/sys_first_deposit_popup` con {tope} y {extraMonto}.
- **Anti-multicuenta de bienvenida:** `_welcomeAbuseOf(user)` busca otra cuenta con el mismo teléfono (últimos 10 dígitos), mismo `deviceIds` o mismo
  token FCM. Si hay, `resolveAutoBonus` bloquea todos los bonos de bienvenida en la primera carga (nota interna al agente) y `maybeOfferInstallGift` no
  ofrece el extra. No bloquea la cuenta ni toca ruleta/lotes/reembolsos. Sólo se evalúa cuando es la primera carga real (`_isFirstRealDeposit`).


## Registro abierto sin regalos (#975, 2026-10-24)

`User.noWelcomeGifts` se fija al crear la cuenta: landing / entrada rápida ⇒ `(!campaña || campaña === 'INGRESO') && !referido`; alta clásica ⇒
`!attributedCampaign && !isValidReferral`; en ambos casos salvo `Config['organicWelcomeGifts'] === true`. Dónde se respeta: `_welcomeAbuseOf` (motivo
⇒ `blockWelcome` en `resolveAutoBonus` y nada de extra en `maybeOfferInstallGift`), `_newbieOffersTick` (query), `retentionJourney` (pasos
`needsWelcome` con `state.noWelcome`), `/api/first-deposit-promo` (`noGifts:true`, texto `/sys_first_deposit_nogift`). Reembolsos, ruleta, lotes,
misiones, sorteos, VIP y referidos no miran el flag. Un regalo de bienvenida nuevo tiene que chequearlo.


## Rollover ×1 en la carga y confianza a las 5 cargas (#976, 2026-10-24)

- `Config['depositRolloverX']` = 1 (bono `bonusRolloverX` = 5). Textos: `.rx-dep`/`.rx-bon` los pinta home.js desde `/api/platforms`; los comandos
  usan {carga}/{rollover}. Retiro mínimo `Config['withdrawMinArs']` = 5.000; la app lo lee de `platformsData.withdrawMinArs` (fallback 5.000).
- Registro abierto (`User.noWelcomeGifts`): `retentionJourney.pickStep` calcula `trusted = !noWelcome || deposits ≥ TRUST_DEPOSITS`; sin confianza los
  regalos `fixed` se convierten en percent `UNTRUSTED_PCT` y no existe oferta de 2ª carga. Con confianza el cliente queda como cualquier otro (sin paso especial, #977).


## Sorteos v2: tickets y sorteo verificable (#981, 2026-10-24)

**Reglas** (`src/services/sorteos.js`): `computePoints(s, { days: { 'YYYY-MM-DD': { wag, dep } }, depositTotal, bonusGranted, deposits, missionWeeks, weeksElapsed })`
devuelve puntos (base con techo diario `dayCapArs` × realShare, `dayPts`, `weekPts`, `missionPts`), `depositDays`, `activeWeeks`, `streakWeeks` y
`tickets { play, days, milestones, total, got }`. `drawNumber(seed, drawKey, total, skip)` = 1 + (sha256(seed|drawKey) mod total) + skip. `terms()` arma las Bases.

**Motor** (`_sorteoTickOne`): por período, agrega cargas reales (total y por día ART), lee el apostado acumulado de 1girox (`_sorteoStats`), guarda
`cum[hoy]` y deriva `wag` por día como diferencia entre acumulados consecutivos (los días sin pasada se suman al siguiente). Emite tickets por la
diferencia entre lo que corresponde y lo ya emitido por origen (`ticketsPlay/Days/Milestones`), reservando bloques en `SorteoCounter` (`$inc`) e
insertando `SorteoTicket` (único por key+periodKey+n). Después corre `_sorteoDrawsAuto`: **#1037:** commit (huella) del 1° premio
`SORTEO_FREEZE_H` = 6 h después del cierre (el último día ya quedó puntuado) — desde ahí el período está CONGELADO (`_sorteoTickOne` no puntúa ni
emite más tickets si el main tiene `seedHash`) — y revelado automático `SORTEO_REVEAL_H` = 48 h después de `publishAt` (día 3, 12 h);
quincenales (`midDraws.dates`) commit al empezar el día, revelado a las 20 h. `Config['sorteoDraws']` guarda cada sorteo bajo
`key:periodKey:main` o `key:periodKey:mid:YYYY-MM-DD` ({ seed, seedHash, total, winner, skipped, revealedAt… }) y se escribe **por campo**
(`_sorteoDrawSave` / commit atómico con `value.<dk>.seedHash $exists:false`, nunca el objeto entero, #1012); el revelado va con lock
`_cronClaim('srtreveal-<dk>')` (un solo aviso al ganador). `_sorteoWinners` (2°/3°) y el SORTEO EXTRA excluyen bloqueados / `duplicateOf` /
`fraudFlags` / staff; el extra deja nota interna + push a cada ganador. La app ve la semilla sólo revelada.

**Trampas:** tickets nunca bajan (si cambia realShare, se conserva lo emitido); el commit congela `total` — tickets emitidos después no entran a ESE
sorteo; cambiar `tickets.per`/`dayCap` a mitad de período sólo afecta lo que se emite de ahí en adelante. El ganador del 1° premio se excluye del
ranking (`_sorteoWinners(key, pk, excludeUserId)`). Requisito teléfono = 10 dígitos cargados (no exige verificación: eso va al cobrar).

## Antifraude automático y registro cerrado (#993, 2026-10-30)
- **Motor:** `_fraudAutoApply(alerts, source)` (server.js) usa el MISMO puntaje del radar (`fraudRadar.scan`, #873). Config `Config['fraudAuto']`
  `{ enabled, blockScore: 90, reviewScore: 60 }` (panel → Alertas de estafa → 🤖, sólo admin; `GET/POST /api/admin/fraud/auto-config`).
  - `score ≥ blockScore` **y** al menos una regla de CONDUCTA (`FRAUD_BEHAVIOR_RULES`: retiro a CBU de otros, varios titulares, retira a nombre de
    otro, abuso de bonos, retira sin jugar, retiro grande en cuenta nueva, ciclo rápido, granja de referidos) ⇒ `_blockUserAccount` (atómico:
    `isBlocked`, `blockedBy:'antifraude'`, `tokenVersion+1`, retiros `pending_review|failed` ⇒ `reviewRequired`, `_kickUserSessions`).
    Sólo identidad compartida (celular / teléfono / CBU de carga = cuenta secundaria #992) NUNCA bloquea sola: queda en observación.
  - `score ≥ reviewScore` ⇒ `fraudReview.status='watch'` (`by:'antifraude'`): sus retiros no salen solos.
  - `User.fraudAutoSkip` = una persona lo desbloqueó o lo revisó (legítimo / borrar) ⇒ el motor no lo vuelve a tocar (el radar lo sigue mostrando).
- **Cuándo corre:** `_fraudAutoTick` cada 30 min (lease `Config['fraudAutoLastRun']` 25 min para no repetir entre instancias; resultado en
  `Config['fraudAutoLastResult']`) y `_fraudCheckUser` en `POST /api/withdrawal/request` antes de decidir el pago automático (scan con
  `opts.userIds`, corte a los 6 s: si el radar no contesta sigue el flujo normal). `_payPendingPayout` con el actor `auto-retiros` se niega a pagar
  a una cuenta bloqueada o en observación (una persona sí puede).
- **Cerrar sesión:** `_kickUserSessions` emite `account_blocked` (texto `/sys_account_blocked`) a `user_<id>` y corta esos sockets (Redis adapter ⇒
  todas las instancias). La PWA (`VIP.auth.forceBlockedLogout`, socket.js) sale al login con el motivo; además auth.js envuelve `fetch` y cualquier
  `403 USER_BLOCKED` hace lo mismo. El bloqueo manual (`/api/admin/users/:id/block`) usa el mismo `_blockUserAccount`.
  ⚠️ La sesión ya abierta DENTRO del casino de 1girox no la cortamos nosotros (no hay endpoint); no puede retirar ni cargar por la app.
- **Registro cerrado (#993 → #994: sólo la página principal):** `registrationMode = 'closed'` (Configuración → Registro de clientes → ⛔).
  `_inviteOnlyBlocks` lo rechaza en `/api/auth/register` y `quick-entry` y `_landingSignupHandler` también (`REGISTRATION_CLOSED`), SALVO que venga
  la campaña ACTIVA de un publicista (`_closedAllowsCampaign`: código ≠ INGRESO): la landing `/l/:code` y la app abierta por un link de publicidad
  (`loginhero.js` `viaAd`) siguen registrando. Los links de referido NO pasan (a diferencia de 'invite'). Texto `/sys_register_closed`.
  Siguen: login, alta desde el panel (`/api/users`, `/api/admin/users`, publisher-admin) y la creación local de un jugador que YA existe en 1girox.
- Test: `node scripts/test-fraud-auto.js` (10 casos).

### Ruleta: giro gratis + dorado, avisos de reembolso con monto #1010 (2026-11-01)
- `getDailyRouletteConfig().free` (`_normalizeRouletteFree`: sólo % o nada, tope 50 %, `minDeposits` ≥ 1). `/api/roulette/status` devuelve
  `mode` ('gold' si cumple los gates de siempre con la carga del día; si no, 'free' si `_rouletteFreeEligible`; si no, null), `freePrizes`,
  `goldPrizes`, `pendingExpiresAt`. `/api/roulette/spin` elige la tabla según el modo; el % del gratis vence a las 00 h ART
  (`_rouletteEndOfDayART`, `User.dailyRoulettePendingExpiresAt`, `claimDailyRoulettePercent` filtra vencidos) y no pisa un % mayor vigente.
  `DailyRouletteSpin.mode`. ⚠️ El guard de push de la ruleta (`notificationService.isRouletteText`) sigue: sólo pasa `data.allowRoulette='1'`
  (el aviso `_rouletteNudgeTick`). Un aviso nuevo de ruleta tiene que ir con ese flag y respetar `_notifDayCounts`.
- Avisos de reembolso (`_refundRemindPlan` / `_refundRemindRun` / `_refundReminderTick`): monto por cliente con el MISMO cálculo que el reclamo
  (si cambia el cálculo del reclamo, cambiarlo acá también), push por cliente (`sendPushIfOffline`, `kind:'system'` desde 2026-11-01: sale aunque haya elegido "ninguno"; ver al final), slots
  `daily` · `daily_last` (20 h) · `weekly` (lun/mar = `canClaimWeeklyRefund`) · `monthly` (7 y 15; el reclamo abre el 7). Resultado en
  `Config['refundRemindLast'].kinds` (`withRefund`, `amountTotal`, `sent`). Test `scripts/test-roulette-free.js`.

### Tablero del negocio #1009 (2026-11-01)
- `GET /api/admin/inicio/negocio?period=week|month|30d` (bajo el gate de clave de INICIO) → `_bizBoard` (server.js): `_bizMoney` (cargas reales,
  retiros `paid` sin `other_bank`, regalos `CASHBACK_GIFT_TX_TYPES`, registrados) del período y del anterior; retención por bloques de 7 días;
  embudo de registrados hace 7-60 días; rinde de regalos (hace 7-37 días, `$lookup` de cargas ±7 días del primer regalo por cliente/tipo);
  campañas de 90 días con `_diaSpendByDay`; cohortes `_inicioCohorts`. Lectura y alertas en `src/services/businessBoard.js` (puro, test
  `scripts/test-business-board.js`). Cache 10 min por período (`fresh=1` recalcula). Un regalo nuevo entra solo si está en `CASHBACK_GIFT_TX_TYPES`
  (agregarle la etiqueta en `GIFT_LABELS`). Panel: sección `negocio` (admin.js `loadNegocio` / `_bizRender`).

### Un retiro por cliente #1008 (2026-11-01)
- `_payoutSupersedable` / `_closeOtherPayouts` (server.js, junto a `_payPendingPayout`): pagar un retiro anula los otros pendientes del cliente
  que no tocaron plata ni fichas. La lista de Pagos a confirmar agrupa por cliente (`olderPending`). Un flujo NUEVO que marque un retiro como
  pagado tiene que llamar `_closeOtherPayouts`. Saldo insuficiente al confirmar ⇒ chat + push al cliente + nota al agente.

### Juego espejo global #1004 (2026-11-01)
- **#1006:** APAGADO por defecto (`Config['mirrorScanCfg'].enabled` true para encenderlo; "Analizar ahora" corre igual); encendido corre una
  vez por noche. `analyze` con topes (150 ganadores / 600 perdedores por franja).
- `src/services/mirrorScan.js` (`analyze`, `bucketsFor`, `normalize`; puro, test `scripts/test-mirror-scan.js`) + `_mirrorTick` en server.js
  (cada 10 min, sólo de noche `nightFrom..nightTo` ART salvo "Analizar ahora"; `_cronClaim('mirror')`; pasada < 8 min y sigue en la
  próxima). Franjas CERRADAS de `bucketHours` en `MirrorBucket` (key única `YYYY-MM-DDTHH+h`, se borran a días+2). Jugadores = los que
  cargaron / recibieron regalo / pidieron retiro en el período. Resultado `Config['mirrorScan']` (grupos con hits por franja).
- Efecto: `PendingPayout.reviewReason = 'antifraude: posible JUEGO ESPEJO…'` en los pendientes del grupo, y `_mirrorHitFor` en
  `_withdrawalRequestHandler` manda a revisión los retiros nuevos. Nunca bloquea (decide una persona con el historial de 1girox).
- Cupo: `rpm` (15) pedidos/min del batch; con N usuarios activos son ceil(N/100) pedidos por franja (+1 por key de publicista).
- Rutas: `GET /api/admin/fraud/mirror` (staff), `POST …/mirror/run` y `…/mirror/config` (sólo admin).

### Historias #1156 (2026-11-20): partidos importantes, Top 10, pagos y "por qué elegirnos"
- Partidos: `planDay` filtra `score ≥ IMPORTANT_SCORE` (15), hasta 4 (`m0..m3`; la ruta de borrar acepta `m[0-3]`).
- Activos: `kind:'slot'` = uno por día del Top 10 de `popularSlots()` con su puesto. Lugar fijo `whyItem` (`WHY_KEYS = ['porque','pagos']`):
  todos los días para los nuevos, 2 de cada 3 para los activos. El resto rota con paso coprimo.
- App: botón `app:<sección>` de una historia tocada con el casino abierto ⇒ se abre ADENTRO de Girox (`stories.js` → `VIP.home.spInfo` y
  compañía); un destino `app:` NUEVO se suma a `APP_LINKS` **y** al mapa `IN` de ese bloque (y a `spInfo` si es una ventana).

### Barra del casino y burbuja Cargas #1157 (2026-11-20)
- `renderCasinoTabs` (home.js): fila de botones + `#casinoSrtBar` (sorteo) + `#casinoSoonBar` (línea deslizante, texto fijo). `#ctCode` = canjear
  código (`casinoCode`). En modo sólo-Girox el orden lo pone pin.css con `order` (`#ctCode` lleva `order: 2 !important`, al lado de Historias).
- Burbuja `#casinoSupportBubble` (ui.js): arrastrable, posición en `localStorage vip_cq_pos`; `.cq-mov` = etiqueta MOVIBLE; `cqAttention()` la prende
  al volver a la app.
- Perfil: la contraseña que se muestra es la guardada en el dispositivo; el servidor nunca la devuelve.

### Historias por segmento, código sorpresa y regalos al azar #1003 (2026-11-01)
- `Story.audience` 'all'|'new'|'active' (+ `audienceUserId` personal). `/api/stories/active` filtra por `_storySegmentOf` (carga real ⇒ active);
  `/api/stories/public` = 'new'. Una consulta NUEVA de historias para clientes tiene que filtrar audience y audienceUserId.
- `storyAutopilot.planDay` → slots 0..4 'new' (`NEW_KEYS`) + `planActive` 'a0'..'a4' (ganadores/slot del día desde `Config['storyActiveCtx']`).
- Código sorpresa: `CodeDrop` (dropKey único), `CodeDropClaim` (dropId+userId único); autoKeys `cdt-` (teaser), `cd-` (código), `cdd-` (cierre).
  `Story.codeDropId` ⇒ la PWA recibe `codeDrop {code, left, winners, mine, status}` y muestra "Reclamar ahora". Link `/?codigo=XXXX` canjea.
- Regalos al azar: Story `rg-<día>-<userId>` personal con `bonusPct` (usa el `claim-bonus` de siempre ⇒ `User.storyBonus`).
- giroxService.getPlayerStats: rango cerrado (to < hoy ART) cacheado 30 min; `_statsInflight` une pedidos iguales; `fresh`/`includeRaw` siempre van a la red.

### Retiro nuevo reemplaza al anterior #1002 (2026-11-01)
- Un pedido de retiro nuevo anula los `PendingPayout` anteriores del cliente que siguen en `pending_review` sin fichas descontadas ni envío al
  banco vivo (`paidVia:'replaced'`, `replacedBy` = id nuevo). Nunca toca `paying`, `debitConfirmed:true` ni `hgStatus` UNKNOWN/PENDING.
  Un flujo nuevo que cree retiros tiene que respetar esa regla (un solo retiro vigente por cliente).

### Cierre general con cuentas secundarias #1001 (2026-11-01)
- `Config['bankAccounts'].list` = cuentas SECUNDARIAS ({ id, name, cbu, kind 'manual'|'api', active }); la principal es implícita (`'main'`, hgcash).
  Quitar una la deja `active:false` (los cierres viejos la nombran). `_normBankAccount` / `_bankAccountForCbu` resuelven la cuenta.
- Carga a mano: `Transaction.metadata.bankAccount` ('main' | id). Retiro a mano: `PendingPayout.paidVia` 'same_bank_manual' | 'secondary'
  (+ `paidAccount`) | 'other_bank'. El webhook de hgcash trata los tres como "ya pagado por fuera" (alerta de pago doble).
- `_closeReconcile`: separa cargas a mano por cuenta (`depositosManualPrincipal` / `depositosSecundaria` / `depositosSinCuenta`) y pagos
  (`pagosMismoBanco` / `pagosSecundaria` / `pagosManual` = sin marcar), `pagosTrabadosN`, y arma `cuentas[]` (secundarias con saldos de
  `DailyClose.accountBalances`, inicio = el fin del día anterior si no se cargó). `_closeApply` saca lo de secundarias de la caja de la principal.
- `_closeCheck(doc)` → `DailyClose.check { estado 'ok'|'revisar', enCurso, pendientes, items[] }` en `_closeEnsure`, al guardar y en `/detalle`.
  Un control nuevo va ahí (con `info:true` si sólo informa). Un flujo NUEVO que cargue o pague a mano tiene que marcar la cuenta, si no el
  control lo deja en "revisar".

### Antifraude central #1000 (2026-11-01)
- `#fraudSection` (nav "🛡️ Antifraude", grupo Manejo) = pestañas `.fx-pane` (`fxTab(name)`, recuerda `localStorage fx_tab`): casos (`renderFraud`,
  filtro `pend`/`high` usa `review.priority`), retiros (`#fxPayList`, lo dibuja `loadPayReview` con el mismo `_prItemHtml` filtrando por
  `fraudEvidence` o `reviewReason` "antifraude…"), dups (`fxLoadDups` → `GET /api/admin/fraud/dup-accounts`), hist / ajustes (sólo admin;
  `fxLoadOtherCfg` LEE `/payouts/review`, `/install-bonus-config`, `/strategy/rollover`: esos candados se siguen guardando en su sección),
  guía estática. Una herramienta antifraude NUEVA va como pestaña acá, no como sección suelta.

### Cruce comprobante ↔ banco por COELSA / CBU / CUIT #999 (2026-11-01)
- La IA extrae `coelsa_id` y `cuit_origen` además del N° de operación. `_comprobanteMatchesMovement` (lo usan las DOS direcciones: comprobante
  que llega y movimiento que llega) prueba en orden: N° de operación vs coelsaCode/externalId → COELSA del comprobante (exacto, en externalId o
  `_coelsaNear`) → CBU/CVU de origen (22 dígitos) vs `fromCBU` → CUIT vs `fromCUIT` → nombre. Todo exige el mismo monto; los de origen exigen
  además `_destConsistentOk`. Más de un movimiento ⇒ ambiguo, no carga sola.

### Mediciones guardadas de la Revisión semanal #998 (2026-11-01)
- `_weeklyReviewTick` además de pisar `Config['weeklyReview']` (informe completo vigente) agrega `_weeklySnapshot(rep)` a `Config['weeklyReviewLog']`
  (array, la más nueva primero, máx. 100). `GET /api/admin/inicio/weekly-review` devuelve `log`; el panel lo dibuja con `_wrLogHtml` (compara
  cada fila con la siguiente; en giftRatio bajar es bueno). Un número nuevo de la revisión que se quiera comparar va a `_weeklySnapshot` y a `_wrLogHtml`.

### Push cortas #997 (2026-11-01)
- `src/utils/pushText.js → concise(title, body, data)` corre en `_sanitizeAndCapPayload` (todos los envíos FCM). Título ≤ 45 (bono adelante si
  el texto lo trae y el título no), cuerpo ≤ 100 (sin aclaraciones; prioriza la oración del bono). `tag` chat/support ⇒ sólo recorte.
  `PUSH_CONCISE=0` lo apaga. Un texto NUEVO de push ya debería nacer corto: título con el bono, cuerpo de una idea.

### Fraude con bonos y bloqueo manual #996 (2026-11-01)
- **Reglas** en `src/services/fraudRadar.js → bonusRules(ctx, cfg)` (pura, testeada en `scripts/test-bonus-fraud.js`): `bonus_flat_play`,
  `sports_flat`, `mirror_group`, `bonus_hunter`. Están en `FRAUD_BEHAVIOR_RULES` (server.js). Datos: `stats` batch de 1girox de la ventana
  corta (`windowHours`, 72) para quien pidió retiro + hasta 6 vinculados cada uno (máx. 200 usernames, lotes de 100).
  "Al ras" = `z = |pagado − centro·apostado| / (apuesta prom. × √jugadas)` (centro 0,985 casino / 0,955 deportes).
- **Qué verificar:** cada razón lleva `check` (`fraudRadar.CHECKS` o el texto con usuarios + ventana ART de la regla de bonos); `alert.window`.
  `_fraudEvidenceOf(a)` lo guarda en `PendingPayout.fraudEvidence` y el panel lo muestra (`_prEvidenceHtml`).
- **Bloqueo MANUAL por defecto** (`Config['fraudAuto'].autoBlock`, default false): `_fraudAutoApply` con puntaje ≥ blockScore + conducta
  ⇒ observación `fraudReview.priority:'high'`; con `autoBlock:true` vuelve al bloqueo automático de #993. `_fraudCheckUser` puede devolver
  `level:'bonus'` (regla de bonos sola ⇒ ese retiro a revisión).
- **Historial `BlockEvent`** (`src/models/BlockEvent.js`) vía `_blockLog` (nunca tira). Toda acción de bloqueo/desbloqueo/rechazo/observación
  lo escribe; `GET /api/admin/block-history` sólo admin. Una acción NUEVA que bloquee o rechace tiene que pasar por `_blockUserAccount` /
  `_payoutCancelHandler` o llamar `_blockLog`. Motivo obligatorio (≥ 5) en unblock, cancel, reject-block y legit.
- `Config['fraudBonusRules']` (GET/POST `/api/admin/fraud/bonus-rules`, POST sólo admin, `normalizeBonusCfg` acota). `holdAfterBonus` frena
  el retiro ≥ minArs a ≤ hours de un regalo (`fraudRadar.GIFT_TX`).

### Revisión de seguridad #995 (2026-11-01)
- **Varios dueños (#1130):** `PANEL_OWNER` acepta varios usuarios separados por coma / espacio / punto y coma (`_panelOwnerTokens()`, hasta 10). `_isPanelOwner(req)` e
  `_isOwnerName(username)` aceptan a cualquiera de ellos; `_panelOwner()` devuelve el PRIMERO (principal). El guardián #1119 repasa a todos (admin, activo, desbloqueado) y
  `PANEL_OWNER_PASS` restaura/crea sólo al primero. `GET /api/admin/owner/staff` devuelve `owner` (texto) y `owners` (lista). El lockdown #1117 sigue con UN `STAFF_LOCKDOWN_KEEP`.
- **Sólo el DUEÑO (#1124, `OWNER_ONLY_MUTATIONS`):** dentro de `adminMiddleware`, para role admin que no es `PANEL_OWNER`: POST/DELETE de credenciales de 1girox y hgcash,
  fanout, CBU, `cierres/accounts`, webhooks salientes, píxeles, soporte VIP, vínculo del grupo de Telegram, `/api/admin/telegram`, claude-dev ⇒ 403. `_isPanelOwner` falla cerrado.
  Cambiar clave / cerrar sesión de una cuenta de STAFF también es sólo del dueño. `_cronClaim` falla cerrado (base caída ⇒ el cron no corre) y el primer lock es `Config.create` atómico.
- **Lista de mutaciones de sólo-admin (`STAFF_DENY_MUTATIONS`):** `adminMiddleware` compara la ruta SIN las barras del final (Express no es
  estricto: `/api/users/<id>/` llega al mismo handler y una regla con `$` no la veía). Una regla nueva puede terminar en `$` tranquila.
  `soporte-vip` y `community` (contactos y links que ven todos los clientes) son sólo del admin general.
- **`/api/movements/withdraw` (vieja) apagada:** 410 salvo `LEGACY_MOVEMENTS_WITHDRAW=1`. El retiro es `/api/withdrawal/request`.
- **Antifraude del retiro FAIL-CLOSED:** si `_fraudCheckUser` no termina en 6 s o tira error, devuelve `level:'unchecked'` y el retiro queda
  `reviewRequired` (sin marcar la cuenta). Con la base lenta habrá más retiros en Confirmación de pagos: es a propósito.
- **Bono de historia una vez por historia:** `User.storyBonusUsed` (últimas 30) se llena al USARLO en una carga (`claimStoryBonusPercent`;
  `revert` lo saca) y el claim lo rechaza con 409 `ALREADY_USED` (antes, con pct en 0 tras usarlo, se podía reclamar de nuevo y cobrar en cada carga).
- **Carga manual repetida:** `POST /api/admin/deposit` frena mismo cliente + mismo monto en 90 s (`_agentDepositDupGuard`, Redis NX o memoria)
  ⇒ 409 `DUP_DEPOSIT`; el panel pregunta y reenvía con `allowRepeat:true`. "Confirmar" de la cola de comprobantes no pasa por ahí.
- **Banco sin confirmar:** con `hgStatus:'UNKNOWN'`, `/cancel` y `/pay-other-bank` responden 409 `BANK_UNKNOWN` salvo `bankChecked:true` (el panel
  pregunta si se revisó el extracto; `_payoutPost` en admin.js). Primero conviene "Sincronizar".
- **Fueguito:** la reference usa `pendingCashRewardDate` (día en que se ganó), no el día del reclamo.
- **Reembolso acumulativo:** si `creditGift` falla de forma incierta (`_giftUncertain`: red/timeout/429/5xx) el `CashbackClaim` NO se borra:
  queda `pending` + `uncertain:true` (cuenta como cobrado) y el próximo "Reclamar" reintenta ESE con su misma reference.
- **Dependencias:** lockfile con body-parser 1.20.9, qs 6.14.3, follow-redirects 1.16.2 (`npm audit fix` sin saltos de versión). Queda
  firebase-admin (moderada, pide versión mayor: probar antes).
- **Pendiente de confirmar con 1girox:** si una `reference` usada en `/bonus` también frena un `/deposit` con la misma reference. `creditGift` y
  `_creditFireReward` pueden cambiar de ruta entre un intento y su reintento (lectura fresca del bono activo); si 1girox no comparte la unicidad,
  un timeout que sí acreditó + reintento podría pagar dos veces.

**Tope único por regalo (#1010):** `Config['giftMaxArs']` = $15.000 (0 = sin tope). `_capGift(amount)` se aplica en cada fuente antes de grabar
la Transaction y acreditar: `resolveAutoBonus` (todo bono en % de la carga), `_calcRefundCapped` (envoltura de `refundTiers.calcRefund`: reclamo,
estado y aviso del reembolso usan el mismo número), acumulativo (`reclamable`), ruleta en plata, fueguito, rakeback, nivel VIP, misiones, reseña y
lote fijo. Excluidos: Bonificación manual, devolución de retiro, referidos, código de bienvenida.

## Todo automático: retiros, comprobantes sin lectura y trabas (#1010, 2026-11-01)
- **Retiros:** `_withdrawalRequestHandler` ⇒ `needsReview` sólo por antifraude (`_fraudCheckUser`, `holdAfterBonus`, `_mirrorHitFor`) o por
  `payoutReview.autoBelow=false` / hgcash sin configurar. Sin umbral de monto ni `_payoutTrust` (queda la función, ya no se usa al retirar).
  Freno ⇒ `_notifyWithdrawHold` (chat canal soporte + push, `/sys_withdraw_review`). `_withdrawHoldOf(userId)` = retiro vigente en revisión
  (o automático que tarda +3 min) ⇒ `GET /api/withdrawal/hold` (app, sin motivo) y `GET /api/admin/users/:id/payout-hold` (panel, con motivo).
  `_payoutHoldSupportNote` (socket `send_message` y `POST /api/messages/send` del cliente) deja nota interna cada 2 h.
- **Comprobantes:** `analyzeComprobanteFromMessage` con IA en error ⇒ `_receiptTrustedFallback` (si `_receiptTrust` OK y hay cuenta de origen
  conocida). Matching por `_trustedFallbackMatch` en las dos direcciones (comprobante → movimiento y, desde `hgcashMatchFromMovement`, movimiento →
  comprobante sin leer); sólo con UN candidato. `_receiptAiRecheckTick` (10 min, `_cronClaim`) re-analiza la imagen (Message, TTL 3 días) y compara.
- **Guard de duplicado hgcash:** sólo cuenta cargas recientes del mismo monto con `adminUsername ≠ 'auto-hgcash'`.
- **Negocio → ⏱️ Dónde nos trabamos:** `_bizStalls(from, to)` (PendingPayout, BankMovement, Comprobante del período).
- **Reintento del antifraude:** `_withdrawFraudGate(user, amount)` → `{ why, evidence, unchecked }`. `unchecked` en el pedido ⇒ `fraudRecheck {n, at}`,
  `autoPay:false`, `reviewRequired:false`; `_payoutFraudRecheckTick` (10 min, `_cronClaim`) lo re-chequea: limpio ⇒ `autoPay:true` + `_payPendingPayout`;
  motivo ⇒ revisión + aviso; 3 sin respuesta ⇒ revisión.
- **👀 Para revisar:** `GET /api/admin/shift-review?hours=&all=` (retiros pagados por `auto-retiros` con señales + `Comprobante.trustedFallback`) y
  `POST /api/admin/shift-review/:payout|receipt/:id {verdict, note}` (`shiftReview`; sospechoso ⇒ `User.fraudReview.status='watch'`).
- **Saldo bajo del banco:** `_bankLowBalanceTick` usa `_bankBalanceNow` (hgcash GET /accounts); estado en `Config['bankLowBalanceState']`.

### #1010 — Análisis semanal y cierre semanal
- `GET /api/admin/inicio/weekly-analysis` (admin; gate de clave de INICIO por el prefijo) → `_weeklyAnalysisBuild(null)`: `_bizBoard('week')` + oferta de
  2ª carga (`secondDepositOffer.offeredAt/status`), BlockEvent de la semana, `shiftReview` sospechosos, `duplicateOf.at`, retiros frenados ahora, saldo del
  banco y los cierres guardados ⇒ `businessBoard.weeklyAnalysis(board, extra)` (pura) → `{ verdict, head, sections, actions, text, numbers }`.
- `_weeklyCloseTick` (cada 30 min, desde el lunes 06 h ART, `_cronClaim('weeklyclose')`): análisis con `at` = lunes 00 h (semana lunes–domingo) ⇒
  `Config['weeklyCloses']` [{ weekKey, from, to, verdict, head, numbers, actions, text }], 52, el más nuevo primero. `numbers` es lo que se compara semana
  a semana (agregar campos nuevos ahí, nunca renombrar: los cierres viejos quedan con los nombres de antes).
- `GET /api/admin/inicio/weekly-closes/:weekKey` (texto completo) y `POST /api/admin/inicio/weekly-closes/run` (fuerza el cierre de la semana pasada).
- Avisos de reembolso (`_refundReminderTick`) y del giro gratis (`_rouletteNudgeTick`): `kind:'system'`, SIN filtro de `notifPrefs` (owner 2026-11-01:
  salen aunque el cliente haya elegido "ninguno"). Reembolso: el turno se marca antes de mandar y se desmarca si la pasada falla o explota; giro gratis:
  cada cliente queda con `rouletteNudge.lastAt` al avisarle (nunca dos el mismo día). Ambos sueltan el lock al terminar (`_cronRelease`), igual que
  `_weeklyCloseTick`. Negocio / análisis: `fresh=1` siempre recalcula; sin fresh, los pedidos simultáneos esperan la misma cuenta.


### #1020 — Respaldo sin IA: duplicados, `autoLoadOff` y aviso de "20 minutos" (2026-11-05)
- **Imagen repetida sin IA:** `_receiptTrustedFallback` busca el `imageHash` en Comprobante; si existe ⇒ `_fallbackDuplicate` (Comprobante
  `status:'duplicate'` + nota; `/sys_receipt_duplicate` salvo reenvío propio sin acreditar). Devuelve `true` (no cae al "reenviá" del error de IA).
- **`User.autoLoadOff {at, why}`:** lo graba `_receiptAiRecheckTick` cuando la re-lectura no coincide (junto con `fraudReview.watch`). `hgcashAutoCarga`
  lo chequea tras el modo sombra ⇒ BankMovement `needs_review` (+`matchedUserId`, lo consume la carga manual) + Comprobante `bankMatchStatus:'needs_review'`
  + `_depositReviewEscalate`. `_receiptTrust` también lo excluye. Lo limpia `POST /api/admin/fraud/review/:id` con `legit` o `clear`.
  Un camino NUEVO de carga automática tiene que pasar por `hgcashAutoCarga` (o chequear `autoLoadOff`).
- **`_notifyWithdrawDelayed(payoutId)`:** aviso único (reserva atómica `PendingPayout.clientDelayNotifiedAt: null → now`) con `/sys_withdraw_delayed`
  ("por la gran cantidad de pagos… dentro de 20 minutos"). Lo llaman `_payoutAutoFailNote` (falla del banco) y el pedido con `deferFraud`
  (antifraude sin respuesta). Ahora está en el sembrado de comandos de `initializeData` (antes sólo existía el fallback del código).
- **Re-verificación ágil (#1020, 2ª parte):** `_receiptAiRecheckTick` cada 2 min (`_cronClaim` 90 s) + `_kickReceiptRecheck()` desde
  `analyzeComprobanteFromMessage` cuando una lectura sale OK. Cierra cada `aiRetryPending` según el resultado (ver WORKLOG #1020); OK ⇒ `shiftReview`
  `{by:'revisión IA', verdict:'ok'}` y, sin acreditar, `hgcashMatchFromComprobante` con los datos leídos. Castigo (`fraudReview.watch` + `autoLoadOff`)
  sólo si estaba acreditado y no coincide, o el comprobante ya lo había usado otro cliente / ya se le había acreditado.
- **Cliente con `autoLoadOff` que manda comprobante:** escala al toque con `/sys_deposit_autoload_off` (`_depositReviewEscalate(c, why, {autoLoadOff:true})`).
- **Reintentos de retiros:** `_payoutAutoRetryTick` cada 1 min, 3 min entre intentos por retiro (`updatedAt`, timestamps del schema), 6 intentos;
  `_bankPayoutOk` ⇒ `_kickPayoutRetry()`. `_payoutFraudRecheckTick` cada 3 min, 6 intentos.
- **Cliente fiel (`_receiptTrust`, #1020):** `RECEIPT_TRUST = { minAccountDays: 7, minDeposits: 5, minDistinctDays: 3 }`; cargas reales (`_REAL_DEP`, sin
  PRUEBA) contadas con una agregación (`$addToSet` del día ART de `timestamp`). En vivo, sin estado guardado.
- **🔌 Comprobantes sin API a verificar (#1020):** `GET /api/admin/api-failures?hours=&all=` (estado IA/banco + `Comprobante.trustedFallback` con datos del BankMovement)
  y `POST /api/admin/api-failures/:id/bank-seen` (`shiftReview {bankSeen:true}`; sólo acreditados). Panel: sección `apiFailures` (`loadApiFailures`,
  badge `apiFailuresBadge`), en `AGENT_SECTIONS`. Pendiente = (acreditado o con problema) y sin `shiftReview`.

### #1023 — Interruptor de SMS (2026-11-06)
- `Config['smsEnabled']` (default true). `getSmsEnabled()` + envoltorio `generateAndSendOTP` (server.js, junto al require de otpService): apagado ⇒
  ningún envío a SNS, respuesta `smsOff` con `/sys_sms_off`.
- Efectos con SMS apagados: `getRegistrationMode` devuelve 'quick' si estaba 'sms' (el GET del panel muestra el valor guardado); `quickEntrySms` efectivo
  false (quick-entry y `/api/public/...` info); `getWithdrawOtpRequired` false; `POST /api/withdrawal/request` no exige `phoneVerified`;
  `/api/withdrawal/account` → `smsOff:true` (withdraw.js `_smsOff`); `login-otp-request` y `request-password-reset` → 503 `SMS_OFF` (auth.js lo muestra).
- No cambia: antifraude del retiro, cuenta secundaria, SMS masivo del panel. Siguen exigiendo celular verificado: extra por instalar y sorteos.

### #1024 — Bono de 1ª carga por publicista + tarjeta 🆕 NUEVO (2026-11-06)
- `Config['publisherWelcome']` `{ CODE: { pct, capArs (tope de CARGA), restPct, active } }`; `_pubWelcomeFor(user|code)` (caché 60 s por proceso).
  `getFirstDepositBonusPct/CapArs(who)`; en `resolveAutoBonus` la 1ª carga usa `{capArs, restPct}` del publicista y saltea `_capGift` si la regla fija tope.
- Landing: `/api/landing/info?c=CODE` → `welcome.{pct,capArs,restPct}`; `public/landing/index.html` lo pinta en `#bonusBig/#bonusSub`.
- Panel: `#cfgNewCard` antes de `.commands-layout` (no la toca `initCommandsAccordion`); `loadPublisherWelcome` se llama desde `loadInstallBonusPct`.

### #1025 — Píxel de Meta igual que CARGASGIROXactivo (2026-11-06)
- `hgcashAutoCarga` manda `Purchase` (`content_name 'deposit_hgcash'`, IP/UA del registro, `eventSourceUrl` = `user.landingUrl`) + `fbAdsWebhook`.
- `public/landing/index.html`: `loadMetaPixel` (fbq init de `pixelIdsForCampaign`, PageView), `fbc`/`fbp` en el POST `/api/landing/signup`,
  `CompleteRegistration` con `eventID = metaEventId` (dedupe con la CAPI `reg_<id>`).
- `metaCapiService`: `_capiDestinations` deduplica por `pixelId` (panel gana); `buildUserData` cae a `userInfo.clientIp/clientUserAgent`.

### #1028 — Celular obligatorio sin SMS + Historial de números (2026-11-07)
- `_phoneConfirmNoSms(userId, phone, source)` (server.js, junto a `_phoneLog`): valida, rechaza número verificado en otra cuenta (`PHONE_TAKEN`),
  guarda `phone/phoneKey/phoneNoSms`, loguea `PhoneLog{via:'nosms'}`, dispara `_dupAccountCheck`. La usan `POST /api/auth/phone/confirm-nosms`
  (app nueva) y `verify-phone/send-otp` con SMS apagados (app vieja; responde `PHONE_ALREADY_OWN` para que siga el retiro).
- `/api/withdrawal/account` → `{phoneVerified: verificado || (smsOff && phone), phoneOnFile, smsOff}`; `/api/withdrawal/request` con SMS apagados
  exige `user.phone`. withdraw.js: `_phoneOnFile`, `_paintPhoneStep()`, `_askNoSmsConfirm()` (cuadro "¿Es correcto este número?").
- `PhoneLog` (userId, username, phone, via sms|nosms|historico, source, at). Migración `mig1028PhoneLog` carga los números existentes.
  Panel: `#phoneLogSection`, `loadPhoneLog` con clave propia (`x-phonelog-pin`, 428 PIN_SETUP la primera vez, 423 PIN_REQUIRED, bloqueo 6 intentos).

### #1033 — Sondeo de seguridad y correcciones (2026-11-08)
- **Carga manual y cuenta secundaria:** `_agentDepositHandler` recibe `body._payer = {cbu, cuit, name}` (Cargas pendientes → Confirmar lo arma
  con `Comprobante.originCbu/originCuit/originHolder`) y lo pasa a `resolveAutoBonus(…, {payer})` → `_dupAccountCheck(user, 'deposit', payer)`.
  `_dupAccountCheck` suma como pagadores propios los `Comprobante` acreditados (`bankMatchStatus` auto/manual_charged o `reviewStatus:'confirmed'`)
  y busca otros clientes por `originCuit` / `originCbu` (últimos 14) / `originHolder` (`_personName`). Un flujo nuevo de carga a mano que conozca al
  pagador tiene que pasar `_payer`.
- **Comprobante tardío:** `POST /api/admin/deposit-reviews/:id/confirm` ⇒ 409 `BANK_ALREADY_CHARGED` si hay `BankMovement` acreditado con el
  mismo COELSA o mismo cliente + monto ±36 h (excluye movimientos ligados a otro comprobante del cliente y el propio `matchedMovementId`).
  `force:true` (cualquier staff, con log) lo salta: el panel lo pide con `drvConfirmFetch` ("¿es OTRA transferencia?").
- **Retiros:** `_withdrawFraudGate(user, amount, dest)`: `dest={cbu, alias}` del pedido; destino que ya cobró/está cobrando en otra cuenta ⇒
  revisión; cualquier sub-chequeo que falle ⇒ `unchecked` (fail-closed). `pay-other-bank` sólo acepta `paying` si descontó en ese request.
  `_payoutSupersedable` excluye `failed` con error "No se pudo descontar"; el rechazo de esos repite `withdrawFromUser` con `vip-payout-<id>`
  antes de decidir si devuelve. Monto del pedido: `Math.round` + `Number.isFinite`.
- **Panel:** gate `/api/admin/datos-ia` con `_pinLocked/_pinCheck` (6 intentos / 15 min); `verify-phone` sólo admin; `shift-review` con
  `withdrawerMiddleware`; `GET /api/users/:id` para staff excluye `accessLinkHash installLinks phoneKey`; `phone-log` e `inicio/stats` llevan
  `authMiddleware, adminMiddleware` propios. `POST /api/movements/deposit` → 410 (`LEGACY_MOVEMENTS_DEPOSIT=1` lo revive).
- **Referidos:** `referralCalculationService` excluye `duplicateOf≠null` e `isBlocked` y usa `netwin − bonusGranted` como base.
- **Guard de regalos:** `_dupGuardCache` guarda el "no" 5 s y el "sí" 60 s. **Código de bienvenida:** rechaza `noWelcomeGifts`/secundaria
  (`NO_WELCOME`) y el cash pasa por `_capGift`.
- **Historias:** `_storyAutoCtx` filtra `titular:'PRUEBA TEST'` y `role≠'user'` en ganadores y `weekTop`; `MASK` = 1 letra hasta 6 caracteres.
- **PWA:** `closeCasinoFrame` (wrapper en home.js) llama `VIP.autoload.guideClose()`; `_rgMoveIn` devuelve el modal si no está en el casino;
  `guideClose` limpia `vip_rcpt_guide_force`.

### #1036 — Aviso semanal del sorteo (2026-11-08)
- `SORTEO_NUDGE = { storyHour: 10, pushHours: [12, 19], windowH: 2, sinceDays: 30, key: 'mensual' }` + `_sorteoNudgeTick(force)` (server.js).
  Lunes ART (`_schedArtKey(_artMonday(now)) === today`); idempotencia por día/franja en `Config['sorteoNudgeLast']` (`story`, `push[h]`) y lock
  `_cronClaim('sorteonudge')`. Audiencia: `_sorteoNudgeAudience(key, días)` = `Transaction` real en N días − `SorteoEntry.distinct('userId',{key})`,
  filtrada por rol/bloqueo/`duplicateOf`/`fraudFlags`. Historia: `Story.create` con `autoKind:'sorteo-nudge'`, `audience:'active'`, imagen vía
  `_storyAutoImgSpec({img:{style:'page', icon:'ticket', bullets:[[sym, t, sub]…]}})`. Push: `sendNotificationToUsernames(..., {url:'/?open=sorteos',
  kind:'promo', tag:'sorteo-nudge-<día>'})`; app.js abre `VIP.sorteos.open('mensual')` con `?open=sorteos` (también desde el SW `vip-open`).
- Centro de avisos: `getNotifCenterConfig().sorteoNudge`, PUT acepta la clave, GET devuelve `sorteoNudgeLast`; `POST …/sorteo-nudge/run` (admin) fuerza.
  Panel: `tog('sorteoNudge', …)` + `ncSorteoNudgeNow()`. Apagar: tilde o `SORTEO_NUDGE_DISABLED=1`.


## #1038 — 📒 Anotar movimientos (ingresos / egresos del banco que no son cargas ni retiros) y cierre por cuenta

**Para qué:** el owner mete plata en la cuenta de pagos cuando falta ("fondeo") o paga algo por fuera (publicista, comisión) y eso no quedaba
asentado ⇒ el cierre no cuadraba. Ahora cualquier agente lo anota desde el pie del **Chat completo** (`#cajaBar` → `#cajaModal`, admin.js
`cajaOpen/cajaLoad/cajaSave/cajaFilePicked/cajaVerify/cajaDelete/cajaReceipt`).

**Modelo:** reutiliza `Expense` (#770/#904): `kind` 'fondeo' = INGRESO · 'gasto' = EGRESO; `account` 'main' (banco principal hgcash) ·
'external' (otra cuenta / efectivo) · `<id>` de `Config['bankAccounts']`; `source:'caja'`; `receipt {data (select:false), mime, name, size}`;
`bankMatch {status: pending|matched|unmatched|na, movementId, externalId, amount, date, party, checks, checkedAt, note}`. Registros viejos sin
`account`: `_expAccount(g)` ⇒ `paidVia:'hgcash'` → main, si no external. `BankMovement.matchStatus` suma `'caja'` (entrada que es un fondeo
anotado: el auto-cargador no la toca) y `cajaExpenseId`. `DailyClose.fondeosBanco` (fondeos que entraron a la principal).

**Rutas (staff completo, no están en `STAFF_DENY_MUTATIONS`):** `GET /api/admin/caja-movimientos?days=` (sin el comprobante; `hoy`, `accounts`,
`apiOk`, `isAdmin`) · `POST` {kind ingreso|egreso, amount, concept ≥3, party, account, dateKey ≤ hoy y ≤ 45 d, receipt data URL imagen/PDF ≤ 5 MB
(obligatorio salvo admin), force} ⇒ crea, cruza con el banco al instante y recalcula el cierre del día; igual tipo+monto+día en 10 min ⇒ 409
`DUP_CAJA` · `GET :id/receipt` (sirve la imagen/PDF) · `POST :id/verify` (re-busca) · `DELETE :id` (sólo admin; una entrada 'caja' vuelve a
`no_match`). `POST /api/admin/gastos` acepta `account` y cruza igual si es a mano en la principal.

**Cruce con el banco `_cajaBankVerify(exp, {noLive})`:** `account !== 'main'` ⇒ `na`. Si es principal: dirección Inbound (fondeo) / Outbound
(gasto); candidatos en `BankMovement` con el mismo monto ±$1 entre `dateKey − 1 d` y `+ 2 d`, estado no rechazado, no cruzados con otra
anotación (`taken`). Entradas: matchStatus en pending/no_match/needs_review/ignored/error/caja (nunca las acreditadas a un cliente); con 2+
iguales y `toName` del agente, se prefiere la que coincide por `_nameMatch`. Salidas: fuera las de retiros (`PendingPayout.id` =
`externalId`, `hgTransactionId`) y cash-outs propios (`_CAJA_OUR_EXT` = gasto-/refund-/devol/vip-). Sin candidatos ⇒ `hgcashPay.listMovements`
sobre la ventana: el movimiento que coincide se guarda en `BankMovement` (topic 'CAJA', entrada ⇒ 'caja', salida ⇒ 'ignored', `cajaExpenseId`).
Se elige el más cercano al mediodía del día; la entrada se marca 'caja'; nota si había varios. **#1090:** una ENTRADA sólo se cruza sola si `_cajaInboundRisk` da null
(de una cuenta secundaria nuestra por CBU, o nombre del banco = "de quién" del agente + esa cuenta nunca le cargó a un cliente + sin `matchedUserId` +
sin `Comprobante` pendiente por ese monto en la ventana); si no ⇒ `unmatched` con `bankMatch.suspects` ("A VERIFICAR") y la entrada queda intacta para el
cliente (tampoco se guarda como 'caja' la que trae la API del banco). Sin nada ⇒ `unmatched` y `_cajaVerifyTick`
(cada 10 min, lock `cajaverify`, 3 días, 3 consultas a la API por pasada) lo vuelve a intentar y recalcula el cierre al encontrarlo.

**Cierre:** `_closeReconcile` separa por cuenta: `sistema.fondeosMain/fondeosExt/gastosMain/gastosExt/gastosMainVistos/cajaNoVisto(N)`;
`banco.entradasCaja`, `banco.entradasSinAcreditarNeto` (= sin acreditar − la parte que explican los fondeos principales no cruzados todavía).
Causas: `fondeo` = min(fondeosMain, entradasCaja + sinAcreditar) (+1) · `in_sin_acreditar` = neto · `gastos_banco` = gastos principales por API
**o** anotados y vistos (−1; antes sólo API, y un gasto a mano desde la principal quedaba como "Otras salidas") · `out_otras` descuenta eso ·
`caja_no_vista` (impacto 0, severidad media). Items: `fondeos`/`gastos` con `cuenta` y `banco`, `movimientosCaja`. `_closeCheck` suma
`caja_banco` (falla si hay anotaciones principales no vistas) y usa `entradasSinAcreditarNeto`. `_closeEnsure` copia `fondeosBanco` =
fondeosMain y `gastosBanco` = gastosMainVistos y **vuelve a correr `_closeApply`** (antes el resultado usaba fondeos/gastos de la pasada
anterior). `_closeApply`: `difIn = bankIn − fondeosBanco − (dep − depSec)`, `difOut = bankOut − (retiros − pagosExternos − paySec) − gastosBanco`,
`diferencia = (bankIn − bankOut) − (dep − depSec − retiros + paySec) − (pagosExternos + fondeosBanco) + gastosBanco`. Lo externo va al
resultado (ingresosTotal/egresosTotal) pero no al arqueo del banco. Test `scripts/test-caja-movimientos.js`.


## #1039 — Registro abierto con SMS, cliente FIEL, referidos apagables, ingreso premium, sorteo con 7 días

- **Estado fijado por la migración `mig1039OpenRegPremium`** (Config, una vez): registrationMode 'quick' · smsEnabled · quickEntrySms · entryLogin ·
  referralsEnabled:false · organicWelcomeGifts:false · trustRule {deposits 3, days 7}. Todo editable en Configuración → Registro de clientes.
- **Cliente fiel:** `_trustRule()` (Config['trustRule']) → `_isTrustedClient(userId)` = ≥ deposits cargas reales (`_REAL_DEP_TRUST`: sin regalos ni
  PRUEBA) y primera carga hace ≥ days. `_noWelcomeActive(u)` = `noWelcomeGifts===true` && !fiel: es lo que consultan `_welcomeAbuseOf`, el texto de
  1ª carga sin regalo (`/sys_first_deposit_nogift`) y el código de la Comunidad. El flag `noWelcomeGifts` no se borra: deja de regir. Recorrido:
  `retentionJourney.isTrusted(state, now)` con `TRUST_RULE` (constantes; el estado del `_journeyTick` trae `firstDepositAt` del aggregate `$min`).
  La oferta de 2ª carga sigue filtrando `noWelcomeGifts:{$ne:true}` (sólo aplica a quien tiene UNA carga: un fiel nunca califica).
- **Referidos:** `_referralsEnabled()`. Apagado: `app.use('/api/referrals', …)` 403 `REFERRALS_OFF` (antes de las rutas), `referralCode` ignorado en
  `/api/auth/register` y `_landingSignupHandler`, `_runMonthlyReferralPayout` sale, landing/info sin `referralPct` ni servicio 'referidos' y
  `referralsEnabled:false` ⇒ loginhero.js `body.no-ref` (CSS esconde `#referralBtn .ez-ref .svc-ref .lg-sy[data-s=referidos] #quickRefHint
  #registerReferralGroup .ref-only`; `openReferralModal` avisa). Las rutas admin de referidos siguen (historial / pagos viejos).
- **Ingreso:** `#lgHero` (hero de marca), `#lgSoon` (`info.soon` = `/sys_entry_soon`, líneas o `|`), `#lgStoriesRing` con `.lg-ring-lbl` +
  `#lgStoriesLive`; adentro `#storiesLive` en `#navHistorias` (`_paintButton`). Estilos al final de pin.css (bloque #1039), todo con tokens.
- **Sorteo:** `_sorteoChecksOf` suma `week` (`SORTEO_WEEK_DAYS`=7 desde `user.createdAt`; sin fecha = cumple), `_sorteoMissing` lo incluye,
  `requirements.week` default true (`sorteos.defaults`), fila en sorteos.js y tilde en el panel.

## Bot de soporte con IA (#1042, 2026-11-09)
- **Dónde:** `src/services/supportBot.js` (sin Mongo: arma el pedido y lee la respuesta) + server.js `getSupportBotConfig`, `_supportBotFacts`,
  `_supportBotUserFacts`, `_supportBotHistory`, `_supportBotSchedule` / `_supportBotRun`, `_supportBotAfterDeposit`, rutas `/api/admin/support-bot*`.
- **Disparo:** `_supportQuickReply` (socket `send_message` y `POST /api/messages/send`, 1,2 s después del mensaje del cliente). Texto libre con el bot
  activo ⇒ bot; chips de tema ⇒ `_supportCannedReply` (respuesta fija de siempre, también el respaldo si la IA falla).
- **Cuándo NO contesta:** último mensaje del cliente no es texto; una persona del staff escribió en las últimas `pauseHours`; hubo `bot_handoff` en los
  últimos `handoffPauseMin`; otro mensaje del cliente llegó mientras pensaba (contesta el último); otra instancia ya reclamó ese mensaje
  (`support_bot_claims`, `_id` = id del mensaje); una persona respondió mientras esperaba.
- **IA:** Messages API por HTTP, modelo de `Config['supportBot'].model` (default `claude-opus-5-5`), `output_config {effort, format json_schema}`,
  `fallbacks:"default"` + beta `server-side-fallback-2026-07-01`. `stop_reason` `refusal` ⇒ handoff; `max_tokens` / JSON roto / error ⇒ respuesta fija.
- **Tres escalones (#1042-d):** texto libre ⇒ respuesta fija si hay tema nuevo ⇒ si no, IA ⇒ tope `aiMaxReplies` o handoff ⇒ agente.
  Fuera de tema ⇒ frase de cierre + `ignore`. Silenciado ⇒ ni respuesta fija por palabras ni IA.
- **Primero lo básico / IA sin saldo (#1042-f):** primer mensaje de la charla ⇒ respuesta fija (tema o `/sys_support_first`); `unavailable`
  (sin saldo / 401 / 403) ⇒ IA en pausa 30 min (`_sbAiDownUntil`, por instancia) y respuestas fijas.
- **Aprendidas (#1042-g):** `support_bot_learned {question, answer, variants[{t,at}], count, uses, status pending|approved|rejected}`;
  `_supportLearnedApproved` (caché 60 s) ⇒ `supportBot.bestLearned` antes de la IA; `learnedOnly` = sin IA. Panel → 🧠 Responder para IA.
- **Silencio (#1042-b):** la IA devuelve `ignore:true` (con reply vacío) cuando sólo molestan ⇒ `support_bot_mutes {_id:userId, until}` y nota
  `bot_muted`; mientras dure, `_supportBotRun` sale sin contestar. `handoff` siempre gana sobre `ignore`.
- **Colecciones sin modelo:** `support_bot_claims` (también `afterdep-<userId>-<día>`), `support_bot_stats` (por día ART: replies, handoffs, errors,
  pausedByAgent, afterDeposit, tokens).
- **Front:** `#spActBar` (DEPOSITAR / RETIRAR / `#spTicker`) dentro de `#supportPanel`; `VIP.home.spPromoPaint/spPromoOpen/spDeposit/spWithdraw`;
  el cartel es `fdModal` (mismo que el popup de primera carga).


### Bot de soporte y la burbuja de Girox (#1042-m/n)
- La burbuja del casino muda `#supportPanel` a `#casinoOverlay` como tarjeta flotante (estilo nuevo scopeado a `.sp-in-casino`); Soporte normal sin cambios.
- Panel: con el bot activo, la sección **Soporte** (`/api/admin/support/conversations`) lista todo, pero ABIERTO sólo lo que necesita una persona (handoff del bot,
  chat ya atendido por el equipo, reclamo sin respuesta del bot en 3 min); lo que resolvió la IA queda en Cerrados con "🤖 IA" (y en **Chat completo**). Mismo canal `support`.
- **Sólo Girox (#1042-r):** `Config['menusEnabled']` = sólo girox ⇒ barra del casino sin Volver/Menú, con Telegram · Historias · logo · Soporte · Info ·
  Perfil; Soporte abre el chat nuevo adentro. Se elige en el panel (tarjeta del bot → 📱 Menú de la app o Elegir menú). Migración `mig1042rGiroxOnly`.
- **Ventanas adentro de Girox (#1042-o/p):** `VIP.ui.showModal` envuelto + `_modalIntoCasino(id)` (con observador) mudan la ventana a `#casinoOverlay`
  y la devuelven al cerrarse o al salir del casino. Fila de servicio `#spInfoBar` y botón de info del bot (`info_topic` ⇒ `go_section`) usan `VIP.home.spInfo`.
  **#1091:** una ventana que se abra con `hidden` (no `showModal`) desde adentro del casino llama `VIP.home.modalIntoCasino(id)` al abrir (lo hace
  `VIP.sorteos.open`); si no, queda DEBAJO de `#casinoOverlay` y parece que el botón no hace nada.
  **#1092:** el chat de la burbuja NO tiene modo nocturno: cabecera y barra de escribir negras (`--p-chat-edge*`), resto claro aunque la app esté en
  nocturno (tokens claros redefinidos dentro de `#supportPanel.sp-in-casino`). Telegram = `#waHeadTg` en la cabecera; la barra todo en uno lleva
  `#ctSms` (Verificar SMS) donde estaba `#ctTelegram`. Los `.toast` van centrados debajo de `--sat` (no a 20 px fijos).
- **Modo normal / chat clásico (#1042-s):** con `Config['supportBot'].classic` la app vuelve a TODO lo anterior: sin IA, chat/burbuja como antes, Soporte del
  panel sin filtro y `/api/public/menu-layout` con el menú de antes (`menusEnabledBefore1042r`). Fila de servicio `#spInfoBar` adentro de `#spActBar` (arriba).
- **Avisos escritos en el chat (#1042-t):** sin Modo normal, carga acreditada (+ `/sys_deposit_luck`), retiro pedido (`/sys_withdraw_chat`) y pagado
  (`/sys_payout_done_chat`) son mensajes del chat; con Girox abierto la app no muestra los carteles de antes y abre el chat de la burbuja.
- **Todo con botones (#1042-u):** IA una vez por charla (`aiMaxReplies` 1), botón "Tengo otro problema" ⇒ agente (`_supportHandoffNow`), respuestas
  de los agentes ⇒ "Responder para IA" para aprobar (`_supportLearnFromAgent`).
- **Consumo de la IA (#1042-w):** `_supportBotCost` suma por día en `support_bot_stats` (`aiCalls`, tokens, `costMicro`) con `SB_PRICES`; INICIO lo muestra
  (`_inicioAiUsage` en `/api/admin/inicio/stats` ⇒ `_inicioAiHtml`). Si cambian los precios o se agrega un modelo, actualizar `SB_PRICES`.
- **#1042-x:** bot con Haiku 5.5; handoff de la IA ⇒ mensaje con botón "Tengo otro problema" (sólo el botón abre el chat a un agente); saludo local al entrar
  (`/sys_support_greet` vía `/api/support/ui-mode`, `VIP.home.spGreetMsg`); el cliente ve 24 h de chat; la burbuja delega siempre en `casinoChatToggle`.
- **Telegram #1047/#1048 (revisión):** webhook = `TG_WEBHOOK_BASE` (env `PUBLIC_URL` o https://picaroja.com) + `/api/telegram/webhook`, excluido de `generalLimiter`;
  `drop_pending_updates` sólo al guardar un token nuevo. Canal auto-detectado sólo dentro de 1 h desde `tokenSavedAt`; si no, `channelCandidate` + `/use-channel`.
  `adminChats`/`adminPending` SOLO con `_tgArrPull`/`_tgArrPush` (atómicos). `telegramPanelStats` lo escribe `_tgPanelTick` aunque el panel esté apagado.
- **Telegram seguridad (#1050):** webhook valida el secreto con `_tgSecretNow()` (memoria 60 s) antes de `_tgCfg()`; `/start` reusa `panelFileId` (nunca
  renderiza en el webhook); `channelCandidates` (lista, `_tgArrPush(..., noEvict)`), rutas `use-channel {id}` y `channel-dismiss`; en Render `_tgCfg` deja `token=null`.
- **Canal #1056:** tope diario `TG_DAY_MAX` (1 foto, 2 textos) con `_tgBudget(kind)` atómico; todo lo NUEVO que publique en el canal tiene que pasar por ahí
  (salvo ediciones). `_tgRefundPostTick` / `_tgBigWinTick` / código semanal. Grupo: `_tgSpendAnswer` (respuesta a la pregunta de las 10 h o `/gasto`) escribe
  `Config['adSpend']` (source telegram); `snap.spend` + `firstDeposits` para el botón 💸 Pauta y ganancia.
- **Canal #1055:** sin links (los posteos terminan "Entrá desde tu app"), panel = `panelText` informativo (sin montos), historias = manuales + `sa-*` de
  `TG_CHANNEL_AUTO_KINDS`; el código de Telegram se canjea por `/api/community-code/claim` (→ `_codeDropClaimHandler`).
- **Bono de 1ª carga por landing (#1048):** el formulario de campaña del panel lee/guarda `Config['publisherWelcome'][CODE]` (misma regla que #1024).
- **Grupo privado de reportes (#1046):** `telegramAdmin.js` (render puro) + `_tgAdminSnapTick` (lock `tgadminsnap`, 15 min ⇒ `Config['tgadminsnap']`),
  `_tgAdminReportsTick` (lock `tgadminrep`; marca `adminLastDaily/Weekly/Monthly` ANTES de mandar), `_tgAdminOnMessage` (`/vincular@bot CÓDIGO`, `/menu`,
  migración a supergrupo) y `_tgAdminOnCallback` (`ad:*`, sólo chats de `adminChats`, edita el mismo mensaje). Rutas `/api/admin/telegram/admin-pair|admin-unlink`.
  ⚠️ `Config.collection.*` necesita la key EN MINÚSCULAS (el modelo la baja en getConfig/set); test en `scripts/test-telegram-admin.js`.
- **Botonera del bot por privado (#1044-e):** `tgChannel.menuKeyboard/menuReply`; todos los links a la app (`appUrl`, `?codigo=`, `?ir=sorteo`).
- **Pase a un agente (#1045):** el pase del bot / "Tengo otro problema" NO abre el chat en Chats (`ChatStatus`); deja la nota `bot_handoff` y emite
  `support_handoff`. Soporte (`_supportConversationsBuild`) lo muestra abierto con `waitingAgent` (🆘) mientras ninguna persona haya contestado después
  de la nota, y `_supportAutoCloseTick` no lo cierra. Al contestar un agente vuelven las reglas normales (cierre de 30 min incluido).
- **Canal de Telegram #1044-d:** (1) de las historias automáticas de la app (`sa-<día>-*`) va al canal UNA por día (`_tgIsDailyAuto`, rota cuál);
  partidos (`deporte`) y la historia con bono (`TG_ALWAYS_KINDS`) van siempre; los avisos del código sorpresa de la app (`cd*`) nunca. (2) CÓDIGO EXCLUSIVO:
  `_tgDropTick` cada 2 min (lock `tgdrop`) lanza un `CodeDrop` con `createdBy:'telegram'` cuando pasa `telegramBot.dropNextAt` ($5.000 × 10, cada 15 días,
  vence en 48 h, hora al azar 12-21 h; `telegramBot.drop`). Se canjea por el MISMO `/api/code-drop/claim` (botón ⇒ `picaroja.com/?codigo=`; requisitos del
  código sorpresa: ya cargó, sin secundarias/marcas). Al agotarse/vencer `_codeDropFinish` llama `_tgDropDone` (botón ⇒ AGOTADO + mensaje con ganadores
  tapados) en vez de la historia de la app. (3) SORTEO: `_tgSorteoTick` lunes 12 h (lock `tgsorteo`, una vez por semana `sorteoWeek`) foto + pasos según
  `sorteos.requirements`; botón ⇒ `/?ir=sorteo` (auth.js abre `VIP.sorteos.open`). Panel: tildes + "Lanzar el código ahora" / "Publicar el sorteo ahora".
- **Canal de Telegram (#1044):** `src/services/telegramChannel.js` (textos/botones/Bot API) + `_tg*` en server.js: `_tgMirrorTick` (historias públicas ⇒ canal,
  una cada `gapMin`, reserva `Story.tgPostedAt`), `_tgPanelTick` (panel del mes fijado, `Config['telegramPanelStats']`), webhook `/api/telegram/webhook` (secreto),
  `Config['telegramBot']` con `_tgSet` (token cifrado). Una historia nueva que NO deba salir en el canal ⇒ excluirla en `_tgStoryQuery`.
- **Correcciones del bot (#1043):** `fix` en el esquema (`FIX_CODES`); hoy sólo `install_gift_topup` (`_installGiftTopup`: completa el extra por instalar al
  fijo de hoy, una vez, ref `vip-igift-fix-<id>`). Extra por instalar = `fixedArs` siempre y rollover propio `_installGiftRolloverX` (×10).
- **Panorama de menús (#1042-y):** `AppSession.menu/chat` (los manda la app en el ping) ⇒ cron `_menuRetTick` (1 h, lock `cron_locks`) ⇒ `Config['menuRetention']` ⇒
  INICIO abajo (`/api/admin/inicio/menus`, sólo lee). Un menú nuevo ⇒ sumarlo a `menuNow()`, a la lista válida del ping y a `IN_MENU_LBL`.

## Revisión nocturna (#1088, 2026-11-10) — reglas que quedaron fijas
- **Webhook de pago saliente (`handlePayoutStatusWebhook`):** ERROR/CANCELLED sólo pasa a 'failed' un retiro `paying | failed | pending_review`. Sobre uno
  `paid` o `cancelled` guarda `hgStatus` + nota interna y NO lo reabre (si no, `_payoutAutoRetryTick` lo volvía a pagar).
- **Anular retiros viejos** (reemplazo al pedir otro, `_closeOtherPayouts`): sólo con `debitConfirmed` null (nunca `false` = "Descuento no confirmado") y sin
  error "No se pudo descontar|Descuento no confirmado".
- **Re-chequeo antifraude:** `_withdrawFraudGate(u, monto, { cbu, alias })` también en `_payoutFraudRecheckTick`. Respuesta del pedido de retiro: `review` / `delayed`.
- **Carga a mano:** cierra los comprobantes repetidos (`_depositReviewCloseRepeats`) desde `_depositReviewConsume` y `hgcashConsumeOnManualDeposit` (opción
  `keepRepeats` cuando viene del Confirmar de la cola). Purchase de Meta sin `req` del panel (IP/UA del registro + `landingUrl`). El lote (PromoBonus) se
  marca usado sólo si el bono lo tipeó el agente (`!_auto.claimed`).
- **Misiones:** el nivel ganado en la semana `wk` rige desde la siguiente (`promotedWeek === wk` ⇒ promo−1); ascenso condicionado en la base + `_cronClaim('missions')`.
- **Regalos en cierres/Datos IA:** `PROMO_TYPES` (datosIaService) = `CASHBACK_GIFT_TX_TYPES`; un tipo de regalo nuevo va a LAS DOS listas.
- **Clave de clientes:** `_clientHasDeposits` ⇒ sólo el admin general cambia la clave / genera link de un cliente que ya cargó (depositor y publisher_admin no).
  `/api/auth/change-password/pending` pide `currentPassword` fuera del cambio obligatorio.
- **Caja:** para agentes, `GET /api/admin/caja-movimientos` (+ receipt/verify) sólo `source:'caja'`.
- **Stats de publicistas:** depósitos reales sin `payout_refund` (los `/r/<token>` también sin PRUEBA ni fallidas).
- **Webhooks salientes:** `processQueue` reserva cada item (`findOneAndUpdate` sobre `nextRetryAt`) antes de mandarlo.
- **Bot de comprobantes #1128/#1129 (cada GRUPO 2 configurable + flujo DIRECTO):** `st.destCfg[<chat>]` (panel → tarjeta "⚙️ Grupos 2" dentro de la estructura;
  `_rbDestCfg(st, to)` da la config EFECTIVA heredando `dailyClose`/`monthlyClose`/`usdtCheck` de la estructura): `mode` quote (cierre ⇒ pending ⇒ quoted ⇒ sent) |
  send (cierre ⇒ quoted directo, sin cotizar) | none (cierre ⇒ `done`, nada pendiente) | fichas (= `fichasDests`); `close` ''|all|weekdays|weekly + `closeHour` +
  `closeDow`; `monthly`; `usdtCheck`; `feePct` (margen, 2,5). `_rbDailyCloseTick`/`_rbMonthCloseTick` cierran POR DESTINO (agrupan los que coinciden para que el grupo 1
  reciba un solo cierre; `opts.to` + `srcOnlyToo`); `_rbCloseStatusFor`/`_rbCloseExtra` fijan el estado inicial del RcptClose; `_rbDstKb`/`_rbDstMode` arman el menú según
  el modo; `_rbDstCloseMsg` recibe `g.mode`. **Por defecto NADA cierra solo** (migración `noautoclose1129` apaga lo que había; RB_PLAN sin `dailyClose`): el cierre lo da la
  gente escribiendo **"Cierre de día!"** (`_RB_CLOSE_RX`, con o sin acento/signos) en el grupo 1 (= /cierre) o en el grupo 2 (`_rbDstCloseCmd`: cierra lo de ese destino de
  todos los que le mandan). En el grupo 2 un mensaje que es SÓLO el precio del USDT (100–100000, `_rbDstFee` = feePct) cotiza lo pendiente: `_rbQuote` muestra
  fecha · pendiente · − margen % = total · total / precio = USDT (entero hacia abajo) · "foto por ese monto exacto"; una FOTO con algo `quoted` va directo a
  `_rbSentPhoto` (sin responder al bot). Los comandos y botones viejos siguen funcionando. Estado nuevo `done` en las listas de estados vivos (reset, /restart).
- **Chat de Girox #1134:** arriba a la izquierda `#ctHelp` 🎧 Soporte ⇒ `casinoHelp` + mensaje local `#spHelpMsg` (temas + Hablar con un agente = `supportQuick('problema')`); con el chat cerrado `#ctLoadChat` CARGA AQUÍ en el medio (CSS `body:not(.sp-casino)`); `#spInfoBar` deslizante (`_ibMarquee`, copias sin id: tocar las copias por clase, p. ej. `.ib-sms`); datos para transferir una vez por apertura (`_sbmShown` / `_sbmPlace`).
- **Dos AWS #1136:** el mismo zip corre en picaroja.com y en rapidogirox.com. `getPublicBaseUrl()` = env `SITE_URL` > panel > `PUBLIC_BASE_URL` > picaroja.com; el link de entrada de la landing usa `_reqSiteUrl(req)` (dominio del registro) y el panel arma los links de la landing con su propio dominio.
- **Chat de Girox #1135:** datos para transferir FIJOS arriba (`#spBank` compacto en `.sp-in-casino`) + cuadro `#spBankMsg` una vez al entrar y cada vez que tocan CARGA AQUÍ (`casinoLoadChat` → `spBankMsgShow`); la fila `#spInfoBar` se mueve por scroll (arrastrable), no por animación; en la burbuja la hora del mensaje va en su línea (no absoluta).
- **Chat de Girox #1137 (cara de WhatsApp):** en `.sp-in-casino` con chat nuevo la cabecera es verde con "Pica Roja Argentina · en línea" fijos (`_spCasinoHead`; un pintor NUEVO de `waHeadName`/`waHeadStatus` tiene que llamarla), arriba sólo cinta + `#spInfoBar`, abajo `#spBotActs` (CARGAR `spCargar` / RETIRAR / REEMBOLSOS) y caja con clip. `#spBankMsg` en la burbuja sólo aparece con CARGAR / CARGA AQUÍ (`spBankMsgPaint(true)`), armado como `.sbmw` (burbuja + recuadros-botón); fuera de la burbuja vuelve el cuadro de siempre. El `#spBank` fijo de arriba quedó oculto en la burbuja (ya no aplica lo de #1135 ahí).
- **Perfil de Girox TAPADO #1137-t:** 1girox es otro dominio (no se puede tocar por dentro): `ui.js` `_gxProfileCover` pone un botón `#gxProfileCover` (color #0a0a10 de la barra de 1girox) encima del círculo "Mi cuenta" de su barra de arriba (80 px de alto; a la derecha 12 px + círculo 40/47 px); el saldo queda visible y tocar la tapa abre NUESTRO Perfil. Sólo con src de girox (no Ganamos ni casino simulado). Si 1girox cambia su barra, ajustar las medidas ahí. La burbuja "Cargas" (#1137-r) va encima (z 6 > 5).
- **Avisos de carga/retiro firmados #1138:** pendiente, rechazada, comprobante recibido, retiro demorado y retiro pagado salen por `_sendUserTurnNotice` (canal Soporte, nombre de turno, `metadata.bot:true`; Modo normal ⇒ Sistema). Un aviso NUEVO de carga/retiro al cliente usa esa función.
- **Retiro con bono pendiente #1133:** retirar en 1girox cancela el bono con rollover pendiente; el modal de retiro (`_paintRollover` / `handleWithdrawSubmit`) lo avisa y pide confirmar. Un cambio en los ítems de `_rolloverSummary` tiene que conservar `kind:'bonus'`.
- **Bot de comprobantes #1132 (🛑 Borrar todo y apagar):** `Config['rcptbot'].paused` = interruptor GENERAL. Todo camino nuevo del bot (webhook, tick, envío
  automático) tiene que salir con `c.paused` (hoy: webhook salvo my_chat_member, los 7 ticks y la bienvenida al prender una estructura). `wipe-off` apaga además
  todas las estructuras y corre `_rbCleanRun` (48 h, cuentas a $0, sin presentación); `resume` sólo saca el interruptor.
- **Bot de comprobantes #1127 (`/restart` por grupo):** `_rbRestartCmd` = el "Empezar de cero" de UN grupo desde Telegram: sólo administradores del grupo
  (`_rbIsGroupAdmin`: getChatMember creator/administrator o admin anónimo que escribe como el grupo) y con confirmación (`/restart si`). Archiva RcptFwd/RcptClose
  vivos de ese chat (fromChat o toChat ⇒ `status:'reset'`, también lo compartido con su par), borra el arrastre de fichas del grupo (`$unset` por campo), borra
  los mensajes de CADA bot del grupo de las últimas 48 h (`_rbCleanChat`), desfija, saca el flag `welcome1106|<chat>|…` y reenvía la presentación. Corre en segundo
  plano con candado `_cronClaim('rbrestart_<chat>')`; registro en `Config['rcptbotrestarts'].list` (últimos 50). Está en `/ayuda`, los menús de comandos y `/guia`.
- **Bot de comprobantes #1110:** "Empezar de cero" (`/api/admin/rcptbot/clean`, `_rbCleanRun`): borra sólo mensajes del bot (detecta los suyos con `editMessageReplyMarkup`, que falla en los ajenos), desfija los del bot, `status:'reset'` en RcptFwd/RcptClose vivos y reenvía la presentación. `status:'reset'` no cuenta en ninguna suma.
- **Bot de comprobantes #1108/#1109:** `/suma` no cruza: grupo 1 ⇒ RcptFwd `status:'srconly'` (toChat ''), grupo 2 ⇒ RcptFwd `fromChat:''` (entra en su cierre como RcptClose aparte). Lectura del monto: 2 modelos (`RCPTBOT_AI_MODEL`/`RCPTBOT_AI_CHECK_MODEL`) + `resolveAmount` (pesos/centavos/texto); duda ⇒ `RcptFwd.doubt` + botones `rba:`; nunca se suma un monto dudoso.
- **Bot de comprobantes #1106:** bienvenida por grupo = `_rbWelcome` (fijada → archivo → /anterior), `_rbWelcomeStruct` (cada grupo una vez); textos en `src/utils/rcptbotGuides.js` (el del grupo 1 NO dice adónde va). Plan: `_rbPlanGroup` (diagnóstico) + `pins` (ID a mano, `/api/admin/rcptbot/plan-pin`).
- **Bot de comprobantes #1104 (grupo de FICHAS):** `struct.fichasDests` ⇒ sin cierres salvo el de MES; `RcptClose.status` 'fichas' → 'fichasdone' al completar; arrastre en `Config['rcptbotfichas']` (escribir por campo).
- **Bot de comprobantes #1103:** lo automático de una vez por período usa `_rbFlag` (Config['rcptbotflags']), NUNCA `_rbOnce` (lista de 500 mensajes, se cae).
- **Bot de comprobantes #1101:** el GRUPO 2 es UNA cuenta (sin nombres de equipos: `_rbDstOpenAll`, `_rbDstPendLine`, `_rbDstCloseMsg`; cierres automáticos por
  `_rbCloseBatch`). `RcptClose.status` = estado del grupo 2; `srcStatus` = cotización PROPIA del grupo 1 en estructuras con `srcQuote` (no mezclarlos).
- **Bot de comprobantes #1099 (semanal + USDT):** `dailyClose:'weekly'` cierra el lunes 00:00 ART. `usdtCheck` ⇒ `_rbSentPhoto` compara la foto (IA, `amountRaw` ⇒
  `_rbUsdtNum`) con `quoteUsdt`; si no coincide, queda 'quoted' con `sentTry` y el botón `rbs:<sentTry>` lo pasa a 'sent' con `sentManual` (a verificar).
- **Bot de comprobantes #1097 (plan en código):** `RB_PLAN` + `_rbPlanTick` aplican estructuras por NOMBRE de grupo/bot una vez (`Config['rcptbotplan']`); incompleta ⇒
  apagada + reporte en el panel, reintento cada 5 min. Cambiar el plan ⇒ subir `RB_PLAN.v` (si no, no se re-aplica). No corre en Render.
- **Bot de comprobantes #1096 (cierre 13 h por estructura):** `structs[].dailyClose` ('all' | 'weekdays' | '') ⇒ `_rbDailyCloseTick` cierra lo de antes de las 13:00
  (una vez por estructura/día). No usar el `autoClose13` global (cierra TODAS las estructuras).
- **Bot de comprobantes #1095 (cierre de mes):** `structs[].monthlyClose` ⇒ `_rbMonthCloseTick` el día 1 (ART) cierra lo abierto ANTES de las 00:00 (`_rbClose` acepta
  `opts.before`) y fija el total del mes anterior en cada grupo que manda. Una vez por estructura/mes (`_rbOnce('mclose', …)`).
- **Bot de comprobantes #1094 (cambio de terminación):** `structs[].termNotices [{day, cents}]` + `termHour`; `_rbTermTick` avisa y fija el mensaje en los grupos
  que MANDAN de la estructura (una vez por estructura/mes/día con `_rbOnce('term', …)`), con titular/CBU del último `RcptFwd.destCbu` de cada grupo. SÓLO
  avisa: el reparto sigue siendo por centavos (`_rbPickTo`), también para la terminación vieja. Días 1-28 (todos los meses los tienen).
- **Bot de comprobantes #1093 (grupos por bot):** `_rbGroupSeen` es ATÓMICO ($addToSet / $pull sobre `value.groups.$.bots`, el grupo se agrega sólo si no está):
  nunca volver a leer→sacar→poner la lista (con 2 bots en un grupo los webhooks llegan juntos y uno pisaba al otro). `_rbRepairGroups` pregunta `getChat` por
  TODOS los grupos conocidos a TODOS los bots (no corta en el primero), saca el bot si Telegram dice kicked / not a member y unifica repetidos
  (`_rbDedupeGroups`). `_rbHarvest` lee con getUpdates (sin confirmar) los avisos pendientes de "me agregaron" al cargar un bot y en 🔧 Reconectar (borra el
  webhook un instante y lo vuelve a poner). Telegram NO deja listar los grupos de un bot: uno donde entró hace +24 h antes de cargarlo y nadie escribió
  aparece con cualquier mensaje / `/start` en el grupo.
- **Bot de comprobantes #1089:** el grupo que MANDA recibe sólo sumas (reenviado, /total, cierre con monto cerrado + suma nueva, total del mes); pendientes a cotizar/enviar, cotización y envío sólo en el DESTINO. Un mensaje nuevo al grupo 1 no lleva `_rbPendTxt`. Cierre automático de las 13 h APAGADO (sólo con `Config['rcptbot'].autoClose13 === true`): el cierre lo da el grupo 1 a mano.
- **Bot de comprobantes:** el cierre parcial usa la suma de lo efectivamente cerrado (`closeId`) y si no alcanza devuelve todo a 'open'; botón `pc` de un solo
  uso por mensaje. `_rbGroupMigrate`: `srcMsgId` positivo ⇒ `-3e12 - srcMsgId` (original en `srcMsgIdOld`), `replyMsgId` null del lado origen y `fwdMsgId`
  null del lado destino. El webhook sólo vacía la copia de la config 1 vez cada 30 s y sólo con bot existente.
- **Canal:** el cupo diario (`_tgBudget`) se gasta DESPUÉS de descartar / reclamar lo que se va a publicar. **Bot de soporte:** su config se guarda por
  campo (`Config.collection` key `supportbot`, `$set` de `value.*`).
- **App:** la clave del alta se guarda con `VIP.autoload.rememberPassword` (sin "asd123" en la captura); el CBU vale 5 min (`ensureCbu`) y se relee al volver
  a primer plano; `#wdHoldBar` va encima del casino (`body.casino-open`, z 100001); `sendMessage` usa socket sólo con `socketAuthed`; reclamos de
  reembolso/fueguito/rakeback ya no escriben en el chat como el cliente.
- **#1088-b fuga de bonos:** `resolveAutoBonus` mira `_welcomeAbuseOf` en la 1ª carga Y en cualquier carga con un bono de BIENVENIDA pendiente
  (`_hasPendingWelcomeBonus`: 2ª carga, código de la Comunidad next_charge, bono por instalar). `_secondDepositTick` no ofrece la 2ª carga a quien
  `_welcomeAbuseOf` niega (queda 'expired' sin `offeredAt`); `_newbieOffersTick` y `claim-bonus` de una historia `autoKind:'bienvenida'` tampoco.
  `/api/auth/register` trata `INGRESO` como orgánico (`noWelcomeGifts`). Rollover nunca menos que el global (#659): código de bienvenida cash
  (`getWelcomeCodeRolloverX`), fueguito (`_fireMult`) y premios en $ de la ruleta (`spinDoc.rolloverX`). Código sorpresa/Telegram pasa por `_capGift`.
  Bonificación manual: `_agentDepositDupGuard(body, 'agent-bonus')` ⇒ 409 `DUP_BONUS` (panel confirma y reenvía `allowRepeat`). Revisión semanal:
  re-medir la MISMA semana parte de `cur.decision.prevLevel` y se guarda si difiere del nivel vigente (un ajuste por semana).

## Correcciones por pérdidas (#1090, 2026-11-10, owner aprobó)
- **Bonificación manual (`POST /api/admin/bonus`):** admin general libre. Resto del staff ⇒ `_staffBonusCheck`: tope por bonificación `Config['giftMaxArs']`
  ($15.000; si está en 0 igual $15.000), tope diario por agente `STAFF_BONUS_DAY_MAX` ($30.000, suma de sus Transaction 'bonus' "Bonificación otorgada" del día
  ART) y nada a secundarias / bloqueadas / con fraudFlags / en observación ⇒ 403 `STAFF_BONUS_MAX | STAFF_BONUS_DAY | STAFF_BONUS_NOT_ELIGIBLE` (el panel lo
  muestra en un cartel). El freno de 90 s (`DUP_BONUS`) sigue antes.
- **Regalos semanales sólo para CLIENTE FIEL (`_isTrustedClient`, regla #1039):** `_storyNeedsTrust(s)` = historia PÚBLICA con bono (miércoles / admin) o
  `autoKind:'regalo_azar'` ⇒ `claim-bonus` 403 `NOT_TRUSTED` y `claimStoryBonusPercent` no la usa en la carga; `/api/stories/active` y `/public` esconden a
  los no fieles esas historias y las del código (`_storyHiddenForUntrusted`, cache `_isTrustedCached` 10 min); `_storyGiftTick` sólo crea regalos a fieles;
  push de historia con bono y del código sorpresa ⇒ `_pushTrustedOnly` (filtro `id $in _trustedIdsAmong(null)`, una agregación); `_rouletteFreeEligible`
  ⇒ `why:'trust'` (el spin responde 403 `NOT_TRUSTED`, el estado trae `freeNeedsTrust`) y `_rouletteNudgeTick` sólo avisa a fieles; `_codeDropClaimHandler`
  403 `NOT_TRUSTED` (sirve también para los de Telegram y el canje desde el chat). NO aplica a 1ª/2ª carga, extra por instalar, reembolsos, misiones,
  fueguito ni a las ofertas personales de bienvenida (día 5/15/30). Un regalo semanal NUEVO usa `_isTrustedClient` / `_trustedIdsAmong`.
- **Lotes de fichas:** `rolloverX` del lote nunca menos que `_giftRolloverX()` (al crear y al acreditar/avisar: `_batchRolloverX(batch)`, también lotes
  viejos con ×0 que se canjean después).
- **Gastos por API:** sin respuesta / red / 5xx / 408 / 409 duplicate (`_gastoAmbiguous`) ⇒ `Expense.status:'paying'` + `hgCheck` y 202 `inProcess` (nunca
  "falló"). `_gastoPayingTick` (3 min, `_cronClaim('gastopaying')`) consulta: `getTransactionStatus(hgId)` → `BankMovement` Outbound con externalId
  `gasto-<id>` → `listMovements` (externalID); visto ⇒ 'paid', rechazado ⇒ 'failed', 24 h sin aparecer en la lista del banco ⇒ 'failed' (no salió). El
  webhook TRANSACTION_REQUEST con externalID `gasto-` también lo resuelve. Nunca re-envía el pago. Mientras está 'paying': no se puede borrar y un pago
  igual (mismo CBU + monto) da 409 `GASTO_IN_PROCESS`. (Un cash-out aceptado con estado PENDING sigue quedando 'paid' como antes.)
- Test `scripts/test-loss-fixes-1090.js` (+ casos #1090 en `test-caja-movimientos.js`).

## 🛡️ Seguridad interna del staff: auditoría con IP real + dispositivo (#1125, 2026-11-12; réplica #245/#246 de BUFFALOGIROX)
- **`StaffAudit`** (`src/models/StaffAudit.js`, permanente): `action` login | login_failed | password_change | password_change_denied | session_revoke | staff_disable |
  staff_enable | security_denied | api; actor (id/username/role), target, `ip` + `ipChain` + `userAgent`, `deviceId` + `fp`, method/path/status, `details` (body saneado).
- **Quién escribe:** `_staffAudit(req, action, {actor, target, status, details})` (fire-and-forget, nunca tira). `_staffAuditMiddleware` (global, `app.use` justo después
  de definirse, ~L1000) registra toda escritura en `/api/*` de una cuenta de staff al `finish` (GET/HEAD/OPTIONS no; saltea `_AUDIT_SKIP_PATHS`). `_auditStaffLogin`
  en el login por clave; `_auditPasswordChange(req, target, via)` en todos los caminos que cambian una clave (panel, propia, 👑 Staff, /admnuevo).
- **IP real:** `_reqIpInfo(req)` → `{ip, via}`: cadena XFF + socket de derecha a izquierda, saltea privadas (`_PRIVATE_NETS`), `cf-connecting-ip` sólo si el salto es
  de Cloudflare (`_CF_NETS`). Es independiente de `app.set('trust proxy')` / `req.ip` (#959). Un chequeo nuevo que necesite la IP del staff usa `_reqIp(req)`.
- **Dispositivo:** headers `X-Device-Id` / `X-Device-Fp` que pone `setupDeviceFingerprint` (admin.js, envuelve `window.fetch`; CORS los admite). `_reqDevice` valida formato.
- **Alertas:** `_staffSecurityAlert(lines)` ⇒ `_tgCfg().adminChats` vía `_tgAdminSend` (grupo privado #1046). Nunca el canal público (#1055).
- **Rutas (sólo dueño, `_secOnly` = `_isPanelOwner` + fila `security_denied`; también en `OWNER_ONLY_MUTATIONS`):** `GET /api/admin/security/audit` (filtros actor/ip/
  device/action/target/onlyMoney/days/page, completa `targetUsername` desde `User`), `GET /api/admin/security/staff` (staff con último ingreso/IPs/dispositivos 30 d +
  último cambio de clave; `sharedIps`; `sharedDevices` agrupados por conjunto de cuentas con `byId`), `POST …/staff/:id/revoke` (tokenVersion+1 + corta socket),
  `POST …/staff/:id/active {active}` (desactivar = isActive false + isBlocked + tokenVersion+1 + socket; nunca a uno mismo).
- **Panel:** sección `securitySection` (`loadSecuritySection`, `loadSecurityShared(badgeOnly)`, `loadSecurityAudit(page)`, `secFilter*`, `secRevoke`, `secToggleActive`),
  ítem `navSecurity` visible sólo con `currentAdmin.isPanelOwner`; `switchSection('security')` rebota a los demás.
- **Trampas:** `ipChain`/`details` pueden traer datos del cliente final (nombres, montos) — la sección es sólo del dueño por eso. Un endpoint de escritura NUEVO que
  reciba claves con un nombre raro (que no matchee `_AUDIT_SECRET_RX`: pass|token|secret|apikey|key$|otp|code$|pin|cookie|authorization) tiene que sumarlo a esa regex o
  la clave queda en el registro. El registro arranca vacío en el deploy: no hay IPs de antes.

## ⚡ Carga adelantada con el banco caído + soporte adelantado (#1149, 2026-11-19)

**Qué resuelve:** cuando el banco automático deja de avisar transferencias, los clientes con historial no esperan: se les acredita lo que dice el
comprobante y se verifica después. Detalle de decisiones en WORKLOG #1149.

- **Estado del banco** — `_bankInboundState(cfg)`: `down` si `Config['advanceLoad'].forceUntil` (a mano), si la consulta al banco falla
  (`_hgPollFails >= 3`, variables por instancia que mantiene `_hgcashPollTick`) o si no hay `BankMovement` entrante hace `silentMinutes` con
  `minWaiting` clientes distintos esperando. Persistido en `Config['advanceLoadState']` `{downSince, why, kind}`; vuelve con el primer movimiento
  entrante posterior (o, si era por la consulta, cuando la consulta anda; o a las 6 h se re-evalúa).
- **`Comprobante.advance`** (Mixed): `claiming` (reservado, `autoCharged:true`) → `unverified` (acreditado, `reviewStatus:'confirmed'`,
  `reviewResolution:'advance'`) → `verified` (`by` = 'banco' o el agente, `movementId`) | `rejected`; `failed` (5 intentos sin poder cargar: vuelve al
  camino normal) y `skipped` (no cumplía: sigue el camino normal). Reference de plata: `vip-adv-<comprobanteId>` (está en la tabla de §4.4).
- **Por qué no se carga dos veces:** el comprobante adelantado queda `autoCharged` ⇒ `hgcashMatchFromMovement` / `hgcashAutoCarga` /
  `_hgcashRecoveryPass` no lo toman; cuando la transferencia llega queda `pending` "sin match" y `_advanceReconcile` la consume con el candado
  `HgcashCharge` (misma `chargeKey` que usaría la carga normal).
- **Config** `Config['advanceLoad']`: `enabled` (default true), `capArs` 50000, `waitMinutes` 3, `maxOpenArs` 2000000, `silentMinutes` 12,
  `minWaiting` 5, `forceUntil`. Se escribe POR CAMPO (`Config.updateOne({ key: 'advanceload' }, { $set: { 'value.x': … } })`).
- **Confianza:** `User.receiptTrusted {at, by}` se pone al verificarse una adelantada y se borra con un rechazo; `_receiptTrust` (#1010) la acepta en
  lugar de los 7 días / 5 cargas. `autoLoadOff` + `fraudReview.watch` = alerta (No llegó, o rechazo `duplicado` en Cargas pendientes).
- **Retiros:** `_withdrawFraudGate` frena con una adelantada `claiming`/`unverified`; `_advanceVerify` devuelve esos retiros a `fraudRecheck`.
- **Panel:** `GET /api/admin/api-failures` suma `adv` (estado + config) e ítems `kind:'advance'`; `POST /api/admin/api-failures/:id/advance`
  `{verdict:'ok'|'reject', note}`; `POST /api/admin/advance-load/config` (sólo admin). Front: `_advPanelHtml`, `_advItemHtml`, `advVerdict`,
  `advSaveCfg`, `advForce` (admin.js).
- **Soporte adelantado:** `_supportQuickReply('problema')` → (carga: `_supportReceiptDiagnose`, #1148) → `_supportPayoutDiagnose` /
  `SUPPORT_PRE_TEXTS` (mensaje con `metadata.kind:'support_pre'`) → recién después `_supportHandoffNow`. `_supportPreActive(userId)` (30 min) hace que
  un handoff de la IA sea DIRECTO en `_supportBotRun` (no vuelve al botón) y le pasa `askedHuman` al prompt (`supportBot.userFactsText`).
- **Trampas:** (1) un flujo nuevo que acredite sin ver la transferencia tiene que dejar `Comprobante.advance`; (2) no sacar `autoCharged:true` de la
  reserva (es lo que evita la doble carga); (3) el cierre diario todavía no distingue las adelantadas sin verificar (figuran como carga sin entrada
  del banco hasta que se verifican); (4) test `scripts/test-advance-load.js`.

### #1150 — cierre y comprobante trucho
- **Cierre:** `_closeReconcile` clasifica cada Transaction `advance_hgcash` del día por `Comprobante.advance` (entró ese día / otro día / sin
  verificar / no llegó) y busca las transferencias de HOY que pertenecen a adelantadas de otro día. Causas `adv_pend`, `adv_perdida`,
  `adv_otro_dia`, `adv_entro_hoy`. `_closeApply`: `ingresosTotal` resta `adelantadasPerdida`; `resultadoCaja`, `difIn` y `diferencia` usan
  `_advNet = adelantadasFuera − adelantadasEntraron`. `_closeCheck` agrega el control `adelantadas`. `_advanceCloseRecalc` recalcula cierres
  finalizados cuando cambia una adelantada.
- **No llegó:** `_advanceReject(c, by, note, {close})` → `_advanceOtherAccount` (vínculo por `duplicateOf`, tras re-correr `_dupAccountCheck` sin
  datos del comprobante) → `_advanceCloseAccount` = `_blockUserAccount` + `_phoneBanUser`. Devuelve `{closed, other, phones}`.
- **`phone_bans`** (colección cruda, llave `tail` = últimos 10 dígitos): `_phoneBanned` en `generateAndSendOTP`, `_phoneConfirmNoSms`,
  `POST /api/auth/register` y `/api/auth/quick-entry`. `_phoneUnbanUser` al desbloquear. Un camino NUEVO que acepte un celular tiene que consultarla.

### #1151 — revisión (reglas que no hay que perder)
- La transferencia que entra se ofrece PRIMERO a la adelantada (`_advanceTakeMovement` en `hgcashMatchFromMovement`); `hgcashAutoCarga` no
  carga otro comprobante del mismo cliente y monto mientras haya una adelantada sin verificar (lo cierra `duplicate`).
- `_advWaitingQ` y `_advanceCredit` exigen `matchedMovementId: null`; `_depositReviewTick` no confirma `advance.status:'claiming'`; la
  adelantada `failed` vuelve `reviewStatus:'pending'`.
- `_advanceMovementFits`: match normal + fecha del banco cercana al comprobante. `_bankInboundState` devuelve `lastInAt` y el tick acota los
  candidatos a la caída.
- `phone_bans`: sólo números propios (actual + SMS); corta `register` / `verify-phone` / número nuevo.

### #1152 — segunda revisión (reglas vigentes; pisan lo anterior donde difieran)
- **Cuándo se adelanta:** consulta al banco fallando (`kind:'poll'`) o `forceUntil` (dueño). El silencio (`kind:'silence'`) sólo deja
  `advanceLoadState.suspectAt/suspectWhy` + alerta, salvo `silenceAuto`.
- **Verificación sola:** `_advanceMovementFits(c, m, hg, ks)` = match normal + `_advFromKnown` + `m.date` ≤ `advance.creditedAt` + 2 min.
  Tardía ⇒ `_advanceFlagLate` (`advance.lateMovementId`, cliente en `watch`). `_advanceVerify` reserva `advance.movementId` ANTES de tomar el
  `BankMovement`; `_advanceRepair` termina lo cortado (`advance.hookAt`). 96 h sin transferencia ⇒ `_advanceReject(..., {noClose:true})`.
- **Cierre:** grupos mismo día / otro día / pend / perdida / **mano** (verified sin movementId: no sale de la caja, `adv_mano`, no da OK).
- **Permisos:** ajustes y forzado = dueño (`OWNER_ONLY_MUTATIONS`); Llegó / No llegó = admin, depositor, cajero, con nota; Trucho = admin.
- **#1153:** la IA de soporte recibe `advancePending` (cliente con una adelantada sin verificar) como DATO INTERNO: al cliente nunca se le dice ni se le
  insinúa que su carga se acreditó sin revisar (ni la IA, ni 1girox, ni avisos). `_supportPayoutDiagnose` volvió a funcionar (en #1152 un comentario en medio de la línea anulaba el `return`).
- **#1154:** `_bonusVigenteOf(userId)` = qué bono lleva la próxima carga (sólo lectura, mismo orden que `resolveAutoBonus`); la usan
  `/api/bonus/vigente` (app) y la IA de soporte (`bonusNow`). Si cambia el orden de `resolveAutoBonus`, cambiar esa función.

## 🏛️ Bancos: cuentas hgcash, Finpro, bancos automáticos y rotación (#1160, 2026-11-20 — réplica de AUTOREEMBOLSOSjygactivo #194–#216)

**Claves de `Config`:** `hgcashAccounts` `{accounts:[{key:'a1'..,label,tokenEnc,secretEnc,titular,bank,cbu,alias,accountName,apiAccountId,incomingEnabled}],activeKey,incomingMode}` ·
`finproAccounts` (ídem: apiKey/apiSecret/webhookSecret cifrados, `account`, `fromCvu`, `extraCvus`, `baseUrl`) · `finpro` `{enabled,mode}` ·
`bankProvider` (`hgcash`|`finpro`: por dónde SALEN los retiros) · `bankShown` (`hgcash`|`finpro`|`manual`: qué cuenta VE el cliente) ·
`bankRotation` (+ `bankRotationLock`, candado de 5 min; `bankRotationLap`, vuelta del día). `hgcashCredentials` (una sola cuenta) quedó como
origen de la migración a `a1`: no se borra ni se escribe más salvo por los endpoints viejos `/api/admin/hgcash/credentials`, que ahora escriben en cuentas.

**En memoria (cada instancia recarga cada 15 s):** `_hgAccounts` / `_hgActiveKey` (`_loadHgcashCredentials`) y `_fpAccounts` / `_fpActiveKey`
(`_loadFinproCredentials`). Lectura y guardado ESTRICTOS (`_cfgStrict`, `_cfgSetStrict`, #1012).

**Cargas:** hgcash → `POST /api/hgcash/webhook` (acepta el secreto de cualquier cuenta: `_hgcashWebhookSecretEntries`) + `_hgcashPollTick` (todas
las cuentas). Finpro → `POST /api/finpro/webhook` (firma por cuenta; la cuenta se reconoce por CVU) y, si no llegó el aviso, verificación del
comprobante (`_finproVerifyComprobante`, desde `hgcashMatchFromComprobante`). Los dos crean `BankMovement` (`provider`, `accountKey`) y terminan
en `hgcashAutoCarga`. **`_hgMovementAutoOff(m)`** es el único punto que decide "esto no se carga solo" (banco apagado, cuenta pausada, modo
"solo la en uso") y cubre los dos bancos; `hgcashAutoCarga` lo revisa al entrar. Si el cliente transfirió a una cuenta que no es la en uso, la
nota interna lo dice. Un `BankMovement` sin `provider` es de hgcash.

**Retiros:** `_payPendingPayout(id, actor, baseUrl, opts)` → banco = `opts.provider` (pagar ESTE retiro por el otro) o `getBankProvider()`.
Finpro: `_payPayoutViaFinpro` (un lote por retiro, `fpProcessId`; nunca se reenvía un lote sin respuesta: se consulta con `_finproSyncPayout`).
El pago recuerda banco y cuenta (`paidVia`, `hgAccountKey` / `fpAccountKey`) y toda consulta posterior usa `_hgTokenFor` / `_fpCtxFor`.
`handlePayoutStatusWebhook(p, provider)` atiende a los dos: un estado de un banco no toca un pago del otro (y un DONE cruzado dispara
"POSIBLE PAGO DOBLE"); en Finpro un ERROR sólo actúa sobre `paying`. Intento anterior dudoso por el otro banco (`fpAccepted !== false`,
`hgSendUnknown`, `hgStatus:'UNKNOWN'`) ⇒ 409 `needsConfirm`, se paga recién con `confirmOtherBank`. `_pollPayingPayouts` sigue los de Finpro 24 h.
`_payoutBankReady()` = "el banco de retiros puede pagar" (lo usan el pago automático y su reintento).

**Rotación:** `_bankRotationTick` cada 2 min (candado atómico entre instancias). Rota la cuenta en uso del banco que ve el cliente por caída
(`failChecks` controles seguidos) o tope día/mes de lo ENTRADO (hora Argentina; los movimientos sin `accountKey` cuentan para la cuenta `a1`/en uso
según la fuente). Usa `_hgActivateAccount` / `_fpActivateAccount`, los mismos caminos del botón. Avisa por `bankAlert` (alerta en el panel).

**Rutas del panel** (todas después de `authMiddleware`): `/api/admin/hgcash/accounts*`, `/api/admin/finpro/{config,accounts*,balance,diag,verify}`,
`/api/admin/banks`, `/api/admin/bank-provider`, `/api/admin/bank-rotation`, `/api/admin/bank-in-use`. Dueño: ver `OWNER_ONLY_MUTATIONS`.
**Front:** sección `banksConfigSection` (`loadBanksConfigSection`). Desde #1176 (owner 2026-12-15: "todo lo que sea BANCO, CBU, etc. se active
desde BANCOS CONFIGURACION") TODO lo de banco / CBU vive ahí, en este orden: 💳 datos de pago que ve el cliente (`cbuBank`…, `loadCBUConfigOnly`;
antes "Configuración CBU" en COMANDOS) → 🪪 CBU por DNI → 🏦 Bancos automáticos → 🟡 hgcash — cuentas → 🏦 Banco automático (hgcash)
(`hgcashConfigForm` + reenvío `hgcashFanoutBox`, `loadHgcashConfig`) → 🔁 Rotación → 🟣 Finpro (+ verificar transferencia) → 🏦 Movimientos del
banco (`hgcashMovementsPanel`; el refresco en vivo `_hgcashPanelVisible` mira `banksConfigSection`) → 🏦 Banco con fallas + historial
(`bankOutageForm`, `loadBankOutage`). COMANDOS conserva la 🎰 API de 1girox (`giroxCredBox`, la carga `loadCBUConfig`: es la plataforma de
juego, no un banco) y un aviso 🆕 con link. Sección solo para el admin general (menú + `switchSection`): `comunidad` ya no ve en solo lectura el
CBU ni el banco con fallas (ningún otro rol veía COMANDOS). Barra `bankInUseBar` en ⚡ Cargas automáticas (`loadBankInUse`), cartel del retiro
en el chat (`loadPayoutBanner` / `payPayout(id, confirmOtherBank, provider)`).
**Tests:** `scripts/test-finpro-accounts.js`, `test-finpro-webhook.js`, `test-bank-rotation.js` (recortan bloques reales de server.js por marcadores
de texto: `const FINPRO_DEFAULTS = `, `async function _banksPayload() {`, `const _finproLastProcessByCvu = `, `const BANK_ROT_DEFAULTS = `…).

### Cuenta en uso: cambio manual y registro (#1161)
Cualquier rol del panel menos `comunidad` cambia la cuenta que ve el cliente con el botón fijo "🏦" (`bankQuickChip`, `admin.js`) →
`POST /api/admin/bank-in-use` (`_bankCanSwitch`). Todo cambio MANUAL (ese botón, la barra, o "USAR ESTA" en las cards de hgcash/Finpro)
queda en `Config['bankSwitchLog']` vía `_bankSwitchLog` (quién, rol, hora, de cuál a cuál); se lee con `GET /api/admin/bank-in-use/log`.
Un camino nuevo que cambie la cuenta en uso a mano tiene que llamar a `_bankSwitchLog`.

## 🛑 Pagos de retiros: candado anti pago doble, VERIFICANDO y salidas por fuera de la app (#1163–#1165, 2026-11-22 — réplica de AUTOREEMBOLSOSjygactivo #219–#221)

**El problema:** la idempotencia del banco sólo vale dentro de UNA cuenta (externalID en hgcash, process_id en Finpro). Con 3 cuentas
por banco, dos bancos y rotación, un reintento puede salir por otra ruta y pagar dos veces.

**Caminos que mandan plata al banco:**
| Camino | Envío | Candado |
|---|---|---|
| `_payPendingPayout` (botón Pagar, Pagos a confirmar y el pago AUTOMÁTICO: al pedir el retiro, `_payoutFraudRecheckTick`, `_payoutAutoRetryTick`) | `hgcashPay.createCashOut({ token })` | `_payoutVerifyBlock` → `_payoutResendGuard` → reclamo → `_payoutNoteSend` → envío → `_payoutNoteResult` |
| `_payPayoutViaFinpro` (sólo se llama desde el anterior) | `finpro.createCvuTransfer` | ídem |
| `_refundBelowMinMovement` (devolución de una carga bajo el mínimo) | `createCashOut`, externalID `refund-<movementId>` | no es un retiro: sin candado; su salida se clasifica `own` |
| Gastos por API | `createCashOut`, externalID `gasto-<id>` | ídem (`_gastoAmbiguous` / `_gastoPayingTick` propios) |

**`_payoutResendGuard`** devuelve `null` (se puede mandar) o `{ http: 409, body }` con `alreadySent` (nunca se paga), `wait` + `retryInSec`
(esperar) o `needsConfirm` (una persona confirma con `confirmOtherBank: true`). Orden: 1) salida ligada al retiro; 1b) salida `unknown`
igual desde que se pidió; 2) salida igual desde el primer envío; 3) otra cuenta/banco: espera de 2 min y confirmación si no hubo rechazo claro.

**Pago automático:** actor `PAYOUT_AUTO_ACTOR`, nunca pasa `confirmOtherBank`. Ante `needsConfirm` / `alreadySent`,
`_payoutGuardAutoHold` lo deja en Confirmación de pagos y avisa al cliente; `_payoutAutoFailNote` no duplica esa nota.

**VERIFICANDO:** `PendingPayout.verifyUntil` + `status:'failed'` + `hgSendUnknown:true`. `_payoutVerifyLeft(p)` = segundos que faltan.
Lo cierra el aviso del banco (`handlePayoutStatusWebhook`, rama `_wasUnknown`; el aviso de MOVIMIENTO de salida también lo dispara) o el
vencimiento de la ventana.

**Salidas del banco:** `BankMovement.outKind` = `payout` | `own` | `unknown` (hgcash, al entrar el aviso; Finpro en `_finproIngestLedger`).
`payoutId` guarda el id del retiro SIN el sufijo `-rN`. `_alertUnknownOutbound` sólo avisa de las `unknown` que coinciden con un retiro abierto.

**Trampas:**
- Un camino nuevo que pague un retiro tiene que repetir la secuencia de la tabla. `scripts/test-payout-guard.js` cuenta los
  `createCashOut` / `createCvuTransfer` del archivo y falla si aparece uno nuevo sin revisar.
- Un flujo propio nuevo que saque plata por hgcash necesita un prefijo de externalID en `_CAJA_OUR_EXT`; si no, su salida se clasifica
  como retiro (`payout`) con un `payoutId` que no existe.
- No aflojar la espera de 2 min ni tratar un envío sin respuesta como "rechazado".

### Webhook saliente `visita` (#1166)
Opcional por destino (`events.visita`). `_notifyVisit(req.user, {installed})` se llama desde `/api/auth/verify` y `/api/activity/ping`;
reclama `User.lastVisitWebhookAt` (una cada 30 min por jugador, atómico) y recién ahí hace `outboundWebhook.notify('visita', …)` con
`eventKey` `visita_<userId>_<ms>`. Body igual al resto + `visit: { installed }`. Solo rol `user` y con sesión; si ningún destino lo pidió
no toca la base. Un punto nuevo de "el jugador abrió la app" llama a `_notifyVisit`.

## 💸 ¿De qué CUENTA salen los retiros? (#1168 + #1168c, 2026-11-25 — réplica #223 / #223c de AUTOREEMBOLSOSjygactivo)
**Dos niveles distintos:** el PERFIL (`a1…` de `Config['hgcashAccounts']`, `f1…` de Finpro) y, sólo en hgcash, la CUENTA REAL que debita ese
perfil (un token puede ver varias en `GET /accounts`).
- **Cuenta real de un perfil hgcash** — `_hgPickApiAccount(perfil, lista, moneda)` → `{ pick, how }`: `pinned` (perfil.`payAccountId`, fijada
  a mano) > `only` (el token ve una sola) > `cbu` > `name` (#1168c: primero titular IGUAL en forma compacta `_psNorm` — titular, accountName y etiqueta —; después titular CONTENIDO
  por palabras enteras `_hgNameContains` — solo titular y accountName, nunca la etiqueta —; siempre UNA sola coincidencia) > `id`
  (accountId guardado) > `guess` (primera en pesos operativa: lo de antes). `resolveHgcashAccountId({acct})` la usa; con `guess` y varias a
  la vista no escribe el `accountId` del perfil. `_hgLastApiPick` (Map por key) = lo último resuelto, para `_hgDebitNote(key)` en la nota del
  pago. Lecturas (consulta periódica, saldo, cierre, diagnóstico): `_hgApiAccountOf(lista, perfil)` (null si habría que adivinar ⇒ criterio viejo).
  Token nuevo en un perfil: `_hgTokenAccountId(perfil, v)` (null si ve varias y no se identifica) y `payAccountId = null`.
- **Qué perfil paga** — `Config['payoutSource'] = { mode, fixed }` (estricto al guardar): `active` (default: la cuenta EN USO del banco de
  `getBankProvider()`), `fixed` (`'hgcash:a2'` / `'finpro:f1'`), `richest` (la de más saldo entre TODAS las que pueden pagar; si ninguna
  alcanza el monto → error antes de tocar nada; si no se lee ningún saldo → la cuenta en uso). `_paySlots()` = cuentas que hoy pueden pagar;
  `_paySlotInfo(slot)` = saldo + cuenta real (caché 20 s; 8 s al pagar). `_payoutPickSource(body, monto, retiro)`: `body.source` > `body.provider` > modo.
  #1168c en `richest`: un reintento cuyo envío anterior no quedó `rejected` vuelve por la MISMA cuenta (`why:'retry-same'`) si sigue en
  `_paySlots()`; y un perfil hgcash sin secreto de webhook queda fuera de la elección si otro perfil tiene secreto (`_paySlotNoWebhook`,
  `noWebhook` en el payload).
- **Dónde se aplica** — `_payPendingPayout` (lo usan `POST /api/admin/payouts/:id/pay` y el pago AUTOMÁTICO): valida el pedido, resuelve la
  fuente y la deja en `req._paySrc`; hgcash usa `_hgKeyPay = req._paySrc.key || _hgActiveKey` con el token y el perfil de ESA key;
  `_payPayoutViaFinpro` usa la cuenta de `req._paySrc.key`. El candado (`_payoutResendGuard` / `_payoutNoteSend`) recibe esa key y el pago la
  guarda (`hgAccountKey` / `fpAccountKey`) + `hgDebitAccountId` (cuenta real de hgcash).
- **Frenos propios de este repo:** `_payoutAutoJump` (el automático no cambia solo de cuenta con `fixed`/`richest` si ya hubo un envío ⇒
  revisión de una persona; con `retry-same` no salta: vuelve por la misma); cuenta elegida que ya no está ⇒ error (nunca cae a la en uso).
- **Cuenta REAL en el candado (#1168c, réplica #223c):** UN solo campo, `PendingPayout.hgDebitAccountId` (el origen lo llama
  `lastSendAccountId`: no duplicar). `_payoutResendGuard(payout, banco, perfil, cbu, confirmado, realAccountId)`: "misma ruta" = mismo
  banco + mismo perfil + misma cuenta real; mismo perfil con otra cuenta real ⇒ espera de `PAYOUT_RESEND_COOLDOWN_MS` y después
  `needsConfirm` si el anterior no quedó `rejected`. `_payoutNoteSend(…, realAccountId)` la deja en el `sendLog`. El reintento por 403
  reescribe `hgDebitAccountId`. Finpro no pasa cuenta real. Un envío viejo sin el dato se comporta como antes.
- **`resolveHgcashAccountId({ acct })` (#1168c):** con perfil fijado NO usa el respaldo "último movimiento" (devuelve null ⇒ el pago
  responde 400). Sin perfil (token de AWS) el respaldo sigue.
- **Respuesta del pago:** `paidFrom` (banco · cuenta + nota de la cuenta real) ⇒ el panel muestra "SALIÓ POR …" escapado.
- **Endpoints:** `GET /api/admin/payout-sources[?fresh=1]` (quien paga retiros; `canEdit` = dueño) · `POST /api/admin/payout-sources`
  `{mode, fixed}` y `POST /api/admin/hgcash/accounts/:key/pay-account` `{accountId | ''}` (sólo el dueño, `OWNER_ONLY_MUTATIONS`).
  `GET /api/admin/payouts` suma `payFrom`, `paySources`, `payFromReady`, `otherAccount`.
- **NO siguen `payoutSource`:** devolución bajo el mínimo (sale por la cuenta por la que entró), gastos por API (cuenta en uso), bajadas.
- **Trampas:** el test recorta server.js entre `const _hgLastApiPick = new Map();` y `async function _payoutSourcesPayload(` (no renombrar);
  `_psNorm` NO es `_normName` (este deja espacios y lo usa el matcheo de comprobantes); `_payoutAutoJump` mira `src` ANTES que
  `PAYOUT_AUTO_ACTOR` (el sandbox de `test-finpro-accounts.js` no lo tiene). Test: `node scripts/test-payout-source.js`.


## 🎉 Bono general de carga (#1171, 2026-12-04 — réplica #267/#268/#270/#270b de BUFFALOGIROX)

- **Config:** `Config['generalDepositBonus'] = { enabled, pct, capArs, excessPct, untilDate:'YYYY-MM-DD', rolloverX, maxBalanceArs }` →
  `getGeneralDepositBonusConfig()` (`active` = prendido + % > 0 + antes de las 23:59:59 ART de `untilDate`). Default APAGADO; para activarlo la
  fecha es obligatoria (máx. ~3 meses) y se apaga sola. Panel: COMANDOS → Bonos automáticos → tarjeta "🎉 Bono general de carga" (`#genBonusBox`,
  `loadGeneralDepositBonusCfg` / `saveGeneralDepositBonusCfg`). `GET/POST /api/admin/general-deposit-bonus` (POST sólo `role==='admin'` y en
  `STAFF_DENY_MUTATIONS`; el rollover propio se valida contra `bonus.multipliers` de 1girox al guardar, con config FRESCA `getPlatformConfig({force:true})`:
  si no se puede consultar, no se guarda). **#1171b: APAGAR nunca falla** — `enabled !== true` guarda `enabled:false` con la config anterior, sin
  consultar a 1girox ni validar campos (antes un rollover viejo o 1girox caído daban 400 y el bono seguía regalando).
- **Dónde entra:** al FINAL de `resolveAutoBonus` (los 3 caminos de carga: `_agentDepositHandler`, `_hgcashCreditToPlatform`, `_advanceFinish`).
  Primero se calcula lo que daría la cadena de siempre (1ª carga → historia → instalar → código → 2ª carga → ruleta → lote → carga automática)
  SIN liquidarla; después `_generalBonusFor(user, monto, bonoDeLaCadena, {blocked: blockWelcome, platform})` (nunca reserva nada; #1171b: carga a
  una plataforma que no es 1girox ⇒ sin general; los 3 caminos pasan `opts.platform` a `resolveAutoBonus`). Un bono de la cadena que da $0 se
  devuelve sólo si reservó algo (`c.reserved !== false`: el revert de un lote "todas las cargas" restaría un uso que nunca se sumó). **Va el mayor**: si el
  general gana, la cadena se devuelve con `revert()` (sigue pendiente; un lote de "todas las cargas" trae `reserved:false` y no se toca) y el
  resultado es `source:'general_deposit_bonus'`, `revert` vacío, `mult` (rollover propio o null). Empate ⇒ la cadena. Nunca se suman.
- **Monto:** `_generalBonusAmount` (pct hasta `capArs` + `excessPct` del resto) → `_capGift` (tope único por regalo, `Config['giftMaxArs']`) →
  límites `bonus.fixed_min/fixed_max` de 1girox (debajo del mínimo ⇒ sin general; arriba del máximo ⇒ recorte). La lectura de `GET /config`
  tiene el mismo tope de 3 s que el saldo (#1171b): sin respuesta ⇒ como sin límites y rollover global. NO usa `Config['bonusCap']`:
  el tope/resto propios del general reemplazan a ese, como el tope propio de un lote.
- **Bloqueos (anti-estafa):** cuenta secundaria (corta antes, como todo bono), `blockWelcome` (CBU de otra cuenta, teléfono/celular/notificaciones
  compartidas, registro abierto no fiel en la 1ª carga, marcas), y además `isBlocked`, `fraudFlags`, `fraudReview.status==='watch'` (fail-closed).
- **Saldo máximo (#268):** con `maxBalanceArs` > 0 y SOLO si el general iba a ganar, una lectura `girox.getUserBalance({fresh:true})` con tope
  `GENERAL_BONUS_BALANCE_TIMEOUT_MS` (3 s). Saldo ≥ tope ⇒ queda la cadena + nota; sin respuesta ⇒ el general va igual + nota "sin revisar".
- **Rollover:** `_depositWithBonus(..., bonusAmount, { bonusMultiplier })` — sólo para 1girox; reemplaza `_bonusMultiplierFor` (el global).
  La carga adelantada lo guarda en `advance.bonusPlan.mult` para el reintento (y, #1171b, sus avisos en `advance.bonusPlan.genNotes`, que se emiten
  en el intento que acredita; la Transaction del bono lleva `metadata.rolloverX` y si el general no entró sale el aviso "NO entró", igual que el banco).
- **Notas internas:** `auto.genNotes` (skipped / unchecked / rangeMin / rangeClip) las emite `_emitGeneralBonusNotes(user, auto, aplicado)` cada
  llamador con la carga YA acreditada.
- **Carga manual:** un bono tipeado por el agente MAYOR que el general gana (no se consume nada del cliente); con el general aplicado no se
  limpia el premio del fueguito; la Bonificación queda con `metadata.source:'general_deposit_bonus'`. Contra los demás bonos automáticos sigue
  mandando el automático. **#1171b:** si 1girox devuelve `duplicate` (`_genDup`), el general de ese intento NO se registra (ni Transaction de bono
  ni `bonus` en la carga ni avisos del general): sólo queda la nota de DUPLICADO.
- **Banco: acreditada con error local (#1171b, réplica #270c de BUFFALOGIROX):** en `_hgcashCreditToPlatform` `charged = true` va apenas 1girox
  confirma; si después falla la base, el catch deja el movimiento `auto_charged` con `chargeError` (NUNCA `needs_review`, que se puede reasignar),
  el comprobante confirmado y una nota "NO la cargues de nuevo". Sin `transactionId`, el cierre diario lo marca.
- **Carga del banco `duplicate` (#270b):** en `_hgcashCreditToPlatform`, si 1girox devuelve `duplicate` y `wagering.bonus` informa el MISMO bono
  (con o sin el resto arrastrado) ⇒ normal. Si difiere o no lo informa (`_hgDupUnsure`) ⇒ se registra el informado (tope: el calculado) o $0,
  se devuelve la reserva (los pendientes siguen vivos) y queda un aviso para revisar en 1girox. Vale para TODAS las fuentes de bono.
- **Decisiones del owner (BUFFALOGIROX 2026-12-04, se mantienen):** un general con rollover sobre un bono activo lo pisa (1girox; acá el
  `bonusCarryOver` del #1040 le suma el resto); se aplica a toda carga manual, también las "sin transferencia".
- Test: `node scripts/test-general-bonus.js` (recorta `_generalBonusFor` y lo corre con 1girox/DB simulados + candados).

## 🌐 Landing única para varias páginas (#1172, 2026-12-04)

- **Contexto:** el mismo zip corre en varias AWS, cada una con SU base y SU dominio (`SITE_URL`): picaroja.com, rapidogirox.com, picarojaok.com.
  Una campaña existe en UNA sola. La landing de Vercel (`landing/`) es la misma para todas.
- **Elección del servidor (landing):** lista `BACKENDS` arriba del script (orden = prioridad). Con código (`/CODIGO`, `?p=`): `GET
  /api/landing/campaign-exists?c=` a todos en paralelo (4 s) → `pickBackend(list, answers, done, hostname)`: primero ACTIVO en orden de la lista
  (decide antes si los de arriba ya contestaron) > primero que existe > regla del dominio (`hostBackend`: rapido/autogirox ⇒ rapidogirox.com) >
  `BACKENDS[0]`. Sin código: regla del dominio o `BACKENDS[0]`. Todo lo que habla con el servidor va dentro de `onApi(fn)`. `?api=` sólo de la lista
  (o el de prueba #553) y no pregunta.
- **Endpoint:** `GET /api/landing/campaign-exists` (server.js, antes del vanity `/:code`; CORS abierto sin credenciales; `landingExistsLimiter`):
  `Campaign.findOne({ code })` → `{ exists, active: isActive }`. Nada más.
- **Sin códigos repetidos entre páginas:** `POST /api/admin/campaigns` llama a `_siblingCheckForCreate(code, req)` (bloque `// >>> #1172 SITIOS
  HERMANOS` junto a `getPublicBaseUrl`): pregunta a las otras páginas (`Config['siblingSites']` > env `SIBLING_SITES` > default, sin el dominio
  propio) → 409 "Ese código ya existe en <dominio>: usá otro." / sin respuesta en 4 s ⇒ crea igual con `siblingWarning`. Panel: tarjeta 🔗 Otras
  páginas (`/api/admin/sibling-sites`, sólo admin general). Si igual queda un código en dos páginas, gana la primera de `BACKENDS`.
- **Página nueva:** una línea en `BACKENDS` (y volver a subir la landing) + env `SITE_URL` en su AWS + sumarla en 🔗 Otras páginas / `SIBLING_SITES`
  si las demás no usan el default.
- **#1172b:** prioridad = `orderBackends` (la página del dominio de la landing, rapido/autogirox, va PRIMERA; si no, `BACKENDS`). Una elección sin
  ningún "activa" es PROVISORIA (`pickIsSure`): si el alta da "Código de pauta inválido", `repickApi` pregunta de nuevo UNA vez y `doSignup` reintenta
  ahí. `localStorage.girox_signed` = `[{ base, username }]` (POR página; valor viejo = la página del dominio o `BACKENDS[0]`): el cartel "Ya tenés tu
  cuenta", `/api/landing/touch` y "Entrar" corren dentro de `onApi` sólo con registro en el servidor elegido. Servidor: `campaign-exists` con
  `no-store` y límite 300/min por IP; `_siblingOwnHosts` = `SITE_URL` + Host real (nunca el fallback de `getPublicBaseUrl`); pedidos a las otras con
  `maxRedirects: 0`, sin TLDs internos; `POST /api/admin/sibling-sites` sólo el dueño (`OWNER_ONLY_MUTATIONS`). `INGRESO` existe en todas las páginas.
- Test: `node scripts/test-landing-multisite.js`.

## 🪪 CBU por DNI (#1173, 2026-12-06 — réplica #242 / #242b de AUTOREEMBOLSOSjygactivo; APAGADO de fábrica)

**Qué hace.** A los clientes cuyo DNI cae en un rango (`Config['dniCbu']`: `desde`–`hasta`, los dos incluidos) o a los que el equipo marca a mano
(`User.cbuMode:'special'`), la app y el botón CBU les muestran un **CBU especial** en vez del de todos. Esa cuenta NO tiene carga automática: lo
que entra ahí se acredita a mano. Sin DNI, DNI fuera de rango o `cbuMode:'normal'` ⇒ el CBU de siempre.

**Piezas.**
- `src/services/dniCbu.js` — reglas puras (sin base): `dniFromIdDoc` (SIEMPRE el DNI, nunca CUIT/CUIL), `decide`, `planApply` (jerarquía manual >
  banco > comprobante, sin pisar; "otro documento" aparte), `docFromMovement`, `docFromComprobante`, `destIsSpecial`, `parseConfig` /
  `normalizeConfig`, roles por lista de permitidos (`ROLES_VIEW` admin / depositor / withdrawer / cajero; `ROLES_MODE` admin / depositor / cajero;
  admin general para todo lo demás).
- `server.js`, bloque `// ===== #242 CBU POR DNI` … `// ===== fin #242 CBU POR DNI =====` (los tests lo recortan por esos comentarios).
- `User`: 19 campos `select:false` SIN default (`dni*`, `cbuMode*` y, desde #1177, `cbuShown*`). `BankMovement.fromCUITSource` (marca
  `coelsa:<cuit>` de Finpro). `Comprobante.bankMatchStatus:'special_cbu'` (+ `dniCbuAcct` / `dniCbuCbu`, #1177). `Transaction` índice parcial
  `dniCbuAcct_ts` (#1177).

**Llave (distinto del origen: acá no hay `featureFlags`).** `Config['dniCbu'].enabled`. `_dniCbuKeyOn()` = lectura estricta con memoria de 30 s por
instancia (si la base no contesta conserva lo último; sin lectura previa = apagado). `_dniCbuActive()` = llave + config completa. Rutas:
`GET /api/admin/dni-cbu/state` (roles que ven; solo `on`), `GET|POST /api/admin/dni-cbu/config` (admin general; POST solo el dueño — sin corte
FEATURE_OFF porque la tarjeta ES la llave), y con corte FEATURE_OFF: `GET …/user/:userId`, `POST …/user/:userId/mode`, `POST …/user/:userId/dni`,
`POST …/backfill`.

**Qué CBU ve el cliente.** Un solo punto: `_cbuForUser(userId)` → `{ cbu, special, why, acctKey }`. Lo usan `GET /api/config/cbu`, `POST /api/cbu/request`,
`POST /api/admin/send-cbu` y `POST /api/messages/welcome`. Cualquier falla ⇒ el CBU de todos. La respuesta al cliente no lleva marca ni DNI.

**De dónde sale el DNI.**
1. **Banco** — `_hgcashCreditToPlatform` (carga automática) llama a `_dniCbuLearnFromMovement` sin `await`. Vale solo si `_dniCbuAutoLinked`:
   movimiento `auto_charged` ↔ comprobante LEÍDO de ese cliente vinculado en las dos direcciones, `reviewResolution:'auto'`, sin
   `trustedFallback` ni `advance` (acá no existe `chargeSource`; el server lo pone sintético). hgcash: `fromCUIT` del aviso. Finpro: solo con
   la marca `fromCUITSource` (documento consultado a Coelsa) o consultando a Coelsa el CVU de origen.
2. **Comprobante** — con la función activa a la IA se le piden `documento_origen` / `documento_destino` (`PROMPT_DOCS`). Se aprende solo si la
   transferencia es HACIA una cuenta nuestra, el ordenante no somos nosotros y la lista de documentos propios se pudo leer. Los documentos no
   quedan en `rawText` (lista blanca `safeRawText`, #1173c). Si la IA contesta más de un objeto, con documentos pedidos se lee el primero de
   primer nivel que traiga `es_comprobante` (`firstJsonObject`, #1173b/c).
3. **A mano** — admin general, desde el cartel del chat. Recorrida de transferencias anteriores: mismo criterio que (1).
Nunca enseñan: salientes, lo vinculado / cargado / confirmado a mano, cliente de confianza sin leer, carga adelantada, re-lectura de comprobantes.

**Comprobante al CBU especial.** Nace `special_cbu` + `toApiBank:false`, no se busca en el banco con API y pasa directo a "Cargas pendientes"
con nota al cajero (`_DNI_CBU_HAND`: un solo camino, confirmarlo ahí). Al confirmar, la carga se anota en la cuenta del cierre del CBU de
`Config['dniCbu']` (`_dniCbuReviewAccount`, #1173c; el comprobante puede mostrar alias o CBU recortado) — la cuenta especial tiene que estar en
Cierres → Cuentas del cierre (la tarjeta avisa si no). El diagnóstico del soporte (`_supportReceiptDiagnose`) lo trata como revisión manual.

**Hasta 3 cuentas especiales con tope y rotación (#1177, réplica #244).** `Config['dniCbu'].accounts[]` (hasta 3, clave fija por FILA del panel
`s1`–`s3` — una fila vacía en el medio no corre a la de abajo; `cbu`, `alias`, `titular`, `banco`, `limitDay` / `limitMonth` en pesos o null,
`paused`) + `onAllFull` (`normal` = todas llenas ⇒ esos clientes ven el CBU de todos, `why:'full'`; `restart` = otra vuelta: tope DIARIO × vuelta,
el MENSUAL es duro). Lo guardado con la forma vieja (una sola cuenta arriba) se lee como `s1` sin topes; el valor nuevo repite arriba (`cbu`,
`alias`, …) la 1ª cuenta SIN pausar (lo que lee un server viejo; también `loadDniCbuNewState()` solo mira `active`). `dniCbu.pickAccount(cfg, usage)`
elige SIN estado la primera sin pausar que no llegó al tope; `_cbuForUser` la muestra y la anota en `User.cbuShownKey` / `cbuShownCbu` /
`cbuShownAt` (select:false, sin esperar, condicional). **Lo cargado:** `_dniCbuDepositAcct(user, null, null, { reviewId })` en
`_agentDepositHandler` (la ÚNICA carga a mano: la usan `/api/admin/deposit`, el Confirmar de "Cargas pendientes" y la carga de prueba), ANTES del
`Transaction.create`, marca `metadata.dniCbuAcct` + `dniCbuCbu`. Acá la carga a mano no declara origen (pregunta "¿En qué cuenta entró la
plata?", que de fábrica dice principal) ⇒ origen null. **A qué cuenta (#1177b, en este orden, siempre por CBU):** (1) comprobante confirmado
vinculado a una transferencia del banco con API (`matchedMovementId`) ⇒ no marca; (2) la cuenta ELEGIDA en "¿En qué cuenta entró la plata?"
(`opts.bankAccount`) es una secundaria activa de Cuentas del cierre: si su CBU es el de una cuenta especial ⇒ esa (segura), si no ⇒ no marca;
(3) comprobante confirmado `special_cbu` (aunque tenga más de 24 h) ⇒ su cuenta (segura); (4) comprobante confirmado con destino reconocible
(CBU ≥ 6 dígitos / alias) que no es especial ⇒ no marca (si es especial ⇒ esa); (5) comprobante especial reciente (24 h) del cliente > la última
cuenta mostrada (solo si le corresponde el especial) > la primera. Principal / sin elegir / cuenta inactiva ⇒ sigue en 3–5. Tampoco marca: staff,
llave apagada, la carga de prueba del tester (`body._testDeposit`, la pone solo `/api/test/deposit`). Después del create:
`_dniCbuUsageTouch()` y, si la marca NO es segura (`!_dcDepAcct.sure`) y `hgcashConsumeOnManualDeposit` consumió una transferencia hgcash
pendiente (la plata entró por el banco con API), `_dniCbuUntagDeposit(txId)` le saca la marca (`metadata.dniCbuSkip:'hgcash'`). **Límite (B2):**
acá nada escribe `metadata.movementId` sobre una Transaction ya creada: un aviso del banco con API que llega DESPUÉS de la carga a mano (sin
transferencia pendiente que consumir) no le saca la marca ⇒ cuenta de más (lado seguro: rota antes). `_dniCbuUsage` agrega hoy / mes ARGENTINO
(`dniCbu.artBounds`) las marcadas `type:'deposit'`, sin `failed` / `cancelled` y sin `metadata.movementId` (índice parcial `dniCbuAcct_ts`);
`usageForCfg` las asigna a cada cuenta por su CBU (cambiar el CBU de una fila arranca de cero). Memoria 20 s (con generación), una lectura a la
vez, 5 s sin reintentar tras un fallo; sin lectura ⇒ la primera cuenta. **Cierre:** `_dniCbuReviewAccount(c)` usa el CBU anotado en el comprobante
(`Comprobante.dniCbuCbu`) y, para los de antes, la cuenta que muestra su destino; si no, la 1ª sin pausar. Cada cuenta especial tiene que estar
en Cierres → Cuentas del cierre (la tarjeta dice cuál falta). Despliegue por tandas: no tocar la tarjeta mientras convivan instancias viejas.

**Sin la lista automática no se aprende (#242c / #242d).** `_dniCbuOwn(cfg).autoOk === false` (todavía no se pudo leer del banco qué documentos
son NUESTROS) ⇒ ni el comprobante ni el banco aprenden (`skip:'own_unknown'`) y la recorrida da 503 `OWN_UNKNOWN` sin avanzar. `_dniCbuOwnAuto`
hace una sola lectura compartida por instancia (`_dniCbuOwnAutoRead`: nunca tira; reintenta al minuto; `failSince` = primer fallo de la racha).
**Trampa:** toda fuente NUEVA de DNI automático mira `own.autoOk`. Lo del banco se recupera con la recorrida; lo de un comprobante no.
`autoOk` / `failSince` / avisos son por instancia.

**Llave y memoria (#1173c).** Lo que ESCRIBE por ruta (modo, DNI a mano, recorrida) lee la llave sin memoria (`_dniCbuKeyOnFresh`). Al apagar, en otra
instancia: ~5 s (memoria de `getConfig`) se sigue mostrando el especial y aprendiendo de cargas / comprobantes; hasta 30 s (memoria de la
llave) sigue contestando la ficha (lectura) y anotándose la marca de Finpro.

**Dueño.** `POST /api/admin/dni-cbu/config` chequea `_isPanelOwner` adentro de la ruta además de `OWNER_ONLY_MUTATIONS` (que compara la URL
recortada en `?` y `#`, #1173c).

**Privacidad.** DNI nunca a la app, a publicistas, a webhooks salientes, a logs en claro (`maskDni`) ni a notas del chat. `StaffAudit` tapa
`dni` / `ownDocs` (`_AUDIT_SECRET_RX`). `comunidad` y publicistas no ven cartel, distintivo ni rutas.

**Panel.** Tarjeta 🪪 en 🏛️ Bancos — Configuración (`dniCbuForm`, solo admin general, guarda el dueño; la carga `loadBanksConfigSection()` — #1175, réplica #245: antes estaba en COMANDOS, que ahora solo conserva el aviso 🆕 con su estado vía `loadDniCbuNewState()`), 3 filas de cuentas especiales con lo cargado hoy / mes y cuál está 🟢 EN USO (#1177), cartel `chatDniCbuBanner` en el chat (dice qué cuenta especial se le mostró; si esa cuenta ya no está configurada dice eso — `dniCbu.shownAccount`, nunca la que hoy ocupa su fila, #1177b) y distintivo en
Usuarios (`cbuSpecial`, lo agrega `_dniCbuDecorateUsers` solo con la función activa). Botones por `data-dc-*`, nada del cliente en un `onclick`.

**Trampa (#1177):** un flujo NUEVO de carga a mano que pueda recibir plata de una cuenta especial tiene que pasar por `_agentDepositHandler` o
marcar su Transaction con `_dniCbuDepositAcct` (si no, esa plata no cuenta para el tope y la rotación se queda corta). La marca solo vale SIN
`metadata.movementId`. La clave de cuenta es la fila del panel: no reordenar las filas en el código.

**Test:** `node scripts/test-dni-cbu.js`.

## ⚠️ Devolución o carga sin respuesta (#1182, 2026-12-16; siempre activo)

Una transferencia termina en carga O en devolución. `BankMovement.opDoubt` (`refund` / `charge`, cada uno `{at, by, n, open, ref}`) recuerda un intento en curso (`open`) o que
pudo haber salido. `charge.used` = la carga ENTRÓ pero no consumió la transferencia (Confirmar por otro monto): `{amount, username}` dice cuál fue.

**Una sola lectura (#1182c):** `_opDoubtManualGate` busca la transferencia en UNA consulta con todos los estados (no partirla en dos). **A la vez (#1182b):** `_opDoubtMark` escribe y devuelve cómo estaba la transferencia en UNA operación (`findOneAndUpdate`, `new:false`): la segunda en escribir ve a la
primera y no llama. Frenar = `_opDoubtBack` (saca su marca; suelta el registro solo si el otro lado no sigue) + devolver el bono / el candado. Un intento abierto hace
menos de 3 min (`OD_FLY_MS`) no se puede confirmar encima. `doubtForce` = movementId confirmados (el 409 manda `doubtId`).

| Con marca de… | Camino | Qué hace |
|---|---|---|
| `refund` | carga a mano `_agentDepositHandler` (`_opDoubtManualGate`, antes del registro compartido y otra vez si éste cambia la transferencia) | 409 `REFUND_UNCERTAIN`, se confirma con `doubtForce` |
| `refund` | `_hgcashCreditToPlatform`, `_advanceVerify` | `needs_review` + nota, sin llamar a la plataforma |
| `charge` | `_refundBelowMinMovement` a mano | 409 `CHARGE_UNCERTAIN`, se confirma con `doubtForce` |
| `charge` | `_refundBelowMinMovement` automática | `needs_review` + nota, sin llamar al banco |
| `refund` | devolver otra vez | sin preguntar: mismo externalID; `duplicate` ⇒ la nota manda a verificar que haya salido |
| `charge` | cargar con la MISMA reference (automática, Confirmar por el mismo monto: `vip-hg-…`) | sin preguntar: la plataforma deduplica |
| `charge` | cargar con OTRA reference (el modal usa una nueva cada vez: **no deduplica**) | a mano 409 `CHARGE_UNCERTAIN`; automática a revisión |
| `charge.used` | devolver / volver a cargar | pregunta diciendo en qué carga se usó; automática a revisión |

Rechazo claro = `_sharedNotCharged` (plataforma) / `_sharedCashOutRejected` (banco). Es independiente de `sharedDoubt` (que solo se escribe con el registro prendido), pero
`_sharedDoubt()` también mira `opDoubt`. Las funciones no tiran: si la base no deja leer o escribir la marca, la CARGA sigue y la DEVOLUCIÓN se frena.

## 🔗 Registro compartido de transferencias entre apps (#1181, 2026-12-16 — réplica #251 de AUTOREEMBOLSOSjygactivo; APAGADO de fábrica)

**👥 Lista de repetidos (solo lectura):** `sharedLedger.event()` copia a `repeats` (TTL 180 días) los avisos de `REPEAT_KINDS`; `repeats()` los junta con
`events` y `groupRepeats` une cuentas por comprobante. Ruta `GET /api/admin/shared-ledger/repeats`. No bloquea ni marca a nadie.

**Base común** (`src/services/sharedLedger.js`, copia exacta del origen; conexión aparte con `BANK_SHARED_URI`, leída al usarla): `transfers` (`_id` =
clave, único = candado), `receipts`, `unlinked` (cargas a mano sin transferencia, 3 días), `people`, `events`, `apps`. Claves: `c:<COELSA>` y
`m:<banco>:<movementId>`; se reclaman todas o ninguna. Titular / CBU / CUIT solo como sha256, con la MISMA normalización en todas las apps
(`_sharedHolderKey` = `_bankFromKey` del origen). Ninguna función tira: `{unavailable:true}` y decide el que llama.

**Llave:** `Config['sharedledger']` `{enabled, mode:'warn'|'block'}` (en minúsculas), lectura estricta con memoria de 30 s; si la base propia falla vale el
último modo. **Nombre de la app:** `BANK_SHARED_APP` > `SITE_URL` > `PUBLIC_BASE_URL` (nunca `getPublicBaseUrl()`, que tiene un dominio fijo).

| Camino | Enganche | Otra app la cargó (`block`) | Base común caída (`block`) |
|---|---|---|---|
| Auto-carga `_hgcashCreditToPlatform` | `_sharedClaim` → `_sharedStopAuto` | `duplicate` + `sharedTakenBy` (solo tomada ⇒ `needs_review`) | `needs_review` + nota |
| A mano `_agentDepositHandler` | `_sharedManualGate` (candidata = `_hgcashManualCandidate`, la que consumiría después) | 409 `SHARED_TAKEN` (`canForce`) | carga con nota |
| Confirmar (Cargas pendientes) | idem, con `_movementId` del comprobante | 409 sin forzar; sin transferencia propia, forzable | carga con nota |
| Adelantada `_advanceFinish` | `_sharedAdvanceClaim` (COELSA leído + titular y monto 24 h) | no se adelanta (`advance.skipped`) | no se adelanta; reintenta al minuto |
| Verificación `_advanceVerify` | `_sharedClaim` | no verifica, movimiento `duplicate`, alerta alta, `advance.sharedTaken` | verifica igual |
| Devolución de menor al mínimo `_refundBelowMinMovement` | `_sharedRefundClaim` → `_sharedRefundStop` | no se devuelve, `needs_review` (también en `warn`) | `needs_review` + nota |

- **Soltar** (`await _sharedRelease`) solo si `_sharedNotCharged(result)` o si no se llegó a llamar a la plataforma. `advance.shSent` guarda eso entre
  intentos de una adelantada (`true` o ausente = pudo salir ⇒ no se frena ni se suelta).
- **`_sharedSyncTick`** (cada minuto, idempotente): anota todo lo cargado de 7 días (`sharedSync`), de lo más nuevo a lo más viejo, más lo `refunded` (lo `redirected` NO: se carga en otra página, que puede estar en el registro); cierra lo pendiente que cargó otra app (no lo que está
  en duda acá: `BankMovement.sharedDoubt`, `SHARED_DOUBT_RE` o `takenFrom` = nosotros), avisa dobles una vez y sube el historial de titulares.
- **En duda (#1181b):** `_sharedDoubtMark` pone `sharedDoubt` ANTES de la plataforma / el banco y `_sharedDoubtClear` lo saca solo con un rechazo claro del
  primer intento. **En el momento:** `_sharedMarkNow` anota la carga apenas se confirma (sin await); si pisó a otra app, alerta ahí y marca `sharedSync`.
- **Adelantada cuya transferencia tiene otra app:** `advance.sharedTaken.state` = `charged` | `claimed` | `released`. Fuera del rechazo de las 96 h (más
  `_sharedAdvanceHeld`, por si faltó la marca). 🔓 Soltar ⇒ movimiento a `pending` y `released`: `_advanceReconcile` la toma aunque tenga más de 4 días.
- **Forzar a mano** (`sharedForce`): la transferencia de la otra app se excluye del consumo posterior (`excludeIds`); el panel manda además `allowRepeat`.
- **Trampas:** un camino nuevo que acredite una transferencia tiene que reclamar antes (el test cuenta las llamadas a `_depositWithBonus`); cada AWS necesita su
  nombre propio; `duplicate` por esta vía cuenta en el cierre como "duplicadas / ignoradas".

**Test:** `node scripts/test-shared-ledger.js`.
