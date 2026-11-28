import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createPushService, parsePushDevice, pushEvents } from '../family-hub-server/push.mjs';
import { createFamilyHubServer } from '../family-hub-server/server.mjs';
import { activoAppointments, validateEntry } from '../dist/family-hub/model.mjs';

const now = Date.parse('2026-11-28T15:15:00Z');
const validDevice = {
  language: 'es',
  subscription: { endpoint: 'https://web.push.apple.com/subscription-id', keys: {
    auth: Buffer.alloc(16, 1).toString('base64url'),
    p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url')
  } }
};
const appointment = { id: 'example', type: 'appointment', dueDate: '2026-11-21', dueTime: '10:00',
  recurrence: { frequency: 'weekly', interval: 1, until: '2026-12-19' }, status: 'open',
  completedOccurrences: [], reminders: [] };
const response = { id: 'request', type: 'note', dueDate: null, dueTime: null, reminders: [], status: 'done',
  updatedAt: '2026-11-28T15:10:00Z', chatgptRequest: { response: 'Private result' } };
const rows = (...entries) => entries.map(entry => ({ entry }));

test('push registration rejects non-provider endpoints and malformed payload keys', () => {
  assert.deepEqual(parsePushDevice(validDevice), validDevice);
  for (const endpoint of ['https://192.0.2.1/', 'https://web.push.apple.com.example.net/',
    'https://user@web.push.apple.com/', 'https://web.push.apple.com:8443/', 'http://web.push.apple.com/']) {
    assert.throws(() => parsePushDevice({ ...validDevice, subscription: { ...validDevice.subscription, endpoint } }),
      error => error.code === 'invalidPushSubscription');
  }
  assert.throws(() => parsePushDevice({ ...validDevice, subscription: { ...validDevice.subscription, keys: {} } }),
    error => error.code === 'invalidPushSubscription');
});

test('push picks the due recurrence and new request update without including family content', () => {
  const notified = pushEvents(rows(appointment, response), now);
  assert.deepEqual(notified, [
    { id: 'example:2026-11-28:10:00', at: Date.parse('2026-11-28T15:00:00Z'), kind: 'reminder' },
    { id: 'request:2026-11-28T15:10:00Z', at: Date.parse('2026-11-28T15:10:00Z'), kind: 'request' }
  ]);
  assert.deepEqual(pushEvents(rows({ ...appointment, completedOccurrences: [{ date: '2026-11-28' }] }), now), []);
  assert.deepEqual(pushEvents(rows({ ...appointment, reminders: [{ id: 'configured', offsetMinutes: 15 }] }), now), []);
  assert.equal(pushEvents(rows({ ...appointment, reminders: [{ id: 'configured', offsetMinutes: 15 }] }),
    Date.parse('2026-11-28T15:46:00Z'))[0].kind, 'reminder');
});

test('Activo alerts at booking time and exposes only confirmed passes as agenda appointments', () => {
  const timestamp = '2026-11-27T16:00:00Z';
  const request = validateEntry({
    id: '88714074-ef3f-44c0-bec3-c11c19344c12', schemaVersion: 1, type: 'note', title: 'Activo test',
    details: '', createdAt: timestamp, updatedAt: timestamp, dueDate: null, dueTime: null, priority: 'normal', status: 'open',
    assigneeIds: ['person-1', 'person-2'], list: '', projectId: null, recurrence: null, completedAt: null,
    completedOccurrences: [], reminders: [], activo: { visitDate: '2026-12-05', preferredTime: '10:00',
      openDate: '2026-11-28', openTime: '09:05', confirmations: [] }
  });
  assert.deepEqual(activoAppointments(request), []);
  assert.deepEqual(pushEvents(rows(request), now).map(event => event.kind), ['activo']);
  const first = { memberId: 'person-1', date: '2026-12-05', time: '10:00', reference: '', confirmedAt: timestamp };
  const partial = validateEntry({ ...request, status: 'in_progress', activo: { ...request.activo, confirmations: [first] } });
  assert.deepEqual(activoAppointments(partial).map(entry => entry.assigneeIds), [['person-1']]);
  assert.deepEqual(pushEvents(rows(partial), now).map(event => event.kind), ['activo']);
  const both = validateEntry({ ...partial, status: 'done', completedAt: timestamp,
    activo: { ...partial.activo, confirmations: [first, { ...first, memberId: 'person-2' }] } });
  assert.deepEqual(activoAppointments(both).map(entry => entry.assigneeIds), [['person-1', 'person-2']]);
  assert.deepEqual(pushEvents(rows(both), now), []);
  assert.deepEqual(pushEvents(rows(both), Date.parse('2026-12-05T15:10:00Z')).map(event => event.kind), ['reminder']);
  const split = { ...both, activo: { ...both.activo, confirmations: [first, { ...first, memberId: 'person-2', time: '10:20' }] } };
  assert.deepEqual(activoAppointments(validateEntry(split)).map(entry => entry.dueTime), ['10:00', '10:20']);
  assert.throws(() => validateEntry({ ...request, activo: { ...request.activo, openDate: '2026-12-06' } }), /invalidEntry/);
  assert.throws(() => validateEntry({ ...partial, activo: { ...partial.activo, confirmations: [first, first] } }), /invalidEntry/);
});

test('push dispatch deduplicates deliveries, respects opt-out and requires scheduler authorization', async context => {
  const state = { devices: {} };
  const deliveries = [];
  let clock = now - 60000;
  const storage = { load: () => ({ entries: rows(appointment, { ...response, updatedAt: new Date(now).toISOString() }) }) };
  const push = createPushService({
    state: { load: () => structuredClone(state), save: snapshot => Object.assign(state, snapshot) },
    storage, publicKey: 'public-test-key', now: () => clock,
    authorize: value => value === 'Bearer scheduler-test',
    deliver: (subscription, payload) => deliveries.push({ subscription, payload })
  });
  const auth = { verify: value => value === 'Bearer household-test' };
  const origin = 'https://family-hub-bb.web.app';
  const server = createFamilyHubServer({ origin, auth, storage, push });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = (path, method, token, body) => fetch(base + path, { method, headers: { Origin: origin,
    ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  assert.equal((await call('/v1/push', 'GET')).status, 401);
  assert.equal((await call('/v1/push', 'PUT', 'household-test', validDevice)).status, 204);
  const configure = await call('/v1/push', 'GET', 'household-test');
  assert.deepEqual(await configure.json(), { publicKey: 'public-test-key' });
  assert.equal((await call('/internal/push', 'POST', 'household-test')).status, 403);
  clock = now;
  const first = await call('/internal/push', 'POST', 'scheduler-test');
  assert.deepEqual(await first.json(), { delivered: 1, failed: 0 });
  assert.equal(deliveries.length, 1);
  assert.deepEqual(deliveries[0].payload.kinds, ['request']);
  assert.equal(deliveries[0].payload.language, 'es');
  assert.equal(JSON.stringify(deliveries[0].payload).includes('Private result'), false);
  const repeated = await call('/internal/push', 'POST', 'scheduler-test');
  assert.deepEqual(await repeated.json(), { delivered: 0, failed: 0 });
  const body = { endpoint: validDevice.subscription.endpoint };
  assert.equal((await call('/v1/push/test', 'POST', 'household-test', body)).status, 204);
  assert.equal((await call('/v1/push/test', 'POST', 'household-test', body)).status, 429);
  assert.equal((await call('/v1/push', 'DELETE', 'household-test', body)).status, 204);
  assert.equal((await call('/v1/push/test', 'POST', 'household-test', body)).status, 404);
  assert.deepEqual(state.devices, {});
});
