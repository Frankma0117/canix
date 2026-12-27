import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { db } from './connection.js';
import { createCoreTables, createCoreIndexes } from './schema/core.schema.js';
import { upgradeCoreSchema } from './migrations/core-upgrades.js';
import { initAccessSchema } from './schema/access.schema.js';
import { initSchedulingSchema } from './schema/scheduling.schema.js';
import { initGrowthSchema } from './schema/growth.schema.js';
import { initPromoSchema } from './schema/promo.schema.js';
import { initVideoStudioSchema } from './schema/video-studio.schema.js';
import { initVideoTrendsSchema } from './schema/video-trends.schema.js';
import { initDemoWorldsSchema } from './schema/demo-worlds.schema.js';
import { initStoreSchema } from './schema/store.schema.js';
import { initStoreBookingSchema } from './schema/store-booking.schema.js';
import { initStoreDeliverySchema } from './schema/store-delivery.schema.js';
import { initStoreCourierSchema } from './schema/store-courier.schema.js';
import { initStorePartnersSchema } from './schema/store-partners.schema.js';
import { initStoreNotificationsSchema } from './schema/store-notifications.schema.js';
import { initPublisherSchema } from './schema/publisher.schema.js';
import { initAdminAlertsSchema } from './schema/admin-alerts.schema.js';
import { initNotifySchema } from './schema/notify.schema.js';
import { addPlanSchema } from './migrations/plan-upgrades.js';

/**
 * Creates every table that doesn't exist yet and upgrades older databases in place. Idempotent:
 * runs on every boot (see index.ts) and standalone with `npm run db:migrate`.
 *
 * Order matters: core tables -> upgrades of older core tables -> core indexes (some need upgraded
 * columns) -> the access-control, scheduling, growth, promo and store (order-taking assistant) modules, which reference `users`.
 */
export function initSchema(): void {
  createCoreTables(db);
  upgradeCoreSchema(db);
  createCoreIndexes(db);
  initAccessSchema(db);
  initSchedulingSchema(db);
  initGrowthSchema(db);
  initPromoSchema(db);
  initVideoStudioSchema(db);
  initVideoTrendsSchema(db);
  initStoreSchema(db);
  initStoreBookingSchema(db);
  initStoreDeliverySchema(db);
  initStoreCourierSchema(db);
  initStorePartnersSchema(db);
  initStoreNotificationsSchema(db);
  initPublisherSchema(db);
  initNotifySchema(db);
  initAdminAlertsSchema(db);
  addPlanSchema(db);
  initDemoWorldsSchema(db);
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  initSchema();
  console.log('[DB] Schema ready.');
}
