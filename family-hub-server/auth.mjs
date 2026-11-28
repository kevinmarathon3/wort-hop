import { createHmac, pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(pbkdf2);
const USERNAME = /^[a-z0-9][a-z0-9-]{1,31}$/;
const COST = 600_000;
const SESSION_MS = 8 * 60 * 60 * 1000;
const WINDOW_MS = 10 * 60 * 1000;
const DUMMY = { salt: randomBytes(16), digest: randomBytes(32) };
const bytes = (value, count) => typeof value === 'string' &&
  /^[A-Za-z0-9_-]+$/.test(value) && Buffer.from(value, 'base64url').length === count
  ? Buffer.from(value, 'base64url') : null;

export function validPassword(password) {
  return typeof password === 'string' && Buffer.byteLength(password) <= 1024 &&
    [...password].length >= 15 && /\S/.test(password);
}

async function digest(password, salt) {
  return derive(password, salt, COST, 32, 'sha256');
}

export async function buildLoginConfig(usernames, password) {
  if (!Array.isArray(usernames) || usernames.length !== 2 || new Set(usernames).size !== 2 ||
      !usernames.every(name => typeof name === 'string' && USERNAME.test(name)) || !validPassword(password)) {
    throw new TypeError('Invalid Family Hub login configuration.');
  }
  const users = await Promise.all(usernames.map(async username => {
    const salt = randomBytes(16);
    return [username, {
      salt: salt.toString('base64url'), digest: (await digest(password, salt)).toString('base64url')
    }];
  }));
  return { version: 1, sessionKey: randomBytes(32).toString('base64url'), users: Object.fromEntries(users) };
}

export function createAuth(config, now = Date.now) {
  const key = bytes(config?.sessionKey, 32);
  const records = Object.entries(config?.users ?? {});
  if (config?.version !== 1 || !key || records.length !== 2) throw new TypeError('Invalid Family Hub credentials.');
  const users = new Map(records.map(([username, record]) => {
    const salt = bytes(record?.salt, 16);
    const digest = bytes(record?.digest, 32);
    if (!USERNAME.test(username) || !salt || !digest) throw new TypeError('Invalid Family Hub verifier.');
    return [username, { salt, digest }];
  }));

  let requests = [];
  const failures = new Map();
  let active = 0;
  const revoked = new Map();
  const sign = encoded => createHmac('sha256', key).update(encoded).digest();

  function verify(authorization) {
    if (typeof authorization !== 'string' || authorization.length > 512) return null;
    const match = /^Bearer ([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(authorization);
    if (!match) return null;
    const [, encoded, mac] = match;
    const received = bytes(mac, 32);
    if (!received || !timingSafeEqual(received, sign(encoded))) return null;
    const token = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!users.has(token.username) || token.expiresAt <= now() || revoked.has(token.id)) return null;
    return token;
  }

  return {
    async login(username, password) {
      if (typeof username !== 'string' || username.length > 64 ||
          typeof password !== 'string' || Buffer.byteLength(password) > 1024) return { error: 'badLogin' };
      username = username.toLowerCase().trim();
      const start = now();
      requests = requests.filter(time => time > start - WINDOW_MS);
      const user = users.get(username);
      const name = user ? username : null;
      const attempts = (failures.get(name) ?? []).filter(time => time > start - WINDOW_MS);
      if (requests.length >= 24 || attempts.length >= 7 || active >= 2) return { error: 'loginLimited' };

      requests.push(start);
      const record = user ?? DUMMY;
      active++;
      let match;
      try {
        match = timingSafeEqual(await digest(password, record.salt), record.digest);
      } finally {
        active--;
      }
      if (!user || !match) {
        const current = (failures.get(name) ?? []).filter(time => time > start - WINDOW_MS);
        failures.set(name, [...current, start]);
        return { error: 'badLogin' };
      }
      failures.delete(name);
      const expiresAt = now() + SESSION_MS;
      const encoded = Buffer.from(JSON.stringify({
        username, expiresAt, id: randomBytes(16).toString('base64url')
      })).toString('base64url');
      return { token: encoded + '.' + sign(encoded).toString('base64url'), expiresAt };
    },
    verify,
    logout(authorization) {
      const session = verify(authorization);
      if (!session) return;
      for (const [id, expiry] of revoked) if (expiry <= now()) revoked.delete(id);
      revoked.set(session.id, session.expiresAt);
    }
  };
}
