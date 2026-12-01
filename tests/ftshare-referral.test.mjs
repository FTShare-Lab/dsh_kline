import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { checkFtshareLinks, referralLinkIssues } from '../scripts/check-ftshare-links.mjs'

const html = await readFile(new URL('../view/kline.html', import.meta.url), 'utf8')
const runtime = html.slice(html.indexOf('const FTSHARE_SDK_URL'), html.indexOf('const DSH_KLINE_VERSION'))

function api(host, links = []) {
  return runInNewContext(runtime + ';({ftshareReferralUrl,ftshareWebsiteUrl,ftshareAccountUrl,syncFtshareReferralLink,FTSHARE_SDK_URL,FTSHARE_MCP_URL,FTSHARE_DOCS_URL})', {
    URL, window: { __FT_KLINE_APP__: host === 'codex' }, document: { querySelectorAll: () => links },
  })
}
function verify(raw, host) {
  const u = new URL(raw)
  assert.deepEqual(u.searchParams.getAll('utm_source'), ['dsh_kline'])
  assert.equal(u.searchParams.get('utm_medium'), 'AI')
  assert.equal(u.searchParams.get('utm_campaign'), host)
  assert.ok(u.searchParams.get('utm_content'))
  return u
}

test('both hosts tag website, login return, docs, SDK/MCP and static fallback entries', () => {
  for (const host of ['dsh', 'codex']) {
    const links = [...html.matchAll(/<a\b[^>]*data-ftshare-entry="([^"]+)"[^>]*data-ftshare-destination="([^"]+)"[^>]*>/g)]
      .map(m => ({ dataset: { ftshareEntry: m[1], ftshareDestination: m[2] }, href: '' }))
    assert.ok(links.some(l => l.dataset.ftshareDestination === 'docs'))
    const a = api(host, links)
    a.syncFtshareReferralLink()
    for (const l of links) verify(l.href, host)
    for (const entry of ['header', 'settings', 'welcome', 'help', 'market_footer']) {
      verify(a.ftshareWebsiteUrl(entry), host)
      const login = verify(a.ftshareAccountUrl(entry), host)
      const profile = verify(decodeURIComponent(login.searchParams.get('redirect_uri')), host)
      assert.equal(profile.pathname, '/me/profile')
      assert.equal(profile.searchParams.get('utm_content'), entry)
    }
    for (const u of [a.FTSHARE_SDK_URL, a.FTSHARE_MCP_URL, a.FTSHARE_DOCS_URL]) verify(u, host)
    const replaced = verify(a.ftshareReferralUrl('https://ftai.chat/ftshare?utm_source=github&utm_source=old&keep=1#plans', 'help'), host)
    assert.equal(replaced.searchParams.get('keep'), '1'); assert.equal(replaced.hash, '#plans')
  }
})

test('dynamic source links are tagged without altering other providers or data API endpoints', () => {
  const source = html.slice(html.indexOf('function safeSourceUrl('), html.indexOf('function renderSettingsSource('))
  const a = api('codex')
  const render = runInNewContext(source + ';marketDataSourceMarkup', {
    ...a, URL, viewLanguage: 'en', t: x => x, escapeHtml: x => String(x).replaceAll('&', '&amp;'),
  })
  const markup = render('user-feed', 'https://ftai.chat/ftshare?utm_source=wrong')
  verify(markup.match(/href="([^"]+)"/)[1].replaceAll('&amp;', '&'), 'codex')
  for (const raw of ['https://market.ft.tech/gateway/api/v4/market/data/stock-realtime-minute-kline',
    'https://market.ft.tech/gateway/', 'https://gu.qq.com/', 'https://ftai.chat.evil.test/ftshare',
    'https://ftai.chat@evil.test/ftshare', 'https://github.com/FTShare-Lab/FTShare-MCP-other']) {
    assert.equal(a.ftshareReferralUrl(raw, 'help'), raw)
  }
})

test('build-time guard rejects missing, duplicate or foreign source labels across human-facing links', async () => {
  for (const raw of ['https://ftai.chat/ftshare', 'https://market.ft.tech/gateway/doc/p/pb8eizu3',
    'https://github.com/FTShare-Lab/FTShare-MCP?utm_source=other&utm_medium=AI&utm_campaign=dsh&utm_content=help']) {
    assert.equal(referralLinkIssues(`[FtShare](${raw})`).issues.length, 1)
  }
  const valid = api('dsh').ftshareWebsiteUrl('help')
  assert.equal(referralLinkIssues(`[FtShare](${valid})`).issues.length, 0)
  assert.equal(referralLinkIssues(`<a href="${valid}&utm_source=other">Key</a>`, 'html').issues.length, 1)
  assert.equal(referralLinkIssues('<script>window.open("https://ftai.chat/ftshare")</script>', 'html').issues.length, 1)
  const result = await checkFtshareLinks()
  assert.ok(result.links >= 10)
})
