// Uso: tsx scripts/importar-cierre.ts --email a@x.com --periodo 2026-11 --ganancia 1226993 --comision 0 --etiqueta 0% --nota "Octubre y noviembre" --por master@x.com
// Trae un mes cerrado en la app anterior, para las cifras históricas. Los importes van en centavos; la comisión queda toda en NODAL.
import { parseArgs } from 'node:util';
import { db } from '../DataBase/db';
import { insertarCierre, periodosCerrados } from '../Models/Cierres/MD_TB_Cierres';

const texto = { type: 'string' } as const;
const { values: v } = parseArgs({ options: { email: texto, periodo: texto, ganancia: texto, comision: texto, etiqueta: texto, nota: texto, por: texto } });
const [ganancia, comision] = [Number(v.ganancia), Number(v.comision)];
if (!v.email || !v.por || !v.etiqueta || !v.nota || !/^\d{4}-(0[1-9]|1[0-2])$/.test(v.periodo ?? '') || !Number.isSafeInteger(ganancia) || !Number.isSafeInteger(comision)) throw new Error('Faltan datos: mirá el uso arriba.');
const id = async (email: string) => {
  const { rows } = await db().query<{ id: string }>('select id from usuarios where lower(email) = lower($1)', [email]);
  if (!rows[0]) throw new Error(`No existe el usuario ${email}`);
  return rows[0].id;
};
const usuario = await id(v.email);
if ((await periodosCerrados(db(), usuario)).has(v.periodo!)) throw new Error(`${v.periodo} ya está cerrado.`);
await insertarCierre(db(), usuario, await id(v.por), { periodo: v.periodo!, detalle: null, pendientes: 0, nota: v.nota,
  resumen: { gananciaRealizadaCentavos: ganancia, ajusteDeCerradosCentavos: 0, comisionCentavos: comision, comisionEtiqueta: v.etiqueta, gananciaTraderCentavos: Math.max(ganancia, 0) - comision, adminsCentavos: [], nodalCentavos: comision } });
console.log(`CIERRE importado: ${v.email} ${v.periodo}`);
await db().end();
