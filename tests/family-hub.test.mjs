import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  ZONE, addDays, addMonths, monday, nextPending, occurrenceReminder, occurrencesBetween, today,
  toggleCompletion, validateEntry, validateFamily, wallTime
} from '../dist/family-hub/model.mjs';
import { GitHubStore } from '../dist/family-hub/github.mjs';

const id = '047fa88a-175e-4569-ba59-db1170ce37ad';
const reminderId = '32e63f2b-4845-45ae-8c15-ec3c13bb5943';
const stamp = '2026-11-26T18:00:00Z';
const entry = {
  schemaVersion: 1, id, type: 'task', title: 'Revisión ☀', details: '<b>text</b>', dueDate: '2026-11-28',
  dueTime: '18:00', priority: 'high', status: 'open', list: '', projectId: null, recurrence: null,
  createdAt: stamp, updatedAt: stamp, completedAt: null, assigneeIds: ['member-1'],
  completedOccurrences: [], reminders: []
};
const family = { schemaVersion: 1, timeZone: ZONE, members: [{ id: 'member-1', name: 'Familia' }] };

test('Mexico City dates and local time remain independent of the computer timezone', () => {
  assert.equal(today(new Date('2026-11-28T05:59:59Z')), '2026-11-27');
  assert.equal(today(new Date('2026-11-28T06:00:00Z')), '2026-11-28');
  assert.equal(wallTime('2026-07-19', '18:00').toISOString(), '2026-07-20T00:00:00.000Z');
  assert.equal(wallTime('2020-07-19', '18:00').toISOString(), '2020-07-19T23:00:00.000Z');
  assert.equal(wallTime('2020-04-05', '02:30').toISOString(), '2020-04-05T08:30:00.000Z');
  assert.equal(monday('2026-11-29'), '2026-11-23');
  assert.equal(addMonths('2027-01-31', 1), '2027-02-28');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

test('anchored recurring dates handle short months, leap years, intervals and cutoffs', () => {
  const monthly = { ...entry, dueDate: '2028-01-31', recurrence: { frequency: 'monthly', interval: 1, until: '2028-03-31' } };
  assert.deepEqual(occurrencesBetween(monthly, '2028-02-01', '2028-08-31'), ['2028-02-29', '2028-03-31']);
  const yearly = { ...monthly, dueDate: '2028-02-29', recurrence: { frequency: 'yearly', interval: 1, until: null } };
  assert.deepEqual(occurrencesBetween(yearly, '2031-01-01', '2032-12-31'), ['2031-02-28', '2032-02-29']);
  const weekly = { ...entry, recurrence: { frequency: 'weekly', interval: 2, until: null } };
  assert.deepEqual(occurrencesBetween(weekly, '2026-11-29', '2026-12-26'), ['2026-12-12', '2026-12-26']);
  assert.equal(nextPending(weekly, '2026-11-29', '9999-12-31'), '2026-12-12');
});

test('completing one recurring item preserves the series and later reminders', () => {
  const recurring = { ...entry, recurrence: { frequency: 'weekly', interval: 1, until: null } };
  const reminder = { id: reminderId, offsetMinutes: 60, notifyAt: '2026-11-28T23:00:00Z' };
  recurring.reminders = [reminder];
  assert.equal(occurrenceReminder(reminder, recurring, '2026-12-05'), '2026-12-05T23:00:00.000Z');
  const updated = toggleCompletion(recurring, '2026-11-28', stamp);
  assert.equal(updated.status, 'open');
  assert.equal(updated.completedAt, null);
  assert.deepEqual(updated.completedOccurrences, [{ date: '2026-11-28', completedAt: stamp }]);
  assert.equal(nextPending(updated, '2026-11-28', '2026-12-31'), '2026-12-05');
  assert.deepEqual(toggleCompletion(updated, '2026-11-28', stamp), recurring);
  assert.deepEqual(validateEntry(updated), updated);
  assert.equal(toggleCompletion(entry, undefined, stamp).status, 'done');
});

test('validation rejects wrong file IDs, bad dates and inconsistent reminder timestamps', async () => {
  assert.throws(() => validateEntry(entry, reminderId), /invalidEntry/);
  assert.throws(() => validateEntry({ ...entry, dueDate: '2026-02-31' }), /invalidEntry/);
  assert.throws(() => validateEntry({ ...entry, status: 'done' }), /invalidEntry/);
  assert.throws(() => validateEntry({ ...entry, reminders: [{ id: reminderId, offsetMinutes: 0, notifyAt: stamp }] }), /invalidEntry/);
  assert.throws(() => validateFamily({ ...family, members: [...family.members, ...family.members] }), /invalidFamily/);
  const file = await readFile(new URL('../docs/family-hub/SCHEMA.md', import.meta.url), 'utf8');
  const example = JSON.parse(file.split('```json')[1].split('```')[0]);
  assert.deepEqual(validateEntry(example), example);
});

test('GitHub load uses an immutable tree and reads each distinct JSON blob', async () => {
  const calls = [];
  const manifest = { path: 'family.json', type: 'blob', mode: '100644', sha: 'a'.repeat(40) };
  const item = { path: 'entries/' + id + '.json', type: 'blob', mode: '100644', sha: 'b'.repeat(40) };
  const blob = (file, value) => ({ sha: file.sha, encoding: 'base64', content: Buffer.from(JSON.stringify(value)).toString('base64') });
  const base = 'https://api.github.com/repos/owner/repo';
  const store = new GitHubStore('owner/repo', 'fake_unit_test_token', async (url, options) => {
    calls.push([url, options]);
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    switch (url.slice(base.length)) {
      case '': return Response.json({ private: true, visibility: 'private', id: 42, full_name: 'owner/repo', default_branch: 'main' });
      case '/branches/main': return Response.json({ commit: { commit: { tree: { sha: 'tree-ref' } } } });
      case '/git/trees/tree-ref?recursive=1': return Response.json({ tree: [manifest, item], truncated: false });
      case '/git/blobs/' + manifest.sha: return Response.json(blob(manifest, family));
      case '/git/blobs/' + item.sha: return Response.json(blob(item, entry));
      default: assert.fail(url);
    }
  });
  const expected = { family, familySha: manifest.sha, entries: [{ entry, sha: item.sha }] };
  assert.deepEqual(await store.load(), expected);
  assert.deepEqual(await store.load(), expected);
  assert.equal(calls.filter(([url]) => url.includes('/git/blobs/')).length, 2);
  store.close();
  assert.equal(calls[0][1].signal.aborted, true);
});

test('writes send the edited file SHA and preserve Unicode without exposing record contents in commit subjects', async () => {
  const calls = [];
  const store = new GitHubStore('owner/repo', 'fake_unit_test_token', async (url, request) => {
    const body = request.body ? JSON.parse(request.body) : undefined;
    calls.push({ url, method: request.method, body });
    if (request.method === 'GET') {
      return Response.json({ private: true, visibility: 'private', id: 42, full_name: 'owner/repo', default_branch: 'main' });
    }
    if (body.sha === 'stale') return Response.json({}, { status: 409 });
    return Response.json({ content: { sha: 'new' } });
  });
  await assert.rejects(store.saveEntry(entry, 'stale'), { code: 'writeConflict' });
  assert.equal(await store.saveEntry(entry, 'original'), 'new');
  await store.deleteEntry(id, 'new');
  const writes = calls.filter(call => call.method !== 'GET');
  assert.equal(writes.length, 3);
  assert.equal(writes[1].body.sha, 'original');
  assert.equal(writes[1].body.branch, 'main');
  assert.ok(!writes[1].body.message.includes(entry.title));
  assert.ok(writes[1].url.endsWith('/contents/entries/' + id + '.json'));
  assert.equal(JSON.parse(Buffer.from(writes[1].body.content, 'base64').toString('utf8')).title, entry.title);
  assert.equal(writes[2].method, 'DELETE');
  assert.equal(writes[2].body.sha, 'new');
});

test('a public repository cannot be read as planner storage or written to', async () => {
  const calls = [];
  const store = new GitHubStore('owner/repo', 'fake_unit_test_token', async (url, options) => {
    calls.push([url, options.method]);
    return Response.json({ private: false, visibility: 'public' });
  });
  await assert.rejects(store.load(), { code: 'privateRequired' });
  await assert.rejects(store.saveEntry(entry, 'original'), { code: 'privateRequired' });
  assert.deepEqual(calls.map(call => call[1]), ['GET', 'GET']);
});

test('the default fetch retains the browser receiver', async context => {
  const fetch = context.mock.method(globalThis, 'fetch', function () {
    assert.equal(this, globalThis);
    return Promise.resolve(Response.json({ private: false, visibility: 'public' }));
  });
  const store = new GitHubStore('owner/repo', 'fake_unit_test_token');
  await assert.rejects(store.load(), { code: 'privateRequired' });
  assert.equal(fetch.mock.callCount(), 1);
});
