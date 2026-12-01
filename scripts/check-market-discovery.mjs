import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { validateNpmMetadata } from './npm-metadata.mjs'

// Run the unmodified public market implementation, not an approximation of
// its matcher. Pin the revision so metadata comparisons are reproducible.
const revision = '18004a19b1c5bca1cd3ea405e2171a5fb3c089ce'
const engineRoot = `https://raw.githubusercontent.com/dsh-market/dsh-market/${revision}`
const sourceFiles = ['src/client/market-data.ts', 'src/client/org-policy.ts', 'src/catalog-local-match.ts', 'src/search-synonyms.ts', 'src/sources.ts']
const catalogUrl = 'https://awesome-dsh-plugin.com/plugins.json'
const root = fileURLToPath(new URL('..', import.meta.url))
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const printableRank = rank => rank === null ? '未命中' : `#${rank}`

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw Error(`HTTP ${response.status}: ${url}`)
  return Buffer.from(await response.arrayBuffer())
}

export async function main() {
  const listing = JSON.parse(await readFile(join(root, 'docs/market-listing.json'), 'utf8'))
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  validateNpmMetadata(manifest)
  const icon = await readFile(join(root, listing.iconAsset))
  if (icon.length < 24 || icon.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a')
    throw Error('市场图标必须是 PNG。')
  const iconWidth = icon.readUInt32BE(16), iconHeight = icon.readUInt32BE(20)
  if (iconWidth < 256 || iconWidth !== iconHeight)
    throw Error('市场图标必须是至少 256 像素的正方形 PNG。')

  const output = join(root, 'output/market-discovery')
  const sourceDir = join(output, 'market-engine')
  await mkdir(sourceDir, { recursive: true })
  await writeFile(join(sourceDir, 'package.json'), '{"type":"module"}\n')
  const hashes = {}
  await Promise.all(sourceFiles.map(async path => {
    const bytes = await download(`${engineRoot}/${path}`)
    const destination = join(sourceDir, path)
    await mkdir(dirname(destination), { recursive: true })
    await writeFile(destination, bytes)
    hashes[path] = sha256(bytes)
  }))
  const catalogBytes = await download(catalogUrl)
  await writeFile(join(output, 'catalog.json'), catalogBytes)
  const catalog = JSON.parse(catalogBytes.toString('utf8'))
  const samePlugin = plugin => plugin.url?.toLowerCase() === listing.url.toLowerCase()
  const previous = catalog.plugins.find(samePlugin)
  if (!previous) throw Error('当前市场目录未找到 FTShare-Lab/dsh_kline，不能生成对比。')
  const proposed = { ...previous, description: listing.description, icon: listing.icon }
  const candidate = catalog.plugins.map(plugin => samePlugin(plugin) ? proposed : plugin)
  const { visiblePlugins } = await import(pathToFileURL(join(sourceDir, 'src/client/market-data.ts')).href)
  const query = (plugins, text, lang) => {
    const matches = visiblePlugins(plugins, { query: text, lang, category: 'all', categories: catalog.categories, sort: 'downloads-desc' })
    const index = matches.findIndex(samePlugin)
    return { rank: index < 0 ? null : index + 1, matches: matches.length }
  }
  const results = []
  for (const [lang, terms] of Object.entries(listing.queries)) {
    for (const text of terms) {
      const before = query(catalog.plugins, text, lang), after = query(candidate, text, lang)
      results.push({ query: text, lang, before, after, passed: after.rank !== null })
    }
  }
  const controls = []
  for (const [lang, terms] of Object.entries(listing.controls)) {
    for (const text of terms) {
      const result = query(candidate, text, lang)
      controls.push({ query: text, lang, ...result, passed: result.rank === null })
    }
  }
  const regressions = []
  for (const [lang, terms] of Object.entries(listing.regressionQueries)) {
    for (const text of terms) {
      const before = query(catalog.plugins, text, lang), after = query(candidate, text, lang)
      regressions.push({ query: text, lang, before, after, passed: before.rank !== null && after.rank !== null })
    }
  }
  // These probes document limitations of the market's own synonym table and
  // Chinese phrase matching. They remain visible, not counted as passing
  // product requirements or silently dropped from the report.
  const diagnostics = []
  for (const [lang, terms] of Object.entries(listing.diagnosticQueries)) {
    for (const text of terms) diagnostics.push({ query: text, lang,
      before: query(catalog.plugins, text, lang), after: query(candidate, text, lang) })
  }
  const report = {
    checkedAt: new Date().toISOString(), catalog: { url: catalogUrl, sha256: sha256(catalogBytes), plugins: catalog.plugins.length },
    engine: { repository: 'https://github.com/dsh-market/dsh-market', revision, hashes },
    icon: { url: listing.icon, source: listing.iconSource, width: iconWidth, height: iconHeight, sha256: sha256(icon) },
    before: previous.description, proposed: listing.description, results, regressions, controls, diagnostics,
    note: '使用真实目录快照和未修改的市场检索函数进行离线候选对比；不代表上游目录已上线，不测试 AI 搜索或安装人数。',
  }
  const checkedAtBeijing = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai',
    dateStyle: 'short', timeStyle: 'medium', hourCycle: 'h23' }).format(new Date(report.checkedAt))
  const lines = ['# 市场检索候选验收', '',
    `检查时间：北京时间 ${checkedAtBeijing}。目录共 ${report.catalog.plugins} 项；市场搜索代码固定在 \`${revision}\`。`, '',
    report.note, '', '条件：全部分类、不限制日期或宿主兼容性，按下载量降序；保持所有插件的名称、分类、下载量和 Stars 不变，仅替换本条目的简介与图标。', '',
    `目录 SHA-256：\`${report.catalog.sha256}\`。完整快照和源代码哈希保存在本次输出目录。`, '',
    '| 搜索词 | 语言 | 当前目录 | 候选目录 | 候选结果总数 |', '| --- | --- | --- | --- | ---: |',
    ...results.map(row => `| ${row.query} | ${row.lang} | ${printableRank(row.before.rank)} | ${printableRank(row.after.rank)} | ${row.after.matches} |`),
    '', `目标词通过：${results.filter(row => row.passed).length}/${results.length}。`, '',
    '## 保留既有检索入口', '',
    '| 搜索词 | 语言 | 当前目录 | 候选目录 |', '| --- | --- | --- | --- |',
    ...regressions.map(row => `| ${row.query} | ${row.lang} | ${printableRank(row.before.rank)} | ${printableRank(row.after.rank)} |`), '',
    `既有入口通过：${regressions.filter(row => row.passed).length}/${regressions.length}；要求改动前后均可命中，不把删除旧功能词当作优化。`, '',
    '负向检查：' + controls.map(row => `${row.query}：${row.passed ? '未命中' : '意外命中'}`).join('；') + '。', '',
    '## 已知检索限制', '',
    ...diagnostics.map(row => `- ${row.query}（${row.lang}）：${printableRank(row.before.rank)} → ${printableRank(row.after.rank)}。`), '',
    '“图片生成 / image generation”的误召回来自市场把“绘图”与生图放在同一同义词组；“自然语言画线”这样的连续中文短语不会自动拆分组合。这些诊断结果不计作验收通过，也不通过修改上游搜索逻辑掩盖。本轮仅优化自己的条目。', '',
    '范围：未修改其他插件，没有执行市场安装或模型调用；npm 关键词需随下一次 npm 发布生效，市场简介与图标需目录 PR 合并、生成目录并刷新后生效。排名只代表此快照和这些筛选条件。', '']
  await writeFile(join(output, 'results.json'), JSON.stringify(report, null, 2) + '\n')
  await writeFile(join(output, 'results.md'), lines.join('\n'))
  console.log(lines.join('\n'))
  if (results.some(row => !row.passed) || regressions.some(row => !row.passed) || controls.some(row => !row.passed)) process.exitCode = 1
  return report
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  main().catch(error => { console.error(error.message); process.exitCode = 1 })
