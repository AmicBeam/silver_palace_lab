import assert from 'node:assert/strict'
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
