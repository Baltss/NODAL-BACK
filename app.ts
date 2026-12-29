import express from 'express';
import { config } from './DataBase/config';
import router from './Routes/routes';
import { manejarErrores } from './Middlewares/errores';
import { prepararMemoria } from './Services/Titular/SV_DatosDeNinja';

export const app = express();

// Sin CORS: el navegador llega por el frontend, que reenvía /api (así la cookie de sesión es del mismo sitio).
app.use(express.json({ limit: '1mb' }));
app.use(router);
app.use(manejarErrores);

if (process.env.NODE_ENV !== 'test') {
  app.listen(config.port, () => console.log(`NODAL-BACK escuchando en ${config.port}`));
  prepararMemoria().catch((e) => console.error('MEMORIA_ERROR', (e as Error).message));
}
