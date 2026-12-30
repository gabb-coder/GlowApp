import { defineConfig } from 'vitest/config'
import { BaseSequencer } from 'vitest/node'

// The access tests share one database: reading first, then the files that change things.
class ByName extends BaseSequencer {
  async sort(files) {
    return [...files].sort((a, b) => a.moduleId.localeCompare(b.moduleId))
  }
}

export default defineConfig({
  test: {
    fileParallelism: false,
    sequence: { sequencer: ByName },
    globalSetup: './tests/access/setup.js',
    testTimeout: 15000,
    hookTimeout: 15000,
  },
})
