# CIDEF MCP Postventa

- Objetivo 1: adaptar exclusivamente las diez operaciones GET de lectura de la API de posventa QA (contrato 2026-12-23).
- Node.js 22, JavaScript ESM, SDK MCP oficial como única dependencia directa. GET con JSON en body mediante node:https y lista explícita de operaciones. No escrituras ni proxy arbitrario.
- Stateless: sin base de datos, caché, persistencia, sesiones ni registros de datos de clientes. Mantener respuestas JSON de origen; Estado=0 no implica error HTTP.
- OAuth Microsoft Entra para consumidores; identidad OAuth separada de OIDC de deploy. No exponer claves, tokens, documentos privados ni datos de clientes. No reutilizar credenciales de otros servicios sin autorización.
- Mantener validación nativa, límites de respuesta y tiempo, pruebas reproducibles y commits a main cuando corresponda. No tocar otros repositorios ni desplegar sin autorización.
- CI automática de pruebas y Docker; QA smoke y despliegue solo manual. El adaptador no certifica datos comerciales.
