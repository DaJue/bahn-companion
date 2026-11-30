import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import { handleRequest } from './server/api.mjs'

export default defineConfig({
  base: './',
  server: {
    watch: { ignored: ['**/.android-tools/**', '**/android/**', '**/ios/**', '**/release/**'] },
  },
  oxc: { jsx: { runtime: 'automatic' } },
  build: {
    target: ['chrome109', 'safari16.4'],
    rolldownOptions: {
      input: {
        app: fileURLToPath(new URL('./index.html', import.meta.url)),
        tripCheck: fileURLToPath(new URL('./trip-check.html', import.meta.url)),
      },
    },
  },
  plugins: [{
    name: 'railway-data',
    transformIndexHtml(html, context) {
      return context.server ? html.replace(/<meta http-equiv="Content-Security-Policy"[^>]+>\s*/, '') : html
    },
    configureServer(server) {
      server.middlewares.use('/api/rail', async (req, res) => {
        try {
          if (req.method !== 'POST') {
            res.writeHead(405).end()
            return
          }
          const chunks = []
          let size = 0
          for await (const chunk of req) {
            size += chunk.length
            if (size > 280_000) {
              res.writeHead(413).end()
              return
            }
            chunks.push(chunk)
          }
          const result = await handleRequest(JSON.parse(Buffer.concat(chunks).toString('utf8')))
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify(result))
        } catch {
          res.writeHead(400).end()
        }
      })
    },
  }],
})
