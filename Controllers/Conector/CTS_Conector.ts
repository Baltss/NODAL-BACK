import type { Request, Response } from 'express';
import { db } from '../../DataBase/db';
import { bearer, conectorSeguro, responderConector } from '../../Middlewares/conector';
import { leerInstalador, ofertaDeActualizacion } from '../../Services/Conector/SV_Actualizacion';
import { avisarActividad } from '../../Services/Titular/SV_LogConciliacion';
import { latido, leerLoteV2, recibirInventario, recibirTelemetria, renovarSesion, vincularIdentidad, vincularPC } from '../../Services/Conector/SV_Conector';

type Conector = { id: string; usuario_id: string };
const cuerpo = (req: Request) => (req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {});

// POST /api/integrations/ninjatrader/pair: el instalador canjea el código del nombre del archivo.
export const VincularPC_CTS = conectorSeguro(async (req: Request, res: Response) => {
  const { code, connectorVersion } = cuerpo(req);
  if (typeof code !== 'string' || typeof connectorVersion !== 'string') return responderConector(res, 422, { error: 'Datos incompletos.' });
  const sesion = await vincularPC(code, connectorVersion);
  if (!sesion) return responderConector(res, 401, { error: 'El código es inválido, venció o ya fue utilizado.' });
  responderConector(res, 201, sesion);
});

// POST /refresh: con el refresh token en el Bearer.
export const RenovarSesion_CTS = conectorSeguro(async (req: Request, res: Response) => {
  const sesion = await renovarSesion(db(), bearer(req) ?? '');
  if (!sesion) return responderConector(res, 401, { error: 'La autorización del conector venció o fue revocada.' });
  responderConector(res, 200, sesion);
});

// POST /link: asigna esta PC a una identidad del mismo dueño.
export const VincularIdentidad_CTS = conectorSeguro(async (req: Request, res: Response) => {
  const { code } = cuerpo(req);
  if (typeof code !== 'string') return responderConector(res, 422, { error: 'Código incompleto.' });
  const ok = await vincularIdentidad(res.locals.conector as Conector, code);
  if (!ok) return responderConector(res, 409, { error: 'El código venció, ya fue usado o es de otro usuario.' });
  responderConector(res, 201, { linked: true });
});

// POST /heartbeat: presencia y versión (el cuerpo es opcional en conectores viejos).
export const Latido_CTS = conectorSeguro(async (req: Request, res: Response) => {
  await latido(db(), (res.locals.conector as Conector).id, cuerpo(req).connectorVersion);
  const update = await ofertaDeActualizacion();
  responderConector(res, 202, update ? { accepted: true, update } : { accepted: true });
});

// POST /ingest: inventario de cuentas de la PC.
export const RecibirInventario_CTS = conectorSeguro(async (req: Request, res: Response) => {
  const summary = await recibirInventario(db(), (res.locals.conector as Conector).id, req.body);
  if (!summary) return responderConector(res, 422, { error: 'La actualización de Ninja no cumple el formato esperado.' });
  responderConector(res, 202, { accepted: true, destinations: 1, persisted: true, summary });
});

// POST /telemetry/v2: ejecuciones, posiciones y saldos, con un recibo por evento.
export const RecibirTelemetria_CTS = conectorSeguro(async (req: Request, res: Response) => {
  const lote = leerLoteV2(req.body);
  if (!lote) return responderConector(res, 422, { error: 'Lote v2 inválido.' });
  const conector = res.locals.conector as Conector;
  const receipts = await recibirTelemetria(db(), conector.id, lote.eventos);
  // Una ejecución o un cambio de posición: en unos segundos se imprime cómo quedó la conciliación.
  if (receipts.some((r, i) => r.status === 'persisted' && lote.eventos[i].evento.kind !== 'balance')) avisarActividad(db(), conector.usuario_id);
  responderConector(res, 200, { protocol: 2, batchId: lote.batchId, receipts });
});

// POST /update: solo un conector autenticado descarga el instalador que va a correr solo.
export const Actualizacion_CTS = conectorSeguro(async (_req: Request, res: Response) => {
  const exe = await leerInstalador();
  if (!exe) { res.status(404).type('text').send('No hay una actualización disponible.'); return; }
  res.set({ 'Cache-Control': 'private, no-store, max-age=0', 'Content-Type': 'application/vnd.microsoft.portable-executable', 'X-Content-Type-Options': 'nosniff' });
  res.send(exe);
});
