import { execFile } from 'node:child_process';
import path from 'node:path';
import type { BackupStatus, ServiceController } from './operations.js';
import { ControlError } from './server.js';
import type { StockDecision, StockPlan } from './stockPlan.js';

export interface StockTaskRequest {
  /** Base64 of the PDF chosen in the panel. */
  pdf: string;
  fileName: string;
  countedAt: string;
  /** The day typed by the owner, in the store's calendar. */
  countedDay: string;
  fingerprint?: string;
  decisions?: StockDecision[];
}
export interface StockPreview extends StockPlan {
  warnings: string[];
  sum: number;
  currentStock: number;
  unitName: string;
  locations: boolean;
}
export interface StockResult { changed: number; unchanged: number; created: number; priced: number; skipped: number; remembered: boolean }
export type StockTask = {
  (action: 'preview', request: StockTaskRequest): Promise<StockPreview>;
  (action: 'apply', request: StockTaskRequest): Promise<StockResult>;
};

export class StockChangedError extends ControlError { override name = 'StockChangedError'; }

/** Database work stays in its own process, as in backupTask; the panel never imports Prisma. */
export function createStockTask(root: string, entry = path.join(root, 'dist', 'control', 'stockTask.js'), nodeArguments: string[] = []): StockTask {
  return ((action: 'preview' | 'apply', request: StockTaskRequest) => new Promise((resolve, reject) => {
    // An apply is never killed: interrupting it would leave the panel unsure about the result.
    const child = execFile(process.execPath, [...nodeArguments, entry, action],
      { cwd: root, timeout: action === 'preview' ? 60_000 : 0, maxBuffer: 16 * 1024 * 1024, windowsHide: true, encoding: 'utf8' },
      (failure, stdout) => {
        let value: { error?: string | null; code?: string };
        try { value = JSON.parse(stdout) as typeof value; }
        catch { reject(new Error('Invalid stock task response.', { cause: failure })); return; }
        if (value.code === 'changed') reject(new StockChangedError(value.error ?? ''));
        else if (value.error) reject(new ControlError(value.error));
        else if (failure || value.error === null) reject(new Error('Stock task failed.'));
        else resolve(value as never);
      });
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(JSON.stringify(request));
  })) as StockTask;
}

interface ApplyDependencies {
  service: Pick<ServiceController, 'status' | 'control'>;
  createBackup: () => Promise<BackupStatus>;
  task: StockTask;
}

/** Stops the bot, makes a verified backup, saves everything at once and restores the previous state. */
export async function applyStockList(request: StockTaskRequest, { service, createBackup, task }: ApplyDependencies): Promise<StockResult & { startFailed: boolean }> {
  const before = await service.status();
  if (!before.canControl || !['online', 'offline'].includes(before.state)) {
    throw new ControlError('O painel precisa conseguir parar e iniciar o bot para mexer no estoque. Confira o serviço.');
  }
  const wasOnline = before.state === 'online';
  const restart = async () => {
    if (!wasOnline) return true;
    try {
      if ((await service.status()).state !== 'online') await service.control('start');
      return true;
    } catch { return false; }
  };
  let step = 'parar o bot';
  let result: StockResult;
  try {
    if (wasOnline) await service.control('stop');
    step = 'criar o backup';
    if ((await createBackup()).verification !== 'verified') throw new Error('Backup was not verified.');
    step = 'gravar';
    result = await task('apply', request);
  } catch (error) {
    const started = await restart();
    const suffix = started ? '' : ' O bot não religou sozinho: clique em Iniciar.';
    if (error instanceof StockChangedError) throw new StockChangedError(error.message + suffix);
    if (step === 'gravar') {
      throw new ControlError((error instanceof ControlError ? error.message
        : 'O painel não recebeu a confirmação da gravação. Leia o PDF de novo para ver se o estoque já está certo.') + suffix);
    }
    throw new ControlError(`Falha ao ${step}. O estoque não foi alterado.${suffix}`);
  }
  return { ...result, startFailed: !await restart() };
}
