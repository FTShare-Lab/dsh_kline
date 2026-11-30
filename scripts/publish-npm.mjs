import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { PACKAGE, publishedVersion, releaseVersion, syncNpmMirror } from './sync-npm-mirror.mjs'

export function readArchive(filename) {
  const archive = realpathSync(resolve(filename))
  const manifest = JSON.parse(execFileSync('tar', ['-xOf', archive, 'package/package.json'], { encoding: 'utf8', maxBuffer: 1024 * 1024 }))
  if (manifest.name !== PACKAGE) throw Error('发行附件不是 @ftshare-lab/dsh-kline。')
  releaseVersion(manifest.version)
  return { archive, version: manifest.version, integrity: `sha512-${createHash('sha512').update(readFileSync(archive)).digest('base64')}` }
}

function runNpmPublish(archive, dryRun) {
  // Execute npm's JS entry with Node, avoiding shell interpolation of paths on
  // Windows. npm authentication remains interactive and is never logged here.
  const binary = execFileSync(process.platform === 'win32' ? 'where.exe' : 'which', ['npm'], { encoding: 'utf8' }).trim().split(/\r?\n/)[0]
  const real = realpathSync(binary)
  const cli = real.endsWith('.js') ? real : join(dirname(real), 'node_modules', 'npm', 'bin', 'npm-cli.js')
  if (!existsSync(cli)) throw Error('无法定位 npm CLI；请确认 Node.js/npm 安装正常。')
  const result = spawnSync(process.execPath, [cli, 'publish', archive, '--access', 'public', '--registry=https://registry.npmjs.org',
    ...(dryRun ? ['--dry-run'] : [])], { stdio: 'inherit', shell: false })
  if (result.error || result.signal || result.status !== 0)
    throw Error('npm 发布命令未成功。请核实登录或验证状态；重新运行本命令会先检查版本是否已经上传。')
}

export async function publishNpm({ filename, dryRun = false }, {
  inspect = readArchive, lookup = publishedVersion, publish = runNpmPublish, sync = syncNpmMirror, log = console.log,
} = {}) {
  const release = inspect(filename)
  if (dryRun) {
    publish(release.archive, true)
    log('仅完成发布预演；没有上传 npm，也没有触发镜像同步。')
    return
  }
  const existing = await lookup(release.version, release.integrity)
  if (existing) log(`npm 已有相同安装包 ${release.version}，跳过上传，只补做同步与下载验收。`)
  else publish(release.archive, false)
  try {
    return await sync({ version: release.version, expectedIntegrity: release.integrity, log })
  } catch (error) {
    throw Error(`npm 上传已完成或相同版本已存在，但镜像验收未通过：${error.message}\n不要重新发布或修改同一版本；使用 pnpm sync:npm-mirror ${release.version} 补做验收。`)
  }
}

export async function main(args = process.argv.slice(2)) {
  if (args[0] === '--') args = args.slice(1)
  const dryRun = args.includes('--dry-run')
  const filenames = args.filter(arg => arg !== '--dry-run')
  if (filenames.length !== 1 || filenames[0].startsWith('--'))
    throw Error('用法：pnpm publish:npm <已核验的 TGZ 路径> [--dry-run]')
  return publishNpm({ filename: filenames[0], dryRun })
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  main().catch(error => { console.error(error.message); process.exitCode = 1 })
