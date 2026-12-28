import { createRemoteJWKSet, jwtVerify } from 'jose';

const isId = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

// Same Entra protected-resource pattern as cidef-mcp-raw; no PG roles or fallback.
export function createOAuth(env = process.env, keys) {
  const tenant = env.MCP_ENTRA_TENANT_ID;
  const resource = env.MCP_ENTRA_CLIENT_ID;
  const client = env.MCP_ENTRA_OAUTH_CLIENT_ID;
  const user = env.MCP_ENTRA_ALLOWED_OBJECT_ID;
  const publicUrl = env.MCP_PUBLIC_URL?.replace(/\/$/, '');
  if (![tenant, resource, client, user].every(isId) || !publicUrl)
    throw new Error('ENTRA_CONFIGURATION_REQUIRED');
  const url = new URL(publicUrl);
  if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash || url.username || url.password)
    throw new Error('MCP_PUBLIC_URL_MUST_BE_HTTPS_ORIGIN');
  const issuer = `https://login.microsoftonline.com/${tenant}/v2.0`;
  const scope = `api://${resource}/access_as_user`;
  const metadataUrl = `${publicUrl}/.well-known/oauth-protected-resource`;
  const jwks = keys ?? createRemoteJWKSet(new URL(`https://login.microsoftonline.com/${tenant}/discovery/v2.0/keys`));
  return {
    metadataUrl,
    metadata: { resource: `${publicUrl}/mcp`, authorization_servers: [issuer],
      bearer_methods_supported: ['header'], scopes_supported: [scope] },
    async authorize(header) {
      const token = typeof header === 'string' && /^Bearer\s+(\S+)$/i.exec(header)?.[1];
      if (!token) return { status: 401, error: 'unauthorized' };
      try {
        const { payload } = await jwtVerify(token, jwks, {
          issuer, audience: [resource, `api://${resource}`], algorithms: ['RS256'],
          requiredClaims: ['exp', 'iat', 'oid', 'tid', 'azp', 'scp'],
        });
        if (payload.tid !== tenant || payload.azp !== client || payload.oid !== user ||
            !String(payload.scp).split(/\s+/).includes('access_as_user'))
          return { status: 403, error: 'forbidden' };
        return { status: 200 };
      } catch { return { status: 401, error: 'invalid_token' }; }
    },
  };
}

export function runtimeAuth(env = process.env) {
  if (env.POSTVENTA_AUTH_MODE === 'entra') return createOAuth(env);
  // Private Container App only; App Service may never start without OAuth.
  if (env.POSTVENTA_AUTH_MODE === 'private' && !env.WEBSITE_SITE_NAME) return null;
  throw new Error('POSTVENTA_AUTH_MODE_REQUIRED');
}
