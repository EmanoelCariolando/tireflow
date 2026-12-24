import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROJECT_ROOT } from '../config/appPaths.js';
import { loadControlConfig, readUnitName } from './config.js';
import { ServiceController, backupOperation, runCommand } from './operations.js';
import { createController } from './app.js';
import { readHeartbeat } from './heartbeat.js';
import { LogReader } from './logs.js';
import { ControlError, startPanel } from './server.js';
import { previewUpdate, readCommitSubject, resolveProductionBranch } from './updates.js';
import { applyInstallationUpdate, hasIncompleteUpdate, INCOMPLETE_UPDATE_MESSAGE, readLastAppliedUpdate } from './applyUpdate.js';
import { readPairingSnapshot } from './pairingBridge.js';
import type { ServiceStatus } from './operations.js';
import { LocalProcessController } from './localProcess.js';
import { createStockTask } from './stockUpdate.js';

async function main(): Promise<void> {
  const config = await loadControlConfig(PROJECT_ROOT);
  const unitName = await readUnitName(PROJECT_ROOT);
  const localMode = process.argv.includes('--local');
  const local = localMode ? new LocalProcessController(PROJECT_ROOT) : null;
  const service = local ?? new ServiceController(PROJECT_ROOT, config);
  const productionBranch = localMode ? null : await resolveProductionBranch(PROJECT_ROOT, config.productionBranch);
  const port = localMode ? 4282 : config.port;
  const logs = new LogReader(path.join(PROJECT_ROOT, 'logs'));
  const readMetadata = async () => JSON.parse(await readFile(path.join(PROJECT_ROOT, 'package.json'), 'utf8')) as { version?: string };
  let metadata = await readMetadata();
  let currentCommit: string | null = null;
  let currentSubject: string | null = null;
  let lastUpdate = localMode ? null : await readLastAppliedUpdate(PROJECT_ROOT);
  try {
    const hash = (await runCommand('git', ['-C', PROJECT_ROOT, 'rev-parse', '--verify', 'HEAD'], 5000)).trim();
    if (/^[a-f0-9]{40}$/.test(hash)) {
      currentCommit = hash;
      currentSubject = lastUpdate?.commit === hash ? lastUpdate.subject : await readCommitSubject(PROJECT_ROOT, hash);
    }
  } catch { /* Git metadata is optional for status and service control. */ }
  const controller = createController({
    service,
    backup: action => {
      if (localMode) throw new ControlError('Backups estão desativados no modo local do painel.');
      return backupOperation(PROJECT_ROOT, action);
    },
    update: () => {
      if (localMode) throw new ControlError('Atualizações estão desativadas no modo local do painel.');
      return previewUpdate(PROJECT_ROOT, productionBranch);
    },
    applyUpdate: localMode ? undefined : async (approved, onStage) => {
      const result = await applyInstallationUpdate(PROJECT_ROOT, approved, {
        service, onStage, createBackup: () => backupOperation(PROJECT_ROOT, 'create'),
      });
      const { commit, subject, installedAt, changes } = result;
      currentCommit = commit;
      currentSubject = subject;
      lastUpdate = { commit, subject, installedAt, changes };
      metadata = await readMetadata().catch(() => metadata);
      return result;
    },
    stockTask: localMode ? undefined : createStockTask(PROJECT_ROOT),
    hasIncompleteUpdate: () => localMode ? Promise.resolve(false) : hasIncompleteUpdate(PROJECT_ROOT),
    overview: async state => {
      const heartbeat = state.state === 'online' ? await readHeartbeat(PROJECT_ROOT, state.pid) : null;
      return { version: metadata.version ?? null, whatsappConnected: heartbeat?.whatsappConnected ?? null,
        uptimeSeconds: state.uptimeSeconds, lastUpdate };
    },
  });
  let recentService: ServiceStatus | null = null;
  let serviceCheckedAt = 0;
  const publicDirectory = fileURLToPath(new URL('./public/', import.meta.url));
  const assets = new Map(await Promise.all([
    ['/', 'index.html', 'text/html; charset=utf-8'],
    ['/app.js', 'app.js', 'text/javascript; charset=utf-8'],
    ['/stock.js', 'stock.js', 'text/javascript; charset=utf-8'],
    ['/style.css', 'style.css', 'text/css; charset=utf-8'],
    ['/icon.svg', 'icon.svg', 'image/svg+xml'],
  ].map(async ([pathname, file, type]) => [pathname, { content: await readFile(path.join(publicDirectory, file), 'utf8'), type }] as const)));
  const server = startPanel({
    port,
    status: async () => {
      const snapshot = await controller.status();
      recentService = snapshot.service;
      serviceCheckedAt = Date.now();
      if (!localMode && config.serviceName && !snapshot.updatePending) void controller.refreshBackup().catch(() => undefined);
      const updateBlocked = localMode ? 'Atualizações e backups desativados neste modo local.'
        : snapshot.updatePending ? INCOMPLETE_UPDATE_MESSAGE
        : !productionBranch ? 'Configure productionBranch em control.config.json para consultar o GitHub.'
        : !snapshot.service.canControl ? 'A instalação exige serviço NSSM validado e permissões administrativas.'
        : null;
      const installedCommit = snapshot.update?.current ?? currentCommit;
      return { ...snapshot, currentCommit: installedCommit, currentSubject: installedCommit === currentCommit ? currentSubject : null,
        controlMode: localMode ? 'local' : 'nssm',
        productionBranch, unitName, serviceName: localMode ? 'Bot local (npm run dev)' : config.serviceName, updateBlocked };
    },
    logs: () => logs.read(),
    pairing: () => readPairingSnapshot(PROJECT_ROOT, recentService?.state === 'online' && Date.now() - serviceCheckedAt < 7500 ? recentService.pid : null),
    action: (action, expectedCommit) => controller.action(action, expectedCommit),
    stock: { preview: upload => controller.previewStock(upload), apply: approval => controller.applyStock(approval) },
    asset: async pathname => assets.get(pathname) ?? null,
  });
  server.on('listening', () => console.log(`TireFlow Control${localMode ? ' local (bot real, inicialmente parado)' : ''}: http://127.0.0.1:${port}`));
  server.on('error', () => { console.error('Não foi possível abrir a porta local do painel.'); process.exitCode = 1; });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => {
    void (async () => {
      try { await local?.shutdown(); server.close(); server.closeAllConnections(); }
      catch { console.error('O bot ainda está encerrando. O painel permanece aberto; confira os logs.'); }
    })();
  });
}

void main().catch(error => { console.error('Painel não iniciado. Confira control.config.json e o build.', error instanceof Error ? `Motivo: ${error.message}` : ''); process.exitCode = 1; });
