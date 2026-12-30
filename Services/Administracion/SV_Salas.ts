import { transaccion } from '../../DataBase/db';
import { acuerdoDe, type Acuerdo } from '../../Domain/Administracion/acuerdo';
import { revisarCambioDeSala, type CambioDeSala } from '../../Domain/Administracion/revisar-cambio-de-sala';
import { ErrorApp } from '../../Middlewares/errores';
import { acuerdosDeUsuario, guardarAcuerdo } from '../../Models/Administracion/MD_TB_Acuerdos';
import { auditarAdministracion } from '../../Models/Administracion/MD_TB_Auditoria';
import { bloquearEstructura, borrarSala, guardarSala, moverASala } from '../../Models/Administracion/MD_TB_Salas';
import { periodosCerrados } from '../../Models/Cierres/MD_TB_Cierres';
import { exigirQueSigaSiendoMaster } from './SV_Usuarios';

/** Cambia las salas, quién está en cada una o el reparto de un trader, y lo deja en el historial, todo o nada. */
export const cambiarSalas = (autorId: string, cambio: CambioDeSala, ahora = new Date()) => transaccion(async (cliente) => {
  const estructura = await bloquearEstructura(cliente);
  const { usuarios, salas } = estructura;
  exigirQueSigaSiendoMaster(usuarios, autorId);
  const cerrados = cambio.tipo === 'reparto' ? await periodosCerrados(cliente, cambio.usuario) : new Set<string>();
  const r = revisarCambioDeSala(cambio, estructura, cerrados, ahora);
  if ('error' in r) throw new ErrorApp(422, 'CAMBIO_INVALIDO', r.error);

  const persona = (id: string) => usuarios.find((u) => u.id === id)!.nombre;
  const sala = (id: string | null) => salas.find((s) => s.id === id)?.nombre ?? null;
  const anotar = (tipo: string, quien: string, antes?: object, despues?: object) => auditarAdministracion(cliente, autorId, tipo, quien, { antes, despues });

  // El lugar del nuevo admin se libera antes de que la sala sea suya.
  if (r.mover) await moverASala(cliente, r.mover);
  if (r.sala) await guardarSala(cliente, r.sala);
  if (cambio.tipo === 'mover') await anotar('mover', cambio.usuario, { sala: sala(usuarios.find((u) => u.id === cambio.usuario)!.sala_id) }, { sala: sala(cambio.sala) });
  if (r.sala) {
    const antes = salas.find((s) => s.id === r.sala!.id);
    await anotar(cambio.tipo, r.sala.admin_id, antes && { sala: antes.nombre, admin: persona(antes.admin_id) }, { sala: r.sala.nombre, admin: persona(r.sala.admin_id) });
  }
  if (r.eliminar) {
    await borrarSala(cliente, r.eliminar);
    await anotar(cambio.tipo, salas.find((s) => s.id === r.eliminar)!.admin_id, { sala: sala(r.eliminar) });
  }
  if (r.acuerdo) {
    const conNombres = (a: Acuerdo | null) => a ? { desde: a.desde, traderBps: a.traderBps, admins: a.admins.map(({ admin, bps }) => ({ nombre: persona(admin), bps })) } : undefined;
    const antes = acuerdoDe(await acuerdosDeUsuario(cliente, r.acuerdo.usuario), r.acuerdo.desde);
    await guardarAcuerdo(cliente, r.acuerdo);
    await anotar('reparto', r.acuerdo.usuario, conNombres(antes), conNombres(r.acuerdo));
  }
});
