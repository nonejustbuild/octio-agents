import { Octio, selectOctioTools } from '@octio/sdk'
import type { OctioClientOptions, OctioToolResult, ToolSelection } from '@octio/sdk'
import { jsonSchema, tool } from 'ai'
import type { Tool } from 'ai'

export interface OctioAiSdkOptions extends ToolSelection {
  /** An Octio client to use. Default: `new Octio(clientOptions)`, which reads OCTIO_API_KEY. */
  client?: Octio
  clientOptions?: OctioClientOptions
}

/**
 * Octio tools for the Vercel AI SDK (`ai` 5, 6 or 7), keyed by tool name.
 *
 * ```ts
 * import { generateText, stepCountIs } from 'ai'
 * import { octioTools } from '@octio/ai-sdk'
 *
 * const { text } = await generateText({
 *   model,
 *   tools: octioTools(),
 *   stopWhen: stepCountIs(5),
 *   prompt: 'Is BTC oversold on the 4h chart? Check RSI.',
 * })
 * ```
 *
 * Each tool returns `{ ok: true, data, meta, note }` or `{ ok: false, error }`; Octio errors never throw,
 * so the model sees what went wrong (and that it was not charged) and can retry with fixed params.
 */
export function octioTools(
  options: OctioAiSdkOptions = {},
): Record<string, Tool<Record<string, unknown>, OctioToolResult>> {
  const client = options.client ?? new Octio(options.clientOptions)
  const tools: Record<string, Tool<Record<string, unknown>, OctioToolResult>> = {}
  for (const spec of selectOctioTools(options)) {
    tools[spec.name] = tool({
      description: spec.description,
      inputSchema: jsonSchema<Record<string, unknown>>(spec.inputSchema as Parameters<typeof jsonSchema>[0]),
      execute: (input) => spec.run(client, input ?? {}),
    })
  }
  return tools
}

export { DEFAULT_TOOL_NAMES, ALL_OCTIO_TOOLS, Octio } from '@octio/sdk'
