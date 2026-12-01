import path from 'path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
    },
    dedupe: ['react', 'react-dom'],
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test/setup.ts'],
    // 기능별 정확도·신뢰성 자동 기록 (docs/test-metrics). 끄기: TEST_METRICS=0
    reporters: ['default', path.resolve(import.meta.dirname, '../../scripts/test-metrics/vitest-reporter.mjs')],
  },
});
