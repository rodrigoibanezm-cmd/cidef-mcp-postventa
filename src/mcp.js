import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { operations, validate } from './operations.js';

export function createMcpServer(query) {
  const server = new Server({ name: 'cidef-mcp-postventa', version: '0.1.0' }, {
    capabilities: { tools: {} },
    instructions: 'Solo lectura de posventa QA. Devuelve JSON de la fuente sin reinterpretar Estado ni Descripcion. No crea clientes, vehículos ni citas.'
  });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: operations }));
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    try {
      const result = await query(params.name, validate(params.name, params.arguments));
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    } catch (e) {
      const error = /^(INVALID_ARGUMENTS|OPERATION_NOT_ALLOWED|UPSTREAM_(HTTP_\d{3}|RESPONSE_TOO_LARGE|INVALID_JSON|UNAVAILABLE|TIMEOUT))$/.test(e.message) ? e.message : 'QUERY_FAILED';
      return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error }) }] };
    }
  });
  return server;
}
