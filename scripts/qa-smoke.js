import https from 'node:https';
import { pathToFileURL } from 'node:url';
import { createApi } from '../src/api.js';
import { operations, validate } from '../src/operations.js';

const integerCode = value => {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !/^\d+$/.test(value.trim())) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 && n <= 2147483647 ? n : null;
};
const name = value => typeof value === 'string' && value.trim() && value.length <= 200 ? value : null;
const negative = row => String(row.Estado) === '0';
const catalog = rows => {
  const items = new Map();
  for (const row of rows) {
    const code = integerCode(row.Codigo);
    const label = name(row.Nombre);
    if (!negative(row) && code !== null && label !== null) items.set(code, { code, label });
  }
  return [...items.values()];
};
const preferred = (items, label) => [...items].sort((a,b) => Number(b.label === label) - Number(a.label === label));


 // Never log arbitrary upstream text: only recognized diagnostic phrases.
export function communeDiagnostic(args, rows) {
  const brand = /^(foton|dongfeng|dfm|jac|changan|baic|brilliance|jinbei|shineray|ssangyong|kia|hyundai|chevrolet|mg|maxus|chery|jetour|geely|great wall|gwm|haval|soueast|jmc)$/i.test(args.Marca) ? args.Marca : '[MARCA_NO_LISTADA]';
  const patterns = [
    [/regi[oó]n.{0,30}(inv[aá]lid|no existe|no encontr|incorrect)/i,'REGION_INVALIDA'],
    [/marca.{0,30}(inv[aá]lid|no existe|no encontr|incorrect)/i,'MARCA_INVALIDA'],
    [/sin comunas|no (hay|existen|se encontraron) comunas/i,'SIN_COMUNAS'],
    [/sin registros|no (hay|existen|se encontraron) registros|sin datos/i,'SIN_REGISTROS'],
    [/par[aá]metro/i,'ERROR_PARAMETROS'],
    [/no autorizad|credencial|api.?key/i,'ERROR_AUTORIZACION']
  ];
  return rows.slice(0,10).map(row => {
    const desc = typeof row.Descripcion === 'string' ? row.Descripcion : '';
    return {Region:args.Region,Marca:brand,Estado:['0','1'].includes(String(row.Estado))?String(row.Estado):'OTRO',Descripcion:patterns.find(([re])=>re.test(desc))?.[1] || (desc?'NO_RECONOCIDA':'AUSENTE')};
  });
}

const validHour = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
function validDay(value) {
  if (typeof value !== 'string' || !/^\d{2}-\d{2}-\d{4}$/.test(value)) return false;
  const [day,month,year]=value.split('-').map(Number);
  const date=new Date(Date.UTC(year,month-1,day));
  return date.getUTCFullYear()===year && date.getUTCMonth()===month-1 && date.getUTCDate()===day;
}
function availabilityStatus(op, rows) {
  if (rows.length === 0) return 'RESPUESTA_VACIA';
  if (rows.every(row => negative(row) && typeof row.Descripcion === 'string' && /^sin disponibilidad\b/i.test(row.Descripcion.trim()))) return 'SIN_CUPOS_DOCUMENTADO';
  if (rows.some(negative)) return 'ESTADO_0_NO_CONFIRMADO';
  // Positive QA contract confirmed by provider 2026-12-28: Hora holds HH:mm
  // for Consulta_Disponibilidad or DD-MM-YYYY for Consulta_Dia_Disponible.
  const isDay=op==='Consulta_Dia_Disponible';
  if (rows.every(row => (row.Estado===undefined || String(row.Estado)==='1') && (isDay?validDay:validHour)(row.Hora))) return isDay?'DIAS_VALIDOS':'CUPOS_VALIDOS';
  return 'RESPUESTA_SIN_CONTRATO_POSITIVO';
}
const validAvailability = s => ['SIN_CUPOS_DOCUMENTADO','CUPOS_VALIDOS','DIAS_VALIDOS'].includes(s);
const maxCalls = { comunas: 16, sucursales: 24, disponibilidad: 6 };


