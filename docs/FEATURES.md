# Features

What each module does for the person using it. Example phrases are Spanish because that is how
people talk to Canix; everything works in free wording - the examples are not commands.

## Talking to Canix

- Text or **voice notes** (transcribed locally with Vosk; the answer comes back as a voice note).
- **Fixed commands** (answered without the model): `/menu`, `/menu <sección>`, `/ayuda`,
  `/reset` (clears the conversation), `/reset todo` (deletes all the person's data, asks to
  confirm), `/reset outfit`.
- **Closed questions** show 👍/👎 or numbered options under the message: reacting or answering with
  the number counts as the answer.
- **Sections** ("rutinas", "notas", "comidas"…) only show what can be done there - nothing is
  locked inside a section.
- The assistant never shows internal numbers; items are referred to by name.

## Reminders

- One-off and recurring: "recuérdame llamar al dentista mañana a las 10", "todos los lunes a las 8am".
- **Important dates** with advance notice: "el cumpleaños de mi mamá es el 12 de marzo, avísame 3 días antes".
- **Flexible windows** (a random time each day inside the window): "estirar entre 3 y 5pm".
- **Intervals**: "cada 20 minutos durante 2 horas, tomar agua".
- **Free slot**: "en algún momento revisar el carro" - scheduled in a free gap of the agenda.
- Sent to the person or to a saved contact; pause/resume one reminder or all notifications.
- Own reminders are confirmed with 👍 (done) / 👎 (not done) on the notice; answers are kept with
  their time ("marcado 2 h después del aviso").
- **Phone-call reminders and alarms** (paid extra, Twilio): "llámame mañana a las 6 para despertarme".

## Routines and habits

- Every routine has a time, a duration and a schedule: daily, certain weekdays, every N days/weeks,
  monthly on a day. "Crea una rutina de cardio lunes y jueves a las 6am, 40 minutos".
- One notice at its time, confirmed with a reaction; streak and weekly progress inside the notice.
- Exercises per routine (sets, reps, weight); moving today's occurrence; pause/resume.
- **Rewards and punishments** tied to a routine for the week, shown in the agenda and the weekly report.
- Daily **agenda** on request ("¿qué tengo hoy / mañana / el viernes?"), a good-night message after
  finishing the day's last item, and an automatic **weekly report**.

## To-dos and lists

- To-dos for today or for later, with categories and an optional link.
- **Lists** ticked off item by item (shopping, ideas…); "pásamela para copiar" gives plain text.

## Media library (movies, series, music, books, games, podcasts)

- "Guarda Interstellar en mis películas", "agrega esta canción de Bad Bunny a mi música para entrenar".
- Send a **link** and say what it is - "este link es una película sobre viajes en el tiempo": it is
  saved in the link library (category "Películas") **and** in the movies list, with its summary.
- "¿Qué película puedo ver?" - suggestions only from what is still unwatched, each with its
  summary, link and any note that mentions it. Also "series que ya vi", "mi música por género",
  "libros de García Márquez".
- Mark as seen/listened/read, rate 1-5, add notes, move between lists, delete.
- Portal: one table for the whole library, grouped by list, genre, author/artist, kind or status,
  with search, ratings and links.

## Notes

- "Anota que el aceite del carro es 5W-30 y se cambia cada 5.000 km" - saved as short key points.
- Search by text or category. Portal: table grouped by category or month.
- Notes that mention a library item show up next to it.

## Links and categories

- A link without a kind: Canix shows the existing categories, asks which one and a short description
  (it never invents categories). "Dame algo de ejercicio" picks one at random.
- Categories are shared by links, notes, reminders, to-dos and recipes.

## Meals and recipes

- Meal plan by day and slot (desayuno, onces, almuerzo, media tarde, cena).
- A meal with a time ("almuerzo a la 1pm", or "avísame" for the usual hour) sends "🍽️ Hora del
  almuerzo" at that time; with `prep_minutes` ("avísame 30 min antes para prepararlo") also
  "👩‍🍳 Toca preparar…". Editing or deleting the plan updates or removes its notices. Same from the
  portal (Comidas: click a meal to edit, "Avisarme a la hora").
- "Tengo pollo, papa y cebolla, ¿qué almuerzo?" - recipes from the ingredients, saved to the
  recipe book and optionally planned; saved recipes and food links are offered first.

## Medicamentos y belleza

