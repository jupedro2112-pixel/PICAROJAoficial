# Carpeta `landing/` = la landing publicada en Vercel (picaroja-landing.vercel.app)

Es la landing que el owner tiene publicada en Vercel (vino en `landing2.zip`, 2026-10-19). NO la sirve este
backend: se sube a Vercel a mano (arrastrar la carpeta en el proyecto `picaroja-landing`, o `vercel deploy`).

Cambios de este repo sobre la original (#535): aviso del código de referido (`?ref=`), las 3 plataformas con logo
(Girox · Ganamos Pronto · Jugaygana Pronto; se actualizan solas desde `GET /api/landing/info` del backend), los servicios sólo
con título, barra de progreso y entrada DIRECTA a la sesión (sin pantalla de credenciales: quedan en Perfil, dentro de la app).

`vercel.json` (#553): SÓLO reescrituras para que `picaroja-landing.vercel.app/CODIGO` sirva la landing (Vercel sirve primero los
archivos reales, `img/` incluido). ⚠️ NO subir el `vercel.json`/`blank.html` del zip original: mandaban a una página en blanco a todo visitante fuera de Argentina (y a quien
entra por VPN/Tor, como el owner desde Tails). Se sacaron el 2026-10-19 (#543).

**#1172: una sola landing para TODAS las páginas.** Arriba del script está la lista `BACKENDS` (en orden de prioridad):
`['https://picaroja.com', 'https://rapidogirox.com', 'https://picarojaok.com']`. Con código de campaña en el link (`landing.com/PR500`, `?p=`),
la landing pregunta a TODOS a la vez `GET /api/landing/campaign-exists?c=PR500` (máx. 4 s) y usa el PRIMERO de la lista que la tenga ACTIVA;
si ninguno, el primero que la tenga (aunque inactiva); si no, la regla vieja del dominio ("rapido" / "autogirox" ⇒ rapidogirox.com); si no, el
primero de la lista. Sin código: como antes (regla del dominio o el primero). Info, píxel, alta, último acceso y "Entrar" esperan esa elección.
`?api=` sólo acepta un dominio de `BACKENDS` (o el entorno de prueba de #553) y fuerza ese servidor sin preguntar.
#1172b: si el dominio de la landing tiene "rapido"/"autogirox", rapidogirox.com va PRIMERO en la prioridad. Si la elección fue un plan B (nadie dijo
"activa" a tiempo) y el alta da "Código de pauta inválido", se pregunta de nuevo una vez y se reintenta. "Ya tenés tu cuenta" es POR página
(`girox_signed` guarda `[{ base, username }]`).
**Página nueva = una línea en `BACKENDS`** + env `SITE_URL` en su AWS + sumarla en el panel (🔗 Otras páginas) de las demás. Ya NO hace falta
una copia de la landing por página (`landing-rapidogirox.zip` queda obsoleto: el mismo archivo sirve en los dos dominios de Vercel).

Antes de subir, revisá en `index.html`:
- `BACKENDS` = los dominios reales (el primero = `API_BASE_DEFAULT`, hoy `https://picaroja.com`, backend real de PICA ROJA, #570). NO `vipcargas.com` (es VIPCARGAS, otra página) ni
  `chat1girox.com` ni el host `.elasticbeanstalk.com` (sólo HTTP).
- CORS: `/api/landing/*` (incluido `campaign-exists`) ya está abierto a cualquier origen sin credenciales; no hace falta tocar `ALLOWED_ORIGINS`.
- Cada servidor de `BACKENDS` tiene que tener el deploy del #1172 (si no, `campaign-exists` da 404 ⇒ cuenta como "no la tiene").
- `BONUS_BIG` / `BONUS_SUB`: la oferta REAL (misma que ve el usuario; Meta penaliza el cloaking).
