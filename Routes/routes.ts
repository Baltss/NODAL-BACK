import { Router } from 'express';
import { OBR_Salud_CTS } from '../Controllers/Salud/CTS_Salud';
import {
  Actualizacion_CTS, Latido_CTS, RecibirInventario_CTS, RecibirTelemetria_CTS, RenovarSesion_CTS, VincularIdentidad_CTS, VincularPC_CTS
} from '../Controllers/Conector/CTS_Conector';
import { exigirConector } from '../Middlewares/conector';

const router = Router();

router.get('/health', OBR_Salud_CTS);

// Contrato del conector de NinjaTrader (mismas rutas y respuestas que la app actual).
const ninja = '/api/integrations/ninjatrader';
router.post(`${ninja}/pair`, VincularPC_CTS);
router.post(`${ninja}/refresh`, RenovarSesion_CTS);
router.post(`${ninja}/link`, exigirConector, VincularIdentidad_CTS);
router.post(`${ninja}/heartbeat`, exigirConector, Latido_CTS);
router.post(`${ninja}/ingest`, exigirConector, RecibirInventario_CTS);
router.post(`${ninja}/telemetry/v2`, exigirConector, RecibirTelemetria_CTS);
router.post(`${ninja}/update`, exigirConector, Actualizacion_CTS);

export default router;