- Its own module (permission `medications.manage`): medicines, vitamins, supplements, creams,
  skincare. Each has times (fixed, or "cada 8 horas desde las 6am"), optional weekdays, dose,
  instructions and a treatment length ("por 7 días" -> end date).
- At each time Canix sends "💊 Toca tomar *Vitamina D*" and the person answers 👍/👎 (or says "ya me
  la tomé"; or "Tomada hoy" in the portal). Answers feed a 7-day count shown on WhatsApp ("qué
  medicamentos tengo") and in the portal.
- **Tomar agua** (kind `water`): "recuérdame tomar agua cada 2 horas de 8am a 8pm" -> 💧 Agua with
  seven notice times = a goal of seven glasses. Each 👍 to the notice, "ya me tomé un vaso" or
  "+1 vaso" in the portal counts one; notices, the list, "Tu día" and the portal show "Vas 3 de 7".
  Old daily "tomar agua" reminders are merged into it once on boot.
- **Cuidado corporal** (kind `bodycare`): faja, medias de compresión, retenedor... named by the
  action so the notice reads "🩱 Toca ponerte la faja"; putting it on and taking it off are two
  items with their own times, "cada cierto tiempo" uses every_hours.
- Pause / resume ("pausa la crema"), change times or dose, delete. Doses appear in "Tu día", the
  model's agenda context and the portal calendar.
- Before this module they were plain reminders in the category "Medicamentos y belleza": on boot
  they are moved once into the module (same times, nothing sent twice), and whoever had
  `reminders.manage` gets `medications.manage`.

## Contacts and messages

- Save contacts (also from a shared WhatsApp contact card) and send messages on the person's behalf.
- Cold messages (to someone who never wrote to the bot) are capped and spaced.

## Fashion Mode (wardrobe and outfits)

- Add garments with a **photo** (or a **PDF** with many photos). A local CLIP model or a vision LLM
  classifies type, category, colors, pattern, material, fit, style, formality…; what it is unsure
  about becomes a question in the portal ("Por revisar"). Without vision, garments are classified
  by hand with numbered options.
- Browse: "mi armario", "armario camisas blancas", favorites; mark garments as worn this week (they
  step out of suggestions until Monday).
- **Outfits** in any wording: "outfit para una boda formal con blazer azul, sin corbata",
  "un outfit con polo azul" (built around that polo), "uno que no tenga camiseta blanca" (no white top).
- Each outfit arrives as **one photo per garment, then the summary**:

  | React on a garment photo | Effect |
  | --- | --- |
  | 👎 | change only that garment, the rest stays |
  | ❤️ | build another outfit around that garment (the other pieces change) |
  | 🗑️ | it's no longer in the wardrobe - asks 👍/👎, deletes it and replaces it in the outfit |
  | 👍 | keep it fixed for "otra opción" |

  | React on the summary | Effect |
  | --- | --- |
  | 👍 | save the outfit |
  | 👎 | another option |
  | 👕 | "me lo puse" (worn this week) |

  The same in words: "cambia la camiseta", "otros zapatos", "deja solo el pantalón", "arma otro con
  la chaqueta", "ya no tengo esos tenis", "sin chaqueta", "más formal". Numbers still work
  (1 save · 2 another option · 3 back · 4 worn). Reactions work on old outfit messages too.
- Saved outfits ("mis outfits") open with their photos and accept the same reactions.
- A styling profile (preferred/avoided colors and styles, size) shapes the suggestions.

## Scheduling (appointments)

- **Professional**: weekly availability, time off, slot length, buffer, notice, reminders, auto
  confirm; calendar by week/month; confirm/reject/cancel/complete; shares booking with clients by
  number (the bot writes to them).
- **Client**: sees only free slots of their professionals, requests (pending until confirmed),
  cancels; gets a neutral booking assistant instead of the owner's personal one.
- Reminders the morning of the appointment and optionally N hours before; unconfirmed requests
  expire. Admin groups give a combined calendar.

## Order-taking assistant (Pedidos)

A separate service on top of Canix: a business (restaurant, shop...) gets an assistant that takes
orders from its customers on **the business' own WhatsApp number** - not Canix's. Code in
`backend/src/services/store/`, routes in `api/routes/store.routes.ts`, schema in
`database/schema/store.schema.ts`, portal pages in `frontend/src/pages/store/`.

- **Multi-session**: every business links its number with a QR from the portal; each one is its own
  Baileys session (`auth_info/store-<id>`) in the same process, next to Canix's. Only numbers
  already linked reconnect at boot. Customers are not Canix users: nothing from that traffic touches
  `users`/`contacts`.
- **Two administrators**: the administrator (developer) sees every business in *Administración ->
  Negocios*, creates them (or the demo), switches them off, deletes them and adds the business
  administrators. A business administrator is a portal account with only `store.manage` +
  `portal.access`: their menu is Pedidos, Conversaciones, Catálogo, Asistente and Mi cuenta, only
  for their own businesses, and nothing of the personal assistant (no weekly report either).
- **Catalog**: categories, products (price, photo, description, details for the assistant,
  available/sold out, featured) and **promotions of the day** (special price for a product on given
  weekdays and/or dates, or a plain announcement). Prices always come from here - the model can't
  set one - and an order line keeps the price it had when ordered.
- **The assistant** (`store-agent.ts`, tool-calling over the same LLM) follows the owner's own
  specification of how to attend (*Asistente -> Cómo atiende*), understands natural language
  ("me regalas dos de las dobles, una sin pepinillos, y una coca"), sends the menu and product
  photos, builds the cart, collects delivery (address, who receives, phone; or pickup) and payment
  (transfer with the business' account data, or cash), shows the summary and places the order only
  after the customer says yes. It never confirms an order or a payment itself; a claim of a cart
  change with no tool call is caught and retried.
- **Payment receipts**: a photo the customer sends is read by the vision model (fal.ai, same key as
  the wardrobe): amount, bank, reference, date, and whether it matches the total. It is attached to
  the order as "comprobante por revisar"; a person verifies it. Without FAL_KEY the image is still
  attached, just not read.
- **Order flow**: carrito -> *por confirmar* (the customer confirmed) -> *confirmado* -> *enviado* /
  listo para recoger -> *entregado* (or rechazado / cancelado). Confirm and ship from the portal or
  by reacting 👍 (👎 rejects) to the WhatsApp notice the business' people receive; each step tells
  the customer "tu pedido ha sido confirmado" / "ha sido enviado".
- **Hand-off to a person**: when the customer asks for one, complains, or the assistant can't solve
  it, the chat is flagged in Conversaciones and the people are notified. A person answers from the
  portal or from the business' phone (detected automatically); the assistant stays silent in that
  chat until it is given back, or after 12 hours without a person writing.
- **Test chat** (*Asistente -> Probar*): the signed-in person plays the customer against the real
  assistant, receipts included; the orders appear in Pedidos marked as tests and nothing goes to
  WhatsApp.
- **Demo**: *Negocios -> Crear negocio demo* creates "Brasa Burger (demo)" with 14 products with
  real photos (`backend/assets/store-demo`, credits in its CREDITS.md), 5 categories, a promotion for
  every day of the week and an attention specification to start from.

## Portal

Sign in with the WhatsApp number and a password (sent by WhatsApp, never through the model). Each
person sees only their data and enabled modules. Sections: Inicio, **Calendario** (the whole agenda
hour by hour - routines with what was done, reminders, to-dos with dates, meals, medication doses,
calls, appointments - by week or day), Hoy, Para después, Listas, Recordatorios, Llamadas, Rutinas, Premios,
Comidas, **Medicamentos y belleza**, Recetas, Notas, **Biblioteca**, Links, Categorías, Contactos, Mi armario, agenda, cuenta.

The administrator also has: people and access (packages + allow/deny), access matrix, packages,
audit trail, usage and costs, web analytics, test mode (try WhatsApp with a reduced permission
set), scheduling groups, and the WhatsApp connection (QR, reconnect, switch number).

### Videos y publicidad (administrator only)

Advertising material for social media, made from the portal and reviewed before use
(`services/promo/`, table `promo_items`):

- **Videos** (vertical and horizontal): an ad, how Canix works, or one feature. The text model writes
  the script following `promo-copy.ts` (only the real facts of `promo-catalog.ts`; a fixed template
  without AI), Fish Audio narrates every scene with ONE voice chosen for all the videos, with
  subtitles, soft "sent/received" sounds on the chats and optional background music generated once
  with fal.ai. Typical length 25-55 s.
- **Images** (square, story, horizontal) in three designs: with a chat, with three benefits, with
  the mascot; 1-3 per request with different headlines. The texts can be corrected and the image is
  drawn again without AI.
- What is drawn: WhatsApp chats (typing dots, voice notes, blue ticks), the mascot's stickers, the
  feature cards and the brand gradient - `frontend/public/promo/stage.*`, opened from disk.
- Recording runs ONE at a time in a child process with low CPU priority (`promo-worker.ts`), so the
  bot never slows down; a restart resumes what was half-made. Files go to Spaces under
  `canix-promo/<id>/` (public-read) or `data/promo/` when Spaces isn't set.
- Costs land in "Uso y costos" (`voice.fish.promo`, `promo.text`).

## Multi-user and permissions

- The first sender is the administrator. Access is granted by the admin ("dale acceso a
  573001234567 como Juan") or from the portal; revoking deletes that person's data.
- Every feature is a permission; permissions are grouped in packages; per-person allow/deny
  overrides win (deny over allow). **Paid extras** (calls, natural voice) are granted one person at
  a time, never through packages, and their usage is logged per person.
- Free **accounts** from the public site: the visitor sends a code (DEMO-XXXXX) by WhatsApp and gets a permanent
  plan Free account (no expiry; `demo_expires_at`/`demo_status` NULL). No 24 h trial any more; `DEMO_HOURS` is deprecated.
  Only legacy trials that already have `demo_expires_at` still expire (`expireDemos`). Test: `backend/scripts/free-account-test.ts`.

## Voice

- Voice replies with Piper (local, male/female) or, for the paid permission, a natural voice from
  Fish Audio chosen among several.

## Publisher (social media)
Schedules and publishes videos and images to the project's own networks with per-network SEO. Admin only (Administración → Publicador). Details, phases and how to copy it to another project: see `docs/PUBLISHER.md`.

## Two kinds of business: sales and services (services absorbed the old "estylia" project)
A business (store, with its own WhatsApp number) is of ONE of two kinds, chosen by the administrator when creating it (`stores.kind`): **sales** (`sales`: catalog, promotions, cart, delivery, payment, orders) or **services** (`services`: appointments). They are different businesses: each has its own assistant prompt and tools (`store-agent.ts` vs `servicesPrompt` in `store-booking-tools.ts`; a services assistant never has the cart tools), its own menu (`kinds` in `frontend/src/config/sections.tsx`) and its own home. Booking endpoints answer an error for sales businesses. Stores that already had bookable services became `services` in the migration.

Services business: A product with `duration_min`
is a service; people (`store_staff`) have weekly hours and the services they do (none = all); the assistant
checks free slots, books, reschedules and cancels, answers from the business' knowledge base (`store_knowledge`)
and reminds the customer 3 hours before. The business' people get a WhatsApp notice for every new or cancelled
appointment. Code: `backend/src/services/store/store-booking*.ts`, schema `database/schema/store-booking.schema.ts`,
API `/api/stores/:storeId/booking/*` (services, staff, appointments, knowledge). Panel section "Citas" (agenda, equipo con horarios,
servicios y conocimiento) is in `frontend/src/pages/store/StoreBookingPage.tsx`.

## Video studio (admin > Videos y publicidad > Taller)
- Remotion videos with message callouts (numbered boxes over the screenshots) and the full-body mascot, driven by a JSON `VideoSpec` (`backend/src/services/video-studio/spec.ts`, same contract as `taller/src/lib/spec.ts` on the server).
- The admin edits scenes, callouts (click the preview to place them), mascot pose/side and formats (9:16, 16:9, 1:1); "Generar" renders in `/opt/videos/taller` (one at a time, nice/ionice, 1 thread); "Aprobar" uploads the mp4 to Spaces and deletes it from the server.
- API (admin): `/api/admin/video-studio` GET/POST, PUT/DELETE `/:id`, POST `/:id/render`, POST `/:id/review {approve}`, GET `/:id/file`, GET `/asset/*`.
- Trend videos (tab "Tendencias"): trends loaded by hand (`video_trends`), vertical 9:16 only, 8-20 s, `trendTemplate()`; songs carry no audio (add it in TikTok/Instagram); approved video can go to a Publicador draft, never auto-published. See skill `video-novedades`.
- Server setup: run once `sudo deploy/ubuntu-11-setup-video-studio.sh` (ACL for user `canix` on `/opt/videos` + `VIDEO_TALLER_DIR` in `.env`).
- Other projects (Brindix, cania-web, maniksero-web, aula-interactiva): copy `spec.ts`, the service, routes, schema and `VideoStudio.tsx`, and point `VIDEO_TALLER_DIR` to the same taller; each project uses its own `brand` and `public/proyectos/<project>/` assets.

## Licencias de modo
- Cada persona (el administrador incluido) tiene UNA licencia en `users.license`; define qué permisos y qué tipos de negocio puede tener. Catálogo en `backend/src/services/permissions/licenses.ts`: `personal`, `personal_store`, `personal_services`, `store_services`, `sales`, `services`, `delivery`, `fashion`. Otras combinaciones no existen (p. ej. personal + Fashion).
- Los permisos efectivos son la intersección entre lo asignado (paquetes y permisos sueltos) y la licencia. El administrador ya no recibe "todo": recibe su licencia más el panel de administración (por rol). `scheduling.client` es compartido y entra en todas las licencias (los profesionales lo comparten con sus clientes).
- Rechazan con error claro lo que no cabe: `setUserAccess`, `addPackageToUser`, `setOverride`, `addStoreMember`, crear negocio con dueño y cambiar el tipo de un negocio (`ventas`/`servicios`/`domicilios`). Un paquete solo se rechaza si nada de él cabe; lo que no cabe simplemente no se aplica.
- Migración de arranque (`migrateUserLicenses`): deduce la licencia de lo que cada cliente ya tiene (paquetes, permisos y negocios); si mezcla modos no permitidos, elige la que cubre más, avisa en consola (`[LICENSE]`) y no borra datos. El administrador parte en `personal`.
- API admin: `GET /api/admin/licenses`; `PATCH /api/admin/users/:id/license {license}` quita lo incompatible (permisos sueltos, paquetes, negocios) y devuelve `removed`. `POST /api/admin/users` acepta `license`. Herramientas del agente `grant_access` y `set_user_permissions` aceptan `license`.
- Panel: tarjeta "Licencia" en la ficha de cada persona y selector al crear acceso.

## Planes (Free / Basic / Premium)
- Capa encima de la licencia: cada persona (el administrador incluido) tiene UN plan en `users.plan`. Cubre cinco familias (`personal`, `sales`, `services`, `delivery`, `fashion`); las licencias combinadas (personal_store, personal_services) heredan de su familia y `store_services` se rige por el `kind` de cada negocio. NULL = sin restricción.
- Datos puros en `backend/src/services/permissions/plans.ts`; el administrador puede sobrescribir topes y precio en `plan_settings` (precio NULL = "a cotizar", no hay precios fijos). Lógica en `plan.service.ts`; migración idempotente en `database/migrations/plan-upgrades.ts` (usuarios existentes y administrador: premium; nuevos: free salvo que el administrador elija otro).
- Permisos efectivos = asignado ∩ licencia ∩ plan. Los extras facturables (`reminders.calls`, `voice.premium`, `store.image_ai`) nunca vienen de un plan.
- Los topes se aplican solo al crear (herramientas del agente y rutas del portal); editar y borrar nunca se bloquea. El agente avisa del plan y, al toparse con un límite, ofrece subir de plan.

| | Free | Basic | Premium |
|---|---|---|---|
| Módulos | recordatorios, tareas, notas, enlaces, portal | Free + rutinas, medicamentos, ejercicios, biblioteca, comidas y recetas, resúmenes, contactos y envío de mensajes | todo el asistente personal, con recompensas |
| Recordatorios activos | 10 | 50 | sin tope |
| Tareas abiertas | 5 | 30 | sin tope |
| Notas / enlaces | 30 / 30 | 200 / 200 | sin tope |
| Rutinas / medicamentos | no incluido | 10 / 10 | sin tope |
| Contactos | no incluido | 20 | sin tope |
| Mensajes enviados al mes | no incluido | 50 | sin tope |

- API admin: `GET /api/admin/plans`, `PATCH /api/admin/plans/:plan {family?, limits?, price_cop?}`, `PATCH /api/admin/users/:id/plan {plan}`; `POST /api/admin/users` acepta `plan`. Portal: `GET /api/me/plan` (plan, topes, uso, enlace de WhatsApp para mejorar).
- Panel: sección "Planes" (editar topes y precio), tarjeta "Plan" en la ficha y selector al crear acceso; tarjeta "Mi plan" con barras de uso en "Mi cuenta".
- Prueba: `DB_PATH=<temp>/test-plans.db npx tsx scripts/plans-test.ts` (BD temporal).

### Planes por modo de negocio
- Quien tiene el plan de un negocio es su primer miembro (`store_members` más antiguo); la familia sale de `stores.kind`. Lógica en `permissions/store-plan.service.ts`; los contadores mensuales extra viven en `store_plan_usage`. Quedan exentos: negocios demo (`is_demo=1`), dueños de un mundo demo y negocios cuyo dueño no tiene plan (NULL).
- Topes (Free / Basic / Premium sin tope). Ventas: productos 30/200, pedidos al mes 30/300, clientes 50/500, miembros 1/3, comprobantes leídos con IA al mes 0/100, avisos personalizados 0/6, importaciones de catálogo al mes 0/5. Servicios: profesionales 1/5, servicios 5/30, citas al mes 30/300, clientes 50/500, miembros 1/3. Domicilios: aliados 3/15, repartidores 2/10, recogidas al mes 50/500, miembros 1/3. Moda: prendas 30/150, outfits al mes 10/60. Personal (añadido): listas 3/20, biblioteca 0/100, recetas 0/50, ejercicios Basic 150, comidas Basic 60. El administrador los edita en "Planes" (selector de familia).
- Al crear (rutas del portal y herramientas del agente) el aviso en español sugiere el plan siguiente e incluye `https://wa.me/CONTACT_WHATSAPP`. Clientes nuevos por encima del tope reciben una respuesta cortés y no se registran; pedidos y citas por encima del tope fallan con aviso a una persona; la importación de catálogo es todo o nada.
- Portal: `GET /api/stores/:id/plan` (uso y tope) alimenta la tarjeta "Plan del negocio" en Resumen; "Mi plan" lista además los negocios de la persona. Las herramientas `grant_access` y `set_user_permissions` aceptan `plan`.
- Prueba: `DB_PATH=<temp>/test-plans-modes.db npx tsx scripts/plans-modes-test.ts`.

## Empresas de domicilios (`stores.kind = 'delivery'`)
Una empresa sube la carta de uno o varios negocios aliados y opera todo el reparto con sus repartidores. Reutiliza pedidos, lotes y repartidores de ventas; no mezcla citas.
- **Aliados** (`delivery_partners`): nombre, WhatsApp, dirección, ubicación, minutos de preparación, comisión. Productos y categorías llevan `partner_id` (el del producto manda sobre el de la categoría). La carta de cada aliado se sube desde "Aliados" (`catalog/import/confirm` con `partner_id`).
- **Recogidas** (`store_order_pickups`): al confirmar un pedido se crea una por aliado y se le avisa por WhatsApp. El aliado confirma con 👍 al aviso o escribiendo "listo" (o "listo #n" si tiene varias); el panel tiene "Marcar listo". Un pedido no sale mientras falte un aliado.
- **Lotes y repartidor**: paradas = entregas + aliados distintos; la ruta muestra "Recoger en X" antes de "Entregar a Y". La vida útil de lo perecedero cuenta desde el `ready_at` de la recogida. Con un solo aliado o ninguno se comporta como ventas. El pedido pasa a "enviado" cuando se recogieron todas sus recogidas.
- **Costo**: `delivery_fee` base + `delivery_per_km` × km (haversine, del aliado más lejano al pin del cliente), redondeado a 100. Sin pin o sin coordenadas de aliados se usa la zona / tarifa fija. Se muestra un tiempo estimado.
- **Asistente propio**: `delivery-agent-prompt.ts` (carta agrupada por aliado, sin herramientas de citas).
- **Licencia** `delivery`: solo ve su modo (Aliados, Pedidos, Domicilios, Catálogo, Clientes, Promociones, Ajustes). El administrador cambia el tipo de un negocio desde Admin > Negocios.

## Avisos al cliente (ventas y domicilios)
- Tabla `store_notification_templates` (por negocio y evento) y bitácora `store_notification_log` para no repetir avisos. Eventos: pedido recibido, pago recibido, pago aprobado, pago rechazado, preparando, listo, repartidor asignado, en camino, entregado, agradecimiento (X min después de entregar, `delay_min`, por defecto 30) y cancelado.
- Variables: `{cliente} {pedido} {total} {negocio} {tiempo} {repartidor} {enlace_carta} {motivo}`. Texto vacío = el predeterminado (`store-notifications-defaults.ts`).
- `notifyCustomer(storeId, orderId, event)` (`store-notifications.service.ts`): idempotente, nunca lanza, envía con `sendToCustomer`. Donde ya existía un mensaje fijo se usa `notifyOrLegacy`: si el aviso está activo manda la plantilla; si está apagado se conserva el mensaje anterior.
- Negocios nuevos: todo activo. Negocios existentes: todo apagado (migración única, marca en `store_notification_init`).
- Panel: Asistente > "Mensajes al cliente" (interruptor por evento, variables que se insertan con un toque, "Restaurar texto" y vista previa). API: `GET/PUT /api/stores/:id/notifications`, `POST .../notifications/preview`.

## Comprobantes de pago (ventas y domicilios)
- El cliente envía la foto: `receipt-reader.ts` la lee con visión (JSON estricto, montos en formato colombiano) y `receipt-checks.ts` calcula banderas y un veredicto (ok / revisar / sospechoso). La IA nunca aprueba un pago: decide una persona.
- Se guarda en `store_receipts` (solo la pista de cuenta: últimos 4 dígitos). El cliente recibe el aviso "pago recibido"; quienes validan (`store_receipt_validators`; vacío = miembros con avisos) reciben la imagen y un resumen por WhatsApp.
- Se decide reaccionando al resumen o desde el panel; las decisiones son idempotentes y pasan por `reviewPayment`. Solo los validadores deciden por reacción.
- Reacciones configurables por negocio: `approve_emoji` / `reject_emoji` (por defecto 👍/👎) y, en domicilios, `courier_accept_emoji` / `courier_reject_emoji`. Un solo emoji válido cada uno, distintos entre sí (variantes de tono y FE0F cuentan como el mismo).
- Cuentas del negocio: `payment_info` y `payment_accounts` (banco, titular, número) para comprobar quién recibió el pago.
- Tope mensual de lecturas: `STORE_RECEIPT_AI_MONTHLY_CAP` (300), contado en `store_ai_usage` con `kind = 'receipt'`. Pasado el tope o sin visión, el comprobante queda con la bandera "sin lectura" para revisión manual.
- Panel: tarjeta del comprobante en el pedido y lista "Comprobantes" con contador de pendientes. API: `GET /api/stores/:id/receipts?status=`, `GET .../receipts/:rid`, `POST .../receipts/:rid/decide {approve}`, `GET/PUT .../receipt-validators`. La imagen se sirve autenticada.

## Datos de ejemplo (demo)
- "Mundos demo": datos inventados y personalizables para videos, capturas, la landing y pruebas. Tablas `demo_worlds` (tipo personal|sales|services|delivery|fashion, marca, parametros, semilla), `demo_world_items` (filas ligadas) y `demo_outbox` (cola simulada). Codigo en `backend/src/services/demo-worlds/`.
- Aislados: el dueño demo (`demo-<id>-owner@simulator`, `users.demo_world_id`) no cuenta en uso/facturacion ni en limites de plan; los negocios demo (`stores.is_demo=1`, ligados por `demo_worlds.store_id`) ignoran topes de plan y respetan la licencia de su tipo. Nunca se envia WhatsApp real: `wa-manager` y los avisos a miembros/repartidores/validadores registran en `demo_outbox`.
- Personalizacion: nombre, ciudad, colores/logo, multiplicador de precios, cantidades (topes 60 productos, 200 clientes, 500 pedidos) y semilla (misma semilla = mismos datos). Las fotos son las del repo y comprobantes/insignias "EJEMPLO" generados localmente; no se usa fal.ai.
- `generateWorld`, `regenerateWorld(id)` (conserva el id, sin duplicar) y `deleteWorld(id)` (borra solo lo demo, nunca datos reales).
- API admin `/api/admin/demo-worlds`: GET lista, GET `/templates`, POST `{kind, overrides, seed}`, PUT `/:id`, POST `/:id/regenerate`, DELETE `/:id`, GET `/:id/outbox`, POST `/:id/access` (clave temporal para mundos personal/fashion), GET `/:id/screens`.
- `/:id/screens` devuelve `{world, kind, storeId, scenes:[{scene, route, data}]}`: la ruta (id de seccion del portal) y los datos clave de cada escena para que una automatizacion de capturas las recorra (no hay automatizacion incluida).
- Panel: Administracion > Datos de ejemplo (crear, regenerar, eliminar, abrir en el portal, usar en un video). En Videos y publicidad, el selector "Fuente de capturas" elige el mundo.
- Prueba: `DB_PATH=data/test-demo.db npx tsx scripts/demo-worlds-test.ts` (BD temporal).
