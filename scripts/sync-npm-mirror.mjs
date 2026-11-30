import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

export const PACKAGE = '@ftshare-lab/dsh-kline'
const OFFICIAL = 'https://registry.npmjs.org'
const MIRROR = 'https://registry.npmmirror.com'
const encodedName = encodeURIComponent(PACKAGE)
class InvalidRelease extends Error {}

export function releaseVersion(version) {
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version))
    throw new InvalidRelease('必须指定准确的 npm 版本，例如 0.6.14。')
  return version
}

export function registryClient({ fetchImpl = fetch, remaining = () => 30_000 } = {}) {
  async function request(url, options = {}) {
    const timeout = Math.min(30_000, remaining())
    if (timeout <= 0) throw Error('等待 registry 超时。')
    const response = await fetchImpl(url, { ...options, signal: AbortSignal.timeout(timeout),
      headers: { 'Cache-Control': 'no-cache', ...options.headers } })
    if (!response.ok) {
      await response.body?.cancel()
      const error = Object.assign(Error(`Registry HTTP ${response.status}: ${new URL(url).hostname}`), { status: response.status })
      if (response.status >= 400 && response.status < 500 && ![404, 408, 429].includes(response.status))
        throw new InvalidRelease(error.message)
      throw error
    }
    return response
  }
  async function consume(response, limit, onChunk) {
    let bytes = 0
    for await (const chunk of response.body) {
      bytes += chunk.length
      if (bytes > limit) throw new InvalidRelease('Registry 响应超出大小限制。')
      onChunk(chunk)
    }
    if (!bytes) throw Error('Registry 返回了空响应。')
    return bytes
  }
  return {
    async json(url, options) {
      const response = await request(url, { ...options, headers: { Accept: 'application/json', ...options?.headers } })
      const chunks = []
      await consume(response, 4 * 1024 * 1024, chunk => chunks.push(chunk))
      return JSON.parse(Buffer.concat(chunks).toString('utf8'))
    },
    async download(url, integrity) {
      const parsed = new URL(url)
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password)
        throw new InvalidRelease('安装包必须使用无凭据的 HTTPS 下载地址。')
      const response = await request(parsed)
      const hash = createHash('sha512')
      const bytes = await consume(response, 64 * 1024 * 1024, chunk => hash.update(chunk))
      if (`sha512-${hash.digest('base64')}` !== integrity)
        throw new InvalidRelease(`安装包校验失败：${parsed.hostname}，停止验收。`)
      return bytes
    },
  }
}

export function validateManifest(manifest, version, expectedIntegrity) {
  if (manifest?.name !== PACKAGE || manifest.version !== version)
    throw new InvalidRelease('Registry 返回的包名或版本不符合本次发布。')
  const integrity = manifest.dist?.integrity
  if (typeof integrity !== 'string' || !/^sha512-[A-Za-z0-9+/]+={0,2}$/.test(integrity))
    throw new InvalidRelease('Registry 缺少有效的 SHA-512 安装包校验值。')
  if (expectedIntegrity && integrity !== expectedIntegrity)
    throw new InvalidRelease('官方源、镜像或本地发行附件的校验值不一致；不能覆盖同一版本。')
  if (typeof manifest.dist.tarball !== 'string') throw new InvalidRelease('Registry 缺少安装包地址。')
  return integrity
}

export async function publishedVersion(version, expectedIntegrity, client = registryClient()) {
  const url = `${OFFICIAL}/${encodedName}/${releaseVersion(version)}`
  // A 404 is the only condition that permits a new upload. Network or auth
  // failures must not be treated as proof that a version does not exist.
  try {
    const manifest = await client.json(url)
    validateManifest(manifest, version, expectedIntegrity)
    return manifest
  } catch (error) {
    if (error.status === 404) return null
    throw error
  }
}

export async function syncNpmMirror({ version, expectedIntegrity, timeoutMs = 600_000, intervalMs = 5_000,
  fetchImpl = fetch, now = Date.now, sleep = delay, log = console.log } = {}) {
  releaseVersion(version)
  const deadline = now() + timeoutMs
  const client = registryClient({ fetchImpl, remaining: () => deadline - now() })
  async function waitFor(label, operation) {
    let lastError
    while (now() < deadline) {
      try { return await operation() }
      catch (error) {
        if (error instanceof InvalidRelease) throw error
        lastError = error
      }
      await sleep(Math.min(intervalMs, Math.max(0, deadline - now())))
    }
    throw Error(`${label}超时：${lastError?.message || '未完成'}。`)
  }
  log(`确认 npm 官方版本 ${PACKAGE}@${version}…`)
  const official = await waitFor('等待官方源', () => client.json(`${OFFICIAL}/${encodedName}/${version}`))
  const integrity = validateManifest(official, version, expectedIntegrity)
  await waitFor('下载官方安装包', () => client.download(official.dist.tarball, integrity))
  const officialIndex = await waitFor('读取官方目录', async () => {
    const index = await client.json(`${OFFICIAL}/${encodedName}`)
    if (!index.versions?.[version]) throw Error('官方完整版本目录尚未更新')
    validateManifest(index.versions[version], version, integrity)
    return index
  })
  log('官方安装包下载与 SHA-512 校验通过，正在同步国内镜像…')
  const task = await waitFor('创建镜像同步任务', () => client.json(`${MIRROR}/-/package/${encodedName}/syncs`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ skipDependencies: true, specificVersions: JSON.stringify([version]), tips: 'dsh-kline npm release verification' }),
  }))
  if (!task.ok || typeof task.id !== 'string' || !task.id)
    throw Error('国内镜像未接受同步任务。')
  const taskUrl = `${MIRROR}/-/package/${encodedName}/syncs/${encodeURIComponent(task.id)}`
  await waitFor('等待镜像同步', async () => {
    const status = await client.json(taskUrl)
    if (['error', 'fail', 'failed'].includes(status.state))
      throw new InvalidRelease(`国内镜像同步失败，任务 ${task.id}；npm 官方版本不回滚。`)
    if (status.state !== 'success') throw Error(`同步任务仍在${status.state || '等待'}状态`)
  })
  const bytes = await waitFor('验证镜像下载', async () => {
    for (const accept of ['application/json', 'application/vnd.npm.install-v1+json']) {
      const index = await client.json(`${MIRROR}/${encodedName}`, { headers: { Accept: accept } })
      if (!index.versions?.[version] || (officialIndex['dist-tags']?.latest === version && index['dist-tags']?.latest !== version))
        throw Error(`镜像版本目录尚未更新：${accept}`)
      validateManifest(index.versions[version], version, integrity)
    }
    const mirrored = await client.json(`${MIRROR}/${encodedName}/${version}`)
    validateManifest(mirrored, version, integrity)
    return client.download(mirrored.dist.tarball, integrity)
  })
  log(`国内镜像 ${PACKAGE}@${version} 验证通过：目录可见，安装包可下载，${bytes} 字节，SHA-512 与官方源一致。`)
  return { version, integrity, bytes, taskId: task.id }
}

export async function main(args = process.argv.slice(2)) {
  if (args[0] === '--') args = args.slice(1)
  if (args.length < 1 || args.length > 2) throw Error('用法：pnpm sync:npm-mirror <准确版本> [已核验的 TGZ 路径]')
  const expectedIntegrity = args[1] ? `sha512-${createHash('sha512').update(await readFile(resolve(args[1]))).digest('base64')}` : undefined
  return syncNpmMirror({ version: args[0], expectedIntegrity })
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  main().catch(error => { console.error(`镜像验收未完成：${error.message}`); process.exitCode = 1 })
