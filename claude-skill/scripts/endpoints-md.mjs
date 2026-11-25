// Writes octio/references/endpoints.md from ../catalog/house-endpoints.json. Run: node scripts/endpoints-md.mjs
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const snap = JSON.parse(
  await readFile(fileURLToPath(new URL('../../catalog/house-endpoints.json', import.meta.url)), 'utf8'),
)

const fmtType = (p) => {
  if (Array.isArray(p.enum)) return p.enum.map((v) => `\`${v}\``).join(' \\| ')
  const t = Array.isArray(p.type) ? p.type.join(' or ') : p.type
  const range = []
  if (p.minimum !== undefined || p.maximum !== undefined) range.push(`${p.minimum ?? ''}–${p.maximum ?? ''}`)
  if (p.maxLength !== undefined) range.push(`max ${p.maxLength} chars`)
  return `${t}${range.length ? ` (${range.join(', ')})` : ''}`
}
const clean = (s) =>
  String(s ?? '')
    .replace(/\|/g, '\\|')
    .replace(/\s+/g, ' ')
    .trim()

let md = `# Octio house endpoints

Generated from the live catalog (${snap.source}) on ${snap.fetched_at.slice(0, 10)}. The catalog is the source of
truth: \`GET https://www.octio.xyz/v1/catalog/<slug>\` (or the MCP tool \`get_endpoint\`) gives the current params,
response schema and an example. Prices are CREDIT per successful call; failed calls are not charged.

Call over HTTP: \`<METHOD> https://www.octio.xyz/v1<path>\` with \`Authorization: Bearer <key>\`. GET params go in the
query string, POST params in a JSON body. Over MCP: \`call_endpoint\` with \`endpoint\` = the path or slug and
\`params\` = the object below.

`
for (const e of snap.endpoints) {
  md += `## ${e.method} ${e.path}\n\n`
  md += `Slug \`${e.slug}\`, ${e.price} CREDIT${e.free_calls ? ` (first ${e.free_calls} calls free per account)` : ''}. ${clean(e.description)}\n\n`
  const props = e.params_schema?.properties ?? {}
  const required = new Set(e.params_schema?.required ?? [])
  const keys = Object.keys(props)
  if (keys.length) {
    md += `| Param | Type | Req | Default | Notes |\n| --- | --- | --- | --- | --- |\n`
    for (const k of keys) {
      const p = props[k]
      md += `| \`${k}\` | ${fmtType(p)} | ${required.has(k) ? 'yes' : ''} | ${p.default !== undefined ? `\`${JSON.stringify(p.default)}\`` : ''} | ${clean(p.description)} |\n`
    }
    md += '\n'
  } else md += 'No params.\n\n'
  if (e.example_params) {
    md += `Example params: \`${JSON.stringify(e.example_params)}\`\n\n`
  }
}
await writeFile(fileURLToPath(new URL('../octio/references/endpoints.md', import.meta.url)), md)
console.log('wrote octio/references/endpoints.md')
