import { Octio, selectOctioTools, toolResultText } from '@octio/sdk'
import type { OctioClientOptions, ToolSelection } from '@octio/sdk'
import { DynamicStructuredTool } from '@langchain/core/tools'

export interface OctioLangChainOptions extends ToolSelection {
  /** An Octio client to use. Default: `new Octio(clientOptions)`, which reads OCTIO_API_KEY. */
  client?: Octio
  clientOptions?: OctioClientOptions
}

/**
 * Octio tools for LangChain JS / LangGraph (`@langchain/core` 1.x).
 *
 * ```ts
 * import { createReactAgent } from '@langchain/langgraph/prebuilt'
 * import { octioTools } from '@octio/langchain'
 *
 * const agent = createReactAgent({ llm, tools: octioTools() })
 * ```
 *
 * Tools return text: the untrusted-data note plus JSON `{data, meta}`, or JSON `{error}` for an Octio
 * error (never thrown, so the model can read it and retry with fixed params).
 */
export function octioTools(options: OctioLangChainOptions = {}): DynamicStructuredTool[] {
  const client = options.client ?? new Octio(options.clientOptions)
  return selectOctioTools(options).map(
    (spec) =>
      new DynamicStructuredTool({
        name: spec.name,
        description: spec.description,
        // A plain JSON Schema: @langchain/core validates the input against it before calling func.
        schema: spec.inputSchema as Record<string, unknown>,
        func: async (input: Record<string, unknown>) => toolResultText(await spec.run(client, input ?? {})),
      }),
  )
}

export { DEFAULT_TOOL_NAMES, ALL_OCTIO_TOOLS, Octio } from '@octio/sdk'
