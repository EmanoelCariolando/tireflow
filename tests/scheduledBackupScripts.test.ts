import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const runner = readFileSync(
  path.join(process.cwd(), 'scripts', 'run-scheduled-backup.ps1'),
  'utf8'
);
const installer = readFileSync(
  path.join(process.cwd(), 'scripts', 'install-daily-backup-task.ps1'),
  'utf8'
);
const remover = readFileSync(
  path.join(process.cwd(), 'scripts', 'remove-daily-backup-task.ps1'),
  'utf8'
);

test('scheduled backup validates branch and external destination without controlling services', () => {
  assert.match(runner, /ExpectedBranchName/);
  assert.match(runner, /BRANCH_NAME/);
  assert.match(runner, /BACKUP_ROOT/);
  assert.match(runner, /NODE_ENV=production/);
  assert.match(runner, /Get-Service -Name \$ServiceName/);
  assert.doesNotMatch(runner, /Stop-Service/);
  assert.doesNotMatch(runner, /Start-Service/);
  assert.doesNotMatch(runner, /WaitForStatus/);
  assert.doesNotMatch(runner, /Stop-Process/);
  assert.doesNotMatch(runner, /Get-Service\s*\|/);
});

test('scheduled backup uses the live database snapshot and verifies its result', () => {
  assert.match(runner, /dist\\database\\backup\.js/);
  assert.match(runner, /backup ao vivo/);
  assert.match(runner, /\^\\\[BACKUP_PATH\\\]\\s\+/);
  assert.match(runner, /backup-manifest\.json/);
  assert.match(runner, /manifest\.branchName/);
  assert.match(runner, /exit 1/);
});

test('task installer runs daily as SYSTEM and rejects accidental replacement', () => {
  assert.match(installer, /New-ScheduledTaskTrigger -Daily/);
  assert.match(installer, /UserId 'SYSTEM'/);
  assert.match(installer, /LogonType ServiceAccount/);
  assert.match(installer, /RunLevel Highest/);
  assert.match(installer, /MultipleInstances IgnoreNew/);
  assert.match(installer, /StartWhenAvailable/);
  assert.match(installer, /\$existingTask -and -not \$Replace/);
  assert.match(installer, /ExecutionTimeLimit \(New-TimeSpan -Minutes 30\)/);
});

test('scheduled backup scripts support Windows PowerShell 5.1 path validation', () => {
  for (const script of [runner, installer]) {
    assert.match(script, /Test-IsFullyQualifiedWindowsPath/);
    assert.doesNotMatch(script, /IsPathFullyQualified/);
  }
  assert.doesNotMatch(remover, /IsPathFullyQualified/);
});

test('task removal is explicit and preserves all operational files', () => {
  assert.match(remover, /ConfirmRemoval/);
  assert.match(remover, /Unregister-ScheduledTask/);
  assert.doesNotMatch(remover, /Remove-Item/);
  assert.doesNotMatch(remover, /Remove-Service/);
});

test('a warning printed by the backup does not kill it halfway', { skip: process.platform !== 'win32' }, () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tireflow-scheduled-'));
  try {
    const project = path.join(root, 'project');
    const backup = path.join(root, 'backups', 'one');
    mkdirSync(path.join(project, 'dist', 'database'), { recursive: true });
    mkdirSync(backup, { recursive: true });
    writeFileSync(path.join(project, '.env'), `BRANCH_NAME="LOJA TESTE"\nNODE_ENV=production\nBACKUP_ROOT="${path.join(root, 'backups')}"\n`);
    // Stand-in for the retention warning about copies from before a migration, followed by the lock release.
    writeFileSync(path.join(project, 'dist', 'database', 'backup.js'), `
      const fs = require('node:fs');
      console.warn('aviso da retencao');
      setTimeout(() => {
        fs.writeFileSync(${JSON.stringify(path.join(root, 'released'))}, '');
        fs.writeFileSync(${JSON.stringify(path.join(backup, 'backup-manifest.json'))}, '{"branchName":"LOJA TESTE"}');
        console.log('[BACKUP_PATH] ' + ${JSON.stringify(backup)});
      }, 1500);
    `);
    const result = spawnSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
      '-File', path.join(process.cwd(), 'scripts', 'run-scheduled-backup.ps1'), '-ServiceName', 'EventLog',
      '-ProjectDirectory', project, '-ExpectedBranchName', 'LOJA TESTE', '-NodePath', process.execPath],
      { encoding: 'utf8', timeout: 60000 });
    const log = readFileSync(path.join(project, 'logs', 'scheduled-backup.log'), 'utf8');
    assert.equal(existsSync(path.join(root, 'released')), true, log);
    assert.equal(result.status, 0, log);
    assert.match(log, /aviso da retencao/);
    assert.match(log, /finalizada com sucesso/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
