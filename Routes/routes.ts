import { Router } from 'express';
import { OBR_Salud_CTS } from '../Controllers/Salud/CTS_Salud';
import {
  Actualizacion_CTS, Latido_CTS, RecibirInventario_CTS, RecibirTelemetria_CTS, RenovarSesion_CTS, VincularIdentidad_CTS, VincularPC_CTS
} from '../Controllers/Conector/CTS_Conector';
import { CambiarOperaciones_CTS, OBR_Operaciones_CTS } from '../Controllers/Operaciones/CTS_Operaciones';
import { Entrar_CTS, OBR_Sesion_CTS, Salir_CTS } from '../Controllers/Sesion/CTS_Sesion';
import { CambiarBroker_CTS, OBR_Broker_CTS } from '../Controllers/Broker/CTS_Broker';
import { CambiarCuentas_CTS, OBR_Cuentas_CTS } from '../Controllers/Cuentas/CTS_Cuentas';
import { CambiarBilleteras_CTS, OBR_Contabilidad_CTS } from '../Controllers/Contabilidad/CTS_Contabilidad';
import { OBR_Inicio_CTS } from '../Controllers/Inicio/CTS_Inicio';
import { CambiarIdentidades_CTS, CrearInstalador_CTS, DescargarInstalador_CTS, OBR_Identidades_CTS } from '../Controllers/Identidades/CTS_Identidades';
import { CerrarMes_CTS, OBR_Cierres_CTS, OBR_InformeDelCierre_CTS, ReabrirMes_CTS } from '../Controllers/Cierres/CTS_Cierres';
import { ContestarRehacerPartida_CTS, CorregirCuentasDePartida_CTS, HacerPuntoDePartida_CTS, OBR_CuentaParaSumar_CTS, OBR_PuntoDePartida_CTS, PedirRehacerPartida_CTS } from '../Controllers/Partida/CTS_PuntoDePartida';
import { CrearCodigoDeMimical_CTS, DescargarMimical_CTS, OBR_Mimical_CTS, ValidarMimical_CTS, VincularMimical_CTS } from '../Controllers/Mimical/CTS_Mimical';
import { CambiarSalas_CTS, CambiarUsuario_CTS, OBR_Historial_CTS, OBR_MiSala_CTS, OBR_Panel_CTS, OBR_SegundoFactor_CTS, OBR_Usuarios_CTS, VerificarSegundoFactor_CTS } from '../Controllers/Administracion/CTS_Administracion';
import { exigirConector } from '../Middlewares/conector';
import { exigirMaster, exigirSegundoFactor, exigirSesion, verComoTrader } from '../Middlewares/sesion';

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

// Contrato de Mimical, el copiador de órdenes.
router.post('/api/integrations/mimical/activate', VincularMimical_CTS);
router.post('/api/integrations/mimical/validate', ValidarMimical_CTS);

router.get('/api/sesion', OBR_Sesion_CTS);
router.post('/api/sesion', Entrar_CTS);
router.delete('/api/sesion', Salir_CTS);

// Aplicación. Un Admin Master puede leer la de otro usuario.
const aplicacion = [exigirSesion, verComoTrader];
router.get('/api/operaciones', aplicacion, OBR_Operaciones_CTS);
router.post('/api/operaciones/cambios', aplicacion, CambiarOperaciones_CTS);
router.get('/api/cuentas', aplicacion, OBR_Cuentas_CTS);
router.post('/api/cuentas/cambios', aplicacion, CambiarCuentas_CTS);
router.get('/api/broker', aplicacion, OBR_Broker_CTS);
router.post('/api/broker/cambios', aplicacion, CambiarBroker_CTS);
router.get('/api/contabilidad', aplicacion, OBR_Contabilidad_CTS);
router.post('/api/contabilidad/cambios', aplicacion, CambiarBilleteras_CTS);
router.get('/api/inicio', aplicacion, OBR_Inicio_CTS);
router.get('/api/punto-de-partida', aplicacion, OBR_PuntoDePartida_CTS);
router.post('/api/punto-de-partida', aplicacion, HacerPuntoDePartida_CTS);
router.get('/api/punto-de-partida/cuenta', aplicacion, OBR_CuentaParaSumar_CTS);
router.post('/api/punto-de-partida/cuentas', aplicacion, CorregirCuentasDePartida_CTS);
router.post('/api/punto-de-partida/rehacer', aplicacion, PedirRehacerPartida_CTS);
router.get('/api/identidades', aplicacion, OBR_Identidades_CTS);
router.post('/api/identidades/cambios', aplicacion, CambiarIdentidades_CTS);
router.post('/api/instalador', aplicacion, CrearInstalador_CTS);
router.get('/api/instalador/:codigo', DescargarInstalador_CTS);
router.get('/api/mimical', aplicacion, OBR_Mimical_CTS);
router.post('/api/mimical', aplicacion, CrearCodigoDeMimical_CTS);
router.get('/api/mimical/:codigo', DescargarMimical_CTS);

// Administración: solo Admin Master, con el código de su celular.
router.get('/api/admin/segundo-factor', exigirSesion, exigirMaster, OBR_SegundoFactor_CTS);
router.post('/api/admin/segundo-factor', exigirSesion, exigirMaster, VerificarSegundoFactor_CTS);
const master = [exigirSesion, exigirMaster, exigirSegundoFactor];
router.get('/api/admin/usuarios', master, OBR_Usuarios_CTS);
router.post('/api/admin/usuarios', master, CambiarUsuario_CTS);
router.post('/api/admin/salas', master, CambiarSalas_CTS);
router.get('/api/admin/panel', master, OBR_Panel_CTS);
router.get('/api/admin/cierres', master, OBR_Cierres_CTS);
router.get('/api/admin/cierres/:id', master, OBR_InformeDelCierre_CTS);
router.post('/api/admin/cierres', master, CerrarMes_CTS);
router.post('/api/admin/cierres/reabrir', master, ReabrirMes_CTS);
router.post('/api/admin/punto-de-partida', master, ContestarRehacerPartida_CTS);
router.get('/api/admin/historial', master, OBR_Historial_CTS);

// El admin de una sala: solo mira, y solo a los suyos.
router.get('/api/mi-sala', exigirSesion, OBR_MiSala_CTS);

export default router;
