import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { generateKeyPairSync, sign } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { operations, validate } from '../src/operations.js';
import { createApi } from '../src/api.js';
import { createMcpServer } from '../src/mcp.js';
import { createHttpServer } from '../src/index.js';
import { createOAuth } from '../src/auth.js';

const args = {
  Consulta_Cliente: { Rut: '11111111-1' }, Consulta_Vehiculos: { Rut: '111111111' }, Consulta_Region: {}, Consulta_Marcas: {},
  Consulta_Modelos: { Marca: 'Foton' }, Consulta_Comuna: { Region: 13, Marca: 'Foton' },
  Consulta_Sucursal: { Dealer: '25', Marca: 'Foton', Comuna: 103, TipoServicio: 1 },
  Consulta_Mantenciones: { Tipo: 1, Marca: 'Foton', Modelo: 'TM5', Anho: 2020 },
  Consulta_Disponibilidad: { Marca: 'Foton', Sucursal: 3, Fecha: '28-12-2026', TipoServicio: 1 },
  Consulta_Dia_Disponible: { Marca: 'Foton', Sucursal: 3, Fecha: '28-12-2026', TipoServicio: 1, N_Dias: 7 }
};
function fakeRequest(inspect, { status = 200, data = '[{"Estado":0,"Descripcion":"fixture"}]' } = {}) {
  return (url, options, cb) => {
    const req = new EventEmitter();
    req.destroy = () => req.emit('close');
    req.end = body => {
      inspect(url, options, body);
      const res = new EventEmitter();
      res.statusCode = status;
      res.destroy = () => req.emit('close');
      cb(res);
      res.emit('data', Buffer.from(data));
      res.emit('end');
      req.emit('close');
    };
    return req;
  };
}
for (const op of operations) {
  test(op.name + ' GET with exact JSON body', async () => {
    const query = createApi({ baseUrl: 'https://qa.invalid/api', apiKey: 'fixture-token', request: fakeRequest((url, options, body) => {
      assert.equal(url.search, '?op=' + op.name);
      assert.equal(options.method, 'GET');
      assert.equal(options.headers.Authorization, 'fixture-token');
      assert.equal(options.headers['Content-Length'], body.length);
      assert.deepEqual(JSON.parse(body), args[op.name]);
    }) });
    assert.deepEqual(await query(op.name, args[op.name]), [{ Estado: 0, Descripcion: 'fixture' }]);
  });
}
test('reject writes, unknown arguments, missing fields and wrong types before I/O', async () => {
  const query = createApi({baseUrl:'https://qa.invalid/api',apiKey:'fixture',request:()=>assert.fail('unexpected network')});
  for (const name of ['Graba_Cliente','Graba_Vehiculo','Agendar_Hora','arbitrary']) await assert.rejects(query(name, {}), /OPERATION_NOT_ALLOWED/);
  for (const input of [{}, {Marca: 'Foton', Region:'13'}, {Marca:' ', Region:13}, {Marca:'Foton',Region:13,extra:true}]) await assert.rejects(query('Consulta_Comuna', input), /INVALID_ARGUMENTS/);
  assert.throws(() => validate('Consulta_Disponibilidad', {...args.Consulta_Disponibilidad, Fecha:'31-02-2026'}), /INVALID_ARGUMENTS/);
});
test('upstream HTTP error, non-JSON and excessive response are sanitized', async () => {
  for (const [config, error] of [[{status:401},/UPSTREAM_HTTP_401/],[{data:'bad'},/UPSTREAM_INVALID_JSON/],[{data:'123456'},/UPSTREAM_RESPONSE_TOO_LARGE/]]) {
    const query = createApi({baseUrl:'https://qa.invalid/api',apiKey:'fixture',request:fakeRequest(()=>{},config),maxBytes:5});
    await assert.rejects(query('Consulta_Region',{}),error);
  }
});
test('upstream timeout closes request', async () => {
  const query = createApi({baseUrl:'https://qa.invalid/api',apiKey:'fixture',timeoutMs:10,request:()=> {
    const req = new EventEmitter(); req.end=()=>{}; req.destroy=()=>req.emit('close'); return req;
  }});
  await assert.rejects(query('Consulta_Region',{}),/UPSTREAM_TIMEOUT/);
});
test('official MCP client: discovery, all calls, write denial and redacted errors', async () => {
  const server = createMcpServer(async (name, body) => {
    assert.deepEqual(body,args[name]); return [{Estado:1}];
  });
  const [a,b] = InMemoryTransport.createLinkedPair();
  const client = new Client({name:'test',version:'1'});
  await server.connect(a); await client.connect(b);
  try {
    const {tools} = await client.listTools();
    assert.deepEqual(tools.map(x=>x.name),Object.keys(args));
    assert.ok(tools.every(x=>x.annotations.readOnlyHint && !x.annotations.destructiveHint));
    for (const name of Object.keys(args)) assert.deepEqual(JSON.parse((await client.callTool({name,arguments:args[name]})).content[0].text),[{Estado:1}]);
    assert.equal((await client.callTool({name:'Graba_Cliente',arguments:{}})).isError,true);
    assert.equal((await client.callTool({name:'Consulta_Cliente',arguments:{}})).isError,true);
  } finally { await client.close(); await server.close(); }
});
const tenant = '00000000-0000-4000-8000-000000000001';
const clientId = '00000000-0000-4000-8000-000000000002';
const issuer = 'https://login.microsoftonline.com/'+tenant+'/v2.0';
const config = {MCP_ENTRA_TENANT_ID:tenant,MCP_ENTRA_CLIENT_ID:clientId,MCP_PUBLIC_URL:'https://mcp.invalid'};
const {publicKey,privateKey} = generateKeyPairSync('rsa',{modulusLength:2048});
const jwk = {...publicKey.export({format:'jwk'}),kid:'fixture',use:'sig'};
const oauth = createOAuth(config,async()=>({ok:true,json:async()=>({keys:[jwk]})}));
function token(overrides = {}, header = {}) {
  const now = Math.floor(Date.now()/1000);
  const h = Buffer.from(JSON.stringify({alg:'RS256',kid:'fixture',...header})).toString('base64url');
  const p = Buffer.from(JSON.stringify({iss:issuer,tid:tenant,aud:clientId,exp:now+60,nbf:now-1,sub:'fixture',scp:'access_as_user',...overrides})).toString('base64url');
  return h+'.'+p+'.'+sign('RSA-SHA256',Buffer.from(h+'.'+p),privateKey).toString('base64url');
}
test('OAuth fail closed: signature, audience, issuer, tenant, expiry, scope', async()=>{
  assert.equal((await oauth.authorize('Bearer '+token())).status,200);
  assert.equal((await oauth.authorize()).status,401);
  for(const claims of [{aud:'other'},{iss:'other'},{tid:'other'},{exp:1},{nbf:9999999999},{sub:''}]) assert.equal((await oauth.authorize('Bearer '+token(claims))).status,401);
  assert.equal((await oauth.authorize('Bearer '+token({}, {alg:'none'}))).status,401);
  assert.equal((await oauth.authorize('Bearer '+token().split('.').slice(0,2).join('.')+'.AAAA')).status,401);
  assert.equal((await oauth.authorize('Bearer '+token({scp:'wrong'}))).status,403);
});
test('HTTP transport: health, OAuth metadata, 401 and real stateless MCP client', async t=>{
  const server = createHttpServer({query:async()=>[{Estado:1}],oauth});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port;
  assert.equal((await fetch(base+'/healthz')).status,200);
  assert.equal((await (await fetch(base+'/.well-known/oauth-protected-resource')).json()).resource,'https://mcp.invalid/mcp');
  const denied=await fetch(base+'/mcp',{method:'POST'});
  assert.equal(denied.status,401);
  assert.match(denied.headers.get('www-authenticate'),/resource_metadata/);
  const client = new Client({name:'test',version:'1'});
  await client.connect(new StreamableHTTPClientTransport(new URL(base+'/mcp'),{requestInit:{headers:{Authorization:'Bearer '+token()}}}));
  try{
    assert.equal((await client.listTools()).tools.length,10);
    const result=await client.callTool({name:'Consulta_Region',arguments:{}});
    assert.deepEqual(JSON.parse(result.content[0].text),[{Estado:1}]);
  }finally{await client.close();}
});
