import type { CommandRunner } from './operations.js';
import { runCommand } from './operations.js';
import { ControlError } from './server.js';

export interface UpdateStatus { current: string; latest: string; branch: string; available: boolean; latestSubject?: string | null; changes?: string[] }

const cleanSubject = (subject: string) => subject.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim().slice(0, 160);

/** Titles of what an update brings, newest first. */
async function readChanges(root: string, from: string, to: string, run: CommandRunner): Promise<string[]> {
  try {
    const log = await run('git', ['-C', root, 'log', '--no-show-signature', '--no-merges', '--max-count=30', '--format=%s', `${from}..${to}`, '--'], 5000);
    return log.split('\n').map(cleanSubject).filter(Boolean);
  } catch { return []; }
}

export async function readCommitSubject(root: string, commit: string, run: CommandRunner = runCommand): Promise<string | null> {
  if (!/^[a-f0-9]{40}$/.test(commit)) return null;
  try {
    const subject = await run('git', ['-C', root, 'show', '--no-show-signature', '--no-notes', '-s', '--format=%s', commit, '--'], 5000);
    return cleanSubject(subject) || null;
  } catch { return null; }
}

export async function resolveProductionBranch(root: string, configured: string | null, run: CommandRunner = runCommand): Promise<string | null> {
  if (configured) return configured;
  try {
    const ref = (await run('git', ['-C', root, 'symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'], 5000)).trim();
    const branch = ref.match(/^refs\/remotes\/origin\/([A-Za-z0-9][A-Za-z0-9_./-]{0,100})$/)?.[1];
    if (!branch || /\.\.|\/\/|\/$|\.$|\.lock(?:\/|$)/.test(branch)) return null;
    return branch;
  } catch { return null; }
}

export async function checkUpdate(root: string, branch: string | null, run: CommandRunner = runCommand): Promise<UpdateStatus> {
  if (!branch) throw new ControlError('Configure a branch de produção antes de verificar atualizações.');
  const git = (...args: string[]) => run('git', ['-C', root, ...args], 30000);
  const remote = (await git('remote', 'get-url', 'origin')).trim();
  if (!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\.git)?$/.test(remote)) {
    throw new ControlError('A origem precisa ser um repositório GitHub HTTPS sem credenciais no endereço.');
  }
  const currentBranch = (await git('branch', '--show-current')).trim();
  if (currentBranch !== branch) throw new ControlError('A instalação está em outra branch. Atualização bloqueada.');
  const current = (await git('rev-parse', '--verify', 'HEAD')).trim();
  let response: string[];
  try {
    response = (await git('ls-remote', '--exit-code', '--refs', remote, `refs/heads/${branch}`)).trim().split(/\s+/);
  } catch {
    throw new ControlError('O GitHub não respondeu pela branch configurada. Confira a conexão do servidor e o acesso ao repositório.');
  }
  const latest = response[0];
  if (!/^[a-f0-9]{40}$/.test(current) || !latest || !/^[a-f0-9]{40}$/.test(latest) || response[1] !== `refs/heads/${branch}` || response.length !== 2) {
    throw new ControlError('Não foi possível identificar uma versão remota válida.');
  }
  return { current, latest, branch, available: current !== latest };
}

export async function previewUpdate(root: string, branch: string | null, run: CommandRunner = runCommand): Promise<UpdateStatus> {
  const update = await checkUpdate(root, branch, run);
  let latestSubject = await readCommitSubject(root, update.latest, run);
  if (update.available && !latestSubject) {
    try {
      await run('git', ['-C', root, 'fetch', '--no-tags', '--no-recurse-submodules', '--no-write-fetch-head',
        '--refmap=', 'origin', `refs/heads/${update.branch}`], 30000);
      latestSubject = await readCommitSubject(root, update.latest, run);
    } catch { /* The verified hash remains available if the title cannot be read. */ }
  }
  const changes = update.available ? await readChanges(root, update.current, update.latest, run) : [];
  return { ...update, latestSubject, ...(changes.length ? { changes } : {}) };
}
