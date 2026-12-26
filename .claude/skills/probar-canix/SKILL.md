---
name: probar-canix
description: Prueba Canix de punta a punta (typecheck, build, scripts con BD temporal, flujos por licencia/plan/modo y UI a 390 px) sin tocar data/. Úsala cuando pidan probar, verificar, hacer pruebas end to end o antes de desplegar.
---

Responder en español, breve. PATH: `PATH="/c/Users/Asus/node20:$PATH"`. Nunca leer ni escribir `data/` ni `.env`; toda prueba con BD temporal (en el scratchpad o `os.tmpdir()`), y borra lo que crees.

## Orden (parar al primer fallo y arreglar la causa)
1. `npm run typecheck` y `npm run build` en la raíz.
2. Scripts de `backend/scripts/*-test.ts` (cada uno con BD temporal): `courier-test.ts`, `delivery-company-test.ts` y los que existan nuevos (planes, tendencias). Ejecutar con `npx tsx <script>` desde `backend`. Reportar nº de checks OK/FAIL por script.
3. Migraciones: aplicar `migrate` sobre una BD temporal vacía y otra con datos del esquema anterior (nunca la real); comprobar idempotencia ejecutándola dos veces.
4. Matriz licencia × plan × permiso: para cada licencia (`licenses.ts`) y plan (free/basic/premium) comprobar `effectivePermissions` y los límites; un permiso fuera de la licencia nunca aplica; los facturables (voz, imágenes) no entran en planes.
5. Flujos por modo con el agente y el LLM simulado (sin red): personal (recordatorio, tarea), tienda (carta, pedido, sugerencias), domicilios (lote, domiciliario, ubicación), empresa de domicilios (aliado, recogida), servicios (cita), videos de tendencia (crear, aprobar).
6. UI: comprobar con DOM/texto a 390 px antes que capturas; claro y oscuro solo si el cambio es visual.
7. `git status`: no debe quedar nada nuevo en `data/` ni archivos temporales.

## Lo que NO se puede probar solo
Mensajes reales de Baileys (ubicación, reacciones), LLM real, fal.ai/Fish y redes sociales reales: decirlo en el informe como "no probado" y qué necesita (número de prueba, claves).

## Informe (máx. 10 líneas)
Tabla: paso · resultado · cifras. Fallos con archivo:línea y causa. Cierra con lo no probado.
