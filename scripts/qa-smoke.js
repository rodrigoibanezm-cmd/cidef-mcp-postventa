import { createApi } from '../src/api.js';
import { operations } from '../src/operations.js';
const rut = process.env.QA_RUT;
if (!rut) throw new Error('QA_RUT_REQUIRED: usar únicamente un RUT de pruebas autorizado');
const query = createApi({ baseUrl: process.env.POSTVENTA_API_URL, apiKey: process.env.POSTVENTA_API_KEY });
const fecha = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Santiago', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(Date.now() + 86400000)).replaceAll('/', '-');
const availability = { Marca: 'Foton', Sucursal: 3, Fecha: fecha, TipoServicio: 1 };
const args = {
  Consulta_Cliente: { Rut: rut }, Consulta_Vehiculos: { Rut: rut },
  Consulta_Region: {}, Consulta_Marcas: {}, Consulta_Modelos: { Marca: 'Foton' },
  Consulta_Comuna: { Region: 13, Marca: 'Foton' },
  Consulta_Sucursal: { Dealer: '25', Marca: 'Foton', Comuna: 103, TipoServicio: 1 },
  Consulta_Mantenciones: { Tipo: 1, Marca: 'Foton', Modelo: 'TM5', Anho: 2020 },
  Consulta_Disponibilidad: availability, Consulta_Dia_Disponible: { ...availability, N_Dias: 7 }
};
let passed = 0;
for (const { name } of operations) {
  try {
    const data = await query(name, args[name]);
    if (!Array.isArray(data) || !data.every(x => x && typeof x === 'object' && !Array.isArray(x))) throw new Error('UNEXPECTED_RESPONSE_SHAPE');
    // Deliberately print no values, customer records or upstream messages.
    console.log(name, 'PASS', 'rows=' + data.length, 'estado0=' + data.filter(x => String(x.Estado) === '0').length);
    passed++;
  } catch (e) {
    console.log(name, 'FAIL', /^(UPSTREAM_[A-Z_0-9]+|UNEXPECTED_RESPONSE_SHAPE)$/.test(e.message) ? e.message : 'ERROR');
  }
}
console.log('QA transport/JSON:', passed + '/' + operations.length);
if (passed !== operations.length) process.exitCode = 1;
