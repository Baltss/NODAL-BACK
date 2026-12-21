# Conector de NinjaTrader para NODAL v2

`NodalNinjaConnector.cs` y `instalador/NodalConnectorPilotInstaller.cs` son copia exacta de los de la app
actual (0.19). No se editan acá a mano: `scripts/compilar-conector.ps1` solo cambia el servidor permitido
y los nombres (clase, DLL, configuración y cola), y falla si el código cambió y un reemplazo no encaja.

## Compilar (PC con Windows y NinjaTrader 8)

    powershell -ExecutionPolicy Bypass -File scripts\compilar-conector.ps1

Deja `private/downloads/NODAL-Conector-V2.exe`. Al commitearlo, el backend lo sirve en `/update` y lo
ofrece en el latido si `VERSION_CONECTOR` (Services/Conector/SV_Actualizacion.ts) es mayor que la del
conector instalado.

## Instalar en una PC

1. Generar un código: `npx tsx scripts/codigo-de-enlace.ts --email <trader> [--identidad <nombre>]`.
2. Renombrar el instalador a `NODAL-Conector-V2-ENLACE-<código>.exe`, cerrar NinjaTrader y ejecutarlo.

Ojo: el instalador borra cualquier otro conector NODAL de esa PC (con copia de seguridad), incluido el de
la app actual. Esa PC deja de mandar datos a la app actual hasta que se reinstale aquel conector.
