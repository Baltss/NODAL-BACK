import type pg from 'pg';
import { db } from '../../DataBase/db';
import { pcsDeUsuario } from '../../Models/Conector/MD_TB_Conectores';
import { cuentasConEventos, eventosDeUsuario } from '../../Models/Ninja/MD_TB_NinjaEventos';
import { resumenDeInventarios, type ResumenDeVista, type VistaDeCuenta } from '../../Models/Ninja/MD_TB_NinjaInventarios';
import { usuariosActivos } from '../../Models/Usuarios/MD_TB_Usuarios';
import { leerCuentas, type DatosDeCuenta } from '../Trades/SV_Trades';

/** Lo que Ninja informó de un titular, ya leído: los trades y saldos de cada cuenta, y cuándo se vio cada una. */
export type DatosDeNinja = Readonly<{ cuentas: ReadonlyMap<string, DatosDeCuenta>; vistas: readonly VistaDeCuenta[] }>;

/**
 * Hasta dónde se leyó una tabla que solo crece. Dos filas que se guardan a la vez pueden aparecer
 * en otro orden que el de su id: lo leído recién es firme a los 10 segundos, y hasta entonces se vuelve a mirar.
 */
type Cursor = { firme: number; visto: number; vistoAt: number };
const FIRME_MS = 10_000;
const cursorNuevo = (): Cursor => ({ firme: 0, visto: 0, vistoAt: 0 });
const yaEsFirme = (c: Cursor) => c.visto > c.firme && Date.now() - c.vistoAt >= FIRME_MS;
const anotar = (c: Cursor, id: number) => { if (id > c.visto) { c.visto = id; c.vistoAt = Date.now(); } };

type Memoria = { eventos: Cursor; cuentas: Map<string, DatosDeCuenta>; leido: Map<string, string>; inventarios: Cursor; vistas: ResumenDeVista[] };

// shortcut: una copia por proceso, con los saldos de toda la historia (unos 20 MB por titular y mes);
// cuando pese, soltar los titulares que no entran hace rato.
const memoria = new Map<string, Promise<Memoria>>();

/** Une dos tramos de inventario de las mismas PCs. */
function unirVistas(a: readonly ResumenDeVista[], b: readonly ResumenDeVista[]): ResumenDeVista[] {
  const unidas = new Map<string, ResumenDeVista>();
  for (const v of [...a, ...b]) {
    const clave = `${v.conector_id}|${v.cuenta}`;
    const previa = unidas.get(clave);
    if (!previa) { unidas.set(clave, v); continue; }
    const [antes, despues] = previa.primera <= v.primera ? [previa, v] : [v, previa];
    const [vieja, nueva] = previa.ultima <= v.ultima ? [previa, v] : [v, previa];
    unidas.set(clave, { cuenta: v.cuenta, conector_id: v.conector_id, conexion: nueva.conexion, veces: previa.veces + v.veces, hasta_id: Math.max(previa.hasta_id, v.hasta_id),
      primera: antes.primera, saldo_primero: antes.saldo_primero ?? despues.saldo_primero, ultima: nueva.ultima, saldo_ultimo: nueva.saldo_ultimo ?? vieja.saldo_ultimo });
  }
  return [...unidas.values()];
}

/** Vuelve a leer solo las cuentas con eventos nuevos y las que tienen un trade sin cerrar (se cierra con el paso del tiempo). */
async function leerEventosNuevos(pool: pg.Pool, usuarioId: string, pcs: readonly string[], m: Memoria, ahora: Date) {
  const { firme } = m.eventos;
  const novedades = await cuentasConEventos(pool, pcs, firme);
  const marca = (n: (typeof novedades)[number]) => `${firme}:${n.hasta_id}:${n.eventos}`;
  const releer = new Set([...m.cuentas].filter(([, c]) => c.trades.some((t) => t.estado !== 'closed')).map(([cuenta]) => cuenta));
  for (const n of novedades) if (m.leido.get(n.cuenta) !== marca(n)) releer.add(n.cuenta);
  if (releer.size) for (const [cuenta, datos] of leerCuentas(await eventosDeUsuario(pool, usuarioId, '-infinity', [...releer]), ahora)) m.cuentas.set(cuenta, datos);
  for (const n of novedades) m.leido.set(n.cuenta, marca(n));
  if (yaEsFirme(m.eventos)) m.eventos.firme = m.eventos.visto;
  anotar(m.eventos, Math.max(0, ...novedades.map((n) => n.hasta_id)));
}

/** Suma los inventarios nuevos a lo ya contado. Lo que todavía no es firme se cuenta aparte cada vez, para no sumarlo dos veces. */
async function leerInventariosNuevos(pool: pg.Pool, pcs: readonly string[], m: Memoria) {
  if (yaEsFirme(m.inventarios)) {
    const { firme, visto } = m.inventarios;
    m.vistas = unirVistas(m.vistas, await resumenDeInventarios(pool, pcs, firme, visto));
    m.inventarios.firme = visto;
  }
  const recientes = await resumenDeInventarios(pool, pcs, m.inventarios.firme);
  anotar(m.inventarios, Math.max(0, ...recientes.map((v) => v.hasta_id)));
  return unirVistas(m.vistas, recientes);
}

/**
 * Los datos de Ninja del titular, al día. Lo que manda el conector no se modifica, solo se agrega: lo ya leído
 * queda en memoria y cada pedido lee lo nuevo. No usar dentro de una transacción: pide otra conexión.
 */
export async function datosDeNinja(pool: pg.Pool, usuarioId: string, ahora = new Date()): Promise<DatosDeNinja> {
  const previa = memoria.get(usuarioId);
  let datos!: DatosDeNinja;
  // De a uno por titular: dos pedidos a la vez no leen lo mismo dos veces.
  const turno = (async () => {
    const m = await previa?.catch(() => undefined) ?? { eventos: cursorNuevo(), cuentas: new Map(), leido: new Map(), inventarios: cursorNuevo(), vistas: [] };
    const pcs = await pcsDeUsuario(pool, usuarioId);
    await leerEventosNuevos(pool, usuarioId, [...pcs.keys()], m, ahora);
    const vistas = await leerInventariosNuevos(pool, [...pcs.keys()], m);
    datos = { cuentas: new Map(m.cuentas), vistas: vistas.flatMap(({ primera, ultima, saldo_primero, saldo_ultimo, cuenta, conexion, conector_id, veces }) => {
      const v = { cuenta, conexion, conector_id, veces, de: pcs.get(conector_id) ?? '' };
      return [{ ...v, at: primera, saldo: saldo_primero }, { ...v, at: ultima, saldo: saldo_ultimo }];
    }).sort((a, b) => a.at.localeCompare(b.at)) };
    return m;
  })();
  memoria.set(usuarioId, turno);
  await turno;
  return datos;
}

/** Al arrancar, deja leído lo de cada usuario, así el primero en entrar no espera. La segunda pasada da por firme lo leído. */
export async function prepararMemoria() {
  for (const espera of [0, FIRME_MS]) {
    await new Promise((listo) => setTimeout(listo, espera));
    for (const { id } of await usuariosActivos(db())) await datosDeNinja(db(), id);
  }
}
