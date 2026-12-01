import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { validateNpmMetadata } from '../scripts/npm-metadata.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

test('npm summary accepts 255 characters and rejects 256 without truncating', () => {
  const valid = { description: `${'a'.repeat(254)}.` }
  assert.doesNotThrow(() => validateNpmMetadata(valid))
  const invalid = { description: `${'a'.repeat(255)}.` }
  assert.throws(() => validateNpmMetadata(invalid), /256 characters.*255 characters/)
  assert.equal(invalid.description.length, 256)
  for (const description of [undefined, null, 123, '', ' ', ' summary', 'summary ', 'one\ntwo', 'one\rtwo']) {
    assert.throws(() => validateNpmMetadata({ description }), /single-line npm summary/)
  }
})

test('npm summary and full bilingual market descriptions remain independent', async () => {
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const listing = JSON.parse(await readFile(join(root, 'docs/market-listing.json'), 'utf8'))
  validateNpmMetadata(manifest)
  assert.match(manifest.description, /\.$/)
  assert.notEqual(manifest.description, listing.description.en)
  assert.ok(listing.description.en.length > 255)
  assert.match(listing.description.en, /manual drawing/)
  assert.match(listing.description.zh, /自然语言绘图/)
})

test('release packaging rejects an oversized summary before creating an archive', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'dsh-npm-description-'))
  try {
    await cp(join(root, 'scripts'), join(fixture, 'scripts'), { recursive: true })
    await writeFile(join(fixture, 'package.json'), JSON.stringify({ description: 'a'.repeat(256), files: ['README.md'] }))
    assert.throws(() => execFileSync(process.execPath, [join(fixture, 'scripts/build-release-package.mjs')], {
      encoding: 'utf8', stdio: 'pipe',
    }), error => /npm summary must be at most 255 characters/.test(error.stderr))
    await assert.rejects(readFile(join(fixture, 'release/dsh-kline.tgz')), { code: 'ENOENT' })
  } finally {
    await rm(fixture, { recursive: true, force: true })
  }
})
