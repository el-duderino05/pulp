// SPDX-License-Identifier: MPL-2.0
import { defineConfig } from 'vitest/config';

const setupFiles = ['src/test/setup-dom.ts'];

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'node', include: ['src/**/*.test.ts', 'experiments/**/*.test.ts'], environment: 'node', setupFiles } },
      { test: { name: 'dom', include: ['src/**/*.test.tsx'], environment: 'jsdom', setupFiles } },
    ],
  },
});
