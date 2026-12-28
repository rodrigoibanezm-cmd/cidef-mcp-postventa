import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {runQa,createQaQuery} from './qa-smoke.js';

const entry=(Codigo,Nombre)=>({Codigo,Nombre});
const noSlots=[{Estado:0,Descripcion:'Sin disponibilidad esta sucursal, última fecha consultada: fixture'}];
const blocked=[{Estado:0,Descripcion:'fixture privado no imprimir'}];
function fixture({noBranches=false, badAvailability=false, unknownPositive=false, positive=false, malformedPositive=false, noCatalog=false, fallback=false}={}) {
  const calls=[];
  const query=async(op,args)=>{
    calls.push({op,args});
    switch(op){
      case 'Consulta_Cliente': return [{Estado:1,Rut:'fixture-personal',Email:'fixture-secret'}];
      case 'Consulta_Vehiculos': return [{Estado:1,Vin:'fixture-vin'}];
      case 'Consulta_Region': return noCatalog?blocked:[entry('44','Región fixture'),entry(55,'Otra región')];
      case 'Consulta_Marcas': return [entry(123,'Marca fixture')];
      case 'Consulta_Modelos': assert.deepEqual(args,{Marca:'Marca fixture'});return [entry(1,'Modelo fixture')];
      case 'Consulta_Mantenciones': assert.equal(args.Modelo,'Modelo fixture');return [{Kilometraje:10000}];
      case 'Consulta_Comuna': return args.Region===44?blocked:[entry('555','Comuna fixture'),entry(556,'Otra comuna')];
      case 'Consulta_Sucursal':
        assert.equal(args.Dealer,'dealer-fixture');assert.equal(args.TipoServicio,2);assert.equal(args.Marca,'Marca fixture');
        return noBranches||args.Comuna===555?blocked:[entry('777','Sucursal fixture'),entry(778,'Sucursal alternativa')];
      case 'Consulta_Disponibilidad':
      case 'Consulta_Dia_Disponible':
        assert.ok([777,778].includes(args.Sucursal));assert.equal(args.Fecha,'28-12-2026');
        if(op==='Consulta_Dia_Disponible')assert.equal(args.N_Dias,9);
        if (positive) return op==='Consulta_Dia_Disponible'?[{Hora:'29-12-2026'},{Hora:'05-01-2027'}]:[{Hora:'08:30'},{Hora:'12:30'}];
        if (malformedPositive) return op==='Consulta_Dia_Disponible'?[{Hora:'31-02-2026'}]:[{Hora:'25:00'}];
        return unknownPositive?[{Descripcion:"fixture unknown"}]:badAvailability||(fallback&&args.Sucursal===777)?blocked:noSlots;
      default: assert.fail('unexpected operation');
    }
  };
  return {query,calls};
}
async function execute(options){
  const {query,calls}=fixture(options);const logs=[];
  const result=await runQa({query,rut:'11111111-1',dealer:'dealer-fixture',tipoServicio:2,nDias:9,fecha:'28-12-2026',log:(...args)=>logs.push(args.join(' '))});
  for(const value of ['fixture-private','fixture-personal','fixture-secret','fixture-vin','fixture privado','11111111-1','dealer-fixture','Marca fixture','Sucursal fixture']) assert.ok(!logs.join('\n').includes(value));
  return {result,calls};
}
test('dynamic chain uses actual codes and documented no-slot result',async()=>{
  const {result,calls}=await execute();
  assert.equal(result.success,true);
  assert.equal(result.transportPassed,10);
  assert.equal(result.functionalPassed,4);
  assert.equal(result.statuses.Consulta_Disponibilidad,'SIN_CUPOS_DOCUMENTADO');
  assert.deepEqual(calls.filter(x=>x.op==='Consulta_Comuna').map(x=>x.args.Region),[44,55]);
  assert.deepEqual(calls.filter(x=>x.op==='Consulta_Sucursal').map(x=>x.args.Comuna),[555,556]);
});
test('tries another real branch when availability is not recognized',async()=>{
  const {result,calls}=await execute({fallback:true});
  assert.equal(result.success,true);
  assert.deepEqual(calls.filter(x=>x.op==='Consulta_Disponibilidad').map(x=>x.args.Sucursal),[777,778]);
});
test('unknown Estado=0 is not a functional PASS despite valid transport',async()=>{
  const {result}=await execute({badAvailability:true});
  assert.equal(result.transportPassed,10);
  assert.equal(result.functionalPassed,2);
  assert.equal(result.success,false);
});
test('no branch catalog prevents availability calls; no invented identifiers',async()=>{
  const {result,calls}=await execute({noBranches:true});
  assert.equal(result.success,false);
  assert.equal(result.statuses.Consulta_Disponibilidad,'NO_EJECUTADA');
  assert.ok(!calls.some(x=>x.op==='Consulta_Disponibilidad'));
});
test('no region catalog prevents dependent calls',async()=>{
  const {result,calls}=await execute({noCatalog:true});
  assert.equal(result.success,false);
  assert.ok(!calls.some(x=>x.op==='Consulta_Comuna'||x.op==='Consulta_Sucursal'));
});

