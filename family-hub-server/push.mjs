import { createHash } from 'node:crypto';
import { Storage } from '@google-cloud/storage';
import { OAuth2Client } from 'google-auth-library';
import { sendNotification } from 'web-push';
import { HubError } from '../dist/family-hub/github.mjs';
import { activoAppointments, addDays, isDone, occurrenceReminder, occurrencesBetween, today, wallTime } from '../dist/family-hub/model.mjs';

const WINDOW = 45 * 60 * 1000;
const DAY = 24 * 60 * 60 * 1000;
const MAX_DEVICES = 12;
const STATE = 'subscriptions.json';
const hash = value => createHash('sha256').update(value).digest('base64url');

function endpointOf(value) {
  try {
    if (typeof value !== 'string' || value.length > 2048) throw new Error();
    const url = new URL(value);
    const host = url.hostname;
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
        !(host === 'fcm.googleapis.com' || host.endsWith('.push.apple.com') ||
          host.endsWith('.push.services.mozilla.com'))) throw new Error();
    return url.href;
  } catch {
    throw new HubError('invalidPushSubscription', 400);
  }
}

export function parsePushDevice(value) {
  const endpoint = endpointOf(value?.subscription?.endpoint);
  const { auth, p256dh } = value.subscription.keys || {};
  const validKey = (key, length) => typeof key === 'string' && /^[A-Za-z0-9_-]+$/.test(key) &&
    Buffer.from(key, 'base64url').length === length;
  if (!validKey(auth, 16) || !validKey(p256dh, 65) || Buffer.from(p256dh, 'base64url')[0] !== 4) {
    throw new HubError('invalidPushSubscription', 400);
  }
  return { subscription: { endpoint, keys: { auth, p256dh } }, language: value.language === 'es' ? 'es' : 'en' };
}

export function pushEvents(entries, now) {
  const events = [];
  const from = addDays(today(new Date(now)), -1);
  const through = addDays(today(new Date(now)), 31);
  const add = (id, at, kind) => {
    if (at > now - WINDOW && at <= now) events.push({ id, at, kind });
  };
  for (const { entry } of entries) {
    const request = entry.activo;
    if (!request || entry.status === 'done') continue;
    const at = +wallTime(request.openDate, request.openTime);
    if (now <= +wallTime(request.visitDate, request.preferredTime || '23:59')) add(entry.id + ':activo:' + at, at, 'activo');
  }
  const dated = entries.flatMap(({ entry }) => entry.activo ? activoAppointments(entry) : [entry]);
  for (const entry of dated) {
    if (entry.chatgptRequest && ['done', 'in_progress'].includes(entry.status)) {
      add(entry.id + ':' + entry.updatedAt, Date.parse(entry.updatedAt), 'request');
    }
    const automatic = entry.type === 'appointment' && entry.dueTime && !entry.reminders.length;
    if (entry.status === 'done' || (!automatic && !entry.reminders.length)) continue;
    for (const date of occurrencesBetween(entry, from, through)) {
      if (isDone(entry, date)) continue;
      if (automatic) {
        const start = +wallTime(date, entry.dueTime);
        if (start >= now) add(entry.id + ':' + date + ':' + entry.dueTime, start - 60 * 60 * 1000, 'reminder');
      }
      for (const reminder of entry.reminders) {
        const at = Date.parse(occurrenceReminder(reminder, entry, date));
        add(entry.id + ':' + date + ':' + reminder.id + ':' + at, at, 'reminder');
      }
    }
  }
  return events;
}

function cloudState(bucket) {
  const file = new Storage().bucket(bucket).file(STATE);
  return {
    async load() {
      try {
        const [{ generation }] = await file.getMetadata();
        const [contents] = await file.bucket.file(STATE, { generation }).download();
        return { generation, devices: JSON.parse(contents.toString()) };
      } catch (error) {
        if (error.code === 404) return { generation: 0, devices: {} };
        throw error;
      }
    },
    save({ generation, devices }) {
      return file.save(JSON.stringify(devices), { resumable: false, contentType: 'application/json',
        preconditionOpts: { ifGenerationMatch: generation } });
    }
  };
}

