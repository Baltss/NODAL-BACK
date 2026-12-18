import { defineConfig } from 'vitest/config';

// Los tests de base comparten una base de prueba: van de a uno.
export default defineConfig({ test: { env: { NODE_ENV: 'test' }, fileParallelism: false } });
