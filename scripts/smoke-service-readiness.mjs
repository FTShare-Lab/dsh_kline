import { setTimeout as delay } from 'node:timers/promises'

// Readiness is distinct from locator registration. Do not retry authentication
// failures, network errors, malformed responses, or general server failures.
export async function waitForBackendReady(request, {
  timeoutMs = 300_000, intervalMs = 100, now = Date.now, sleep = delay,
} = {}) {
  const deadline = now() + timeoutMs
  while (true) {
    const response = await request()
    let detail
    try { detail = JSON.parse(response.text) } catch { return response }
    if (response.status !== 503 || detail?.reason !== 'runtime_preparing') return response
    const remaining = deadline - now()
    if (remaining <= 0) throw new Error('Sidecar backend remained runtime_preparing until the readiness deadline')
    await sleep(Math.min(intervalMs, remaining))
  }
}
