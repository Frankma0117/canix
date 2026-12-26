---
name: video-novedades
description: Genera un video corto de una función nueva de Canix directamente desde el panel (taller de video del admin), con capturas demo, recuadros que señalan y la mascota. Úsala cuando pidan "video de la nueva función", "video de novedades" o un reel de una función.
---

Responder en español, breve. No son tutoriales largos: una pieza de 15-30 s por función.

1. **Qué función:** leer la sección nueva de `docs/FEATURES.md` / `git log` y elegir UNA función con mensaje claro (un beneficio, una frase).
2. **Guion** de 3-5 escenas: gancho (problema) → pantalla → resultado → llamada a la acción. Texto visible en español, frases cortas.
3. **Desde la página:** usar el Taller de video del admin (Administración → Videos y publicidad → Taller): crear el `VideoSpec` por API `/api/admin/video-studio` (POST), con formatos 9:16 y 1:1, capturas demo reales del portal y recuadros numerados sobre la captura. Contrato en `backend/src/services/video-studio/spec.ts`.
4. **Estilo:** mascota quieta, recuadros que señalan, ritmo pausado; voz con fal.ai (no Fish); diseño según impeccable + Emil.
5. **Render:** "Generar" en el taller (un render a la vez, `nice`/`ionice`, 1 hilo); revisar un `still` antes del render completo.
6. **Aprobar:** solo con el visto bueno del usuario; "Aprobar" sube el mp4 a Spaces y lo borra del servidor. Después, ofrecer programarlo en el Publicador para Instagram/TikTok.
7. Para videos de tendencia (canciones/virales) usar la pestaña Tendencias del taller, no esta skill (ver sección siguiente).

## Videos de tendencia (TikTok / Instagram Reels)
- Pestaña **Tendencias** del taller (Administración → Videos y publicidad → Taller). El admin carga a mano las tendencias (canción, meme, tema, reto; plataforma, gancho, notas); no hay fuente automática. API: `/api/admin/video-studio/trends` (CRUD) y `/trends/:id/video` (crea el borrador).
- Reglas: solo vertical 9:16, 8-20 s, gancho en 1.5 s, 3-5 escenas rápidas de 2.5 s, mascota quieta (`idle`), recuadros que señalan, cierre «Escríbele a Canix por WhatsApp». Validado en `assertTrendSpec` al crear y al editar. Plantilla: `trendTemplate(trend, feature?)` en `spec.ts`.
- Canción: nunca audio con derechos. El video queda sin audio (`--muted` también en el render final, `kind = trend-song`) y el panel avisa: añade la canción directamente en TikTok/Instagram al publicar.
- Mismo flujo: versión previa → aprobar (manual) → Spaces. «Enviar a borrador del Publicador» solo crea el borrador (`/:id/draft`); la plataforma y la programación se eligen en el Publicador; nunca se publica solo.
- Prueba: `cd backend && npx tsx scripts/video-trends-test.ts` (BD temporal).
