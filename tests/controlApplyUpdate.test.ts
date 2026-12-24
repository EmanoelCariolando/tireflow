import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { applyInstallationUpdate, hasIncompleteUpdate, readLastAppliedUpdate, UPDATE_STAGES } from '../src/control/applyUpdate.js';
import { createController } from '../src/control/app.js';
import type { BackupStatus, CommandRunner, ServiceStatus } from '../src/control/operations.js';
import { previewUpdate, resolveProductionBranch } from '../src/control/updates.js';

const current = 'a'.repeat(40);
const latest = 'b'.repeat(40);
const approved = { current, latest, branch: 'master', available: true, latestSubject: 'Melhora a consulta de pneus',
  changes: ['Melhora a consulta de pneus', 'Corrige o relatório'] };
const backup: BackupStatus = { verification: 'verified', createdAt: '2026-12-07T15:00:00Z', verifiedAt: '2026-12-07T15:00:01Z', photoFiles: 0 };

async function installation(t: TestContext, options: {
  offline?: boolean; dirty?: boolean; advanced?: boolean; divergent?: boolean; foreign?: boolean;
  backupFails?: boolean; mergeFails?: boolean; migrationFails?: boolean; startFails?: boolean;
} = {}) {
  assert.equal(process.env.NODE_ENV, 'test');
  const root = await mkdtemp(path.join(os.tmpdir(), 'tireflow-panel-update-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let state: ServiceStatus['state'] = options.offline ? 'offline' : 'online';
  let head = current;
  const calls: string[] = [];
  const stages: number[] = [];
  const run: CommandRunner = async (file, args, _timeout, cwd) => {
    if (file !== 'git') {
      assert.equal(file, process.execPath);
      if (args[1] === '--version') return '11.0.0';
      assert.equal(cwd, root);
      assert.deepEqual(args.slice(1, 3), ['--prefix', root]);
      const task = args[3] === 'run' ? args[4] : args[3];
      assert.equal(state, 'offline');
      calls.push(task);
      if (task === 'prisma:migrate:deploy' && options.migrationFails) throw new Error('Synthetic Prisma failure');
      return '';
    }
    assert.deepEqual(args.slice(0, 2), ['-C', root]);
    switch (args[2]) {
      case 'remote': return 'https://github.com/example/tireflow.git';
      case 'branch': return approved.branch;
      case 'rev-parse': return args[3] === '--show-toplevel' ? options.foreign ? path.dirname(root) : root : args.at(-1) === 'FETCH_HEAD' ? latest : head;
      case 'ls-remote': return `${options.advanced ? 'c'.repeat(40) : latest}\trefs/heads/master`;
      case 'show': assert.equal(args.at(-2), latest); return `${approved.latestSubject}\n`;
      case 'status': return options.dirty ? ' M package.json' : '';
      case 'fetch': assert.equal(args.at(-1), 'refs/heads/master'); calls.push('fetch'); return '';
      case 'merge-base':
        if (options.divergent) throw new Error('Diverged');
        assert.deepEqual(args.slice(-3), ['--is-ancestor', current, latest]);
        return '';
      case 'merge':
        assert.deepEqual(args.slice(3), ['--ff-only', '--no-autostash', '--no-overwrite-ignore', latest]);
        assert.equal(state, 'offline');
        calls.push('merge');
        if (options.mergeFails) throw new Error('Would overwrite an installation file');
        head = latest;
        return '';
      default: throw new Error(`Unexpected Git subcommand: ${args[2]}`);
    }
  };
  const dependencies = {
    run,
    onStage: (stage: number) => { stages.push(stage); },
    service: {
      status: async (): Promise<ServiceStatus> => ({ state, pid: state === 'online' ? 123 : null, uptimeSeconds: null, canControl: true }),
      control: async (action: 'start' | 'stop' | 'restart') => {
        calls.push(action);
        if (action === 'start') {
          assert.equal(await hasIncompleteUpdate(root), false);
          if (options.startFails) throw new Error('Synthetic NSSM start error');
        }
        state = action === 'stop' ? 'offline' : 'online';
        return { message: 'OK' };
      },
    },
    createBackup: async () => {
      calls.push('backup');
      assert.equal(await hasIncompleteUpdate(root), true);
      assert.equal(state, 'offline');
      if (options.backupFails) throw new Error('Synthetic backup failure');
      return backup;
    },
  };
  return { root, calls, stages, dependencies, apply: () => applyInstallationUpdate(root, approved, dependencies) };
}

test('the panel uses the configured branch or the default branch of the installation clone', async () => {
  assert.equal(await resolveProductionBranch('/synthetic', 'production', async () => { throw new Error('Must not guess'); }), 'production');
  assert.equal(await resolveProductionBranch('/synthetic', null, async () => 'refs/remotes/origin/master\n'), 'master');
  assert.equal(await resolveProductionBranch('/synthetic', null, async () => 'refs/heads/master\n'), null);
});

test('previews the subject of the exact remote commit and keeps the hash if the subject is unavailable', async () => {
  for (const availableAfterFetch of [true, false]) {
    let fetched = false;
    const result = await previewUpdate('/synthetic', 'master', async (_file, args) => {
      switch (args[2]) {
        case 'remote': return 'https://github.com/example/tireflow.git';
        case 'branch': return 'master';
        case 'rev-parse': return current;
        case 'ls-remote': return `${latest}\trefs/heads/master`;
        case 'fetch':
          assert.deepEqual(args.slice(3), ['--no-tags', '--no-recurse-submodules', '--no-write-fetch-head', '--refmap=', 'origin', 'refs/heads/master']);
          fetched = true;
          return '';
        case 'show':
          assert.equal(args.at(-2), latest);
          if (!fetched || !availableAfterFetch) throw new Error('Commit object unavailable');
          return `${approved.latestSubject}\n`;
        case 'log':
          assert.ok(args.includes(`${current}..${latest}`));
          if (!availableAfterFetch) throw new Error('Commit object unavailable');
          return `${approved.changes.join('\n')}\n`;
        default: throw new Error(`Unexpected Git subcommand: ${args[2]}`);
      }
    });
    assert.equal(fetched, true);
    const { changes, ...withoutChanges } = approved;
    assert.deepEqual(result, availableAfterFetch ? { ...withoutChanges, changes } : { ...withoutChanges, latestSubject: null });
  }
});

test('applies only the checked fast-forward after a verified backup and restores the initial service state', async (t) => {
  for (const offline of [false, true]) {
    const { apply, calls, stages, root, dependencies } = await installation(t, { offline });
    const { installedAt, startFailed } = await apply();
    assert.deepEqual(calls, ['fetch', ...(offline ? [] : ['stop']), 'backup', 'merge', 'ci', 'prisma:generate', 'build', 'prisma:migrate:deploy', 'check:runtime', ...(offline ? [] : ['start'])]);
    assert.deepEqual(stages, UPDATE_STAGES.map((_, index) => index).slice(0, offline ? -1 : undefined));
    assert.equal((await dependencies.service.status()).state, offline ? 'offline' : 'online');
    assert.equal(await hasIncompleteUpdate(root), false);
    assert.deepEqual(await readLastAppliedUpdate(root), { commit: latest, subject: approved.latestSubject, installedAt, changes: approved.changes });
    assert.equal(startFailed, false);
  }
});

test('recovers the commit subject from Git for records created before subjects were stored', async (t) => {
  assert.equal(process.env.NODE_ENV, 'test');
  const root = await mkdtemp(path.join(os.tmpdir(), 'tireflow-panel-update-record-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=Synthetic', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgSign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init');
  git('commit', '--allow-empty', '-m', approved.latestSubject);
  const commit = git('rev-parse', 'HEAD');
  const installedAt = '2026-12-08T10:00:00.000Z';
  await mkdir(path.join(root, 'data'));
  await writeFile(path.join(root, 'data', 'control-update-completed.json'), JSON.stringify({ commit, installedAt }));
  assert.deepEqual(await readLastAppliedUpdate(root), { commit, installedAt, subject: approved.latestSubject });
});

test('rejects stale, dirty, divergent or wrong repositories before touching the running service', async (t) => {
  for (const [options, reason] of [[{ advanced: true }, /mudou/], [{ dirty: true }, /alterações locais/], [{ divergent: true }, /diverge/], [{ foreign: true }, /raiz/]] as const) {
    const { apply, calls, root } = await installation(t, options);
    await assert.rejects(apply(), reason);
    assert.deepEqual(calls, 'divergent' in options ? ['fetch'] : []);
    assert.equal(await hasIncompleteUpdate(root), false);
  }
});

test('a failed backup or a rejected merge restarts the unchanged service', async (t) => {
  for (const options of [{ backupFails: true }, { mergeFails: true }]) {
    const { apply, calls, root } = await installation(t, options);
    await assert.rejects(apply(), /versão anterior foi preservada/);
    assert.deepEqual(calls, ['fetch', 'stop', 'backup', ...(options.mergeFails ? ['merge'] : []), 'start']);
    assert.equal(await hasIncompleteUpdate(root), false);
  }
});

test('Git refuses to replace the installation environment with an incoming tracked file', async (t) => {
  assert.equal(process.env.NODE_ENV, 'test');
  const root = await mkdtemp(path.join(os.tmpdir(), 'tireflow-panel-git-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', ['-C', root, '-c', 'user.name=Synthetic', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgSign=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git('init', '-b', 'production');
  await writeFile(path.join(root, '.gitignore'), '.env\n');
  git('add', '.gitignore');
  git('commit', '-m', 'Initial synthetic release');
  const base = git('rev-parse', 'HEAD');
  git('switch', '-c', 'candidate');
  await writeFile(path.join(root, '.env'), 'SYNTHETIC=new-release\n');
  git('add', '--force', '.env');
  git('commit', '-m', 'Synthetic release with conflicting environment file');
  const target = git('rev-parse', 'HEAD');
  git('switch', 'production');
  const installationEnv = 'SYNTHETIC=preserve-installation\n';
  await writeFile(path.join(root, '.env'), installationEnv);
  assert.throws(() => git('merge', '--ff-only', '--no-autostash', '--no-overwrite-ignore', target), /would be overwritten/);
  assert.equal(git('rev-parse', 'HEAD'), base);
  assert.equal(await readFile(path.join(root, '.env'), 'utf8'), installationEnv);
});

test('after a migration failure, even a fresh panel refuses to start or replace the interrupted update', async (t) => {
  const { apply, calls, root, dependencies } = await installation(t, { migrationFails: true });
  await assert.rejects(apply(), /migrar o banco.*interrompida/);
  assert.equal(calls.at(-1), 'prisma:migrate:deploy');
  assert.equal((await dependencies.service.status()).state, 'offline');
  assert.equal(await readLastAppliedUpdate(root), null);
  const marker = JSON.parse(await readFile(path.join(root, 'data', 'control-update-pending.json'), 'utf8'));
  assert.equal(marker.latest, latest);
  assert.equal(marker.backupCreatedAt, backup.createdAt);
  await assert.rejects(apply(), /interrompida/);
  const controller = createController({ ...dependencies, backup: dependencies.createBackup,
    update: async () => approved, applyUpdate: apply,
    hasIncompleteUpdate: () => hasIncompleteUpdate(root),
    overview: async () => ({ version: null, whatsappConnected: null, uptimeSeconds: null, lastUpdate: null }) });
  assert.equal((await controller.status()).updatePending, true);
  await assert.rejects(controller.action('start'), /interrompida/);
  await assert.rejects(controller.action('backup'), /interrompida/);
});

test('a validated update remains installed when NSSM fails to restart the bot', async (t) => {
  const { apply, root, dependencies } = await installation(t, { startFails: true });
  const result = await apply();
  assert.equal(result.startFailed, true);
  assert.equal(await hasIncompleteUpdate(root), false);
  assert.deepEqual(await readLastAppliedUpdate(root), { commit: latest, subject: approved.latestSubject, installedAt: result.installedAt, changes: approved.changes });
  assert.equal((await dependencies.service.status()).state, 'offline');
});

test('requires a server-side preview and exposes the time of the last successful GitHub check', async () => {
  let installed = 0;
  let githubUnavailable = false;
  let installFails = true;
  const controller = createController({
    service: { status: async () => ({ state: 'offline', pid: null, uptimeSeconds: null, canControl: true }), control: async () => ({ message: 'OK' }) },
    backup: async () => backup, update: async () => {
      if (githubUnavailable) throw new Error('Synthetic GitHub failure');
      return approved;
    },
    applyUpdate: async (preview, onStage) => {
      assert.deepEqual(preview, approved);
      onStage(3);
      const { updateProgress } = await controller.status();
      assert.deepEqual([updateProgress?.state, updateProgress?.stage, updateProgress?.finishedAt], ['running', 3, null]);
      if (installFails) throw new Error('Synthetic private detail');
      installed++;
      return { commit: latest, subject: approved.latestSubject, installedAt: backup.createdAt!, startFailed: false };
    },
    overview: async () => ({ version: null, whatsappConnected: null, uptimeSeconds: null, lastUpdate: null }),
  });
  assert.equal((await controller.status()).updateCheckedAt, null);
  assert.equal((await controller.status()).updateProgress, null);
  await assert.rejects(controller.action('apply-update', latest), /Verifique/);
  assert.match((await controller.action('check-update')).message, /disponível/);
  let checkedAt = (await controller.status()).updateCheckedAt;
  assert.ok(checkedAt && Number.isFinite(Date.parse(checkedAt)));
  await assert.rejects(controller.action('apply-update', current), /Verifique/);
  await assert.rejects(controller.action('apply-update', latest));
  const failed = (await controller.status()).updateProgress;
  assert.deepEqual([failed?.state, failed?.stage], ['failed', 3]);
  assert.doesNotMatch(failed?.error ?? '', /private detail/);
  installFails = false;
  await controller.action('check-update');
  checkedAt = (await controller.status()).updateCheckedAt;
  const { message, startFailed } = await controller.action('apply-update', latest);
  const done = (await controller.status()).updateProgress;
  assert.equal(done?.state, 'done');
  assert.ok(done?.finishedAt);
  assert.match(message, /Atualização concluída.*instalado e validado — Melhora a consulta de pneus/);
  assert.equal(startFailed, false);
  assert.equal((await controller.status()).activities.at(-1)?.message, message);
  assert.equal((await controller.status()).update?.available, false);
  githubUnavailable = true;
  await assert.rejects(controller.action('check-update'), /GitHub failure/);
  assert.equal((await controller.status()).updateCheckedAt, checkedAt);
  assert.equal((await controller.status()).update, null);
  assert.equal(installed, 1);
});
