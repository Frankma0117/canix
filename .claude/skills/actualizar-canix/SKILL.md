---
name: actualizar-canix
description: Pone Canix al día con sus funcionalidades vigentes - revisa qué hay nuevo, actualiza la landing, docs y SEO, y genera los videos tutoriales. Úsala cuando digan "actualiza canix", "actualiza la página", "genera tutoriales" o tras terminar funcionalidades nuevas.
---

# Actualizar Canix

Responder en español, breve. Fuente de verdad: el código y `docs/FEATURES.md`; nunca inventes funciones, cifras ni precios. Sin commit ni despliegue salvo que lo pidan.

## 1. Detectar qué cambió
- `git log --oneline -30` y `git status --short`; leer `.claude/notas.md` si existe y las secciones nuevas de `docs/FEATURES.md`.
- Modos vigentes: licencias en `backend/src/services/permissions/licenses.ts` (personal, personal_store, personal_services, store_services, sales, services, delivery, fashion). Un solo modo por cliente; combos solo de cosas relacionadas.
- Lista corta "qué hay nuevo" (3-8 líneas) y confirma en una frase qué actualizarás.

## 2. Actualizar (delegar: `coder` con plan claro; Haiku `explore` para leer >3 archivos)
- Landing `frontend/landing` (secciones de funciones, modos, FAQ, planes si los menciona) + SEO según `docs/SEO.md` (title/meta, JSON-LD, sitemap). Mantener la identidad actual; guía de calidad: skills impeccable/taste/Emil. Lenguaje de cliente, sin jerga técnica.
- Docs: `docs/FEATURES.md` y, si cambió estructura o reglas, `CLAUDE.md` (una línea por regla).
- Texto: el asistente es **Canix**, nunca Cania; dominio/infra `cania.app`.

## 3. Verificar
- `PATH="/c/Users/Asus/node20:$PATH"`; `npm run typecheck` y `npm run build`. Grep de enlaces rotos. Sin capturas salvo imprescindible.

## 4. Videos tutoriales (si los piden o hay función nueva)
- Invocar la skill `videos` (taller Remotion en el servidor, `/opt/videos`). Proyecto `canix`; solo recursos de Canix.
- Un tutorial corto por modo o función nueva: guion de 5-8 escenas, escena screen con capturas demo, ritmo pausado, mascota quieta, recuadros que señalan, voz con fal.ai (la de Fish no gusta). Renders con `nice -n 19 ionice -c3`, uno a la vez, revisando `uptime`.
- Nombrar `canix-<pieza>.mp4`. Aprobados: subir a Spaces (DigitalOcean) y borrar del servidor.
- Tutoriales base: cada modo (personal, tienda, agenda, empresa de domicilios), subir carta, domicilios y lotes, domiciliario por WhatsApp.

## 5. Cierre
- Resumen en 5 líneas: qué se actualizó, qué videos hay, qué falta. Además de esto, el usuario irá añadiendo qué más debe incluir esta skill: cuando lo pida, edita este archivo.
