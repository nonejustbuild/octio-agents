// Refreshes house-endpoints.json from the live catalog (read-only, no key needed).
// Usage: node catalog/snapshot.mjs [baseUrl]
// Or run `pnpm snapshot` from the repo root, which also formats it and regenerates the SDK types.
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const base = (process.argv[2] ?? "https://www.octio.xyz/v1").replace(/\/$/, "");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Without a key the catalog allows 60 requests a minute per IP: a 429 waits for Retry-After and tries again.
async function getJson(url) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (res.status === 429 && attempt < 6) {
      const wait = Number(res.headers.get("retry-after"));
      await sleep((Number.isFinite(wait) && wait > 0 ? wait : 15) * 1000);
      continue;
    }
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return res.json();
  }
}

const items = [];
let cursor = "";
do {
  const page = await getJson(
    `${base}/catalog?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
  );
  items.push(...page.items);
  cursor = page.next_cursor ?? "";
} while (cursor);

const house = items.filter((i) => i.provider?.is_house);
const endpoints = [];
for (const item of house) {
  const d = await getJson(`${base}/catalog/${encodeURIComponent(item.slug)}`);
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
  });
}
endpoints.sort((a, b) => a.path.localeCompare(b.path));

const out = {
  source: `${base}/catalog`,
  fetched_at: new Date().toISOString(),
  endpoints,
};
const file = fileURLToPath(new URL("./house-endpoints.json", import.meta.url));
await writeFile(file, JSON.stringify(out, null, 2) + "\n");
console.log(`wrote ${endpoints.length} house endpoints to ${file}`);
