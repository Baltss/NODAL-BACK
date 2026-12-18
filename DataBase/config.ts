// Única lectura de variables de entorno. Nada secreto se escribe en el código.
const requerida = (nombre: string): string => {
  const valor = process.env[nombre];
  if (!valor) throw new Error(`Falta la variable de entorno ${nombre}`);
  return valor;
};

export const config = {
  port: Number(process.env.PORT ?? 8080),
  databaseUrl: () => requerida('DATABASE_URL'),
  corsOrigins: (process.env.CORS_ORIGINS ?? '').split(',').map((o) => o.trim()).filter(Boolean)
};
