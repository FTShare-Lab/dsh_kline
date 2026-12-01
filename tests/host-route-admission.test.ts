import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const runtime = await mkdtemp(join(tmpdir(), 'kline-admission-'))
process.env.DSH_KLINE_RUNTIME_DIR = runtime
process.env.DSH_KLINE_CACHE_DIR = join(runtime, 'cache')
const { apply, inject } = await import('../src/index.ts')
after(() => rm(runtime, {recursive:true, force:true}))

async function serve(connection: unknown, providerConnection?: unknown, disposers: Array<() => void> = []) {
  let handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
  apply({effect: callback => {callback()}, connection: connection as never,
    inject: (deps, callback) => {
      if (deps[0] === 'connection.authentication' && providerConnection) callback({
        connection:providerConnection as never, effect: body => {disposers.push(body())},
        webServer:{register:()=>()=>{}},
      })
    },
    webServer:{register: route => {handler=route.handler; return () => {}}}})
  const server=createServer((req,res) => {void handler(req,res)})
  await new Promise<void>(resolve => server.listen(0,'127.0.0.1',resolve))
  return {origin:`http://127.0.0.1:${(server.address() as {port:number}).port}`,
    async close() {server.closeAllConnections(); await new Promise<void>(resolve=>server.close(()=>resolve()))}}
}

const cases: [string, unknown, number][] = [
  ['legacy owner', {requestRejection:()=>undefined}, 404],
  ['legacy unauthenticated', {requestRejection:()=>401}, 401],
  ['legacy untrusted source', {requestRejection:()=>403}, 403],
  ['legacy unavailable', {requestRejection:()=>503}, 503],
  ['legacy invalid success value', {requestRejection:()=>false}, 503],
  ['legacy unexpected status', {requestRejection:()=>200}, 503],
  ['legacy async contract mismatch', {requestRejection:()=>Promise.resolve(undefined)}, 503],
  ['missing service', undefined, 503],
  ['missing API', {}, 503],
  ['legacy exception', {requestRejection:()=>{throw Error('private-auth-detail')}}, 503],
  ['modern owner', {admit:()=>({peer:{principal:{kind:'owner'}}})}, 404],
  ['modern viewer', {admit:()=>({peer:{principal:{kind:'viewer'}}})}, 403],
  ['modern disposed owner', {admit:()=>({peer:{principal:{kind:'owner'},signal:{aborted:true}}})}, 401],
  ['modern unauthenticated', {admit:()=>({rejection:401})}, 401],
  ['modern untrusted source', {admit:()=>({rejection:403})}, 403],
  ['modern unavailable', {admit:()=>({rejection:503})}, 503],
  ['modern invalid rejection', {admit:()=>({rejection:undefined,peer:{principal:{kind:'owner'}}})}, 503],
  ['modern absent result', {admit:()=>undefined}, 503],
  ['modern malformed peer', {admit:()=>({peer:{}})}, 503],
  ['modern async contract mismatch', {admit:()=>Promise.resolve({peer:{principal:{kind:'owner'}}})}, 503],
]
for (const [name,connection,status] of cases) test(name,async()=>{
  const host=await serve(connection)
  try {
    const response=await fetch(host.origin+'/dsh-kline/not-a-route')
    assert.equal(response.status,status)
    assert.equal(response.headers.get('cache-control'),'no-store')
    assert.ok(!(await response.text()).includes('private-auth-detail'))
  } finally {await host.close()}
})

test('modern rejection or failure never falls back to the legacy success path',async()=>{
  for(const admit of [()=>({rejection:401}),()=>{throw Error('private-auth-detail')}]) {
    let fallback=0
    const host=await serve({admit,requestRejection:()=>{fallback++;return undefined}})
    try {assert.ok([401,503].includes((await fetch(host.origin+'/dsh-kline/healthz')).status));assert.equal(fallback,0)}
    finally {await host.close()}
  }
})

