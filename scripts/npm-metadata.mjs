// npm's registry metadata may truncate descriptions beyond 255 characters.
// Keep the npm summary independent from the longer bilingual market listing.
export function validateNpmMetadata(manifest) {
  const description = manifest.description
  if (typeof description !== 'string' || !description.trim()
      || description !== description.trim() || /[\r\n]/.test(description)) {
    throw new Error('package.json description must be a non-empty, trimmed, single-line npm summary')
  }
  if (description.length > 255) {
    throw new Error(`package.json description is ${description.length} characters; npm summary must be at most 255 characters. Shorten it independently of docs/market-listing.json.`)
  }
}
