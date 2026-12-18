import express from 'express';
import cors from 'cors';
import { config } from './DataBase/config';
import router from './Routes/routes';
import { manejarErrores } from './Middlewares/errores';

export const app = express();

app.use(
  cors({
    origin: (origen, cb) => cb(null, !origen || config.corsOrigins.includes(origen)),
    credentials: true
  })
);
app.use(express.json({ limit: '1mb' }));
app.use(router);
app.use(manejarErrores);

if (process.env.NODE_ENV !== 'test') {
  app.listen(config.port, () => console.log(`NODAL-BACK escuchando en ${config.port}`));
}
