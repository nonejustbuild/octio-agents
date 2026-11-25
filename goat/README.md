# Octio for GOAT SDK: skipped

The GOAT SDK (`goat-sdk/goat`) is **archived**. Its README says: "[Archived] … read-only historical snapshot … no
issues, pull requests, or updates will be accepted." The last real commit was 2025-08-19.

- **Nowhere to contribute:** there is no upstream path for a new plugin.
- **Stale adapters:** `@goat-sdk/core` 0.5.0 (2025-05) peers on zod 3, which is affected by GHSA-mrhx-c7xc-m3w5.
  `@goat-sdk/adapter-vercel-ai` pins `ai` 4.0.3, and `@goat-sdk/adapter-langchain` pins `@langchain/core` 0.3.6.

Agents that used GOAT mostly plug its tools into the Vercel AI SDK or LangChain. Point them at
[`@octio/ai-sdk`](../ai-sdk) or [`@octio/langchain`](../langchain), which support current `ai` 5–7 and
`@langchain/core` 1.x.

If GOAT is revived, a plugin is about 40 lines. Make `PluginBase` return `createTool({ name, description, parameters:
jsonSchemaToZod(z, spec.inputSchema) }, (input) => spec.run(client, input))` for each spec from `@octio/sdk`'s
`selectOctioTools()`.
