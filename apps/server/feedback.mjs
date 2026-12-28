import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

export const feedbackPath = '/api/feedback'
export const maxFeedbackBytes = 16 * 1024
const requestIdPattern = /^[0-9a-f]{32}$/
const maxFeedbackLength = 2000

export function createFeedbackInbox(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS feedback (
      id INTEGER PRIMARY KEY,
      request_id TEXT UNIQUE NOT NULL,
      message TEXT NOT NULL,
      received_at TEXT NOT NULL
    );
  `)
  const insert = db.prepare(`
    INSERT INTO feedback (request_id, message, received_at)
    VALUES (?, ?, ?) ON CONFLICT(request_id) DO NOTHING
  `)
  const find = db.prepare('SELECT id, message FROM feedback WHERE request_id = ?')

  return (payload) => {
    const { requestId, message } = payload ?? {}
    const text = typeof message === 'string' ? message.trim() : ''
    if (typeof requestId !== 'string' || !requestIdPattern.test(requestId) || !text || text.length > maxFeedbackLength) {
      return { status: 400, data: { error: '请输入 1 到 2000 字的反馈。' } }
    }
    insert.run(requestId, text, new Date().toISOString())
    const entry = find.get(requestId)
    if (entry.message !== text) return { status: 409, data: { error: '反馈已提交，请新建一条反馈。' } }
    return { status: 201, data: { reference: `FB-${entry.id}` } }
  }
}

function asFeedback({ id, message, received_at }) {
  return { reference: `FB-${id}`, receivedAt: received_at, message }
}

function viewInbox(databasePath, selection) {
  const db = new DatabaseSync(databasePath, { readOnly: true })
  try {
    if (/^FB-[1-9]\d{0,14}$/.test(selection)) {
      const row = db.prepare('SELECT id, message, received_at FROM feedback WHERE id = ?').get(Number(selection.slice(3)))
      return row ? asFeedback(row) : null
    }
    const limit = Number(selection)
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('请输入 1 到 100 条，或指定 FB-反馈编号。')
    return db.prepare('SELECT id, message, received_at FROM feedback ORDER BY id DESC LIMIT ?').all(limit).map(asFeedback)
  } finally {
    db.close()
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [path = process.env.SHARE_DB_PATH, selection = '20'] = process.argv.slice(2)
  if (!path) throw new Error('用法：node feedback.mjs <数据库路径> [条数或 FB-编号]')
  console.log(JSON.stringify(viewInbox(path, selection), null, 2))
}
