import { access, mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CONTROL_UPDATE_PENDING_FILE } from '../config/appPaths.js';
import { type BackupStatus, type CommandRunner, type ServiceController, runCommand } from './operations.js';
import { ControlError } from './server.js';
import { checkUpdate, readCommitSubject, type UpdateStatus } from './updates.js';

export const INCOMPLETE_UPDATE_MESSAGE = 'Há uma atualização interrompida ou em andamento. Confira o backup e recupere a instalação antes de iniciar o bot ou tentar outra atualização.';
const pendingPath = (root: string) => path.join(root, CONTROL_UPDATE_PENDING_FILE);
const completedPath = (root: string) => path.join(root, 'data', 'control-update-completed.json');

export async function hasIncompleteUpdate(root: string): Promise<boolean> {
  try { await access(pendingPath(root)); return true; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    return true;
  }
}

export interface LastAppliedUpdate { installedAt: string; commit: string | null; subject: string | null; changes?: string[] }

/** What the panel shows while updating, in order. */
export const UPDATE_STAGES = ['Parar o bot', 'Fazer e conferir o backup', 'Baixar a versão nova', 'Instalar os componentes',
  'Preparar o sistema', 'Atualizar o banco de dados', 'Conferir a instalação', 'Ligar o bot'] as const;

export async function readLastAppliedUpdate(root: string): Promise<LastAppliedUpdate | null> {
  try {
    const state = JSON.parse(await readFile(completedPath(root), 'utf8')) as Partial<LastAppliedUpdate>;
    if (typeof state.installedAt !== 'string' || !Number.isFinite(Date.parse(state.installedAt))) return null;
    const commit = typeof state.commit === 'string' && /^[a-f0-9]{40}$/.test(state.commit) ? state.commit : null;
    const subject = typeof state.subject === 'string' && state.subject ? state.subject
      : commit ? await readCommitSubject(root, commit) : null;
    const changes = Array.isArray(state.changes) ? state.changes.filter(change => typeof change === 'string').slice(0, 30) : [];
    return { installedAt: state.installedAt, commit, subject, ...(changes.length ? { changes } : {}) };
  } catch { return null; }
}

interface UpdateDependencies {
  service: Pick<ServiceController, 'status' | 'control'>;
  createBackup: () => Promise<BackupStatus>;
  /** Position in UPDATE_STAGES. */
  onStage?: (stage: number) => void;
  run?: CommandRunner;
}

export interface InstalledUpdate extends LastAppliedUpdate { commit: string; startFailed: boolean }

