import { readFile, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export function isFtshareHumanLink(value) {
  try {
    const u = new URL(value)
    return u.hostname === 'ftai.chat' && ['/ftshare', '/login', '/me/profile'].includes(u.pathname.replace(/\/$/, ''))
      || u.hostname === 'market.ft.tech' && u.pathname.startsWith('/gateway/doc/')
      || u.hostname === 'github.com' && /^\/FTShare-Lab\/FTShare-(python-sdk|MCP)(\/|$)/i.test(u.pathname)
  } catch { return false }
}

export function referralLinkIssues(text, format = 'markdown') {
  // Code examples and old release records document historical/base URLs;
  // inspect actual navigable links rather than changing API/dependency URLs.
  const input = format === 'html' ? text : text.replace(/^```[^\n]*\n[\s\S]*?^```[^\n]*$/gm, '').replace(/`[^`\n]*`/g, '')
  const values = format === 'html'
    ? [...input.matchAll(/["'](https?:\/\/[^"']+)["']/gi)].filter(m => {
      const prefix = input.slice(Math.max(0, m.index - 100), m.index)
      return !/ftshareReferralUrl\(\s*$/.test(prefix) && !/const FTSHARE_WEBSITE_URL\s*=\s*$/.test(prefix)
    }).map(m => m[1])
    : [...input.matchAll(/https?:\/\/[^\s<>)\]"']+/g)].map(m => m[0])
  const links = values.map(v => v.replaceAll('&amp;', '&')).filter(isFtshareHumanLink)
  const issues = []
  for (const value of links) {
    const u = new URL(value)
    if (u.protocol !== 'https:' || u.username || u.password
        || u.searchParams.getAll('utm_source').length !== 1 || u.searchParams.get('utm_source') !== 'dsh_kline'
        || ['utm_medium', 'utm_campaign', 'utm_content'].some(k => !u.searchParams.get(k))) issues.push(value)
  }
  return { links: links.length, issues }
}

export async function checkFtshareLinks(root = fileURLToPath(new URL('..', import.meta.url))) {
  const files = ['README.md', 'README.en.md', 'view/kline.html']
  async function walk(directory) {
    for (const entry of await readdir(join(root, directory), { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) await walk(path)
      else if (entry.name.endsWith('.md') && !/^(release-|work-log-|prerelease-)/.test(entry.name)) files.push(path)
    }
  }
  await walk('docs')
  let links = 0
  const issues = []
  for (const file of files) {
    const result = referralLinkIssues(await readFile(join(root, file), 'utf8'), file.endsWith('.html') ? 'html' : 'markdown')
    links += result.links
    issues.push(...result.issues.map(value => `${file}: ${value}`))
  }
  if (!links || issues.length) throw Error(`FTShare referral links must carry utm_source=dsh_kline and all four UTM fields:\n${issues.join('\n')}`)
  return { files: files.length, links }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const result = await checkFtshareLinks()
  console.log(`FTShare referral links verified: ${result.links} links in ${result.files} files`)
}
