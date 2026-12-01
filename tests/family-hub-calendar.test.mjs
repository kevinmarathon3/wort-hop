import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createCalendarService, renderCalendar } from '../family-hub-server/calendar.mjs';
import { createFamilyHubServer } from '../family-hub-server/server.mjs';

const origin = 'https://family-hub-bb.web.app';
const updatedAt = '2026-12-01T02:30:00Z';
const now = () => new Date('2026-12-02T02:30:00Z');
const rows = (...entries) => entries.map(entry => ({ entry }));
const item = (id, type, dueDate, options = {}) => ({
  id, type, dueDate, title: id, updatedAt, status: 'open', completedOccurrences: [], ...options
});

test('calendar exports pending Mexico City occurrences and confirmed Activo slots with minimal metadata', () => {
  const long = 'Iñaki; Ale, ☀️ '.repeat(8) + '\r\nATTENDEE: injected';
  const appointment = item('appointment', 'appointment', '2026-12-05', {
    title: long, dueTime: '15:30', details: 'PRIVATE APPOINTMENT DETAILS'
  });
  const task = item('task', 'task', '2026-12-01');
  const recurring = item('swim', 'reminder', '2026-12-05', {
    dueTime: '10:00', recurrence: { frequency: 'weekly', interval: 1, until: '2026-12-26' },
    completedOccurrences: [{ date: '2026-12-12' }]
  });
  const pass = { memberId: 'one', date: '2026-12-08', time: '10:00', reference: 'PRIVATE BOOKING REFERENCE' };
  const done = item('activo', 'note', null, {
    status: 'done', activo: { confirmations: [pass, { ...pass, memberId: 'two' }] }
  });
  const pending = item('pending-pass', 'note', '2026-12-08', { activo: { confirmations: [] } });
  const feed = renderCalendar(rows(appointment, task, recurring, done, pending,
    item('completed-task', 'task', '2026-12-01', { status: 'done' }),
    item('undated-task', 'task', null), item('shopping', 'shopping', '2026-12-01'),
    item('note', 'note', '2026-12-01'), item('far-future', 'task', '2027-04-01')), now());

  assert.ok(feed.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.ok(feed.endsWith('END:VCALENDAR\r\n'));
  const lines = feed.split('\r\n');
  assert.ok(lines.every(line => Buffer.byteLength(line) <= 75));
  assert.equal(lines.filter(line => line === 'BEGIN:VEVENT').length, 6);
  assert.equal(lines.filter(line => line === 'DTSTART:20261208T160000Z').length, 1);
  assert.ok(lines.includes('DTSTART;VALUE=DATE:20261201'));
  assert.ok(lines.includes('DTSTART:20261205T213000Z'));
  assert.ok(lines.includes('UID:swim-2026-12-19@family-hub'));
  assert.ok(lines.includes('UID:swim-2026-12-26@family-hub'));
  assert.ok(!lines.some(line => line.startsWith('ATTENDEE:')));
  assert.ok(feed.replace(/\r\n /g, '').includes('SUMMARY:' +
    'Iñaki\\; Ale\\, ☀️ '.repeat(8) + '\\nATTENDEE: injected'));
  assert.doesNotMatch(feed, /PRIVATE|completed-task|undated-task|pending-pass|far-future|swim-2026-12-12/);
  assert.match(renderCalendar(rows({ ...appointment, dueDate: '2026-12-06' }), now()), /UID:appointment@family-hub/);
});

test('calendar links are isolated, follow planner edits, and require an active token', async context => {
  let state = { generation: 0, data: {} };
  let entries = rows(item('task', 'task', '2026-12-01', { title: 'Initial title' }));
  let plannerReads = 0;
  const storage = { load() { plannerReads++; return { entries }; } };
  const calendar = createCalendarService({ origin, storage, now, state: {
    load: () => structuredClone(state),
    save(snapshot) {
      if (snapshot.generation !== state.generation) throw Object.assign(new Error(), { code: 412 });
      state = { generation: state.generation + 1, data: snapshot.data };
    }
  } });
  const server = createFamilyHubServer({ origin, storage, calendar, auth: { verify(value) {
    const username = { 'Bearer first': 'test-one', 'Bearer second': 'test-two' }[value];
    return username ? { username } : null;
  } } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const settings = (method = 'GET', session) => fetch(base + '/v1/calendar', { method,
    headers: { 'X-Family-Hub-Client': 'web', ...(session ? { Authorization: 'Bearer ' + session } : {}) } });
  const feed = (url, method) => fetch(base + new URL(url).pathname, { method });

  assert.equal((await settings()).status, 401);
  assert.equal((await settings('POST')).status, 401);
  assert.equal((await settings('DELETE')).status, 401);
  assert.deepEqual(await (await settings('GET', 'first')).json(), { active: false });
  assert.equal((await feed(origin + '/calendar/feed/' + '0'.repeat(43) + '.ics')).status, 404);
  const [first, second] = await Promise.all(['first', 'second'].map(async session => {
    const result = await settings('POST', session);
    assert.equal(result.status, 201);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    return (await result.json()).url;
  }));
  assert.notEqual(first, second);
  assert.deepEqual(Object.keys(state.data).sort(), ['test-one', 'test-two']);
  for (const url of [first, second]) {
    assert.match(url, /\/[A-Za-z0-9_-]{43}\.ics$/);
    assert.ok(!JSON.stringify(state.data).includes(url.slice(-47, -4)));
  }
  assert.deepEqual(await (await settings('GET', 'first')).json(), { active: true });
  assert.equal((await feed(first, 'HEAD')).status, 200);
  assert.equal((await feed(first, 'PUT')).status, 404);
  assert.equal(plannerReads, 0);
  const current = await feed(first);
  assert.equal(current.headers.get('content-type'), 'text/calendar; charset=utf-8');
  assert.equal(current.headers.get('cache-control'), 'no-store');
  assert.match(await current.text(), /SUMMARY:Initial title/);
  entries = rows({ ...entries[0].entry, title: 'Updated title', status: 'in_progress' });
  assert.match(await (await feed(first)).text(), /SUMMARY:Updated title/);
  entries = rows({ ...entries[0].entry, status: 'done' });
  assert.doesNotMatch(await (await feed(first)).text(), /BEGIN:VEVENT/);

  const replacement = (await (await settings('POST', 'first')).json()).url;
  assert.equal((await feed(first)).status, 404);
  assert.equal((await feed(replacement)).status, 200);
  assert.equal((await settings('DELETE', 'first')).status, 204);
  assert.equal((await feed(replacement)).status, 404);
  assert.equal((await feed(second)).status, 200);
  assert.deepEqual(await (await settings('GET', 'second')).json(), { active: true });
});
