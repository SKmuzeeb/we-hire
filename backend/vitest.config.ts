import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    globalSetup: ['./tests/helpers/globalSetup.ts'],
    testTimeout: 30_000,
    hookTimeout: 120_000,
    // Files run one at a time: the crash test spawns worker processes and scenario 17
    // drives 300 interviews; sharing the CPU makes their timing flaky, not their results.
    fileParallelism: false,
  },
})
