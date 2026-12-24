import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { operations, validate } from '../src/operations.js';
import { createApi } from '../src/api.js';
import { createMcpServer } from '../src/mcp.js';
import { createHttpServer } from '../src/index.js';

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
test('HTTP transport: health, no auth discovery, and anonymous stateless MCP client', async t=>{
  const calls = [];
  const server = createHttpServer({query:async(name,body)=>{
    calls.push(name);
    assert.deepEqual(body,args[name]);
    return [{Estado:1}];
  }});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port;
  assert.equal((await fetch(base+'/healthz')).status,200);
  for (const path of ['/.well-known/oauth-protected-resource','/.well-known/oauth-protected-resource/mcp','/mcp/.well-known/oauth-protected-resource']) {
    const response=await fetch(base+path);
    assert.equal(response.status,404);
    assert.equal(response.headers.has('www-authenticate'),false);
  }
  const client = new Client({name:'test',version:'1'});
  await client.connect(new StreamableHTTPClientTransport(new URL(base+'/mcp')));
  try{
    assert.equal((await client.listTools()).tools.length,10);
    for (const name of Object.keys(args)) {
      const result=await client.callTool({name,arguments:args[name]});
      assert.deepEqual(JSON.parse(result.content[0].text),[{Estado:1}]);
    }
    assert.equal((await client.callTool({name:'Graba_Cliente',arguments:{}})).isError,true);
    assert.deepEqual(calls,Object.keys(args));
  }finally{await client.close();}
});
