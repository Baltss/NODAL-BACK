// Cuánto tarda cada página de cada usuario y una huella de lo que devuelve (solo lectura).
// Uso: npx tsx scripts/medir.ts [--ahora 2026-12-28T23:00:00Z] [--periodo 2026-12]
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { db } from '../DataBase/db';
import { usuariosActivos } from '../Models/Usuarios/MD_TB_Usuarios';
import { brokerDelTitular } from '../Services/Broker/SV_Broker';
import { cuentasPropDelTitular } from '../Services/Cuentas/SV_CuentasProp';
import { prepararMemoria } from '../Services/Titular/SV_DatosDeNinja';
import { leerPeriodo, operacionesDelTitular } from '../Services/Operaciones/SV_Operaciones';

const { values } = parseArgs({ options: { ahora: { type: 'string' }, periodo: { type: 'string' } } });
const ahora = values.ahora ? new Date(values.ahora) : new Date();
const periodo = leerPeriodo(values.periodo, ahora);
const arranque = performance.now();
await prepararMemoria();
console.log(`MEDIDA preparar la memoria ${Math.round(performance.now() - arranque)} ms`);
for (const u of await usuariosActivos(db())) for (let vuelta = 1; vuelta <= 3; vuelta += 1) {
  for (const [nombre, pagina] of Object.entries({
    operaciones: () => operacionesDelTitular(db(), u.id, periodo, ahora),
    cuentas: () => cuentasPropDelTitular(db(), u.id, ahora),
    broker: () => brokerDelTitular(db(), u.id, periodo, ahora),
  })) {
    const inicio = performance.now();
    const texto = JSON.stringify(await pagina());
    console.log(`MEDIDA ${u.nombre} | vuelta ${vuelta} | ${nombre} ${Math.round(performance.now() - inicio)} ms | ${Math.round(texto.length / 1024)} kB | huella ${createHash('sha256').update(texto).digest('hex').slice(0, 12)} | memoria ${Math.round(process.memoryUsage().rss / 1e6)} MB`);
  }
}
await db().end();
