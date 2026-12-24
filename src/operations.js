const string = { type: 'string', minLength: 1, maxLength: 200 };
const integer = { type: 'integer', minimum: 0, maximum: 2147483647 };
const date = { ...string, pattern: '^\\d{2}-\\d{2}-\\d{4}$', description: 'DD-MM-YYYY' };
const Rut = { ...string, description: 'RUT con o sin guion', pattern: '^\\d{1,8}-?[0-9kK]$' };
const Marca = { ...string, description: 'Nombre de marca' };
const Modelo = { ...string, description: 'Nombre del modelo' };
const Sucursal = { ...integer, description: 'Código de sucursal' };
const TipoServicio = { ...integer, description: 'Código de tipo de servicio' };
const availability = { Marca, Sucursal, Fecha: date, TipoServicio };
function operation(name, description, properties = {}) {
  return { name, description, inputSchema: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } };
}
export const operations = [
  operation('Consulta_Cliente', 'Consulta los datos de un cliente por RUT.', { Rut }),
  operation('Consulta_Vehiculos', 'Consulta los vehículos de un cliente por RUT.', { Rut }),
  operation('Consulta_Region', 'Lista las regiones.'),
  operation('Consulta_Marcas', 'Lista las marcas.'),
  operation('Consulta_Modelos', 'Lista los modelos de una marca.', { Marca }),
  operation('Consulta_Comuna', 'Lista comunas por código de región y marca.', { Region: integer, Marca }),
  operation('Consulta_Sucursal', 'Consulta sucursales por código de dealer, marca, comuna y tipo de servicio.', { Dealer: string, Marca, Comuna: integer, TipoServicio }),
  operation('Consulta_Mantenciones', 'Consulta mantenciones de una marca, modelo, año y tipo de servicio.', { Tipo: integer, Marca, Modelo, Anho: integer }),
  operation('Consulta_Disponibilidad', 'Consulta horas disponibles de una sucursal para una fecha.', availability),
  operation('Consulta_Dia_Disponible', 'Busca el próximo día disponible dentro de N_Dias.', { ...availability, N_Dias: integer }),
];
export function validate(name, args = {}) {
  const schema = operations.find(op => op.name === name)?.inputSchema;
  if (!schema) throw new Error('OPERATION_NOT_ALLOWED');
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('INVALID_ARGUMENTS');
  if (Object.keys(args).some(k => !Object.hasOwn(schema.properties, k))) throw new Error('INVALID_ARGUMENTS');
  const body = {};
  for (const [key, rule] of Object.entries(schema.properties)) {
    const v = Object.hasOwn(args, key) ? args[key] : undefined;
    if (rule.type === 'integer') {
      if (!Number.isSafeInteger(v) || v < rule.minimum || v > rule.maximum) throw new Error('INVALID_ARGUMENTS');
    } else {
      if (typeof v !== 'string' || !v.trim() || v.length > rule.maxLength || (rule.pattern && !new RegExp(rule.pattern).test(v))) throw new Error('INVALID_ARGUMENTS');
      if (key === 'Fecha') {
        const [d, m, y] = v.split('-').map(Number);
        const t = new Date(Date.UTC(y, m - 1, d));
        if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) throw new Error('INVALID_ARGUMENTS');
      }
    }
    body[key] = v;
  }
  return body;
}
