import { join } from 'node:path';
import { whatsappClient, initializeWhatsAppClient, startWhatsAppClient, stopWhatsAppClient } from './whatsapp/client.js';
import { handleIncomingMessage } from './whatsapp/messageHandler.js';
import { startDailyReportScheduler, stopDailyReportScheduler } from './services/dailyReportScheduler.js';
import { startMonthlyReportScheduler, stopMonthlyReportScheduler } from './services/monthlyReportScheduler.js';
import { startDailyTipsScheduler, stopDailyTipsScheduler } from './services/dailyTipsScheduler.js';
import { startGroupNewsScheduler, stopGroupNewsScheduler } from './services/groupNewsService.js';
import { startPurchaseSuggestionScheduler, stopPurchaseSuggestionScheduler } from './services/purchaseSuggestionService.js';
import { warmUpNotificationTargets } from './services/notificationService.js';
import env from './config/env.js';
import { CONTROL_UPDATE_PENDING_FILE, PROJECT_ROOT } from './config/appPaths.js';
import { disconnectPrisma } from './database/prisma.js';
import { installStructuredLogging } from './services/logger.js';
import { runStartupChecks } from './services/startupService.js';
import { acquireDatabaseMaintenanceLock, exists } from './database/maintenanceLock.js';
import { resolveSqliteDatabasePath } from './database/databasePath.js';
import { startHealthMonitor, stopHealthMonitor } from './services/healthService.js';
import { startPairingBridge } from './control/pairingBridge.js';
import { whatsappPairing } from './control/pairing.js';
import { attachLocalPanelLifecycle } from './control/localLifecycle.js';
import {
  cancelStartupRecoveryReset,
  clearStartupRecoveryState,
  recordStartupFailure,
  scheduleStartupRecoveryReset,
  waitForStartupRecoveryWindow,
} from './services/startupRecoveryGuard.js';
import {
  startPendingSaleReminderScheduler,
  stopPendingSaleReminderScheduler,
} from './services/pendingSaleReminderScheduler.js';

let isShuttingDown = false;
let releaseDatabaseLock: (() => Promise<void>) | undefined;
let closePairingBridge: (() => Promise<void>) | undefined;

/**
 * whatsapp-web.js may evaluate the page while WhatsApp Web is replacing its
 * document. That promise rejects after the navigation has already succeeded;
 * treating it as fatal needlessly logs the account out and restarts the bot.
 */
function isTransientWhatsAppNavigationRejection(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return (
    (message.includes('Execution context was destroyed') &&
      message.toLowerCase().includes('navigation'))
  );
}

/**
 * TireFlow - Main Entry Point (Fase 3)
 * 
 * This is the ONLY file that should be executed directly.
 * 
 * Responsibilities:
 * - Load environment configuration
 * - Initialize WhatsApp client
 * - Set up message listener
 * - Start the bot
 * 
 * Rules followed:
 * - No business logic here
 * - Clean separation of concerns
 */
async function main(): Promise<void> {
  installStructuredLogging();
  console.log('[PROCESS] TireFlow instance starting.', {
    processId: process.pid,
    nodeVersion: process.version,
  });
  await waitForStartupRecoveryWindow();
  console.log('========================================');
  console.log('   TireFlow - WhatsApp Bot (MVP)');
  console.log('========================================\n');

  try {
    if (await exists(join(PROJECT_ROOT, CONTROL_UPDATE_PENDING_FILE))) {
      throw new Error('Atualização interrompida. Valide a instalação e o backup antes de iniciar o bot.');
    }
    releaseDatabaseLock = await acquireDatabaseMaintenanceLock(resolveSqliteDatabasePath());
    // 1. Refuse to start with an incomplete installation.
    await runStartupChecks();
    try { closePairingBridge = await startPairingBridge(PROJECT_ROOT, whatsappPairing); }
    catch { console.warn('[CONTROL] Canal local de autenticação indisponível.'); }

    // 2. Initialize WhatsApp client (sets up event listeners)
    initializeWhatsAppClient();

    // 3. Register message handler with a rejection boundary.
    whatsappClient.on('message', (message) => {
      void handleIncomingMessage(message).catch((error: unknown) => {
        console.error('[MESSAGE] Unhandled command error.', error);
      });
    });

    whatsappClient.on('disconnected', (reason: string) => {
      if (env.nodeEnv !== 'production' || isShuttingDown) return;
      console.error('[WHATSAPP] Disconnected in production; exiting for service restart.', { reason });
      setTimeout(() => void shutdown('WHATSAPP_DISCONNECTED', 1), 2000);
    });

    // 4. Start the client (this will show QR code if needed)
    await startWhatsAppClient();

    // 5. Resolve private notification chats before the first sale/report needs them
    await warmUpNotificationTargets();

    // 6. Start daily report scheduler
    startDailyReportScheduler();
    startMonthlyReportScheduler();
    startPendingSaleReminderScheduler();
    startDailyTipsScheduler();
    startPurchaseSuggestionScheduler();
    startGroupNewsScheduler();
    startHealthMonitor();
    scheduleStartupRecoveryReset();

    console.log('Bot is running. Press Ctrl+C to stop.\n');
  } catch (error) {
    console.error('Failed to start TireFlow:', error);
    await shutdown('STARTUP_FAILURE', 1);
  }
}

async function shutdown(signal: string, exitCode = 0): Promise<void> {
  if (isShuttingDown) {
    return;
  }

  isShuttingDown = true;
  console.log(`\nShutting down TireFlow (${signal})...`);

  try {
    stopDailyReportScheduler();
    stopMonthlyReportScheduler();
    stopPendingSaleReminderScheduler();
    stopDailyTipsScheduler();
    stopPurchaseSuggestionScheduler();
    stopGroupNewsScheduler();
    stopHealthMonitor();
    await stopWhatsAppClient();
  } catch (error) {
    console.error('Error while stopping WhatsApp client:', error);
  } finally {
    if (closePairingBridge) await closePairingBridge().catch(() => undefined);
    cancelStartupRecoveryReset();
    if (exitCode === 0) {
      await clearStartupRecoveryState().catch((error: unknown) => {
        console.error('[STARTUP_RECOVERY] Could not clear state during clean shutdown.', error);
      });
    } else {
      await recordStartupFailure(signal).catch((error: unknown) => {
        console.error('[STARTUP_RECOVERY] Could not record the startup failure.', error);
      });
    }
    await disconnectPrisma().then(async () => {
      if (releaseDatabaseLock) await releaseDatabaseLock();
    }).catch((error: unknown) => {
      console.error('[DATABASE] Error disconnecting Prisma.', error);
    });
    process.exit(exitCode);
  }
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});

process.on('unhandledRejection', (error: unknown) => {
  if (isTransientWhatsAppNavigationRejection(error)) {
    console.warn('[PROCESS] Ignoring transient WhatsApp Web navigation rejection.');
    return;
  }

  console.error('[PROCESS] Unhandled promise rejection.', error);
  void shutdown('UNHANDLED_REJECTION', 1);
});

process.on('uncaughtException', (error: Error) => {
  console.error('[PROCESS] Uncaught exception.', error);
  void shutdown('UNCAUGHT_EXCEPTION', 1);
});

// Start the application
if (attachLocalPanelLifecycle(shutdown)) void main();