export async function applyInstallationUpdate(root: string, approved: UpdateStatus, dependencies: UpdateDependencies): Promise<InstalledUpdate> {
  if (await hasIncompleteUpdate(root)) throw new ControlError(INCOMPLETE_UPDATE_MESSAGE);
  const { service, createBackup, onStage, run = runCommand } = dependencies;
  const git = (...args: string[]) => run('git', ['-C', root, ...args], 30_000);
  const npmEntry = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  const npm = (...args: string[]) => run(process.execPath, [npmEntry, '--prefix', root, ...args], 0, root);
  const checkoutRoot = (await git('rev-parse', '--show-toplevel')).trim();
  if (!checkoutRoot || await realpath(checkoutRoot) !== await realpath(root)) {
    throw new ControlError('A pasta do painel precisa ser a raiz do repositório desta instalação.');
  }
  const assertClean = async () => {
    if ((await git('status', '--porcelain=v1', '--untracked-files=no')).trim()) {
      throw new ControlError('Há alterações locais em arquivos do Git. Revise-as antes de atualizar.');
    }
  };
  const fresh = await checkUpdate(root, approved.branch, run);
  if (!fresh.available || fresh.current !== approved.current || fresh.latest !== approved.latest) {
    throw new ControlError('A versão mudou desde a consulta. Verifique a atualização novamente.');
  }
  await assertClean();
  try {
    await run(process.execPath, [npmEntry, '--version'], 5000);
    await git('fetch', '--no-tags', '--no-recurse-submodules', 'origin', `refs/heads/${fresh.branch}`);
  } catch {
    throw new ControlError('Não foi possível preparar a atualização. Confira o npm da instalação e o acesso ao GitHub.');
  }
  if ((await git('rev-parse', '--verify', 'FETCH_HEAD')).trim() !== fresh.latest) {
    throw new ControlError('A branch do GitHub mudou durante a consulta. Verifique a atualização novamente.');
  }
  try { await git('merge-base', '--is-ancestor', fresh.current, fresh.latest); }
  catch { throw new ControlError('O histórico local diverge da branch do GitHub. Atualize em manutenção para preservar os commits locais.'); }

  const before = await service.status();
  if (!before.canControl || !['online', 'offline'].includes(before.state)) {
    throw new ControlError('A atualização exige um serviço NSSM validado, estável e permissões administrativas.');
  }
  const wasOnline = before.state === 'online';
  const marker = pendingPath(root);
  const attempt = { ...fresh, wasOnline, startedAt: new Date().toISOString() };
  await mkdir(path.dirname(marker), { recursive: true });
  try {
    await writeFile(marker, JSON.stringify(attempt), { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new ControlError(INCOMPLETE_UPDATE_MESSAGE);
    throw error;
  }

  let updating = false;
  let step = '';
  const begin = (stage: number, description: string) => { step = description; onStage?.(stage); };
  let installed: Omit<InstalledUpdate, 'startFailed'>;
  try {
    begin(0, 'parar o serviço');
    if (wasOnline) await service.control('stop');
    begin(1, 'criar e verificar o backup');
    const backup = await createBackup();
    if (backup.verification !== 'verified') throw new Error('Backup was not verified.');
    await writeFile(`${marker}.tmp`, JSON.stringify({ ...attempt, backupCreatedAt: backup.createdAt }), 'utf8');
    await rename(`${marker}.tmp`, marker);

    step = 'conferir a instalação antes de aplicar o código';
    await assertClean();
    if ((await git('branch', '--show-current')).trim() !== fresh.branch ||
      (await git('rev-parse', '--verify', 'HEAD')).trim() !== fresh.current ||
      (await service.status()).state !== 'offline') throw new Error('Installation state changed.');

    begin(2, 'aplicar o commit aprovado');
    updating = true;
    try { await git('merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore', fresh.latest); }
    catch (error) {
      // A rejected merge can restart the old build if Git proves it left the checkout untouched.
      await assertClean();
      updating = (await git('rev-parse', '--verify', 'HEAD')).trim() !== fresh.current;
      throw error;
    }
    if ((await git('rev-parse', '--verify', 'HEAD')).trim() !== fresh.latest) throw new Error('Unexpected installed commit.');
    begin(3, 'instalar as dependências');
    await npm('ci', '--include=dev', '--no-audit', '--no-fund');
    begin(4, 'gerar o cliente do banco');
    await npm('run', 'prisma:generate');
    step = 'compilar a nova versão';
    await npm('run', 'build');
    begin(5, 'migrar o banco de dados');
    await npm('run', 'prisma:migrate:deploy');
    begin(6, 'validar a instalação atualizada');
    await npm('run', 'check:runtime');

    step = 'registrar a conclusão';
    installed = { commit: fresh.latest, installedAt: new Date().toISOString(), subject: await readCommitSubject(root, fresh.latest, run),
      ...(approved.changes?.length ? { changes: approved.changes } : {}) };
    const completed = completedPath(root);
    await writeFile(`${completed}.tmp`, JSON.stringify({ ...installed, backupCreatedAt: backup.createdAt }), 'utf8');
    await rename(`${completed}.tmp`, completed);
    await unlink(marker);
  } catch {
    if (!updating) {
      let restartOld = false;
      try {
        const current = (await git('rev-parse', '--verify', 'HEAD')).trim();
        const state = await service.status();
        if (current !== fresh.current) throw new Error('Installation changed.');
        restartOld = wasOnline && state.state === 'offline';
        if (!restartOld && state.state !== before.state) throw new Error('Service state could not be restored.');
        await unlink(marker);
      } catch {
        throw new ControlError(`Falha ao ${step}. ${INCOMPLETE_UPDATE_MESSAGE}`);
      }
      if (restartOld) {
        try { await service.control('start'); }
        catch { throw new ControlError(`Falha ao ${step}. A versão anterior foi preservada. Confira o serviço para iniciá-lo novamente.`); }
      }
      throw new ControlError(`Falha ao ${step}. A versão anterior foi preservada.`);
    }
    throw new ControlError(`Falha ao ${step}. ${INCOMPLETE_UPDATE_MESSAGE}`);
  }

  // Only the validated installation may start once the durable guard is gone.
  if (wasOnline) {
    onStage?.(7);
    try { await service.control('start'); }
    catch { return { ...installed, startFailed: true }; }
  }
  return { ...installed, startFailed: false };
}