test('the optional authentication-provider injection is used only while its scope is alive',async()=>{
  const disposers:Array<()=>void>=[]
  const host=await serve({admit:()=>{throw Error('provider injection unavailable')}},
    {admit:()=>({peer:{principal:{kind:'owner'}}})},disposers)
  try {
    assert.equal((await fetch(host.origin+'/dsh-kline/not-a-route')).status,404)
    for(const dispose of disposers)dispose()
    assert.equal((await fetch(host.origin+'/dsh-kline/not-a-route')).status,503)
  } finally {await host.close()}
})

test('host authentication is a declared dependency and protects every route before dispatch',async()=>{
  assert.ok(inject.includes('connection'))
  let checked=0
  const host=await serve({requestRejection:()=>{checked++;return 401}})
  const reads=['healthz','recovery?conversation=private','data?session='+'a'.repeat(32),
    'session?session='+'a'.repeat(32),'logo.jpg','vendor/klinecharts.min.js','not-a-route']
  const writes=['context','api/tools/configure_ftshare','api/tools/watchlist_save',
    'api/tools/fetch_security_workspace','api/tools/workbench_prepare_edit','api/tools/data_source_status']
  try {
    for(const path of reads) assert.equal((await fetch(host.origin+'/dsh-kline/'+path)).status,401,path)
    for(const path of writes) {
      const response=await fetch(host.origin+'/dsh-kline/'+path,{method:'POST',
        headers:{'Content-Type':'text/plain',Origin:'https://untrusted.invalid','Sec-Fetch-Site':'cross-site'},body:'not valid JSON'})
      assert.equal(response.status,401,path)
    }
    const head=await fetch(host.origin+'/dsh-kline/healthz',{method:'HEAD'})
    assert.equal(head.status,401);assert.equal(await head.text(),'')
    assert.equal(checked,reads.length+writes.length+1)
  } finally {await host.close()}
})

test('only an authenticated owner reaches the private backend; its token stays private',async()=>{
  let forwarded=0
  const backend=createServer((req,res)=>{
    forwarded++;assert.equal(req.headers['x-dsh-kline-token'],'b'.repeat(32))
    res.setHeader('Content-Type','application/json');res.end('{"ok":true,"authenticated_owner":true}')
  })
  await new Promise<void>(resolve=>backend.listen(0,'127.0.0.1',resolve))
  const directory=join(runtime,'services');await mkdir(directory,{recursive:true})
  await writeFile(join(directory,`${process.pid}.json`),JSON.stringify({ok:true,process_id:process.pid,
    host_process_id:process.pid,service_url:`http://127.0.0.1:${(backend.address() as {port:number}).port}`,
    service_token:'b'.repeat(32),session:'',published_at:Math.floor(Date.now()/1000)}),{mode:0o600})
  const seen:IncomingMessage[]=[]
  const host=await serve({admit:(req:IncomingMessage)=>{
    seen.push(req)
    if(req.headers.origin==='https://untrusted.invalid')return {rejection:403}
    return req.headers.cookie==='host=owner' ? {peer:{principal:{kind:'owner'}}} : {rejection:401}
  }})
  const url=host.origin+'/dsh-kline/api/tools/data_source_status'
  try {
    const post=(headers:Record<string,string>)=>fetch(url,{method:'POST',headers,body:'{}'})
    assert.equal((await post({'x-dsh-kline-token':'b'.repeat(32)})).status,401)
    assert.equal((await post({Cookie:'host=owner',Origin:'https://untrusted.invalid'})).status,403)
    assert.equal(forwarded,0)
    const response=await post({Cookie:'host=owner','Content-Type':'application/json'})
    assert.equal(response.status,200);assert.equal((await response.json()).authenticated_owner,true)
    assert.equal(forwarded,1);assert.equal(seen.length,3)
  } finally {
    await host.close();backend.closeAllConnections()
    await new Promise<void>(resolve=>backend.close(()=>resolve()))
  }
})
