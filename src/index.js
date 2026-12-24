import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createApi } from './api.js';
import { createOAuth } from './auth.js';
import { createMcpServer } from './mcp.js';

function reply(res, status, body, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}
export function createHttpServer({ query, oauth }) {
  return http.createServer(async (req, res) => {
    res.setHeader('cache-control', 'no-store');
    const path = (req.url || '/').split('?')[0];
    if (req.method === 'GET' && path === '/healthz') return reply(res, 200, { status: 'ok' });
    if (req.method === 'GET' && ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', '/mcp/.well-known/oauth-protected-resource'].includes(path)) return reply(res, 200, oauth.metadata);
    if (path !== '/mcp') return reply(res, 404, { error: 'NOT_FOUND' });
    // Reject browser origins; this endpoint is for authenticated MCP clients.
    if (req.headers.origin && req.headers.origin !== 'https://chatgpt.com') return reply(res, 403, { error: 'INVALID_ORIGIN' });
    const principal = await oauth.authorize(req.headers.authorization);
    if (principal.status !== 200) return reply(res, principal.status, { error: principal.error }, { 'www-authenticate': principal.status === 401 ? `Bearer resource_metadata="${oauth.metadataUrl}"` : 'Bearer error="insufficient_scope"' });
    if (req.method !== 'POST') return reply(res, 405, { error: 'METHOD_NOT_ALLOWED' }, { Allow: 'POST' });
    let bytes = 0;
    const chunks = [];
    try {
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 65536) return reply(res, 413, { error: 'REQUEST_TOO_LARGE' });
        chunks.push(chunk);
      }
      const message = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const mcp = createMcpServer(query);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.once('close', () => { void mcp.close(); });
      await mcp.connect(transport);
      await transport.handleRequest(req, res, message);
    } catch {
      if (!res.headersSent) reply(res, 400, { error: 'INVALID_REQUEST' });
      else res.end();
    }
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const query = createApi({ baseUrl: process.env.POSTVENTA_API_URL, apiKey: process.env.POSTVENTA_API_KEY });
  const server = createHttpServer({ query, oauth: createOAuth() });
  server.listen(Number(process.env.PORT || 3000), '0.0.0.0');
  process.on('SIGTERM', () => server.close());
}
