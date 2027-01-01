// Refreshes house-endpoints.json from the live catalog (read-only, no key needed).
// Usage: node catalog/snapshot.mjs [baseUrl]
// Or run `pnpm snapshot` from integrations/, which also formats it and regenerates the SDK types.
import { writeFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const base = (process.argv[2] ?? 'https://www.octio.xyz/v1').replace(/\/$/, '')

// The catalog allows a keyless caller fewer reads a minute than this script makes, so wait out a 429.
async function getJson(url, tries = 5) {
  const res = await fetch(url, { headers: { Accept: 'application/json' } })
  if (res.status === 429 && tries > 1) {
    const seconds = Number(res.headers.get('retry-after')) || 60
    console.log(`rate limited: waiting ${seconds} s`)
    await sleep(seconds * 1000)
    return getJson(url, tries - 1)
  }
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
  return res.json()
}

const items = []
let cursor = ''
do {
  const page = await getJson(
    `${base}/catalog?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
  )
  items.push(...page.items)
  cursor = page.next_cursor ?? ''
} while (cursor)

// Every listed house endpoint goes in, as it always has: a health pause is temporary and the typed helpers
// must outlive it. The paths paused right now are recorded separately, so the README check in
// sdk-ts/test/client.test.mjs can fail when an example calls one of them. They are not copied into any package.
const house = items.filter((i) => i.provider?.is_house)
const paused = house
  .filter((i) => i.health === 'paused')
  .map((i) => i.path)
  .sort()
const endpoints = []
for (const item of house) {
  const d = await getJson(`${base}/catalog/${encodeURIComponent(item.slug)}`)
  endpoints.push({
    slug: d.slug,
    method: d.method,
    path: d.path,
    name: d.name,
    description: d.description,
    category: d.category?.key ?? null,
    price: d.price,
    free_calls: d.free_calls,
    params_schema: d.params_schema,
    response_schema: d.response_schema,
    example_params: d.example?.params ?? null,
  })
}
endpoints.sort((a, b) => a.path.localeCompare(b.path))

const out = {
  source: `${base}/catalog`,
  fetched_at: new Date().toISOString(),
  paused_at_snapshot: paused,
  endpoints,
}
const file = fileURLToPath(new URL('./house-endpoints.json', import.meta.url))
await writeFile(file, JSON.stringify(out, null, 2) + '\n')
console.log(`wrote ${endpoints.length} house endpoints to ${file}`)
if (paused.length)
  console.log(`paused at snapshot time (keep them out of README examples): ${paused.join(', ')}`)
