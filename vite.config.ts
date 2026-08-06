import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 43127,
    strictPort: true,
  },
  preview: {
    port: 43127,
    strictPort: true,
  },
  build: {
    outDir: 'dist/client',
  },
  test: {
    environment: 'node',
    projects: [
      {
        test: {
          name: 'server',
          include: [
            'tests/server/**/*.test.ts',
            'tests/scripts/**/*.test.ts',
          ],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'client',
          include: ['tests/client/**/*.test.{ts,tsx}'],
          environment: 'jsdom',
          setupFiles: ['tests/client/setup.ts'],
        },
      },
    ],
  },
});
