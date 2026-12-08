import assert from 'node:assert/strict';
import test from 'node:test';
import { assertRuntimeEnvironment, validateEnvironment } from '../src/config/env.js';

function validEnvironment(): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'production',
    DATABASE_URL: 'file:./production.db',
    BRANCH_NAME: 'ATC PNEUS CONGO',
    WHATSAPP_OFFICIAL_GROUP_ID: '120363000000000000@g.us',
    BOSS_PRIVATE_NUMBER: '5583999999999',
    OWNER_PHONE: '5583999999999',
    DAILY_REPORT_TIME: '18:00',
    WHATSAPP_DEBUG: 'false',
    WHATSAPP_HEADLESS: 'true',
    ALLOW_PRIVATE_TEST_MODE: 'false',
    INVENTORY_LOCATIONS_ENABLED: 'false',
    LOG_TO_CONSOLE: 'false',
    BACKUP_ROOT: 'C:\\backups\\tireflowcongo_snapshots',
  };
}

test('accepts a complete production environment without exposing values', () => {
  assert.deepEqual(validateEnvironment(validEnvironment()), []);
});

test('validates the optional daily tips flag and two distinct local times', () => {
  const source = { ...validEnvironment(), DAILY_TIPS_ENABLED: 'true', DAILY_TIPS_TIMES: '10:30, 15:45' };
  assert.deepEqual(validateEnvironment(source), []);
  for (const times of ['08:30', '08:30,08:30', '25:30,14:00', '08:30,14:00,16:00']) {
    assert.ok(validateEnvironment({ ...source, DAILY_TIPS_TIMES: times }).some(error => error.startsWith('DAILY_TIPS_TIMES:')));
  }
  assert.ok(validateEnvironment({ ...source, DAILY_TIPS_ENABLED: 'sim' }).some(error => error.startsWith('DAILY_TIPS_ENABLED:')));
});

test('reports every missing required variable by name', () => {
  const errors = validateEnvironment({});
  for (const variableName of [
    'DATABASE_URL',
    'NODE_ENV',
    'BRANCH_NAME',
    'WHATSAPP_OFFICIAL_GROUP_ID',
    'BOSS_PRIVATE_NUMBER',
    'OWNER_PHONE',
    'DAILY_REPORT_TIME',
  ]) {
    assert.ok(errors.some((error) => error.startsWith(variableName)));
  }
});

for (const mode of ['true', ' TRUE ', 'talvez', '1', '0', '', '   ', undefined]) {
  test(`production refuses to start unless private test mode is explicitly false: ${JSON.stringify(mode)}`, () => {
    const source = validEnvironment();
    source.NODE_ENV = ' PRODUCTION ';
    if (mode === undefined) delete source.ALLOW_PRIVATE_TEST_MODE;
    else source.ALLOW_PRIVATE_TEST_MODE = mode;
    assert.ok(validateEnvironment(source).some(error => error.startsWith('ALLOW_PRIVATE_TEST_MODE:')));
    assert.throws(() => assertRuntimeEnvironment(source), /ALLOW_PRIVATE_TEST_MODE:.*false/);
  });
}

test('production accepts an explicit false with normalized casing and whitespace', () => {
  const source = validEnvironment();
  source.NODE_ENV = ' PRODUCTION ';
  source.ALLOW_PRIVATE_TEST_MODE = ' FALSE ';
  assert.doesNotThrow(() => assertRuntimeEnvironment(source));
});

for (const nodeEnv of ['development', ' DEVELOPMENT ', 'test', ' TEST ']) {
  test(`preserves private test mode outside production: ${JSON.stringify(nodeEnv)}`, () => {
    const source = validEnvironment();
    source.NODE_ENV = nodeEnv;
    source.ALLOW_PRIVATE_TEST_MODE = 'true';
    assert.doesNotThrow(() => assertRuntimeEnvironment(source));
  });
}

test('rejects malformed values in production', () => {
  const source = validEnvironment();
  source.ALLOW_PRIVATE_TEST_MODE = 'talvez';
  source.WHATSAPP_OFFICIAL_GROUP_ID = 'grupo-invalido';
  source.DAILY_REPORT_TIME = '25:90';
  source.LOG_TO_CONSOLE = 'talvez';
  source.INVENTORY_LOCATIONS_ENABLED = 'talvez';
  source.MONTHLY_REPORT_TIME = '25:90';
  source.MONTHLY_COMMISSION_PERCENT = 'cento e dez';
  const errors = validateEnvironment(source);
  assert.ok(errors.some((error) => error.startsWith('ALLOW_PRIVATE_TEST_MODE')));
  assert.ok(errors.some((error) => error.startsWith('WHATSAPP_OFFICIAL_GROUP_ID')));
  assert.ok(errors.some((error) => error.startsWith('DAILY_REPORT_TIME')));
  assert.ok(errors.some((error) => error.startsWith('LOG_TO_CONSOLE')));
  assert.ok(errors.some((error) => error.startsWith('INVENTORY_LOCATIONS_ENABLED')));
  assert.ok(errors.some((error) => error.startsWith('MONTHLY_REPORT_TIME')));
  assert.ok(errors.some((error) => error.startsWith('MONTHLY_COMMISSION_PERCENT')));
});

test('requires a valid commission percentage only when monthly reporting is enabled', () => {
  const source = validEnvironment();
  source.MONTHLY_REPORT_TIME = '08:00';
  assert.ok(
    validateEnvironment(source).some((error) =>
      error.startsWith('MONTHLY_COMMISSION_PERCENT')
    )
  );

  source.MONTHLY_COMMISSION_PERCENT = '2.5';
  assert.deepEqual(validateEnvironment(source), []);
});

test('rejects relative backup root in production', () => {
  const source = validEnvironment();
  source.BACKUP_ROOT = 'backups';
  const errors = validateEnvironment(source);
  assert.ok(errors.some((error) => error.startsWith('BACKUP_ROOT')));
});
