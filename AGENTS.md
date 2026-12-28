# CIDEF MCP Postventa

- Objetivo 1: adaptar exclusivamente las diez operaciones GET de lectura de la API de posventa QA (contrato 2026-12-23).
- Node.js 22, JavaScript ESM, SDK MCP oficial; `jose` (ya dependencia transitiva) para validación JWT Entra en App Service. GET con JSON en body mediante node:https y lista explícita de operaciones. No escrituras ni proxy arbitrario.
- Stateless: sin base de datos, caché, persistencia, sesiones ni registros de datos de clientes. Mantener respuestas JSON de origen; Estado=0 no implica error HTTP.
- Modo `private`: Container App exclusivamente con ingress interno, sin auth de consumidor. Modo `entra`: App Service HTTPS para consumidores externos autorizados, OAuth Entra JWT (issuer, audience, expiry, scope delegado, tenant, OAuth client y Object ID exactos), metadata MCP, 401/403 antes de llamar al gateway. No permitir modo privado en App Service; configuración ausente bloquea el arranque. La API de origen conserva su propia credencial interna. No exponer claves, tokens ni datos personales en logs; solo QA, sin base de datos ni producción. OIDC de GitHub/Azure independiente del OAuth de consumidores.
- Mantener validación nativa, límites de respuesta y tiempo, pruebas reproducibles y commits a main cuando corresponda. No tocar otros repositorios ni desplegar sin autorización.
- CI automática de pruebas y Docker; QA smoke y despliegue solo manual. Reutilizar `cidef-web-plan` Linux B1 y el OIDC QA existente; mantener Container App privado hasta autorización separada de retiro. El adaptador no certifica datos comerciales.
