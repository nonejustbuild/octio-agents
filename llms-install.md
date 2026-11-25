# Installing the Octio MCP server

Octio is a remote MCP server (Streamable HTTP). There is nothing to build or run locally.

1. Add this server to the MCP settings:

```json
{
  "mcpServers": {
    "octio": {
      "type": "streamableHttp",
      "url": "https://www.octio.xyz/mcp",
      "disabled": false,
      "autoApprove": ["search_endpoints", "get_endpoint"]
    }
  }
}
```

2. That is enough to search: `search_endpoints` and `get_endpoint` are free and need no key. Try
   `search_endpoints` with `{"query": "rsi"}`.

3. To call paid endpoints, the user needs an Octio API key (create one at https://www.octio.xyz/account). Add it as a
   header, never in a file that is committed:

```json
"headers": { "Authorization": "Bearer oct_live_..." }
```

Calls are charged only when they succeed and never above the call's `max_cost`. Full agent instructions:
https://www.octio.xyz/llms.txt
