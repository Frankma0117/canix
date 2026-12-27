import { wardrobeUpkeep } from './services/fashion/upkeep.js';
import { startPublisherJob } from './services/publisher/publisher-job.js';
import { startStoreBookingJob } from './services/store/store-booking-job.js';
import { setPublisherHost } from './services/publisher/automation/automation.host.js';
import { NotifyHttpError, setNotifySender, startNotifyJob } from './services/notify/notify.service.js';
import { checkBudget, recordSend } from './channels/whatsapp/send-guard.js';
import { phoneToJid } from './shared/utils/jid.js';
import { setWardrobeNotifier } from './services/fashion/review.js';
import { repairRoutines } from './services/routines/routine-repairs.service.js';
import { quietLibsignalLogs } from './shared/utils/quiet-libsignal.js';
import { acquireSingleInstanceLock } from './shared/utils/single-instance.js';
import { env } from './config/env.js';
import { notifyAdmin, setAlertWhatsAppSender, startAlertJobs, waitAtMost } from './services/alerts/alert.service.js';
import { assertDbConnection } from './database/connection.js';
import { initSchema } from './database/migrate.js';
import { registerTools } from './agent/tools/index.js';
import { BotManager } from './channels/whatsapp/bot-manager.js';
import { TaskScheduler, reconcileMissedReminders } from './jobs/task-scheduler.js';
import { createServer } from './api/server.js';
import { legacyAdminToken } from './api/middleware/auth.middleware.js';
import { usersModel } from './models/users.model.js';
import { ensureWeeklyReportReminder } from './services/agenda/weekly-report.service.js';
import { ensureDailyResetReminder } from './services/conversation/daily-reset.service.js';
import { ensureDailyDedupReminder, dedupeAllUsers } from './services/maintenance/dedup.service.js';
import { permissionsModel } from './models/permissions.model.js';
import { migrateUserLicenses } from './services/permissions/license.service.js';
import { isStoreManagerOnly, migrateLegacyAccess, grantLibraryToListUsers, grantMedicationsToReminderUsers, grantWorkoutsToRoutineUsers } from './services/permissions/permissions.service.js';
import { migrateExerciseRoutinesToWorkouts } from './services/workouts/workouts-migration.service.js';
import { migrateCategoryRemindersToMedications, migrateWaterReminders } from './services/medications/medications-migration.service.js';
import { installProcessGuards } from './shared/utils/process-guards.js';
import { setSchedulingNotifier } from './services/scheduling/scheduling.service.js';
import { expireDemos } from './services/growth/demo.service.js';
import { initStoreEngine } from './services/store/store-engine.js';
import { startStoreSessions } from './services/store/store-sessions.js';

quietLibsignalLogs();
installProcessGuards();

