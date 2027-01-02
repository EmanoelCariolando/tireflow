import assert from 'node:assert/strict';
import { readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('the group hears each update once, in the daytime, and only what is new', async (t) => {
  assert.equal(process.env.NODE_ENV, 'test');
  assert.equal(path.dirname(process.cwd()), path.resolve(os.tmpdir()));
  const { default: env } = await import('../src/config/env.js');
  const { GROUP_NEWS_STATE_PATH } = await import('../src/config/appPaths.js');
  const { GROUP_NEWS } = await import('../src/services/groupNewsCatalog.js');
  const { sendGroupNewsIfDue } = await import('../src/services/groupNewsService.js');
  const { NotificationTimeoutError } = await import('../src/services/notificationService.js');
  const { whatsappClient } = await import('../src/whatsapp/client.js');
  await rm(GROUP_NEWS_STATE_PATH, { force: true });
  t.after(() => rm(GROUP_NEWS_STATE_PATH, { force: true }));

  const messages: Array<{ to: string; text: string }> = [];
  let failure: Error | null = null;
  t.mock.method(whatsappClient, 'sendMessage', async (to: string, text: string) => {
    if (failure) throw failure;
    messages.push({ to, text });
    return {};
  });
  const errors = t.mock.method(console, 'error', () => undefined);
  const day = new Date('2027-01-04T13:00:00Z');
  const news = Array.from({ length: 7 }, (_, index) => ({ id: `n${index}`, text: `Novidade ${index}` }));

  await sendGroupNewsIfDue(new Date('2027-01-04T02:00:00Z'), news.slice(0, 1));
  assert.deepEqual(messages, [], 'an update at 23:00 waits for the morning');

  failure = new Error('offline');
  await sendGroupNewsIfDue(day, news.slice(0, 1));
  failure = null;
  await Promise.all([sendGroupNewsIfDue(day, news.slice(0, 1)), sendGroupNewsIfDue(day, news.slice(0, 1))]);
  await sendGroupNewsIfDue(day, news.slice(0, 1));
  assert.deepEqual(messages, [{ to: env.whatsappOfficialGroupId, text: '🆕 *TIREFLOW ATUALIZADO*\n\n*O que mudou:*\n• Novidade 0' }]);

  await sendGroupNewsIfDue(day, news);
  assert.equal(messages.length, 2);
  assert.deepEqual(messages[1]!.text.match(/Novidade \d/g), [2, 3, 4, 5, 6].map((index) => `Novidade ${index}`));
  await sendGroupNewsIfDue(day, news);
  assert.equal(messages.length, 2, 'an update without news for the group stays silent');

  failure = new NotificationTimeoutError('slow');
  const late = [...news, { id: 'late', text: 'Demorou' }];
  await sendGroupNewsIfDue(day, late);
  failure = null;
  await sendGroupNewsIfDue(day, late);
  assert.equal(messages.length, 2, 'a message that may have arrived is not repeated');
  assert.ok((JSON.parse(await readFile(GROUP_NEWS_STATE_PATH, 'utf8')) as string[]).includes('late'));

  const before = errors.mock.callCount();
  await writeFile(GROUP_NEWS_STATE_PATH, '{}');
  await sendGroupNewsIfDue(day, news);
  assert.equal(messages.length, 2);
  assert.equal(errors.mock.callCount(), before + 1);

  assert.equal(new Set(GROUP_NEWS.map(({ id }) => id)).size, GROUP_NEWS.length);
});
