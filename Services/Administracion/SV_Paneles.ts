import type pg from 'pg';
import { parteDeAdmin, parteDeNodal, sumarMeses, type MesDeTrader } from '../../Domain/Administracion/panel';
import { adminsDeArriba } from '../../Domain/Administracion/revisar-cambio-de-sala';
import { conSenal } from '../../Domain/Conectores/estado-de-conectores';
import { mesPorCerrar } from '../../Domain/Periodos/cierres';
import { periodoDe } from '../../Domain/Periodos/periodo';
import { ErrorApp } from '../../Middlewares/errores';
import { todosLosAcuerdos } from '../../Models/Administracion/MD_TB_Acuerdos';
import { todasLasSalas } from '../../Models/Administracion/MD_TB_Salas';
import { todosLosUsuarios } from '../../Models/Administracion/MD_TB_UsuariosDeAdministracion';
import { pendientesDelTitular } from '../Inicio/SV_Pendientes';
import { titularDeHoy } from '../Titular/SV_Titular';

/** Lo que un panel necesita de un trader: el mismo cálculo que ve él en su aplicación. */
async function resumirTrader(pool: pg.Pool, usuarioId: string, periodo: string, ahora: Date) {
  const titular = await titularDeHoy(pool, usuarioId, ahora);
  const { estado, contable } = titular;
  // Los cerrados en la app anterior también, y el que lleva lo que cambió en los cerrados.
  const cerrados = contable.cierres.map((c) => c.periodo);
  const vivas = estado.cuentas.filter((c) => c.estado === 'viva');
  const meses: MesDeTrader[] = [...new Set([periodo, periodoDe(ahora), ...cerrados, ...(estado.partida && cerrados.length ? [mesPorCerrar(estado.partida.at, cerrados)] : []), ...estado.realizado.eventos.map((e) => periodoDe(e.fecha))])].map((p) => {
    const { gananciaRealizadaCentavos, nodalCentavos, adminsCentavos } = estado.resumen(p);
    return { periodo: p, gananciaCentavos: gananciaRealizadaCentavos, nodalCentavos, adminsCentavos };
  });
  return { meses, hoy: { partidaAt: estado.partida?.at ?? null, abiertoCentavos: estado.resumen(periodo).flotanteCentavos, cuentasVivas: vivas.length, cuentasFunded: vivas.filter((c) => c.programa.fase !== 'Evaluation').length,
    pendientes: pendientesDelTitular(titular).reduce((t, p) => t + p.cantidad, 0), ultimaOperacionAt: estado.trades.map((t) => t.abiertoAt).sort().at(-1) ?? null } };
}

/**
 * De a uno: cada trader ocupa el procesador, y así los demás pedidos no esperan a que terminen todos.
 * shortcut: recalcula a todos en cada pedido (de 30 a 100 ms por trader); cuando el panel tarde más de unos segundos, guardar el resumen de cada uno.
 */
async function deCadaUno<T>(ids: readonly string[], hacer: (id: string) => Promise<T>) {
  const de = new Map<string, T>();
  for (const id of ids) de.set(id, await hacer(id));
  return de;
}

type Usuario = Awaited<ReturnType<typeof todosLosUsuarios>>[number];

async function armarPanel(pool: pg.Pool, periodo: string, ahora: Date, elegir: (u: Usuario, estructura: { usuarios: readonly Usuario[]; salas: Awaited<ReturnType<typeof todasLasSalas>> }) => boolean, parte: (m: MesDeTrader) => number, /** Le pagan una parte sin estar en el panel. */ tambien: readonly string[] = []) {
  const [todos, salas] = await Promise.all([todosLosUsuarios(pool), todasLasSalas(pool)]);
  const usuarios = todos.filter((u) => u.estado !== 'pendiente' && elegir(u, { usuarios: todos, salas }));
  const otros = tambien.filter((id) => !usuarios.some((u) => u.id === id));
  const resumen = await deCadaUno([...usuarios.map((u) => u.id), ...otros], (id) => resumirTrader(pool, id, periodo, ahora));
  const delMes = (id: string) => resumen.get(id)!.meses.find((m) => m.periodo === periodo)!;
  const propios = new Map(sumarMeses(usuarios.map((u) => resumen.get(u.id)!.meses), parte).map((m) => [m.periodo, m]));
  // La facturación es la de los que tiene a cargo; lo que gana incluye a los que ya no.
  const meses = sumarMeses([...resumen.values()].map((r) => r.meses), parte).map((m) => ({ ...m, facturacionCentavos: propios.get(m.periodo)?.facturacionCentavos ?? 0 }));
  return {
    periodo, meses, otrosCentavos: otros.reduce((t, id) => t + parte(delMes(id)), 0),
    traders: usuarios.map((u) => {
      return { id: u.id, nombre: u.nombre, activo: u.estado === 'activo', sala: salas.find((s) => s.id === u.sala_id)?.nombre ?? null, ...resumen.get(u.id)!.hoy, gananciaCentavos: delMes(u.id).gananciaCentavos, parteCentavos: parte(delMes(u.id)),
        conector: u.pcs ? { enLinea: conSenal(u.ultima_senal_at?.toISOString() ?? null, ahora), ultimaSenalAt: u.ultima_senal_at?.toISOString() ?? null } : null };
    // Los que ya no tienen acceso aparecen solo en los meses en que ganaron o perdieron algo.
    }).filter((t) => t.activo || t.gananciaCentavos !== 0).sort((a, b) => b.gananciaCentavos - a.gananciaCentavos || a.nombre.localeCompare(b.nombre)),
  };
}

export const panelDeNodal = (pool: pg.Pool, periodo: string, ahora = new Date()) => armarPanel(pool, periodo, ahora, () => true, parteDeNodal);

/** Quiénes acordaron darle una parte en algún mes. */
const leDanParte = async (pool: pg.Pool, adminId: string) => [...new Set((await todosLosAcuerdos(pool)).filter((a) => a.admins.some((x) => x.admin === adminId)).map((a) => a.usuario))];

/** Los traders de su sala y de las que dependen de ella. */
export async function panelDeSala(pool: pg.Pool, adminId: string, periodo: string, ahora = new Date()) {
  const sala = (await todasLasSalas(pool)).find((s) => s.admin_id === adminId);
  if (!sala) throw new ErrorApp(403, 'SIN_PERMISO', 'No administrás ninguna sala.');
  return { sala: sala.nombre, ...await armarPanel(pool, periodo, ahora, (u, e) => adminsDeArriba(u.id, e).includes(adminId), parteDeAdmin(adminId), await leDanParte(pool, adminId)) };
}

/** Lo que le toca en el mes por administrar; null si no administra a nadie. */
export async function gananciaPorAdministrar(pool: pg.Pool, adminId: string, periodo: string, ahora: Date): Promise<number | null> {
  const ids = await leDanParte(pool, adminId);
  if (!ids.length) return (await todasLasSalas(pool)).some((s) => s.admin_id === adminId) ? 0 : null;
  const partes = await deCadaUno(ids, async (id) => {
    const r = (await titularDeHoy(pool, id, ahora)).estado.resumen(periodo);
    return r.adminsCentavos.find((a) => a.admin === adminId)?.centavos ?? 0;
  });
  return [...partes.values()].reduce((t, c) => t + c, 0);
}
