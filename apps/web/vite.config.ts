import { defineConfig, normalizePath, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import { resolve } from 'node:path'

const engineData = normalizePath(resolve(__dirname, '../../packages/engine/src/data')) + '/'
const actionData = new Set(['actions.json', 'execution-damage.json', 'release-action-resources.json', 'release-new-characters.json'])
const warehouseData = new Set([
  'characterBanners.json', 'characters.json', 'limitedCharacterReleaseOrder.json', 'release-new-character-stats.json',
  'release-roster.json', 'release-catalysts.json', 'release-equipment.json', 'release-motives.json', 'release-suits.json',
])

function engineWorkerEntry(): Plugin {
  const virtualId = 'virtual:engine-worker-url'
  const resolvedId = '\0' + virtualId
  const source = 'src/workers/engine.worker.ts'
  let devUrl: string | undefined

  return {
    name: 'engine-worker-entry',
    configResolved(config) {
      if (config.command === 'serve') devUrl = config.base + source
    },
    resolveId(id) {
      if (id === virtualId) return resolvedId
    },
    load(id) {
      if (id !== resolvedId) return
      if (devUrl) return `export default ${JSON.stringify(devUrl)}`
      // Use the main build graph so the page and the worker import the same cacheable modules.
      const worker = this.emitFile({ type: 'chunk', id: resolve(__dirname, source), name: 'engine.worker' })
      return `export default import.meta.ROLLUP_FILE_URL_${worker}`
    },
  }
}

function manualChunks(id: string) {
  if (/\/node_modules\/(?:vue|@vue)\//.test(id)) return 'vue'
  if (!id.startsWith(engineData) || !id.endsWith('.json')) return
  const file = id.slice(engineData.length)
  if (file === 'meta.json') return
  if (warehouseData.has(file)) return 'warehouse-data'
  return actionData.has(file) ? 'action-data' : 'game-data'
}

export default defineConfig({
  base: './',
  define: {
    __SITE_BUILD_DATE__: JSON.stringify(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date())),
  },
  plugins: [vue(), engineWorkerEntry(), process.env.VITE_ONLINE_PLAZA === 'toy-structured' && {
    name: 'bilibili-toy-sdk',
    transformIndexHtml: () => [{
      tag: 'script',
      attrs: { src: 'https://s1.hdslb.com/bfs/seed/toy/app/sdk/toy-sdk.js', defer: true },
      injectTo: 'head',
    }],
  }, {
    name: 'relative-engine-icons',
    enforce: 'pre',
    transform(code, id) {
      // The engine and its generated catalogs use site-root paths outside Vite.
      if (normalizePath(id).startsWith(normalizePath(resolve(__dirname, '../../packages/engine/src')) + '/')) {
        return code.replace(/(["'])\/game-icons\//g, '$1./game-icons/')
      }
    },
  }],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
      '@sp-lab/engine': resolve(__dirname, '../../packages/engine/src/index.ts'),
    },
  },
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks,
      },
    },
  },
})