export function createQaQuery(config, request = https.request) {
  const normal = createApi({...config, request});
  return async (op, args) => {
    if (op !== 'Consulta_Comuna' || typeof args.Region !== 'string') return normal(op,args);
    const normalized = validate(op,{...args,Region:integerCode(args.Region)});
    const body = Buffer.from(JSON.stringify({...normalized,Region:args.Region}));
    // createApi validates the numeric form; the QA-only transport substitutes
    // the documented string form on the wire, preserving all other safeguards.
    const probe = createApi({...config,request:(url,options,callback)=>{
      const req=request(url,{...options,headers:{...options.headers,'Content-Length':body.length}},callback);
      const end=req.end.bind(req);
      req.end=()=>end(body);
      return req;
    }});
    return probe(op,normalized);
  };
}

export async function runQa({ query, rut, dealer = '25', tipoServicio = 1, nDias = 7, fecha, compareRegionTypes = false, directProbe = false, log = console.log }) {
  if (!rut || !name(dealer) || integerCode(tipoServicio) === null || integerCode(nDias) === null || nDias < 1 || nDias > 31) throw new Error('QA_CONFIG_INVALID');
  validate('Consulta_Cliente',{Rut:rut});
  validate('Consulta_Disponibilidad',{Marca:'validation',Sucursal:0,Fecha:fecha,TipoServicio:tipoServicio});
  const stats = new Map(operations.map(({name}) => [name, {ok:0, fail:0}]));
  const statuses = Object.fromEntries(['Consulta_Comuna','Consulta_Sucursal','Consulta_Disponibilidad','Consulta_Dia_Disponible'].map(op => [op,'NO_EJECUTADA']));
  async function call(op, args) {
    const count = stats.get(op);
    try {
      const rows = await query(op,args);
      if (!Array.isArray(rows) || !rows.every(row => row && typeof row === 'object' && !Array.isArray(row))) throw new Error('UNEXPECTED_RESPONSE_SHAPE');
      count.ok++;
      log(op, 'TRANSPORT_OK', 'rows='+rows.length, 'estado0='+rows.filter(negative).length);
      if (op === 'Consulta_Comuna') for (const diagnostic of communeDiagnostic(args, rows)) log(op, 'DIAGNOSTIC', JSON.stringify(diagnostic));
      return rows;
    } catch(e) {
      count.fail++;
      log(op, 'TRANSPORT_FAIL', /^(UPSTREAM_[A-Z_0-9]+|UNEXPECTED_RESPONSE_SHAPE|INVALID_ARGUMENTS)$/.test(e.message) ? e.message : 'ERROR');
      return [];
    }
  }
  await call('Consulta_Cliente',{Rut:rut});
  await call('Consulta_Vehiculos',{Rut:rut});
  const regions = catalog(await call('Consulta_Region',{}));
  const brands = preferred(catalog(await call('Consulta_Marcas',{})), 'Foton');
  const brand = brands[0]?.label;
  if (brand) {
    const models = preferred(catalog(await call('Consulta_Modelos',{Marca:brand})), 'TM5');
    if (models.length) await call('Consulta_Mantenciones',{Tipo:tipoServicio,Marca:brand,Modelo:models[0].label,Anho:2020});
  }
  log('CATALOGOS_VALIDOS', 'regiones='+regions.length, 'marcas='+brands.length);
  let communeAttempts=0, branchAttempts=0, availabilityAttempts=0;
  let done=false;
  // Use only catalog values returned by QA for the entire route; never guess a code.
  search: for (const {label:Marca} of brands) {
    for (const {code:Region} of regions) {
      if (communeAttempts >= maxCalls.comunas || branchAttempts >= maxCalls.sucursales || availabilityAttempts >= maxCalls.disponibilidad) break search;
      communeAttempts++;
      const numericRows = await call('Consulta_Comuna',{Region,Marca});
      const stringRows = compareRegionTypes ? await call('Consulta_Comuna',{Region:String(Region),Marca}) : [];
      if (compareRegionTypes) log('Consulta_Comuna','TYPE_COMPARISON','region='+Region,'numeric_valid='+catalog(numericRows).length,'string_valid='+catalog(stringRows).length);
      const communes = catalog([...numericRows,...stringRows]);
      if (communes.length) statuses.Consulta_Comuna='CATALOGO_VALIDO';
      else if (statuses.Consulta_Comuna==='NO_EJECUTADA') statuses.Consulta_Comuna='SIN_CATALOGO_VALIDO';
      for (const {code:Comuna} of communes) {
        if (branchAttempts >= maxCalls.sucursales || availabilityAttempts >= maxCalls.disponibilidad) break search;
        branchAttempts++;
        const branches = catalog(await call('Consulta_Sucursal',{Dealer:dealer,Marca,Comuna,TipoServicio:tipoServicio}));
        if (branches.length) statuses.Consulta_Sucursal='CATALOGO_VALIDO';
        else if (statuses.Consulta_Sucursal==='NO_EJECUTADA') statuses.Consulta_Sucursal='SIN_CATALOGO_VALIDO';
        for (const {code:Sucursal} of branches) {
          if (availabilityAttempts >= maxCalls.disponibilidad) break search;
          availabilityAttempts++;
          const args={Marca,Sucursal,Fecha:fecha,TipoServicio:tipoServicio};
          const day=availabilityStatus('Consulta_Disponibilidad',await call('Consulta_Disponibilidad',args));
          const next=availabilityStatus('Consulta_Dia_Disponible',await call('Consulta_Dia_Disponible',{...args,N_Dias:nDias}));
          statuses.Consulta_Disponibilidad=day;
          statuses.Consulta_Dia_Disponible=next;
          if (validAvailability(day) && validAvailability(next)) { done=true; break search; }
        }
      }
    }
  }
  // Independent documented example: never count this as a successful dynamic chain.
  if (directProbe && statuses.Consulta_Comuna !== 'CATALOGO_VALIDO') {
    const branches=[];
    for (const Comuna of [91,103]) {
      const args={Dealer:'25',Marca:'Foton',Comuna,TipoServicio:1};
      const rows=await call('Consulta_Sucursal',args);
      const found=catalog(rows);
      branches.push(...found);
      log('QA_DIRECT_PROBE','Consulta_Sucursal',JSON.stringify(args),'valid_branches='+found.length,'estado0='+rows.filter(negative).length,'branch_codes='+found.map(b=>b.code).join(','));
    }
    const codes=[...new Set([...branches.map(b=>b.code).slice(0,3),3])];
    for (const Sucursal of codes) {
      const source=branches.some(b=>b.code===Sucursal)?'CATALOGO':'EJEMPLO_DOCUMENTADO';
      const params={Marca:'Foton',Sucursal,Fecha:fecha,TipoServicio:1};
      const day=availabilityStatus('Consulta_Disponibilidad',await call('Consulta_Disponibilidad',params));
      const next=availabilityStatus('Consulta_Dia_Disponible',await call('Consulta_Dia_Disponible',{...params,N_Dias:nDias}));
      log('QA_DIRECT_PROBE','Sucursal='+Sucursal,'source='+source,'day='+day,'next='+next);
    }
  }
  // A negative documented availability response is valid functionality, not a confirmed slot.
  const transportPassed=[...stats.values()].filter(s=>s.ok>0).length;
  const transportFailures=[...stats.values()].reduce((n,s)=>n+s.fail,0);
  const functionalPassed=Object.entries(statuses).filter(([op,status])=>op==='Consulta_Comuna'||op==='Consulta_Sucursal' ? status==='CATALOGO_VALIDO' : validAvailability(status)).length;
  for (const [op,status] of Object.entries(statuses)) log(op,'FUNCTIONAL',status);
  log('QA transport/JSON:', transportPassed+'/'+operations.length, 'failed_attempts='+transportFailures);
  log('QA functional chain:', functionalPassed+'/4', 'same_branch='+done);
  return {transportPassed,transportFailures,functionalPassed,done,statuses,success:transportPassed===operations.length && transportFailures===0 && functionalPassed===4 && done};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const query=createQaQuery({baseUrl:process.env.POSTVENTA_API_URL,apiKey:process.env.POSTVENTA_API_KEY});
    const fecha=process.env.QA_FECHA || new Intl.DateTimeFormat('en-GB',{timeZone:'America/Santiago',day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date(Date.now()+86400000)).replaceAll('/','-');
    const result=await runQa({query,rut:process.env.QA_RUT,dealer:process.env.QA_DEALER || '25',tipoServicio:integerCode(process.env.QA_TIPO_SERVICIO || '1'),nDias:integerCode(process.env.QA_N_DIAS || '7'),fecha,compareRegionTypes:true,directProbe:true});
    if (!result.success) process.exitCode=1;
  } catch {
    console.error('QA_CONFIG_OR_EXECUTION_ERROR');
    process.exitCode=1;
  }
}
