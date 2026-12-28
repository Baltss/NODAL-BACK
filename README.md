# NODAL-BACK

Backend de NODAL v2. **Toda la lógica de negocio vive acá**; la base (Postgres en
Railway) solo guarda datos: no tiene funciones, triggers ni vistas (lo verifica
`DataBase/migrar.test.ts`). Plan completo: `Baltss/NODAL-APP`, `tasks/plan-v2.md`.

## Estructura (como Don Nene)

```
app.ts               arranque de Express
DataBase/            conexión, migrador y migrations/*.sql (solo tablas)
Routes/              rutas HTTP
Middlewares/         errores, auth, roles
Controllers/<Dom>/   HTTP: valida la entrada, llama al servicio, responde
Services/<Dom>/      reglas de negocio y orquestación, una transacción por caso de uso
Models/<Dom>/        acceso a cada tabla (SQL con pg), sin reglas
Domain/<Dom>/        funciones puras con tests (trades, cobertura, cuentas, libro, períodos)
Security/            login y tokens
Jobs/                barrido periódico dentro del proceso
scripts/             migrar, importar y replay por consola
```

Flujo de un pedido: `Route → Middleware → Controller → Service → Domain → Model → base`.

## Desarrollo

```bash
cp .env.example .env    # DATABASE_URL de un Postgres local
npm install
npm run migrate
npm run dev
```

Verificación: `npm run typecheck`, `npm run lint`, `npm test`
(los tests de base usan `TEST_DATABASE_URL`, una base vacía).

## Railway

Servicio con `DATABASE_URL=${{Postgres.DATABASE_URL}}` y `GOOGLE_CLIENT_ID` (login con Google). El navegador no llega directo: el
frontend reenvía `/api` a este servicio, y la sesión viaja en una cookie `HttpOnly`.
`npm start` aplica las migraciones pendientes y levanta el servidor.
