// Installs the packed plugin into an isolated DSH profile, boots DSH Web, and
// verifies that the bundle patch starts the MCP/chart service successfully.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { waitForBackendReady } from './smoke-service-readiness.mjs'

const project = resolve(fileURLToPath(new URL('..', import.meta.url)))
const archive = resolve(process.argv[2] || '')
assert.ok(process.argv[2]?.endsWith('.tgz'), 'Supply the packed .tgz path')
const dshBin = resolve(process.env.DSH_KLINE_TEST_DSH_BIN || join(project, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'))
const scratch = await mkdtemp(join(tmpdir(), 'dsh-kline-host-'))
const dshHome = join(scratch, 'DSH profile 空格')
const runtime = join(scratch, '运行 runtime')
const cache = join(scratch, '用户 cache')
await mkdir(dshHome, { recursive: true })
let installArchive = archive
const nested = process.argv.includes('--nested')
if (nested) {
  const bundle = join(scratch, 'bundle 安装')
  const packageRoot = join(bundle, 'node_modules', '@ftshare-lab', 'dsh-kline')
  await mkdir(packageRoot, { recursive: true })
  // Git-for-Windows tar can replace Unicode argv paths with '?'. Python's
  // native Unicode file APIs keep the actual nested-install fixture intact.
  const extract = `import sys, tarfile
with tarfile.open(sys.argv[1]) as archive:
    for member in archive.getmembers():
        if not member.name.startswith('package/'):
            raise ValueError('Unexpected package archive path')
        member.name = member.name[len('package/'):]
        if member.name:
            archive.extract(member, sys.argv[2], filter='data')
`
  const extracted = spawnSync(process.env.DSH_KLINE_TEST_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
    ['-c', extract, archive, packageRoot], { encoding: 'utf8', windowsHide: true })
  assert.equal(extracted.status, 0, extracted.stderr)
  const prefix = './node_modules/@ftshare-lab/dsh-kline/'
  const patch = (await readFile(join(packageRoot, 'cordis.patch.yml'), 'utf8'))
    .replace("name: './scripts/dsh-mcp-plugin.mjs'", `name: '${prefix}scripts/dsh-mcp-plugin.mjs'`)
    .replace("name: '@ftshare-lab/dsh-kline'", `name: '${prefix}lib/index.js'`)
  await writeFile(join(bundle, 'cordis.patch.yml'), patch)
  const version = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8')).version
  await writeFile(join(bundle, 'package.json'), JSON.stringify({ name: '@ftshare-lab/kline-nested-smoke', version: '1.0.0',
    dsh: { bundle: { patch: './cordis.patch.yml' } }, dependencies: { '@ftshare-lab/dsh-kline': version },
    bundledDependencies: ['@ftshare-lab/dsh-kline'], files: ['cordis.patch.yml'] }))
  const packed = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm',
    ['pack', '--ignore-scripts', '--json', '--pack-destination', scratch],
    { cwd: bundle, encoding: 'utf8', shell: process.platform === 'win32', windowsHide: true })
  assert.equal(packed.status, 0, packed.stderr)
  installArchive = join(scratch, JSON.parse(packed.stdout)[0].filename)
}
const env = {
  ...process.env,
  DSH_HOME: dshHome,
  DSH_KLINE_CACHE_DIR: cache,
  DSH_KLINE_RUNTIME_DIR: runtime,
  DSH_KLINE_STATE_DIR: join(scratch, 'isolated state'),
  DSH_KLINE_CHART_PORT: '0',
  // The isolated profile lives under a temporary path without a package.json;
  // prevent Corepack from trying to mutate /tmp/package.json while forwarding
  // the plugin install to pnpm.
  COREPACK_ENABLE_PROJECT_SPEC: '0',
  FTSHARE_API_KEY: '',
  FTSHARE_API_KEY_FILE: join(scratch, 'no-credentials.json'),
}

const install = spawnSync(process.execPath, [dshBin, 'plugin', '--profile', 'web', 'add', installArchive], {
  cwd: project,
  env,
  encoding: 'utf8',
  timeout: 120_000,
  windowsHide: true,
})
assert.equal(install.status, 0, `isolated DSH plugin install failed:\n${scrub(install.stderr + install.stdout)}`)
if (nested) {
  const profileRoot = join(dshHome, 'profiles', 'web', 'node_modules', '@ftshare-lab', 'dsh-kline')
  await assert.rejects(readFile(join(profileRoot, 'package.json')), { code: 'ENOENT' })
}

const child = spawn(process.execPath, [dshBin, '--profile', 'web', '--no-open', '--port', '0'], {
  cwd: project,
  env,
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
})
let output = ''
let errors = ''
child.stdout.on('data', chunk => { output += chunk.toString() })
child.stderr.on('data', chunk => { errors += chunk.toString() })
const exited = new Promise(resolveExit => child.once('exit', (code, signal) => resolveExit({ code, signal })))

function scrub(text) {
  return text.replace(/([?&]token=)[^\s]+/g, '$1[redacted]')
}

async function waitUntilReady() {
  const deadline = Date.now() + 300_000
  while (Date.now() < deadline) {
    if (output.includes('dsh web: http://')) return
    if (child.exitCode !== null) throw new Error(`DSH exited before ready (${child.exitCode}):\n${scrub(errors)}`)
    await new Promise(resolveDelay => setTimeout(resolveDelay, 100))
  }
  throw new Error(`DSH startup timed out:\n${scrub(errors)}`)
}

async function waitForServiceLocator() {
  const deadline = Date.now() + 300_000
  const serviceDirectory = join(runtime, 'services')
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`DSH exited before the MCP service became ready (${child.exitCode}):\n${scrub(errors)}`)
    try {
      const services = (await readdir(serviceDirectory)).filter(name => name.endsWith('.json'))
      if (services.length === 1) {
        const locator = JSON.parse(await readFile(join(serviceDirectory, services[0]), 'utf8'))
        const health = await fetch(`${locator.service_url}/healthz`).catch(() => null)
        if (health?.status === 200) return { serviceDirectory, services, locator }
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    await new Promise(resolveDelay => setTimeout(resolveDelay, 100))
  }
  throw new Error(`MCP service did not become ready:\n${scrub(errors)}`)
}

try {
  await waitUntilReady()
  const { services, locator } = await waitForServiceLocator()
  assert.equal(services.length, 1, `expected one MCP service locator, got ${services.length}`)
  const webUrl=output.match(/dsh web: (http:\/\/[^\s]+)/)?.[1]
  assert.ok(webUrl,'DSH Web URL was not reported')
  const sidecarHealth=new URL('/dsh-kline/healthz',webUrl)
  assert.equal((await fetch(sidecarHealth)).status,401,'anonymous requests must not read diagnostics')
  const queryTokenHealth=new URL(sidecarHealth)
  queryTokenHealth.search=new URL(webUrl).search
  assert.equal((await fetch(queryTokenHealth)).status,401,'only the root may exchange a launch token')
  const login=await fetch(webUrl,{redirect:'manual'})
  assert.equal(login.status,303,'the real host must exchange its launch URL for a browser session')
  const cookie=login.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ')
  assert.ok(cookie,'the host did not issue a session cookie')
  const headers={Cookie:cookie}
  // A registered locator and healthy MCP service can precede the sidecar's
  // backend handoff. Retry only the explicit preparation response; admission
  // failures and unexpected backend errors must still fail immediately.
  const diagnostics=await waitForBackendReady(async()=>{
    assert.equal(child.exitCode,null,'DSH exited while the sidecar backend was preparing')
    const response=await fetch(sidecarHealth,{headers,signal:AbortSignal.timeout(5000)})
    return {status:response.status,text:await response.text()}
  })
  const diagnosticsText=diagnostics.text
  assert.equal(diagnostics.status,200,`sidecar must reach its own live backend: ${scrub(diagnosticsText)}`)
  const detail=JSON.parse(diagnosticsText)
  assert.equal(detail.ok,true)
  assert.equal(detail.process_id,locator.process_id)
  assert.equal(detail.host_process_id,locator.host_process_id)
  assert.equal(detail.service_token,undefined)
  for(const path of ['/dsh-kline/logo.jpg','/dsh-kline/vendor/klinecharts.min.js']) {
    const target=new URL(path,webUrl)
    assert.equal((await fetch(target)).status,401,'assets must share the host admission fence')
    assert.equal((await fetch(target,{headers})).status,200,'authenticated browser assets must remain usable')
  }
  for(const action of ['data_source_status','watchlist_save','configure_ftshare','fetch_security_workspace','workbench_prepare_edit']) {
    const target=new URL('/dsh-kline/api/tools/'+action,webUrl)
    assert.equal((await fetch(target,{method:'POST',body:'{}'})).status,401,action+' must refuse anonymous callers')
    assert.equal((await fetch(target,{method:'POST',headers:{...headers,Origin:'https://untrusted.invalid',
      'Sec-Fetch-Site':'cross-site','Content-Type':'text/plain'},body:'{}'})).status,403,action+' must refuse cross-site callers')
  }
  const status=await fetch(new URL('/dsh-kline/api/tools/data_source_status',webUrl),{
    method:'POST',headers:{...headers,'Content-Type':'application/json'},body:'{}'})
  assert.equal(status.status,200,'the authenticated owner must still reach the market backend')
  assert.ok(!(await status.text()).includes(locator.service_token),'private backend token must not be returned')
  const post=async(action,args)=>{
    const result=await fetch(new URL('/dsh-kline/api/tools/'+action,webUrl),{
      method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(args)})
    assert.equal(result.status,200,action+' must remain available to the owner')
    const data=await result.json()
    return data.structuredContent || data
  }
  const before=await post('watchlist_get',{})
  assert.deepEqual(before.watchlist.items,[],'rejected writes must not change the isolated watchlist')
  const saved=await post('watchlist_save',{watchlist:{groups:[{id:'default',name:'Test'}],
    items:[{symbol:'TEST.X',name:'Test',groupId:'default'}]}})
  assert.equal(saved.ok,true)
  assert.equal((await post('watchlist_get',{})).watchlist.items[0].symbol,'TEST.X')
  assert.equal(JSON.parse(await readFile(join(env.DSH_KLINE_STATE_DIR,'watchlist-v1.json'),'utf8')).items[0].symbol,'TEST.X')
  const configuration=await post('configure_ftshare',{api_key:'',test_connection:false,persist:false})
  assert.equal(configuration.ok,true,'owner settings must work without writing real credentials')
  assert.equal(locator.ok, true)
  assert.ok(Number.isSafeInteger(locator.process_id) && locator.process_id > 0)
  console.log(`PASS isolated DSH Web ${nested ? 'nested bundle' : 'direct'} install + MCP/chart startup + authenticated routes + anonymous/cross-site rejection`)
} finally {
  if (child.exitCode === null) child.kill()
  await Promise.race([exited, new Promise(resolveDelay => setTimeout(resolveDelay, 5000))])
  await rm(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }).catch(() => {})
}
