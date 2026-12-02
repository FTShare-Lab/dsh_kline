import assert from 'node:assert/strict'
import test from 'node:test'
import { waitForBackendReady } from '../scripts/smoke-service-readiness.mjs'

const preparing = { status: 503, text: JSON.stringify({ reason: 'runtime_preparing' }) }

test('waits for backend preparation after locator registration', async () => {
  const ready = { status: 200, text: '{"ok":true}' }
  const responses = [preparing, preparing, ready]
  let waits = 0
  assert.equal(await waitForBackendReady(async () => responses.shift(), {
    sleep: async () => { waits++ },
  }), ready)
  assert.equal(waits, 2)
  assert.equal(responses.length, 0)
})

test('authentication and unexpected failures are never hidden by readiness retries', async () => {
  for (const response of [
    { status: 401, text: preparing.text },
    { status: 403, text: '{}' },
    { status: 503, text: '{"reason":"backend_unavailable"}' },
    { status: 503, text: '<html>unavailable</html>' },
    { status: 200, text: '{"ok":false}' },
  ]) {
    let requests = 0
    assert.equal(await waitForBackendReady(async () => { requests++; return response }), response)
    assert.equal(requests, 1)
  }
})

test('readiness has a bounded timeout including request time', async () => {
  let time = 0
  let requests = 0
  await assert.rejects(waitForBackendReady(async () => {
    requests++; time += 20; return preparing
  }, { timeoutMs: 250, intervalMs: 100, now: () => time, sleep: async ms => { time += ms } }),
  /runtime_preparing.*deadline/)
  assert.equal(requests, 3)
})

test('network and process-exit errors fail immediately', async () => {
  const failure = new Error('host exited')
  let requests = 0
  await assert.rejects(waitForBackendReady(async () => { requests++; throw failure }), error => error === failure)
  assert.equal(requests, 1)
})