test('undocumented response without status does not falsely certify slots',async()=>{
  const {result}=await execute({unknownPositive:true});
  assert.equal(result.success,false);
  assert.equal(result.statuses.Consulta_Disponibilidad,'RESPUESTA_SIN_CONTRATO_POSITIVO');
});
test('invalid date is rejected before upstream I/O',async()=>{
  await assert.rejects(runQa({query:()=>assert.fail('unexpected network'),rut:'11111111-1',fecha:'31-02-2026'}),/INVALID_ARGUMENTS/);
});

test('QA wire probe sends both documented region types without changing MCP validation',async()=>{
  const bodies=[];
  const request=(url,options,callback)=>{
    const req=new EventEmitter();
    req.destroy=()=>req.emit('close');
    req.end=body=>{
      bodies.push(JSON.parse(body.toString()));
      assert.equal(options.headers['Content-Length'],body.length);
      assert.equal(url.searchParams.get('op'),'Consulta_Comuna');
      const res=new EventEmitter();res.statusCode=200;
      callback(res);
      res.emit('data',Buffer.from('[]'));res.emit('end');req.emit('close');
    };
    return req;
  };
  const query=createQaQuery({baseUrl:'https://example.invalid/api',apiKey:'fixture'},request);
  await query('Consulta_Comuna',{Region:13,Marca:'Foton'});
  await query('Consulta_Comuna',{Region:'13',Marca:'Foton'});
  assert.deepEqual(bodies,[{Region:13,Marca:'Foton'},{Region:'13',Marca:'Foton'}]);
});
test('QA comparison follows valid string catalog if numeric fails',async()=>{
  const {query}=fixture();const logs=[];
  const result=await runQa({query:async(op,args)=>op==='Consulta_Comuna'?(typeof args.Region==='string'?[entry(556,'Comuna fixture')]:blocked):query(op,args),rut:'11111111-1',dealer:'dealer-fixture',tipoServicio:2,nDias:9,fecha:'28-12-2026',compareRegionTypes:true,log:(...a)=>logs.push(a.join(' '))});
  assert.equal(result.success,true);
  assert.ok(logs.some(x=>x.includes('numeric_valid=0 string_valid=1')));
});

test('provider-confirmed QA Hora shapes certify times and available dates',async()=>{
  const {result}=await execute({positive:true});
  assert.equal(result.success,true);
  assert.equal(result.transportPassed,10);
  assert.equal(result.functionalPassed,4);
  assert.equal(result.statuses.Consulta_Disponibilidad,'CUPOS_VALIDOS');
  assert.equal(result.statuses.Consulta_Dia_Disponible,'DIAS_VALIDOS');
});
test('malformed Hora and impossible dates cannot certify availability',async()=>{
  const {result}=await execute({malformedPositive:true});
  assert.equal(result.success,false);
  assert.equal(result.functionalPassed,2);
  assert.equal(result.statuses.Consulta_Disponibilidad,'RESPUESTA_SIN_CONTRATO_POSITIVO');
  assert.equal(result.statuses.Consulta_Dia_Disponible,'RESPUESTA_SIN_CONTRATO_POSITIVO');
});
