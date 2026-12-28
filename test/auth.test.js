import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, exportJWK, createLocalJWKSet, SignJWT } from 'jose';
import { createOAuth, runtimeAuth } from '../src/auth.js';
import { createHttpServer } from '../src/index.js';

const tenant='11111111-1111-4111-8111-111111111111';
const resource='22222222-2222-4222-8222-222222222222';
const client='33333333-3333-4333-8333-333333333333';
const user='44444444-4444-4444-8444-444444444444';
const env={MCP_ENTRA_TENANT_ID:tenant,MCP_ENTRA_CLIENT_ID:resource,
  MCP_ENTRA_OAUTH_CLIENT_ID:client,MCP_ENTRA_ALLOWED_OBJECT_ID:user,
  MCP_PUBLIC_URL:'https://mcp.example.com'};
const issuer=`https://login.microsoftonline.com/${tenant}/v2.0`;
const {publicKey,privateKey}=await generateKeyPair('RS256');
const keys=createLocalJWKSet({keys:[{...await exportJWK(publicKey),kid:'qa',alg:'RS256'}]});
const oauth=createOAuth(env,keys);
async function signed(overrides={},expires='5m') {
  return new SignJWT({oid:user,tid:tenant,azp:client,scp:'access_as_user',...overrides})
    .setProtectedHeader({alg:'RS256',kid:'qa'}).setIssuer(issuer).setAudience(resource)
    .setIssuedAt().setExpirationTime(expires).sign(privateKey);
}
test('valid delegated token requires exact tenant, user, client and scope',async()=>{
  assert.equal((await oauth.authorize('Bearer '+await signed())).status,200);
  for(const payload of [{oid:client},{azp:user},{tid:client},{scp:'other'}])
    assert.equal((await oauth.authorize('Bearer '+await signed(payload))).status,403);
  assert.equal((await oauth.authorize('Bearer '+await signed({},'0s'))).status,401);
  assert.equal((await oauth.authorize('Bearer invalid')).status,401);
  assert.equal((await oauth.authorize()).status,401);
});
test('no private mode on App Service; missing OAuth settings fail startup',()=>{
  assert.throws(()=>runtimeAuth({}));
  assert.throws(()=>runtimeAuth({POSTVENTA_AUTH_MODE:'private',WEBSITE_SITE_NAME:'test'}));
  assert.throws(()=>runtimeAuth({POSTVENTA_AUTH_MODE:'entra'}));
  assert.equal(runtimeAuth({POSTVENTA_AUTH_MODE:'private'}),null);
});
test('HTTP metadata and rejection precede gateway execution; valid discovery succeeds',async t=>{
  let calls=0;
  const server=createHttpServer({query:async()=>{calls++;return [];},auth:oauth});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port;
  const get=await fetch(base+'/.well-known/oauth-protected-resource');
  assert.equal(get.status,200);
  assert.equal((await get.json()).resource,'https://mcp.example.com/mcp');
  const headers={'content-type':'application/json',accept:'application/json, text/event-stream'};
  const body=JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list',params:{}});
  let r=await fetch(base+'/mcp',{method:'POST',headers,body});
  assert.equal(r.status,401);assert.match(r.headers.get('www-authenticate'),/resource_metadata/);
  r=await fetch(base+'/mcp',{method:'POST',headers:{...headers,authorization:'Bearer '+await signed({oid:client})},body});
  assert.equal(r.status,403);
  r=await fetch(base+'/mcp',{method:'POST',headers:{...headers,authorization:'Bearer '+await signed()},body});
  assert.equal(r.status,200);assert.equal((await r.json()).result.tools.length,10);
  assert.equal(calls,0);
});
