/**
 * Modelo de Movimiento Bancario (hgcash / Urbana)
 *
 * Registro PERMANENTE de cada movimiento que el banco con API (hgcash) nos
 * notifica por su webhook `account-movement`. Sólo nos interesan los Inbound
 * (acreditaciones entrantes) para hacer la carga automática, pero guardamos
 * todos para auditoría.
 *
 * El matcheo con el comprobante del chat (monto + CBU origen + ventana de
 * tiempo) decide a qué usuario corresponde y dispara la carga automática en
 * JUGAYGANA (ver server.js). Toda la lógica está GATEADA por la config
 * `hgcash` (Config) y arranca en modo sombra (no carga sola hasta habilitarlo).
 */
const mongoose = require('mongoose');

const bankMovementSchema = new mongoose.Schema({
  // id interno del movimiento que manda hgcash (UUID). Único → dedupe de webhooks.
  movementId: { type: String, required: true, unique: true, index: true },
  externalId: { type: String, default: null },     // id externo del banco/red
  coelsaCode: { type: String, default: null, index: true },

  amount: { type: Number, default: null },          // monto parseado a número
  amountRaw: { type: String, default: null },       // monto tal como vino (string decimal)
  currency: { type: String, default: null },
  direction: { type: String, default: null, index: true }, // 'Inbound' | 'Outbound'
  status: { type: String, default: null },
  type: { type: String, default: null },
  accountId: { type: String, default: null },
  // #1160 (réplica bancos) Banco que lo originó: 'hgcash' (aviso / consulta al banco; default para lo histórico: un
  // movimiento SIN `provider` es de hgcash) | 'finpro' (webhook secundario `eventType 'finpro.webhook'`, o verificación
  // por comprobante `'finpro.verify'`; movementId = 'fp:<notification_id>' | 'fp:coelsa:<coelsa>' | 'fp:auth:<autorización>').
  provider: { type: String, default: 'hgcash', index: true },
  // Orígenes/eventos ya procesados de este movimiento ('finpro.verify', 'finpro.webhook'…) → un aviso repetido se descarta.
  processedEvents: { type: [String], default: [] },
  // Perfil de cuenta por el que entró: Config['hgcashAccounts'].accounts[].key ('a1'…) o Config['finproAccounts'] ('f1'…).
  accountKey: { type: String, default: null },
  // Salientes (libro): payout | unknown, y el retiro al que corresponde. Finpro desde #1160; hgcash desde #1164 (réplica #220): 'payout'
  // (externalID de un retiro, sin el sufijo `-rN`), 'own' (gasto por API / devolución: externalID `gasto-…` / `refund-…`) o 'unknown'
  // (sin externalID ⇒ transferencia hecha por FUERA de la app: la mira `_alertUnknownOutbound`).
  outKind: { type: String, default: null },
  payoutId: { type: String, default: null },
  resolutionNote: { type: String, default: null }, // por qué un movimiento de Finpro quedó sólo en el libro (CVU no cargado, saliente…)

  // Partes
  fromName: { type: String, default: null, index: true }, // #1022
  fromCBU: { type: String, default: null, index: true },
  fromCUIT: { type: String, default: null, index: true }, // #1022: cuenta secundaria por mismo titular
  // #1173 (réplica #242): de dónde salió `fromCUIT` cuando es SEGURO que es el del originante: 'coelsa:<dígitos>' = consulta a Coelsa por el
  // CVU de origen (Finpro). Sin valor por defecto: solo se escribe con "CBU por DNI" prendido. Ver dniCbu.rawDocFromMovement.
  fromCUITSource: { type: String },
  toName: { type: String, default: null },
  toCBU: { type: String, default: null },
  toCUIT: { type: String, default: null },

  date: { type: Date, default: null },              // fecha del movimiento (banco)
  timezone: { type: String, default: null },
  topic: { type: String, default: null },
  eventType: { type: String, default: null },

  raw: { type: mongoose.Schema.Types.Mixed, default: null }, // payload completo

  // Estado de matcheo / carga
  matchStatus: {
    type: String,
    // pending: recién llegado, sin matchear
    // claiming: tomado por un proceso para evitar doble carga
    // shadow_matched: matcheó pero modo sombra (no se cargó)
    // auto_charged: matcheó y se cargó automáticamente
    // no_match: no se encontró comprobante que coincida
    // ignored: outbound / otra moneda / no aplica
    // error: falló la carga tras matchear
    // manual_charged: un operador cargó manual a ese usuario (consume el movimiento
    // para que no se auto-cargue después cuando JUGAYGANA se recupere).
    // duplicate: re-entrega de una transferencia ya acreditada (mismo coelsa) → NO se cargó de nuevo.
    // needs_review: posible duplicado (mismo usuario+monto que una carga reciente) → frenado para revisión manual.
    // awaiting_platform: matcheó y se le PREGUNTÓ al cliente dónde quiere jugar (multi-plataforma
    //   2026-10-16); se carga cuando elige (POST /api/platform-choice) o al vencer el plazo
    //   (_platformChoiceTick → última plataforma elegida / default).
    // caja (#1038): la entrada es un FONDEO / ingreso anotado en "Anotar movimientos" (Expense.bankMatch) ⇒ no es carga de ningún cliente.
    // redirected: el cliente eligió una plataforma SIN API conectada (ej. Ganamos) → NO se cargó
    //   acá, se lo mandó al link externo de esa plataforma. Queda consumido (nadie lo carga por error).
    enum: ['pending', 'claiming', 'shadow_matched', 'auto_charged', 'manual_charged', 'no_match', 'ignored', 'error', 'duplicate', 'needs_review', 'awaiting_platform', 'redirected', 'refunded', 'caja'], // #693: refunded = devuelta al CBU de origen (carga menor al mínimo)
    default: 'pending',
    index: true
  },
  matchedUserId: { type: String, default: null },
  matchedUsername: { type: String, default: null },
  matchedComprobanteId: { type: String, default: null },
  cajaExpenseId: { type: String, default: null }, // #1038: Expense (fondeo/gasto anotado) al que se cruzó este movimiento
  chargeError: { type: String, default: null },
  sharedSync: { type: String },    // #1181 registro compartido: 'ok' | 'conflict' (sin default: lo pone la sincronización)
  opDoubt: { type: mongoose.Schema.Types.Mixed }, // #1182: { refund?, charge? } = devolución / carga en curso o sin respuesta clara: { at, by, n, open, ref? }; carga que la usó sin consumirla: { used, amount, username } (sin default)
  sharedDoubt: { type: Boolean },  // #1181b: un intento de acá (carga o devolución) no tuvo respuesta clara ⇒ nunca se cierra como repetida
  sharedTakenBy: { type: String }, // #1181: app que ya cargó esta transferencia
  // #693: devolución al CBU de origen (transferencia menor a la carga mínima) por hgcash
  refundedAt: { type: Date, default: null },
  refundHgId: { type: String, default: null },
  refundBy: { type: String, default: null },
  refundError: { type: String, default: null },
  chargeAttempts: { type: Number, default: 0 }, // intentos de auto-carga fallidos
  chargedAt: { type: Date, default: null },

  // Multi-plataforma (2026-10-16): a qué plataforma fue (o va a ir) esta carga.
  platform: { type: String, default: null, index: true },      // 'girox' | 'ganamos' | … (null = todavía no decidido / no aplica)
  platformAskedAt: { type: Date, default: null },              // cuándo se le preguntó al cliente
  platformChosenAt: { type: Date, default: null },             // cuándo se decidió (cliente / agente / timeout)
  platformChoiceBy: { type: String, default: null },           // 'user' | 'agent:<username>' | 'timeout' | 'single' | 'never' | 'first_time'
  platformChoiceMsgId: { type: String, default: null },        // Message con los botones (para marcarlo resuelto)
  redirectedUrl: { type: String, default: null },              // link al que se mandó al cliente (status redirected)

  createdAt: { type: Date, default: Date.now, index: true }
}, {
  timestamps: true
});

// Búsqueda de candidatos para matchear con un comprobante.
bankMovementSchema.index({ direction: 1, matchStatus: 1, amount: 1, createdAt: -1 });
bankMovementSchema.index({ direction: 1, matchStatus: 1, createdAt: -1 }); // #1181: recorridas del registro compartido

bankMovementSchema.index({ matchedUserId: 1, createdAt: -1 }); // #957: cargas manuales / radar
bankMovementSchema.index({ externalId: 1 }, { sparse: true }); // #957: respaldo hgcash cada minuto
module.exports = mongoose.models['BankMovement'] || mongoose.model('BankMovement', bankMovementSchema);