export function createPushService({ state, storage, deliver, authorize, publicKey, now = Date.now }) {
  let tail = Promise.resolve();
  const queue = operation => {
    const result = tail.then(operation);
    tail = result.catch(() => {});
    return result;
  };
  const send = (device, kinds, tag) => deliver(device.subscription, { kinds, tag, language: device.language });
  return {
    publicKey,
    authorize,
    subscribe: input => queue(async () => {
      const device = parsePushDevice(input);
      const snapshot = await state.load();
      const id = hash(device.subscription.endpoint);
      const previous = snapshot.devices[id];
      if (!previous && Object.keys(snapshot.devices).length >= MAX_DEVICES) throw new HubError('pushLimit', 409);
      snapshot.devices[id] = { ...device, since: previous?.since ?? now(), sent: previous?.sent ?? {} };
      await state.save(snapshot);
    }),
    remove: endpoint => queue(async () => {
      const snapshot = await state.load();
      const id = hash(endpointOf(endpoint));
      if (id in snapshot.devices) {
        delete snapshot.devices[id];
        await state.save(snapshot);
      }
    }),
    test: endpoint => queue(async () => {
      const snapshot = await state.load();
      const device = snapshot.devices[hash(endpointOf(endpoint))];
      if (!device) throw new HubError('invalidPushSubscription', 404);
      if (device.lastTest && now() - device.lastTest < 30000) throw new HubError('pushTestLimited', 429);
      try {
        await send(device, ['test'], 'family-hub-test');
      } catch {
        throw new HubError('pushDeliveryFailed', 502);
      }
      device.lastTest = now();
      await state.save(snapshot);
    }),
    dispatch: () => queue(async () => {
      const snapshot = await state.load();
      const devices = Object.entries(snapshot.devices);
      if (!devices.length) return { delivered: 0, failed: 0 };
      const timestamp = now();
      const { entries } = await storage.load();
      const events = pushEvents(entries, timestamp);
      const results = await Promise.all(devices.map(async ([id, device]) => {
        const pending = events.filter(event => event.at >= device.since && !(event.id in device.sent));
        if (!pending.length) return 'skipped';
        try {
          const kinds = [...new Set(pending.map(event => event.kind))];
          const tag = hash(pending.map(event => event.id).sort().join('|')).slice(0, 27);
          await send(device, kinds, tag);
          device.sent = Object.fromEntries(Object.entries(device.sent).filter(([, time]) => time > timestamp - DAY));
          for (const event of pending) device.sent[event.id] = timestamp;
          return 'delivered';
        } catch (error) {
          if ([404, 410].includes(error.statusCode)) {
            delete snapshot.devices[id];
            return 'expired';
          }
          return 'failed';
        }
      }));
      if (results.some(result => result === 'delivered' || result === 'expired')) await state.save(snapshot);
      return { delivered: results.filter(result => result === 'delivered').length,
        failed: results.filter(result => result === 'failed').length };
    })
  };
}

export function createCloudPushService({ config, bucket, audience, scheduler, storage }) {
  const client = new OAuth2Client();
  const vapidDetails = { subject: config.subject, publicKey: config.publicKey, privateKey: config.privateKey };
  return createPushService({ publicKey: config.publicKey, storage, state: cloudState(bucket),
    deliver: (subscription, payload) => sendNotification(subscription, JSON.stringify(payload), {
      vapidDetails, TTL: 1800, topic: payload.tag, timeout: 6500
    }),
    async authorize(header) {
      const token = /^Bearer ([A-Za-z0-9_.-]+)$/.exec(header || '')?.[1];
      if (!token || token.length > 4096) return false;
      try {
        const ticket = await client.verifyIdToken({ idToken: token, audience });
        const payload = ticket.getPayload();
        return payload?.email_verified === true && payload.email === scheduler;
      } catch {
        return false;
      }
    }
  });
}
