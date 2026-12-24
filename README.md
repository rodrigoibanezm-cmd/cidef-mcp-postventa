# CIDEF MCP Postventa

Adaptador stateless, de solo lectura, para el gateway REST de agendamiento. Node.js 22 y SDK MCP oficial (única dependencia directa). Sin base de datos.

## Contrato
Diez herramientas con el mismo nombre y parámetros del gateway; el cliente envía GET con JSON en el body y Content-Length. No se ofrecen POST ni URL arbitrarias. El JSON de respuesta no se modifica; Estado=0 puede ser una respuesta válida del sistema de origen, no una falla del transporte.

| Herramienta | Argumentos obligatorios |
|---|---|
| Consulta_Cliente | Rut |
| Consulta_Vehiculos | Rut |
| Consulta_Region | ninguno |
| Consulta_Marcas | ninguno |
| Consulta_Modelos | Marca |
| Consulta_Comuna | Region, Marca |
| Consulta_Sucursal | Dealer, Marca, Comuna, TipoServicio |
| Consulta_Mantenciones | Tipo, Marca, Modelo, Anho |
| Consulta_Disponibilidad | Marca, Sucursal, Fecha, TipoServicio |
| Consulta_Dia_Disponible | Marca, Sucursal, Fecha, TipoServicio, N_Dias |

Fecha: DD-MM-YYYY. Dealer se transmite como string; códigos numéricos y año como enteros.

## Ejecución
```sh
npm ci
npm run check
npm test
npm start
```

Variables obligatorias para iniciar (configurarlas por entorno o secretos; no en archivos versionados):

- POSTVENTA_API_URL: URL HTTPS del gateway QA, sin query.
- POSTVENTA_API_KEY: valor completo del header Authorization, sin prefijo adicional.
- MCP_ENTRA_TENANT_ID: tenant autorizado.
- MCP_ENTRA_CLIENT_ID: app recurso Entra de postventa con scope delegado access_as_user.
- MCP_PUBLIC_URL: origen público HTTPS sin ruta.
- PORT: opcional (3000).

POST /mcp: Streamable HTTP sin sesión. GET /healthz: liveness, no verifica el upstream. OAuth metadata en /.well-known/oauth-protected-resource. Tokens Entra v2 RS256 (issuer, tenant, audiencia, expiración, firma, scope). Se consulta JWKS sin cache local. Se permite Origin de ChatGPT; clientes no navegador pueden omitirlo. Configurar una app recurso exclusiva de postventa y limitar su acceso a usuarios autorizados. No habilitar acceso anónimo: lectura de cliente/vehículo contiene datos personales.

## Validación y acciones

- CI: npm ci, sintaxis, tests y Docker build con Node 22.
- QA: workflow manual **QA read-only smoke**, entorno GitHub QA. Crear los secretos POSTVENTA_API_URL, POSTVENTA_API_KEY y QA_RUT (RUT sintético autorizado). También se puede ejecutar localmente con esas variables y `node scripts/qa-smoke.js`. Usa ejemplos documentales; verificar que los códigos de catálogo sigan vigentes. Reporta únicamente estado técnico y número de filas/Estado=0. Un PASS prueba transporte/forma JSON, no disponibilidad o existencia de registros.
- Despliegue manual: workflow **Deploy QA**, requiere preparar identidad Azure OIDC y Container App exclusiva, con el puerto 3000, secrets/env anteriores y probes /healthz. No provisiona ni altera OAuth u otros servicios. Configurar entorno GitHub QA con AZURE_CLIENT_ID, AZURE_TENANT_ID, AZURE_SUBSCRIPTION_ID (secrets) y AZURE_RESOURCE_GROUP, AZURE_ACR_NAME (vars). El registro debe permitir push a la identidad de deploy y pull a la app. Revisar autorizaciones Entra antes de exponerla.

Objetivo 1: el acceso real a QA desde el entorno de desarrollo está bloqueado por resolución DNS. La prueba QA queda pendiente; no se califican fixtures como validación real. No hay despliegue ejecutado.
