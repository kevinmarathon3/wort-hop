import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { HubError, MAX_FILE_BYTES } from '../dist/family-hub/github.mjs';
import { createAuth } from './auth.mjs';
import { createGitStore } from './git-store.mjs';
import { CALENDAR_PATH, CALENDAR_ROOT, createCloudCalendarService } from './calendar.mjs';

const ROUTE = /^\/v1\/entries\/([a-f0-9-]+)$/;
const BODY_LIMIT = MAX_FILE_BYTES * 2;
const readConfig = path => readFile(path, 'utf8').then(JSON.parse);

function send(response, status, data = null) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(data === null ? undefined : JSON.stringify(data));
}

async function body(request, limit) {
  if ((request.headers['content-type'] ?? '').split(';')[0] !== 'application/json') {
    throw new HubError('invalidJson', 415);
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > limit) {
      request.resume();
      throw new HubError('tooLarge', 413);
    }
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError();
    return value;
  } catch {
    throw new HubError('invalidJson', 400);
  }
}

export function createFamilyHubServer({ origin, auth, storage, push, calendar }) {
  if (typeof origin !== 'string' || new URL(origin).origin !== origin) throw new TypeError('Invalid Family Hub origin.');
  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Vary', 'Origin');
    const { method, url, headers } = request;
    if (method === 'GET' && ['/healthz', '/v1/healthz'].includes(url)) {
      return send(response, 200, { ready: true });
    }
    if (url.startsWith(CALENDAR_ROOT)) {
      const match = CALENDAR_PATH.exec(url);
      try {
        if (!calendar || !match || !['GET', 'HEAD'].includes(method) || !await calendar.accepts(match[1])) {
          return send(response, 404);
        }
        const content = method === 'GET' ? await calendar.feed() : undefined;
        response.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8' });
        return response.end(content);
      } catch {
        console.error('Family Hub calendar feed failed.');
        return send(response, 503);
      }
    }
    if (method === 'POST' && url === '/internal/push') {
      if (!push || !await push.authorize(headers.authorization)) return send(response, 403, { error: 'accessDenied' });
      try {
        return send(response, 200, await push.dispatch());
      } catch {
        console.error('Family Hub push dispatch failed.');
        return send(response, 503, { error: 'pushDeliveryFailed' });
      }
    }
    const allowedOrigin = headers.origin === origin;
    const sameOriginClient = headers.origin === undefined && headers['x-family-hub-client'] === 'web';
    if (!allowedOrigin && !sameOriginClient) return send(response, 403, { error: 'accessDenied' });
    if (allowedOrigin) response.setHeader('Access-Control-Allow-Origin', origin);
    if (allowedOrigin && method === 'OPTIONS' && url.startsWith('/v1/')) {
      response.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Family-Hub-Client');
      response.setHeader('Access-Control-Max-Age', '300');
      return send(response, 204);
    }

    try {
      if (method === 'POST' && url === '/v1/session') {
        const { username, password } = await body(request, 4096);
        const result = await auth.login(username, password);
        if (result.error === 'loginLimited') response.setHeader('Retry-After', '60');
        return send(response, result.error ? (result.error === 'loginLimited' ? 429 : 401) : 200, result);
      }
      const session = auth.verify(headers.authorization);
      if (!session) return send(response, 401, { error: 'unauthorized' });
      if (method === 'DELETE' && url === '/v1/session') {
        auth.logout(headers.authorization);
        return send(response, 204);
      }
      if (push && url === '/v1/push' && method === 'GET') {
        return send(response, 200, { publicKey: push.publicKey });
      }
      if (push && url === '/v1/push' && method === 'PUT') {
        await push.subscribe(await body(request, 4096));
        return send(response, 204);
      }
      if (push && url === '/v1/push' && method === 'DELETE') {
        await push.remove((await body(request, 4096)).endpoint);
        return send(response, 204);
      }
      if (push && url === '/v1/push/test' && method === 'POST') {
        await push.test((await body(request, 4096)).endpoint);
        return send(response, 204);
      }
      if (url === '/v1/calendar') {
        if (!calendar) return send(response, 503, { error: 'calendarUnavailable' });
        if (method === 'GET') return send(response, 200, await calendar.status(session.username));
        if (method === 'POST') return send(response, 201, await calendar.create(session.username));
        if (method === 'DELETE') {
          await calendar.revoke(session.username);
          return send(response, 204);
        }
      }
      if (method === 'GET' && url === '/v1/planner') {
        try {
          return send(response, 200, await storage.load());
        } catch (error) {
          if (error instanceof HubError && error.code === 'githubError') {
            return send(response, 503, { error: 'plannerUnavailable' });
          }
          throw error;
        }
      }
      if (method === 'PUT' && url === '/v1/settings') {
        const { family, sha } = await body(request, BODY_LIMIT);
        return send(response, 200, { sha: await storage.saveFamily(family, sha) });
      }
      const match = ROUTE.exec(url);
      if (match && method === 'PUT') {
        const { entry, sha } = await body(request, BODY_LIMIT);
        if (entry?.id !== match[1]) throw new HubError('invalidEntry', 400);
        return send(response, 200, { sha: await storage.saveEntry(entry, sha) });
      }
      if (match && method === 'DELETE') {
        const { sha } = await body(request, 1024);
        await storage.deleteEntry(match[1], sha);
        return send(response, 204);
      }
      return send(response, 404, { error: 'accessDenied' });
    } catch (error) {
      if (error instanceof HubError) return send(response, error.status || 503, { error: error.code });
      if (error instanceof TypeError && ['invalidEntry', 'invalidFamily'].includes(error.message)) {
        return send(response, method === 'GET' ? 503 : 400, { error: error.message });
      }
      console.error('Family Hub request failed.');
      return send(response, 503, { error: 'githubError' });
    }
  });
  server.requestTimeout = 30000;
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const origin = process.env.FAMILY_HUB_ORIGIN || 'https://kevinmarathon3.github.io';
  const config = await readConfig(process.env.FAMILY_HUB_AUTH_FILE || '/run/family-hub/auth/config.json');
  const privateKey = await readFile(process.env.FAMILY_HUB_KEY_FILE || '/run/family-hub/github/id_ed25519');
  const storage = await createGitStore({
    remote: 'ssh://git@ssh.github.com:443/kevinmarathon3/family-hub-data.git',
    privateKey, knownHosts: fileURLToPath(new URL('./known_hosts', import.meta.url))
  });
  const bucket = process.env.FAMILY_HUB_PUSH_BUCKET;
  let push;
  if (bucket) {
    const { createCloudPushService } = await import('./push.mjs');
    push = createCloudPushService({ bucket, storage, audience: process.env.FAMILY_HUB_PUSH_AUDIENCE,
      scheduler: process.env.FAMILY_HUB_PUSH_SCHEDULER,
      config: await readConfig(process.env.FAMILY_HUB_PUSH_FILE || '/run/family-hub/push/config.json') });
  }
  const calendarOrigin = process.env.FAMILY_HUB_CALENDAR_ORIGIN;
  const calendar = bucket && calendarOrigin ? createCloudCalendarService({ bucket, origin: calendarOrigin, storage }) : undefined;
  const server = createFamilyHubServer({ origin, auth: createAuth(config), storage, push, calendar });
  server.listen(Number(process.env.PORT || 8080), '0.0.0.0', () => console.log('Family Hub API ready.'));
}
