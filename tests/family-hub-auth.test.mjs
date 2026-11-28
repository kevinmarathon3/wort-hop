import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { buildLoginConfig, createAuth } from '../family-hub-server/auth.mjs';
import { createGitStore } from '../family-hub-server/git-store.mjs';
import { createFamilyHubServer } from '../family-hub-server/server.mjs';

const exec = promisify(execFile);
const members = ['user-one', 'user-two'];
const password = 'fictitious test password for local QA';
const id = '6336884e-f211-4d7d-b791-d2c58a85c7bc';
const sameFile = { message: 'Family Hub test', created: '2026-11-27T12:00:00.000Z' };
const family = { schemaVersion: 1, timeZone: 'America/Mexico_City', members: [{ id: 'member-1', name: '' }] };
const entry = {
  schemaVersion: 1, id, type: 'note', title: 'Local test', details: '', dueDate: null, dueTime: null, status: 'open',
  priority: 'normal', createdAt: sameFile.created, updatedAt: sameFile.created, completedAt: null, assigneeIds: [],
  list: '', projectId: null, recurrence: null, completedOccurrences: [], reminders: []
};

test('both usernames verify a shared password using separate salts and signed expiring sessions', async () => {
  const config = await buildLoginConfig(members, password);
  assert.notEqual(config.users[members[0]].salt, config.users[members[1]].salt);
  assert.notEqual(config.users[members[0]].digest, config.users[members[1]].digest);
  assert.ok(!JSON.stringify(config).includes(password));
  let time = 1000;
  const auth = createAuth(config, () => time);
  assert.deepEqual(await auth.login('unknown', password), { error: 'badLogin' });
  assert.deepEqual(await auth.login(members[1], 'wrong password'), { error: 'badLogin' });
  const one = await auth.login(members[0], password);
  const two = await auth.login(members[1], password);
  const bearer = token => 'Bearer ' + token;
  assert.equal(auth.verify(bearer(one.token))?.username, members[0]);
  assert.equal(auth.verify(bearer(two.token))?.username, members[1]);
  assert.equal(auth.verify(bearer('X' + one.token)), null);
  auth.logout(bearer(one.token));
  assert.equal(auth.verify(bearer(one.token)), null);
  time = two.expiresAt;
  assert.equal(auth.verify(bearer(two.token)), null);
});

test('password attempts are throttled', async () => {
  const auth = createAuth(await buildLoginConfig(members, password));
  for (let count = 0; count < 7; count++) {
    assert.deepEqual(await auth.login(members[0], 'incorrect'), { error: 'badLogin' });
  }
  assert.deepEqual(await auth.login(members[0], 'incorrect'), { error: 'loginLimited' });
  assert.ok((await auth.login(members[1], password)).token);
});

test('the two-account API enforces sessions and preserves concurrent GitHub data', async context => {
  const root = await mkdtemp(join(tmpdir(), 'family-hub-auth-test-'));
  const remote = join(root, 'remote');
  const seed = join(root, 'seed');
  context.after(() => rm(root, { recursive: true, force: true }));
  await exec('git', ['init', '--quiet', '--bare', '--initial-branch=main', remote]);
  await exec('git', ['init', '--quiet', '--initial-branch=main', seed]);
  await writeFile(join(seed, 'family.json'), JSON.stringify(family));
  await exec('git', ['-C', seed, 'add', 'family.json']);
  await exec('git', ['-C', seed, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--quiet', '-m', sameFile.message]);
  await exec('git', ['-C', seed, 'push', '--quiet', remote, 'main']);
  const store = await createGitStore({ remote });
  const other = await createGitStore({ remote });
  const origin = 'https://family-hub-bb.web.app';
  const auth = createAuth(await buildLoginConfig(members, password));
  const server = createFamilyHubServer({ origin, auth, storage: store });
  context.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await Promise.all([store.close(), other.close()]);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const api = (path, { method = 'GET', token, value, from = origin, frontend = false } = {}) =>
    fetch(base + '/v1/' + path, {
      method, headers: { ...(from ? { Origin: from } : {}), ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(frontend ? { 'X-Family-Hub-Client': 'web' } : {}),
        ...(value ? { 'Content-Type': 'application/json' } : {}) },
      body: value ? JSON.stringify(value) : undefined
    });

  assert.equal((await api('planner', { from: 'https://other.invalid', frontend: true })).status, 403);
  assert.equal((await api('planner')).status, 401);
  assert.equal((await api('planner', { from: null })).status, 403);
  assert.equal((await api('planner', { from: null, frontend: true })).status, 401);
  assert.deepEqual(await (await api('healthz', { from: null })).json(), { ready: true });
  const preflight = await api('planner', { method: 'OPTIONS' });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
  const denied = await api('session', { method: 'POST', value: { username: members[0], password: 'wrong' } });
  assert.deepEqual(await denied.json(), { error: 'badLogin' });
  const login = await api('session', { method: 'POST', value: { username: members[1], password } });
  assert.equal(login.status, 200);
  const { token } = await login.json();
  const read = await api('planner', { token, from: null, frontend: true });
  assert.equal(read.headers.get('cache-control'), 'no-store');
  const snapshot = await read.json();
  assert.deepEqual(snapshot.family, family);
  assert.deepEqual(snapshot.entries, []);
  const updateFamily = { ...family, members: [{ id: 'member-1', name: 'Familia' }] };
  const savedFamily = await api('settings', { method: 'PUT', token, value: { family: updateFamily, sha: snapshot.familySha } });
  assert.equal(savedFamily.status, 200);
  const path = 'entries/' + id;
  const created = await api(path, { method: 'PUT', token, value: { entry } });
  assert.equal(created.status, 200);
  const { sha } = await created.json();
  assert.deepEqual((await other.load()).entries, [{ sha, entry }]);
  const second = { ...entry, title: 'A change made by ChatGPT' };
  const updatedSha = await other.saveEntry(second, sha);
  const conflict = await api(path, { method: 'PUT', token, value: { entry: { ...entry, title: 'Stale rewrite' }, sha } });
  assert.equal(conflict.status, 409);
  assert.deepEqual((await store.load()).entries, [{ sha: updatedSha, entry: second }]);
  const removed = await api(path, { method: 'DELETE', token, value: { sha: updatedSha } });
  assert.equal(removed.status, 204);
  assert.deepEqual((await other.load()).entries, []);
  assert.deepEqual((await other.load()).family, updateFamily);
  const loggedOut = await api('session', { method: 'DELETE', token });
  assert.equal(loggedOut.status, 204);
  assert.equal((await api('planner', { token })).status, 401);
});
