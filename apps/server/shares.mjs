import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { createFeedbackInbox, feedbackPath, maxFeedbackBytes } from './feedback.mjs'

const collection = '/api/rotation-shares'
const tokenPattern = /^[A-Za-z0-9_-]{24}$/
const codePattern = /^SP1-[A-Za-z0-9_-]+$/
const maxBodyBytes = 512 * 1024

function sendJson(response, status, payload) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  response.end(JSON.stringify(payload))
}

async function readJson(request, maxBytes) {
  const contentType = request.headers['content-type']?.split(';')[0].trim()
  if (contentType !== 'application/json') return
  const chunks = []
  let size = 0
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > maxBytes) {
      request.resume()
      return
    }
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return
  }
}

export function createShareServer(databasePath) {
  const db = new DatabaseSync(databasePath)
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS rotation_shares (
      token TEXT PRIMARY KEY,
      digest TEXT UNIQUE NOT NULL,
      code TEXT NOT NULL
    );
  `)
  const insert = db.prepare('INSERT INTO rotation_shares VALUES (?, ?, ?) ON CONFLICT(digest) DO NOTHING')
  const findToken = db.prepare('SELECT token FROM rotation_shares WHERE digest = ?')
  const findCode = db.prepare('SELECT code FROM rotation_shares WHERE token = ?')
  const addFeedback = createFeedbackInbox(db)

  const server = createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (request, response) => {
    try {
      if (request.url === feedbackPath) {
        if (request.method !== 'POST') return sendJson(response, 405, { error: '此地址只接受反馈提交。' })
        if (Number(request.headers['content-length']) > maxFeedbackBytes) {
          request.resume()
          return sendJson(response, 413, { error: '反馈内容过长。' })
        }
        const { status, data } = addFeedback(await readJson(request, maxFeedbackBytes))
        return sendJson(response, status, data)
      }
      if (request.method === 'POST' && request.url === collection) {
        if (Number(request.headers['content-length']) > maxBodyBytes) {
          request.resume()
          return sendJson(response, 413, { error: '排轴过长，请精简后再分享。' })
        }
        const { code } = await readJson(request, maxBodyBytes) ?? {}
        if (typeof code !== 'string' || !codePattern.test(code)) {
          return sendJson(response, 400, { error: '排轴分享数据无效。' })
        }

        const digest = createHash('sha256').update(code).digest('hex')
        insert.run(randomBytes(18).toString('base64url'), digest, code)
        return sendJson(response, 200, findToken.get(digest))
      }

      const token = request.url?.startsWith(collection + '/') ? request.url.slice(collection.length + 1) : ''
      if (request.method === 'GET' && tokenPattern.test(token)) {
        const entry = findCode.get(token)
        if (entry) return sendJson(response, 200, entry)
      }
      return sendJson(response, 404, { error: '排轴分享链接不存在。' })
    } catch (error) {
      if (request.destroyed) return
      const feedback = request.url === feedbackPath
      console.error(feedback ? 'Feedback request failed' : 'Rotation share request failed', error)
      return sendJson(response, 500, { error: feedback ? '反馈暂不可用。' : '排轴分享暂不可用。' })
    }
  })
  server.once('close', () => db.close())
  return server
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const databasePath = process.env.SHARE_DB_PATH
  if (!databasePath) throw new Error('Set SHARE_DB_PATH before starting the rotation share service.')
  createShareServer(databasePath).listen(Number(process.env.PORT ?? 8788), '127.0.0.1')
}
