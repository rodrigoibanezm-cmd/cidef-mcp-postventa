# CIDEF MCP Postventa

Adaptador stateless, de solo lectura, para el gateway REST de agendamiento. Node.js 22 y SDK MCP oficial (y jose para OAuth en App Service). Sin base de datos.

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
POSTVENTA_AUTH_MODE=private npm start
```

Variables obligatorias para iniciar (configurarlas por entorno o secretos; no en archivos versionados):

- POSTVENTA_API_URL: URL HTTPS del gateway QA, sin query.
- POSTVENTA_API_KEY: valor completo del header Authorization, sin prefijo adicional.
- PORT: opcional (3000).

POST /mcp: Streamable HTTP sin sesión. Modo privado sin autenticación de consumidor; modo Entra obligatorio en App Service. GET /healthz: liveness, no verifica el upstream. El consumidor externo se autentica mediante OAuth Entra; dentro del modo privado no se requieren credenciales de consumidor. Se permite Origin de ChatGPT; clientes no navegador pueden omitirlo. La credencial POSTVENTA_API_KEY es exclusivamente interna, exigida por InTouchCRM. Como las consultas por RUT entregan datos personales, mantener el Container App privado. El App Service externo requiere OAuth Entra y un único usuario expresamente autorizado; no publicar una variante sin auth.

## Validación y acciones

- CI: npm ci, sintaxis, tests y Docker build con Node 22.
- QA: workflow manual **QA read-only smoke**, entorno GitHub QA. Crear los secretos POSTVENTA_API_URL, POSTVENTA_API_KEY y QA_RUT (RUT sintético autorizado). También se puede ejecutar localmente con esas variables y `node scripts/qa-smoke.js`. Usa ejemplos documentales; verificar que los códigos de catálogo sigan vigentes. Reporta únicamente estado técnico y número de filas/Estado=0. Un PASS prueba transporte/forma JSON, no disponibilidad o existencia de registros.
- [Deploy QA](https://github.com/rodrigoibanezm-cmd/cidef-mcp-postventa/actions/workflows/deploy.yml): manual, main y environment GitHub QA. Marcar `provision_qa=true` solo para crear la app faltante `cidef-mcp-postventa` con ingress interno, puerto 3000, consumo 0,25 CPU/0,5 GiB, 0–1 réplicas y credenciales QA vía secretrefs. Reutiliza exclusivamente RG, ACA environment, ACR e identidad con AcrPull existentes; verifica que la identidad no tenga otros roles directos visibles y no crea identidades, roles, entornos ni registros. La creación rechaza app existente, endpoint productivo y permisos excesivos. Valores de referencia existentes, configurables por vars: AZURE_RESOURCE_GROUP=rg-cidef-prod, AZURE_CONTAINERAPPS_ENV=cidef-prod-env, AZURE_ACR_NAME=cidefprodacr, QA_ACR_PULL_IDENTITY=id-cidef-azure-pg-mcp (solo si se verifica AcrPull exclusivo). Se requiere OIDC QA autorizado: AZURE_CLIENT_ID, AZURE_TENANT_ID, AZURE_SUBSCRIPTION_ID; POSTVENTA_API_URL y POSTVENTA_API_KEY ya usados por smoke. No copiar credenciales de producción.
- Provisión verificará estado ARM, imagen, ingress y referencias a secretos, **no** acceso MCP remoto. Después ejecutar el mismo Action con `provision_qa=false` y `QA_DEPLOY_RUNNER` que tenga acceso al endpoint privado; valida health, 10 tools y Consulta_Region mediante MCP. Si no hay runner privado, mantener la app interna y resolver el acceso autorizado; nunca abrirla a Internet para probarla. OIDC no autentica a consumidores MCP. Validación aislada de workflow: YAML, bash -n y siete escenarios mock aprobados (incluye rechazar recurso existente, rol no permitido, URL fuera de QA, app pública, y ausencia de creación de roles). Sin ejecución ARM hasta dispatch autorizado.

## Resultado QA — 28/12/2026

[CI aprobado](https://github.com/rodrigoibanezm-cmd/cidef-mcp-postventa/actions/runs/52323068361) y [QA read-only smoke aprobado](https://github.com/rodrigoibanezm-cmd/cidef-mcp-postventa/actions/runs/52323413789), commit `e8c5d94`: pruebas smoke 11/11, transport/JSON 10/10 sin intentos fallidos, cadena funcional 4/4 dentro de una misma sucursal (3 comunas, 1 sucursal, 14 horarios y 7 días válidos). Se validó mediante adaptador de origen sobre QA real, no fixtures ni servicio MCP desplegado. Proveedor corrigió catálogo: QA dealer 25, región 13, comunas 91 Macul / 103 Estación Central / 85 Providencia → sucursales 2 / 3 / 4, marcas 10–13, tipos de servicio 1/2/3. Disponibilidad positiva: campo `Hora` HH:mm; días disponibles: `Hora` DD-MM-YYYY. Conservar descubrimiento de catálogo por ambiente; no usar códigos QA en producción. El corte de producción continúa fuera de alcance.

### Despliegue y validación remota — 28/12/2026

[Deploy QA aprobado](https://github.com/rodrigoibanezm-cmd/cidef-mcp-postventa/actions/runs/52329530288) para `417f5cf`: OIDC existente, imagen publicada, Container App privada aprovisionada (0–1 réplicas), referencias a secretos QA y estado ARM Succeeded. El 28/12 a las 13:00 CL, el operador ejecutó desde la consola del contenedor de pruebas de la misma red: `GET /healthz` → HTTP 200, `tools/list` → 10 herramientas, `Consulta_Comuna` → 3 comunas, `Consulta_Sucursal` → sucursal 2 Vicuña Mackenna, `Consulta_Dia_Disponible` → 7 fechas válidas y `Consulta_Disponibilidad` → 9 horarios para 29-12-2026. La llamada MCP utiliza `Dealer: "25"` (string); el número fue rechazado correctamente por validación de argumentos. Cadena de consulta 4/4 verificada con el gateway QA real desde Azure, sin crear citas. No se validó acceso desde un consumidor fuera de esta red privada ni se modificó el gateway productivo.

### App Service externo QA

Reutilizar el patrón OAuth probado de CIDEF MCP RAW: mismo cliente OAuth de ChatGPT autorizado, aplicación de recurso exclusiva de Postventa con scope delegado `access_as_user` y token v2. No reutilizar la audiencia RAW/P4. El registro del recurso y el consentimiento/preautorización se realizan por operador autorizado, sin crear usuarios, DB, roles Azure ni credenciales de deploy. Debe registrarse el callback específico que entrega ChatGPT sin quitar los anteriores.

Configurar en GitHub environment QA los secrets `MCP_ENTRA_RESOURCE_APP_ID`, `MCP_ENTRA_OAUTH_CLIENT_ID` y `MCP_ENTRA_ALLOWED_OBJECT_ID` (identificador del único usuario autorizado; no publicar datos personales en Git). Los secretos QA/gateway/OIDC ya existentes se conservan. App Service reutiliza el plan Linux B1 `cidef-web-plan` en rg-cidef-prod. En Deploy QA marcar solamente `appservice_qa`. El workflow comprueba plan y tag de alcance, configura OAuth antes de publicar el ZIP, HTTPS y Always On; no cambia Container App ni producción. Si faltan secrets o preflight, falla sin desplegar. Comprueba health, metadata y 401 sin token y con token inválido; la aceptación real por Ornella en ChatGPT sigue pendiente hasta que ella autorice el cliente.
   
ChatGPT: OAuth cliente definido por usuario, Client ID del cliente existente, autenticación token none, PKCE S256 y OIDC, scope `api://<RESOURCE_APP_ID>/access_as_user`, openid, profile, offline_access. Si Entra rechaza resource HTTPS, configurar el recurso OAuth `api://<RESOURCE_APP_ID>` como en MCP RAW. El endpoint MCP es el HTTPS real de la App Service, ver salida del Action. Probar con datos sintéticos QA: descubrimiento 10 herramientas, cadena funcional 4/4, rechazo de otro usuario y token de otro recurso. No usar gateway de producción. La aplicación de recurso Entra fue registrada por el operador; la aceptación OAuth del usuario autorizado permanece pendiente.


**Validación remota 28/12/2026 13:56 CL:** [Action 52338737049](https://github.com/rodrigoibanezm-cmd/cidef-mcp-postventa/actions/runs/52338737049) falló esperando el arranque, aunque el registro `az webapp log startup show` confirma inicio exitoso el 28/12 a las 13:42:08 CL con deployment ID `0faabbd9-edae-4333-9544-7dd7cf192029`. El operador verificó directamente `GET /healthz` HTTP 200, metadata OAuth HTTP 200 con resource y scope correctos y `POST /mcp` sin credencial HTTP 401 con desafío `WWW-Authenticate` y `resource_metadata`. Endpoint: `https://cidef-mcp-postventa.azurewebsites.net/mcp`. Publicación HTTPS y protección anónima verificadas; no afirmar CI de despliegue verde, ni prueba de token inválido remota, ni conexión autenticada hasta su ejecución. No es necesario redesplegar para configurar callback. Container App privada intacta; solo QA.
