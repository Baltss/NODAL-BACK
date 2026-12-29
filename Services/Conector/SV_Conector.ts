import { randomInt } from 'node:crypto';
import type pg from 'pg';
import { transaccion } from '../../DataBase/db';
import { clasificarCuenta } from '../../Domain/Cuentas/clasificar-cuenta';
import { esInventario, normalizarInventario } from '../../Domain/Cuentas/validar-inventario';
import { esLoteTelemetria, normalizarLoteTelemetria, type EventoTelemetria } from '../../Domain/Trades/validar-telemetria';
import {
  asignarIdentidad, canjearCodigo, conectorPorAcceso, guardarEventoTelemetria, guardarSesion, insertarCodigo,
  insertarConector, registrarSenal, renovarAcceso, type ParaQue
} from '../../Models/Conector/MD_TB_Conectores';
import { insertarInventarios } from '../../Models/Ninja/MD_TB_NinjaInventarios';
import { hashSecreto, nuevoToken } from '../../Security/secretos';

const ACCESO_MS = 10 * 60 * 1000;
const REFRESH_MS = 90 * 24 * 60 * 60 * 1000;
const CODIGO_MS = 24 * 60 * 60 * 1000;
const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const normalizarCodigo = (codigo: string) => codigo.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const versionLimpia = (v: unknown) => (typeof v === 'string' && /^[0-9A-Za-z._-]{1,40}$/.test(v.trim()) ? v.trim() : null);

/** Código de un solo uso para instalar el conector (va en el nombre del instalador) o Mimical (se escribe en su ventana). Se guarda solo su hash. */
export async function crearCodigoDeEnlace(pool: pg.Pool, usuarioId: string, identidadId: string | null, para: ParaQue = 'conector', ahora = new Date()) {
  const codigo = Array.from({ length: 8 }, () => ALFABETO[randomInt(ALFABETO.length)]).join('');
  await insertarCodigo(pool, hashSecreto(codigo), usuarioId, identidadId, new Date(ahora.getTime() + CODIGO_MS).toISOString(), para);
  return codigo;
}

function sesionNueva(ahora = new Date()) {
  const accessToken = nuevoToken();
  const refreshToken = nuevoToken();
  return {
    accessToken, refreshToken,
    accessExpiresAt: new Date(ahora.getTime() + ACCESO_MS).toISOString(),
    refreshExpiresAt: new Date(ahora.getTime() + REFRESH_MS).toISOString()
  };
}

/** Vincula una PC con un código: crea el conector (una PC, un dueño) y su sesión. null si el código no sirve. */
export async function vincularPC(codigo: string, version: unknown) {
  const limpio = normalizarCodigo(codigo);
  const v = versionLimpia(version);
  if (limpio.length !== 8 || !v) return null;
  const sesion = sesionNueva();
  return transaccion(async (cliente) => {
    const duenio = await canjearCodigo(cliente, hashSecreto(limpio));
    if (!duenio) return null;
    const connectorId = await insertarConector(cliente, duenio.usuario_id, duenio.identidad_id, v);
    await guardarSesion(cliente, connectorId, { accessHash: hashSecreto(sesion.accessToken), accessExpiraAt: sesion.accessExpiresAt,
      refreshHash: hashSecreto(sesion.refreshToken), refreshExpiraAt: sesion.refreshExpiresAt });
    return { ...sesion, connectorId };
  });
}

export async function renovarSesion(pool: pg.Pool, refreshToken: string) {
  if (!refreshToken || refreshToken.length > 256) return null;
  const { accessToken, accessExpiresAt } = sesionNueva();
  const fila = await renovarAcceso(pool, hashSecreto(refreshToken), hashSecreto(accessToken), accessExpiresAt);
  return fila && { accessToken, accessExpiresAt, refreshToken, refreshExpiresAt: new Date(fila.refresh_expira_at).toISOString(), connectorId: fila.conector_id };
}

export async function autenticarConector(pool: pg.Pool, accessToken: string | null) {
  if (!accessToken || accessToken.length > 256) return null;
  return conectorPorAcceso(pool, hashSecreto(accessToken));
}

