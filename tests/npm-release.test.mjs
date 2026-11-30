import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { PACKAGE, publishedVersion, registryClient, syncNpmMirror } from '../scripts/sync-npm-mirror.mjs'
import { publishNpm, readArchive } from '../scripts/publish-npm.mjs'

const version = '0.6.99'
const bytes = Buffer.from('release bytes: 中文')
const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`
const official = 'https://registry.npmjs.org'
const mirror = 'https://registry.npmmirror.com'
const path = '/' + encodeURIComponent(PACKAGE)
const json = value => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } })
const manifest = host => ({ name: PACKAGE, version, dist: { integrity, tarball: `${host}/artifact.tgz` } })
const index = host => ({ 'dist-tags': { latest: version }, versions: { [version]: manifest(host) } })

function fixture(override = () => {}) {
  let time = 0
  const calls = [], logs = []
  const fetchImpl = async (input, options) => {
    const url = String(input)
    calls.push({ url, options })
    assert.ok(options.signal instanceof AbortSignal)
    assert.equal(options.headers.Authorization, undefined)
    const overridden = override(url, options, calls)
    if (overridden) return overridden
    if (url.endsWith('/artifact.tgz')) return new Response(bytes)
    if (url === `${mirror}/-/package${path}/syncs` && options.method === 'PUT')
      return json({ ok: true, id: 'task-1', state: 'waiting' })
    if (url === `${mirror}/-/package${path}/syncs/task-1`) return json({ state: 'success' })
    if (url === official + path || url === mirror + path) return json(index(url.startsWith(official) ? official : mirror))
    if (url === `${official}${path}/${version}` || url === `${mirror}${path}/${version}`)
      return json(manifest(url.startsWith(official) ? official : mirror))
    throw Error(`unexpected URL ${url}`)
  }
  return { calls, logs, options: { version, expectedIntegrity: integrity, fetchImpl, now: () => time,
    sleep: async ms => { time += ms }, timeoutMs: 20, intervalMs: 1, log: text => logs.push(text) } }
}

test('release verification syncs the exact version then downloads and hashes both registry packages', async () => {
  const f = fixture()
  const result = await syncNpmMirror(f.options)
  assert.equal(result.bytes, bytes.length)
  assert.equal(result.integrity, integrity)
  const syncCall = f.calls.find(call => call.options.method === 'PUT')
  assert.deepEqual(JSON.parse(syncCall.options.body), { skipDependencies: true, specificVersions: '["0.6.99"]', tips: 'dsh-kline npm release verification' })
  assert.equal(f.calls.filter(call => call.url.endsWith('artifact.tgz')).length, 2)
  assert.ok(f.calls.findIndex(call => call.url === official + '/artifact.tgz') < f.calls.indexOf(syncCall))
  assert.match(f.logs.at(-1), /验证通过/)
})

test('waiting task, stale metadata, 404 and transient download errors retry until actual availability', async () => {
  let task = 0, packument = 0, detail = 0, download = 0
  const f = fixture(url => {
    if (url.endsWith('/syncs/task-1') && task++ === 0) return json({ state: 'processing' })
    if (url === mirror + path && packument++ === 0) return json({ 'dist-tags': { latest: '0.6.12' }, versions: {} })
    if (url === `${mirror}${path}/${version}` && detail++ === 0) return new Response('missing', { status: 404 })
    if (url === mirror + '/artifact.tgz' && download++ === 0) return new Response('busy', { status: 503 })
  })
  await syncNpmMirror(f.options)
  assert.ok(task >= 2 && packument >= 4 && detail >= 3 && download >= 2)
  assert.equal(f.calls.filter(call => call.options.method === 'PUT').length, 1)
})

test('sync success alone is insufficient when the mirror version never appears', async () => {
  const f = fixture(url => url === mirror + path ? json({ 'dist-tags': { latest: '0.6.12' }, versions: {} }) : undefined)
  await assert.rejects(syncNpmMirror(f.options), /验证镜像下载超时.*版本目录/)
  assert.ok(!f.logs.some(line => line.includes('国内镜像 @') && line.includes('验证通过')))
})

test('npm abbreviated metadata must also expose the new version, even if the full directory is fresh', async () => {
  const f = fixture((url, options) => url === mirror + path && options.headers.Accept === 'application/vnd.npm.install-v1+json'
    ? json({ 'dist-tags': { latest: '0.6.12' }, versions: {} }) : undefined)
  await assert.rejects(syncNpmMirror(f.options), /验证镜像下载超时.*install-v1/)
  assert.ok(!f.calls.some(call => call.url === mirror + '/artifact.tgz'))
})

test('an explicit failed sync task stops without reporting a successful release', async () => {
  const f = fixture(url => url.endsWith('/syncs/task-1') ? json({ state: 'fail' }) : undefined)
  await assert.rejects(syncNpmMirror(f.options), /同步失败.*官方版本不回滚/)
})

test('wrong metadata integrity and corrupted mirror bytes fail closed', async () => {
  for (const corruption of ['metadata', 'download']) {
    const f = fixture(url => {
      if (corruption === 'metadata' && url === mirror + path) {
        const data = index(mirror)
        data.versions[version].dist.integrity = 'sha512-AAAAAAAA'
        return json(data)
      }
      if (corruption === 'download' && url === mirror + '/artifact.tgz') return new Response('wrong bytes')
    })
    await assert.rejects(syncNpmMirror(f.options), /校验值不一致|安装包校验失败/)
  }
})

test('official artifact must match the approved local TGZ before a mirror task is created', async () => {
  const f = fixture()
  await assert.rejects(syncNpmMirror({ ...f.options, expectedIntegrity: 'sha512-AAAAAAAA' }), /校验值不一致/)
  assert.ok(!f.calls.some(call => call.options.method === 'PUT'))
})

test('registry outage is not interpreted as an unpublished version; only 404 permits uploading', async () => {
  const client = status => registryClient({ fetchImpl: async () => new Response('', { status }) })
  assert.equal(await publishedVersion(version, integrity, client(404)), null)
  for (const status of [401, 429, 503]) await assert.rejects(publishedVersion(version, integrity, client(status)), /Registry HTTP/)
})

test('publish performs upload then mirror verification, dry-run never syncs, and retries never republish', async () => {
  for (const mode of ['new', 'existing', 'dry-run']) {
    const calls = []
    await publishNpm({ filename: 'release.tgz', dryRun: mode === 'dry-run' }, {
      inspect: () => ({ archive: '/release.tgz', version, integrity }),
      lookup: async () => { calls.push('lookup'); return mode === 'existing' ? manifest(official) : null },
      publish: (_archive, dryRun) => { calls.push(dryRun ? 'dry-run' : 'upload') },
      sync: async input => { calls.push('sync'); assert.equal(input.expectedIntegrity, integrity) }, log: () => {},
    })
    assert.deepEqual(calls, mode === 'new' ? ['lookup', 'upload', 'sync'] : mode === 'existing' ? ['lookup', 'sync'] : ['dry-run'])
  }
})

test('publish failure never syncs, and post-upload failure clearly allows mirror-only recovery', async () => {
  let syncCalls = 0
  const dependencies = { inspect: () => ({ archive: '/release.tgz', version, integrity }), lookup: async () => null,
    publish: () => { throw Error('npm auth failed') }, sync: async () => { syncCalls++ }, log: () => {} }
  await assert.rejects(publishNpm({ filename: 'release.tgz' }, dependencies), /npm auth failed/)
  assert.equal(syncCalls, 0)
  await assert.rejects(publishNpm({ filename: 'release.tgz' }, { ...dependencies, publish: () => {},
    sync: async () => { throw Error('mirror timed out') } }), /npm 上传已完成.*mirror timed out[\s\S]*sync:npm-mirror 0.6.99/)
})

test('archive identity and checksum come from the actual approved artifact, including paths with spaces', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'kline npm release '))
  try {
    mkdirSync(join(scratch, 'package'))
    const file = join(scratch, 'package', 'package.json')
    const archive = join(scratch, 'release package.tgz')
    writeFileSync(file, JSON.stringify({ name: PACKAGE, version }))
    execFileSync('tar', ['-czf', archive, '-C', scratch, 'package'])
    const info = readArchive(archive)
    assert.equal(info.version, version)
    assert.equal(info.integrity, `sha512-${createHash('sha512').update(readFileSync(archive)).digest('base64')}`)
    writeFileSync(file, JSON.stringify({ name: 'some-other-package', version }))
    execFileSync('tar', ['-czf', archive, '-C', scratch, 'package'])
    assert.throws(() => readArchive(archive), /发行附件不是/)
  } finally { rmSync(scratch, { recursive: true, force: true }) }
})