async function main() {
  console.log('=== Canix · personal assistant on WhatsApp ===');

  // 0) Refuse to run twice against the same DB/session (see shared/utils/single-instance.ts) - a real
  // cause of duplicate reminder sends is two processes each running their own scheduler.
  acquireSingleInstanceLock();

  // 1) Database (SQLite: file + schema created on demand, no server needed)
  initSchema();
  assertDbConnection();
  console.log('[DB] Ready (%s).', env.db.path);

  // 1b) Access control: mirror the permissions catalog into the DB (FK target), seed the default
  // packages, and move anyone still on the old per-tool system onto packages - once, losslessly.
  permissionsModel.syncCatalog();
  migrateLegacyAccess();
  grantLibraryToListUsers();
  grantMedicationsToReminderUsers();
  migrateCategoryRemindersToMedications();
  migrateWaterReminders();
  grantWorkoutsToRoutineUsers();
  migrateExerciseRoutinesToWorkouts();
  const movedBillable = permissionsModel.moveBillableOutOfPackages();
  if (movedBillable) console.log('[ACCESS] Moved %d paid permission(s) from packages to direct grants (review them under Users).', movedBillable);
  migrateUserLicenses();

  // 2) Agent tools
  registerTools();

  // Backfill: users bootstrapped before these features existed never got their recurring reminder
  // created (that only happens at bootstrap/grant_access time) - this makes every upgrade pick it
  // up too. No-op for users that already have one. The daily agenda auto-push used to be backfilled
  // here too; it's been removed (proactive messaging is now limited to notifications the user
  // actually scheduled themselves - see the boot migration in database/migrate.ts).
  for (const user of usersModel.listAll()) {
    // A business administrator of the order assistant is not a user of the personal assistant.
    if (isStoreManagerOnly(user)) continue;
    ensureWeeklyReportReminder(user.id, user.jid);
    ensureDailyResetReminder(user.id, user.jid);
    ensureDailyDedupReminder(user.id, user.jid);
  }

  // Clean up duplicates for EVERY user on every boot (not just whenever each person's own daily
  // 4am timer happens to fire) - so a deploy/restart always leaves everyone's data clean right
  // away, per the user's own "limpia toda la data cada que actualizo en todos los clientes" ask.
  // Runs before the WhatsApp session connects below, so nothing new can come in and create a fresh
  // duplicate mid-sweep.
  await dedupeAllUsers();

  // Anything left 'pending' with run_at already in the past at this exact instant was due at some
  // point while the process wasn't running (crash/deploy/manual restart) - reconcile it silently
  // (recurring ones fast-forwarded to their next real occurrence, one-offs marked 'missed') instead
  // of letting the first tick below dump the whole backlog the moment WhatsApp reconnects. See
  // reconcileMissedReminders()'s own comment in jobs/task-scheduler.ts. If the admin wants to
  // actually tell everyone the bot's back, that's their call to make (send_message/announce_update),
  // never automatic.
  reconcileMissedReminders();

  // Backfill: every user needs their own panel_token now that the web panel is per-client instead
  // of admin-only (see api/middleware/auth.middleware.ts). The admin's is seeded from the old single shared
  // file/env-based token so an existing bookmarked panel login keeps working after this upgrade;
  // everyone else gets a fresh random one. No-op for anyone who already has a token.
  for (const user of usersModel.listAll()) {
    if (user.panel_token) continue;
    if (user.role === 'admin') usersModel.setPanelToken(user.id, legacyAdminToken());
    else usersModel.ensurePanelToken(user.id);
  }

  // 3) WhatsApp: single dedicated session
  const bot = new BotManager();
  // Appointment notifications (web portal actions included) go out through this same session.
  setSchedulingNotifier(bot.session);
  // Alerts for the administrator go out through this session (they fall back to e-mail / a call when it is down).
  setAlertWhatsAppSender(async (text) => {
    const admin = usersModel.getAdmin();
    if (!admin) throw new Error('No hay administrador.');
    if (!bot.session.isConnected()) throw new Error('WhatsApp desconectado.');
    await bot.session.sendText(admin.jid, text);
  });
  await bot.start();
  startAlertJobs();

  // 3b) Order-taking assistant: each business has its OWN WhatsApp number, a session next to
  // Canix's (see services/store/store-sessions.ts). Only numbers already linked reconnect here.
  initStoreEngine(bot.session);
  await startStoreSessions();

  // Routines left without notices get them back before the scheduler looks (see routine-repairs.service.ts).
  repairRoutines();

  // 4) Reminder scheduler
  const scheduler = new TaskScheduler(bot.session);
  scheduler.start();

  // Free demos from the landing page end on their own (see services/growth/demo.service.ts).
  const demoTimer = setInterval(() => {
    expireDemos(bot.session).catch((err) => console.error('[DEMO] Error expiring demos:', (err as Error).message));
  }, 5 * 60_000);
  demoTimer.unref();

  // Content publisher: sends the scheduled posts when their time comes (services/publisher/).
  // The automation tells the administrator by WhatsApp when something needs their OK or went out.
  setPublisherHost({
    adminId: () => usersModel.getAdmin()?.id ?? null,
    // Returns the message id so a 👍 / 👎 reaction to it can be recognized (see BotManager.handleReaction).
    notify: async (text, opts) => {
      const admin = usersModel.getAdmin();
      if (!admin) return null;
      if (opts?.image) return bot.session.sendImageBuffer(admin.jid, opts.image, text);
      return bot.session.sendTextWithId(admin.jid, text);
    },
  });
  startPublisherJob();

  // Notifier API: the administrator's other projects send messages / ask approvals through this WhatsApp session.
  setNotifySender({
    send: async (text, imageUrl) => {
      const admin = usersModel.getAdmin();
      if (!admin) throw new Error('No hay administrador.');
      return imageUrl ? bot.session.sendImage(admin.jid, imageUrl, text) : bot.session.sendTextWithId(admin.jid, text);
    },
    // A project's own recipient («to»): someone who never wrote to this number is a 'cold' send (anti-ban guard).
    sendTo: async (digits, text) => {
      const jid = phoneToJid(digits);
      const cold = !usersModel.getByJidOrLid(jid);
      if (cold) {
        const budget = checkBudget('cold', env.wa.session);
        if (!budget.ok) throw new NotifyHttpError(`${budget.reason} Intenta de nuevo más tarde.`, 429);
      }
      const waId = await bot.session.sendTextWithId(jid, text);
      if (cold) recordSend('cold', jid);
      return waId;
    },
  });
  startNotifyJob();
  startStoreBookingJob();

  // Wardrobe upkeep (see services/fashion/upkeep.ts): colors read from the photos, exact duplicates removed -
  // a small batch now and every 20 minutes, in the background.
  setWardrobeNotifier(async (userId, text) => {
    const owner = usersModel.getById(userId);
    if (owner) await bot.session.sendText(owner.jid, text);
  });
  void wardrobeUpkeep();
  setInterval(() => void wardrobeUpkeep(), 20 * 60_000).unref();

  // 5) HTTP server + admin panel (each client logs in with their own token - see api/middleware/auth.middleware.ts)
  const app = createServer(bot);
  app.listen(env.port, () => {
    console.log('[API] Portal at http://localhost:%d', env.port);
    // Until the admin sets a portal password, the old admin token is the way in (see api/middleware/auth.middleware.ts).
    const admin = usersModel.getAdmin();
    if (admin && !admin.password_hash && admin.panel_token) {
      console.log('[AUTH] The administrator has no portal password yet. Sign in with this token: %s', admin.panel_token);
    }
  });
}

main().catch(async (err) => {
  console.error('Startup failed:', err);
  await waitAtMost(
    notifyAdmin({ key: 'crash:startup', title: 'Canix no pudo iniciar', detail: (err as Error)?.stack ?? String(err), severity: 'critical', source: 'startup' }),
    5000,
  );
  process.exit(1);
});
