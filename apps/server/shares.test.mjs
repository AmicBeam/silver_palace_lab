import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { once } from 'node:events'
import test from 'node:test'
import { createShareServer } from './shares.mjs'

test('saves and retrieves an unlisted share under a reusable short token', async (t) => {
  const server = createShareServer(':memory:').listen(0, '127.0.0.1')
  t.after(() => new Promise(resolve => server.close(resolve)))
  await once(server, 'listening')
  const endpoint = `http://127.0.0.1:${server.address().port}/api/rotation-shares`
  const code = 'SP1-H4sIA-test'
  const publish = (value) => fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: value }),
  })

  const created = await publish(code)
  assert.equal(created.status, 200)
  const { token } = await created.json()
  assert.match(token, /^[A-Za-z0-9_-]{24}$/)
  assert.deepEqual(await (await publish(code)).json(), { token })
  assert.deepEqual(await (await fetch(`${endpoint}/${token}`)).json(), { code })
  assert.equal((await fetch(endpoint)).status, 404)
  assert.equal((await fetch(`${endpoint}/${'a'.repeat(24)}`)).status, 404)
  assert.equal((await publish('a bad code')).status, 400)
  assert.equal((await publish('SP1-' + 'a'.repeat(512 * 1024))).status, 413)
})

test('accepts private feedback, deduplicates retries and lists entries locally', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'silver-palace-feedback-test-'))
  const databasePath = join(directory, 'shares.db')
  const server = createShareServer(databasePath).listen(0, '127.0.0.1')
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    await rm(directory, { recursive: true, force: true })
  })
  await once(server, 'listening')

  const endpoint = `http://127.0.0.1:${server.address().port}/api/feedback`
  const payload = { requestId: '12'.repeat(16), message: '测试反馈\n请核对脱手点。' }
  const submit = (value) => fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value),
  })
  assert.equal((await fetch(endpoint)).status, 405)
  assert.equal((await fetch(endpoint + '/FB-1')).status, 404)
  assert.equal((await submit({ ...payload, message: '   ' })).status, 400)
  assert.equal((await submit({ ...payload, message: 'x'.repeat(2001) })).status, 400)
  assert.equal((await submit({ ...payload, message: 'x'.repeat(17 * 1024) })).status, 413)
  const response = await submit(payload)
  assert.equal(response.status, 201)
  const { reference } = await response.json()
  assert.equal(reference, 'FB-1')
  assert.deepEqual(await (await submit(payload)).json(), { reference })
  assert.equal((await submit({ ...payload, message: '不同的反馈' })).status, 409)

  const cli = fileURLToPath(new URL('./feedback.mjs', import.meta.url))
  const list = (key) => JSON.parse(execFileSync(process.execPath, [cli, databasePath, key], {
    encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1' },
  }))
  const entries = list('20')
  assert.equal(entries.length, 1)
  assert.equal(entries[0].message, payload.message)
  assert.deepEqual(list(reference), entries[0])
  assert.equal(list('FB-2'), null)
})
