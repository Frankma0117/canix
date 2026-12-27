/**
 * Last line of defense against the whole bot going down because of one stray error. On Node 20 an
 * unhandled promise rejection terminates the process by default - one forgotten .catch() anywhere
 * (a WhatsApp send, a web request, a scheduler tick) took the WhatsApp session, the scheduler and
 * the portal down together. These handlers log it loudly instead and keep serving.
 *
 * An uncaughtException is different: the process state may genuinely be corrupt, so after logging
 * it exits and lets the supervisor (systemd Restart=on-failure / pm2) start a clean one. A
 * single-instance lock release still runs via process.on('exit') (see shared/utils/single-instance.ts).
 */
export function installProcessGuards(): void {
  process.on('unhandledRejection', (reason) => {
    const err = reason instanceof Error ? reason : new Error(String(reason));
    console.error('[PROCESS] Unhandled promise rejection (the bot keeps running):', err.stack ?? err.message);
    void import('../../services/alerts/alert.service.js')
      .then((m) => m.notifyAdmin({ key: `unhandled:${err.message.slice(0, 80)}`, title: 'Error sin capturar (sigue funcionando)', detail: err.stack ?? err.message, severity: 'warning', source: 'process' }))
      .catch(() => {});
  });

  process.on('uncaughtException', (err) => {
    console.error('[PROCESS] Uncaught exception - clean restart:', err.stack ?? err.message);
    // Give the alert up to 5 s to leave before the clean restart.
    import('../../services/alerts/alert.service.js')
      .then((m) => m.waitAtMost(m.notifyAdmin({ key: 'crash:uncaught', title: 'Canix se cayó y se está reiniciando', detail: err.stack ?? err.message, severity: 'critical', source: 'process' }), 5000))
      .catch(() => {})
      .finally(() => process.exit(1));
  });

}
