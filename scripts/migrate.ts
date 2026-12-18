import { db } from '../DataBase/db';
import { migrar } from '../DataBase/migrar';

const aplicadas = await migrar(db());
console.log(aplicadas.length ? `Migraciones aplicadas: ${aplicadas.join(', ')}` : 'La base ya estaba al día.');
await db().end();
