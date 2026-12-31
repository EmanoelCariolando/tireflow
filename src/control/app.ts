import { INCOMPLETE_UPDATE_MESSAGE, UPDATE_STAGES, type InstalledUpdate, type LastAppliedUpdate } from './applyUpdate.js';
import { ControlError, OperationGate, type Action, type StockApproval, type StockUpload } from './server.js';
import type { BackupStatus, ServiceStatus } from './operations.js';
import type { UpdateStatus } from './updates.js';
import { applyStockList, type StockPreview, type StockTask, type StockTaskRequest } from './stockUpdate.js';

interface Overview { version: string | null; whatsappConnected: boolean | null; uptimeSeconds: number | null; lastUpdate: LastAppliedUpdate | null }
interface ControllerDependencies {
  service: { status(): Promise<ServiceStatus>; control(action: 'start' | 'stop' | 'restart'): Promise<{ message: string }> };
  backup(action: 'create' | 'inspect'): Promise<BackupStatus>;
  update(): Promise<UpdateStatus>;
  applyUpdate?(approved: UpdateStatus, onStage: (stage: number) => void): Promise<InstalledUpdate>;
  hasIncompleteUpdate?(): Promise<boolean>;
  stockTask?: StockTask;
  overview(service: ServiceStatus): Promise<Overview>;
}
/** Kept in the panel, so reloading the page does not lose the progress or the result. */
interface UpdateProgress { state: 'running' | 'done' | 'failed'; stages: readonly string[]; stage: number; startedAt: string; finishedAt: string | null; startFailed: boolean; error: string | null }
const labels = { start: 'Iniciar serviço', stop: 'Parar serviço', restart: 'Reiniciar serviço', backup: 'Criar backup', 'check-update': 'Verificar atualização', 'apply-update': 'Aplicar atualização' };

export function createController(dependencies: ControllerDependencies) {
  const gate = new OperationGate();
  const activities: { timestamp: string; message: string; success: boolean }[] = [];
  let backup: BackupStatus | null = null;
  let update: UpdateStatus | null = null;
  let updateCheckedAt: string | null = null;
  let updateProgress: UpdateProgress | null = null;
  let backupCheckedAt = 0;
  let stockRequest: StockTaskRequest | null = null;
  const record = (message: string, success: boolean) => {
    activities.push({ timestamp: new Date().toISOString(), message, success });
    if (activities.length > 20) activities.shift();
  };
  const stockTask = async () => {
    if (!dependencies.stockTask) throw new ControlError('A atualização de estoque está desativada neste modo do painel.');
    if (await dependencies.hasIncompleteUpdate?.()) throw new ControlError(INCOMPLETE_UPDATE_MESSAGE);
    return dependencies.stockTask;
  };
  return {
    previewStock({ pdf, ...upload }: StockUpload): Promise<StockPreview> {
      return gate.run('stock-preview', async () => {
        stockRequest = null;
        const request = { ...upload, pdf: pdf.toString('base64') };
        const preview = await (await stockTask())('preview', request);
        stockRequest = request;
        return preview;
      });
    },
    applyStock({ fingerprint, decisions }: StockApproval) {
      return gate.run('stock-apply', async () => {
        try {
          const task = await stockTask();
          if (!stockRequest) throw new ControlError('Leia o PDF de novo antes de gravar.');
          const result = await applyStockList({ ...stockRequest, fingerprint, decisions }, {
            service: dependencies.service, task,
            createBackup: async () => { backup = await dependencies.backup('create'); backupCheckedAt = Date.now(); return backup; },
          });
          stockRequest = null;
          const message = `Estoque atualizado: ${result.changed} produtos alterados, ${result.created} cadastrados, ${result.priced ? `${result.priced} ganharam o preço 10X, ` : ''}${result.unchanged} já estavam certos e ${result.skipped} ficaram de fora.` +
            (result.remembered ? '' : ' As ligações de nomes não foram guardadas para a próxima vez.') +
            (result.startFailed ? ' O bot não religou sozinho: clique em Iniciar.' : '');
          record(message, true);
          return { message, startFailed: result.startFailed };
        } catch (error) {
          record('Atualizar estoque: falhou', false);
          throw error;
        }
      });
    },
    async status() {
      const service = await dependencies.service.status();
      return { service, ...await dependencies.overview(service), busy: gate.busy, backup, update, updateCheckedAt, updateProgress,
        updatePending: await dependencies.hasIncompleteUpdate?.() ?? false, activities: [...activities] };
    },
    async refreshBackup() {
      if (gate.busy || Date.now() - backupCheckedAt < 300000) return;
      backupCheckedAt = Date.now();
      await gate.run('verify-backup', async () => {
        try { backup = await dependencies.backup('inspect'); }
        catch { backup = { createdAt: null, verifiedAt: null, verification: 'unavailable', photoFiles: null }; }
      });
    },
    action(action: Action, expectedCommit?: string): Promise<{ message: string; startFailed?: boolean }> {
      return gate.run(action, async () => {
        try {
          if (['start', 'restart', 'backup', 'apply-update'].includes(action) && await dependencies.hasIncompleteUpdate?.()) {
            throw new ControlError(INCOMPLETE_UPDATE_MESSAGE);
          }
          let message: string;
          let startFailed: boolean | undefined;
          if (action === 'backup') {
            backup = await dependencies.backup('create');
            if (backup.verification !== 'verified') throw new ControlError('Backup não foi verificado. Solicite inspeção antes de continuar.');
            backupCheckedAt = Date.now();
            message = 'Backup criado e verificado pelo mecanismo existente.';
          } else if (action === 'check-update') {
            update = null;
            update = await dependencies.update();
            updateCheckedAt = new Date().toISOString();
            message = update.available ? `Commit ${update.latest.slice(0, 10)} disponível na branch ${update.branch}.` : 'Versão instalada corresponde à branch consultada.';
          } else if (action === 'apply-update') {
            if (!dependencies.applyUpdate) throw new ControlError('Atualizações indisponíveis neste modo do painel.');
            if (!update?.available || expectedCommit !== update.latest) {
              throw new ControlError('Verifique a atualização novamente antes de confirmar o commit.');
            }
            const approved = update;
            update = null;
            const progress: UpdateProgress = { state: 'running', stages: UPDATE_STAGES, stage: 0, startedAt: new Date().toISOString(),
              finishedAt: null, startFailed: false, error: null };
            updateProgress = progress;
            let installed: InstalledUpdate;
            try { installed = await dependencies.applyUpdate(approved, stage => { progress.stage = stage; }); }
            catch (error) {
              progress.state = 'failed';
              progress.error = error instanceof ControlError ? error.message : 'A atualização falhou. Confira os logs antes de tentar de novo.';
              throw error;
            } finally { progress.finishedAt = new Date().toISOString(); }
            progress.state = 'done';
            progress.startFailed = installed.startFailed;
            update = { ...approved, current: installed.commit, latestSubject: installed.subject, available: false, changes: undefined };
            backupCheckedAt = 0;
            const subject = installed.subject ? ` — ${installed.subject}` : '';
            startFailed = installed.startFailed;
            message = `Atualização concluída. Commit ${installed.commit.slice(0, 10)} instalado e validado${subject}. ` + (startFailed
              ? 'O bot não iniciou. Confira o serviço e os logs antes de iniciar novamente.'
              : 'Reinicie o painel para carregar mudanças da interface.');
          } else { message = (await dependencies.service.control(action)).message; }
          record(action === 'apply-update' ? message : labels[action], true);
          return { message, startFailed };
        } catch (error) {
          record(`${labels[action]}: falhou`, false);
          throw error;
        }
      });
    },
  };
}
