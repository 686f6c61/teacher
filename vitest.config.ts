import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      'packages/core',
      'packages/teacher-llm-router',
      'packages/teacher-embeddings-router',
      'packages/teacher-kb',
      'packages/teacher-bibliography',
      'packages/teacher-calendar',
      'packages/teacher-graph',
      'packages/teacher-skins',
      'packages/teacher-generation',
      'packages/teacher-rubrics',
      'packages/teacher-correction',
      'packages/teacher-forum',
      'packages/teacher-lab',
      'packages/teacher-export',
      'packages/teacher',
      'scripts',
      'pi-adapter',
    ],
    coverage: {
      enabled: false,
      provider: 'v8',
      reporter: ['text', 'lcov'],
    },
  },
});
