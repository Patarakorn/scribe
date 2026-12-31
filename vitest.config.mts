import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    environment: 'node',
    include: [
      'src/**/__tests__/**/*.test.ts',
      'packages/**/__tests__/**/*.test.ts',
      'workers/__tests__/**/*.test.ts',
      // The page for connecting another app (M16) is not part of the app: it has its own folder.
      'connect/__tests__/**/*.test.ts',
    ],
  },
});
