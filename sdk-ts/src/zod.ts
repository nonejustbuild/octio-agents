// Converts the small JSON Schema subset the Octio catalog uses into a zod schema, for frameworks that
// need zod (Coinbase AgentKit, GOAT). The SDK has no zod dependency: pass in your own `z` (zod 3 or 4).
/* eslint-disable @typescript-eslint/no-explicit-any -- the caller passes its own zod 3 or 4, typed loosely */

import type { JsonSchemaObject, JsonSchemaProperty } from './generated/house.js'

/** The zod namespace (`import { z } from 'zod'`). Typed loosely so zod 3 and zod 4 both fit. */
export type ZodNamespace = any

function describe(prop: JsonSchemaProperty): string | undefined {
  const parts: string[] = []
  if (prop.description) parts.push(prop.description)
  if (prop.default !== undefined) parts.push(`Default: ${JSON.stringify(prop.default)}.`)
  return parts.length ? parts.join(' ') : undefined
}

function propertyToZod(z: ZodNamespace, prop: JsonSchemaProperty): any {
  const types = Array.isArray(prop.type) ? prop.type : prop.type ? [prop.type] : []
  let schema: any
  if (Array.isArray(prop.enum) && prop.enum.length > 0 && prop.enum.every((v) => typeof v === 'string')) {
    schema = z.enum(prop.enum as [string, ...string[]])
  } else if (types.length > 1) {
    schema = z.union(types.map((t) => propertyToZod(z, { ...prop, type: t, description: undefined })))
  } else {
    switch (types[0]) {
      case 'string':
        schema = z.string()
        if (typeof prop.minLength === 'number') schema = schema.min(prop.minLength)
        if (typeof prop.maxLength === 'number') schema = schema.max(prop.maxLength)
        break
      case 'integer':
      case 'number':
        schema = types[0] === 'integer' ? z.number().int() : z.number()
        if (typeof prop.minimum === 'number') schema = schema.min(prop.minimum)
        if (typeof prop.maximum === 'number') schema = schema.max(prop.maximum)
        break
      case 'boolean':
        schema = z.boolean()
        break
      case 'object':
        schema = prop.properties
          ? jsonSchemaToZod(z, prop as JsonSchemaObject)
          : z.record(z.string(), z.unknown())
        break
      case 'array':
        schema = z.array(prop.items ? propertyToZod(z, prop.items as JsonSchemaProperty) : z.unknown())
        break
      default:
        schema = z.unknown()
    }
  }
  const d = describe(prop)
  return d ? schema.describe(d) : schema
}

/** JSON Schema object -> z.object(...). Optional properties become .optional(); defaults are left to the server. */
export function jsonSchemaToZod(z: ZodNamespace, schema: JsonSchemaObject): any {
  const required = new Set(schema.required ?? [])
  const shape: Record<string, any> = {}
  for (const [key, prop] of Object.entries(schema.properties ?? {})) {
    const s = propertyToZod(z, prop)
    shape[key] = required.has(key) ? s : s.optional()
  }
  return z.object(shape)
}
