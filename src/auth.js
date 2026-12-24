import { createPublicKey, verify } from 'node:crypto';

const guid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createOAuth(env = process.env, fetchKeys = fetch) {
  const { MCP_ENTRA_TENANT_ID: tenant, MCP_ENTRA_CLIENT_ID: client, MCP_PUBLIC_URL: publicUrl } = env;
  if (!guid.test(tenant || '') || !guid.test(client || '')) throw new Error('ENTRA_CONFIG_REQUIRED');
  const root = new URL(publicUrl || '');
  if (root.protocol !== 'https:' || root.pathname !== '/' || root.search || root.hash || root.username || root.password) throw new Error('INVALID_MCP_PUBLIC_URL');
  const issuer = `https://login.microsoftonline.com/${tenant}/v2.0`;
  const metadataUrl = root.origin + '/.well-known/oauth-protected-resource';
  const scope = `api://${client}/access_as_user`;
  const deny = { status: 401, error: 'invalid_token' };
  return {
    metadataUrl,
    metadata: { resource: root.origin + '/mcp', authorization_servers: [issuer], bearer_methods_supported: ['header'], scopes_supported: [scope, 'openid', 'profile', 'offline_access'] },
    async authorize(header) {
      const token = /^Bearer ([A-Za-z0-9_.-]+)$/i.exec(header || '')?.[1];
      if (!token || token.length > 16384) return deny;
      try {
        const parts = token.split('.');
        if (parts.length !== 3 || parts.some(p => !p)) return deny;
        const [h, p, signature] = parts;
        const jwt = JSON.parse(Buffer.from(h, 'base64url'));
        const claims = JSON.parse(Buffer.from(p, 'base64url'));
        const now = Math.floor(Date.now() / 1000);
        if (jwt.alg !== 'RS256' || typeof jwt.kid !== 'string' || claims.iss !== issuer || claims.tid !== tenant ||
            ![client, 'api://' + client].includes(claims.aud) || !Number.isFinite(claims.exp) || claims.exp <= now ||
            (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now)) ||
            !claims.sub) return deny;
        const response = await fetchKeys(`https://login.microsoftonline.com/${tenant}/discovery/v2.0/keys`, { signal: AbortSignal.timeout(5000), redirect: 'error' });
        if (!response.ok) return deny;
        const { keys } = await response.json();
        const key = keys.find(k => k.kid === jwt.kid && k.kty === 'RSA' && (!k.use || k.use === 'sig') && (!k.alg || k.alg === 'RS256') &&
          (!k.issuer || k.issuer.replace('{tenantid}', tenant) === issuer));
        if (!key || !verify('RSA-SHA256', Buffer.from(h + '.' + p), createPublicKey({ key, format: 'jwk' }), Buffer.from(signature, 'base64url'))) return deny;
        if (typeof claims.scp !== 'string' || !claims.scp.split(/\s+/).includes('access_as_user')) return { status: 403, error: 'insufficient_scope' };
        return { status: 200 };
      } catch { return deny; }
    }
  };
}
