import { Router } from 'express';
import { OBR_Salud_CTS } from '../Controllers/Salud/CTS_Salud';

const router = Router();

router.get('/health', OBR_Salud_CTS);

export default router;
