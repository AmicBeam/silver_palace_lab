import { defineConfig, normalizePath } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'node:path'

const engineData = normalizePath(resolve(__dirname, '../../packages/engine/src/data')) + '/'
const actionData = new Set(['actions.json', 'execution-damage.json', 'release-action-resources.json', 'release-action-scales.json'])

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
      '@sp-lab/engine': resolve(__dirname, '../../packages/engine/src/index.ts'),
    },
  },
  worker: {
    format: 'es',
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:8787',
        changeOrigin: true,
      },
    },
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (/\/node_modules\/(?:vue|@vue)\//.test(id)) return 'vue'
          if (!id.startsWith(engineData) || !id.endsWith('.json')) return
          const file = id.slice(engineData.length)
          if (file === 'meta.json') return
          return actionData.has(file) ? 'action-data' : 'game-data'
        },
      },
    },
  },
})