/** Un código de otra identidad del mismo dueño asigna esta PC a esa identidad; de otro usuario, nunca (una PC, un dueño). */
export async function vincularIdentidad(conector: { id: string; usuario_id: string }, codigo: string) {
  const limpio = normalizarCodigo(codigo);
  if (limpio.length !== 8) return false;
  return transaccion(async (cliente) => {
    const duenio = await canjearCodigo(cliente, hashSecreto(limpio));
    if (!duenio || duenio.usuario_id !== conector.usuario_id) throw new CodigoAjeno();
    await asignarIdentidad(cliente, conector.id, duenio.identidad_id);
    return true;
  }).catch((e) => { if (e instanceof CodigoAjeno) return false; throw e; });
}
class CodigoAjeno extends Error {}

export async function latido(pool: pg.Pool, conectorId: string, version: unknown) {
  await registrarSenal(pool, conectorId, versionLimpia(version));
}

export async function recibirInventario(pool: pg.Pool, conectorId: string, cuerpo: unknown) {
  if (!esInventario(cuerpo)) return null;
  const inv = normalizarInventario(cuerpo);
  await insertarInventarios(pool, [{ conector_id: conectorId, event_id: inv.eventId, observado_at: inv.observedAt, cuentas: [...inv.accounts] }]);
  await registrarSenal(pool, conectorId, null);
  return { accountCount: inv.accounts.length, connectionCount: new Set(inv.accounts.map((a) => a.connectionName)).size };
}

export type Recibo = { eventId: string; sha256: string; status: 'persisted' | 'excluded' | 'conflict'; reason: string };

/** Lote v2: cada evento viaja como texto con su SHA-256; un lote inválido se rechaza entero. */
export function leerLoteV2(cuerpo: unknown): { batchId: string; eventos: { evento: EventoTelemetria; sha256: string }[] } | null {
  if (!cuerpo || typeof cuerpo !== 'object') return null;
  const b = cuerpo as Record<string, unknown>;
  if (b.protocol !== 2 || typeof b.batchId !== 'string' || !/^[a-f0-9]{32}$/.test(b.batchId)
    || !Array.isArray(b.events) || b.events.length < 1 || b.events.length > 50) return null;
  const eventos: { evento: EventoTelemetria; sha256: string }[] = [];
  for (const sobre of b.events as { payload?: unknown; sha256?: unknown }[]) {
    if (!sobre || typeof sobre.payload !== 'string' || Buffer.byteLength(sobre.payload, 'utf8') > 8192
      || typeof sobre.sha256 !== 'string' || hashSecreto(sobre.payload) !== sobre.sha256) return null;
    let evento: unknown;
    try { evento = JSON.parse(sobre.payload); } catch { return null; }
    const lote = { batchId: b.batchId, kind: 'trade_telemetry_batch', observedAt: '2000-01-01T00:00:00Z', events: [evento] };
    if (!esLoteTelemetria(lote)) return null;
    const normalizado = normalizarLoteTelemetria(lote).events[0];
    if (eventos.some((e) => e.evento.eventId === normalizado.eventId)) return null;
    eventos.push({ evento: normalizado, sha256: sobre.sha256 });
  }
  return { batchId: b.batchId, eventos };
}

export async function recibirTelemetria(pool: pg.Pool, conectorId: string, eventos: readonly { evento: EventoTelemetria; sha256: string }[]): Promise<Recibo[]> {
  const recibos: Recibo[] = [];
  for (const { evento: e, sha256 } of eventos) {
    const simulador = clasificarCuenta({ accountName: e.accountName, connectionName: e.connectionName, providerName: e.providerName,
      connectionStatus: 'Connected', cashValue: null, netLiquidation: null, totalCashBalance: null, realizedProfitLoss: null, unrealizedProfitLoss: null },
    e.occurredAt).type === 'simulator';
    if (simulador) { recibos.push({ eventId: e.eventId, sha256, status: 'excluded', reason: 'simulator' }); continue; }
    const r = await guardarEventoTelemetria(pool, { conectorId, eventId: e.eventId, tipo: e.kind, cuenta: e.accountName, conexion: e.connectionName,
      instrumento: 'instrument' in e ? e.instrument : null, ocurridoAt: e.occurredAt, payload: e });
    recibos.push(r === 'distinto'
      ? { eventId: e.eventId, sha256, status: 'conflict', reason: 'mismo id con otro contenido' }
      : { eventId: e.eventId, sha256, status: 'persisted', reason: r === 'nuevo' ? 'guardado' : 'ya estaba' });
  }
  await registrarSenal(pool, conectorId, null);
  return recibos;
}
