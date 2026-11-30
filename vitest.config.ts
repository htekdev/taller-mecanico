import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./vitest.setup.ts'],
    exclude: ['node_modules/', 'dist/', '.next/', 'e2e/'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html', 'lcov'],
      exclude: [
        'node_modules/',
        '.next/',
        'e2e/',
        'vitest.config.ts',
        'vitest.setup.ts',
        '__tests__/',
        'app/layout.tsx',
        'app/globals.css',
        'app/login/**',
        'app/setup/**',
        'app/modules/**',
        'app/components/**',
        'app/page.tsx',
        'app/context/**',
        'src/db/**',
        'scripts/**',
        'next.config.ts',
        'postcss.config.mjs',
        'eslint.config.mjs',
        'app/api/**',
      ],
      thresholds: {
        lines: 60,
        functions: 60,
        branches: 50,
        statements: 60,
        'app/lib/reportes-cobranza.ts': {
          statements: 80,
          branches: 75,
          functions: 80,
          lines: 80,
        },
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
});