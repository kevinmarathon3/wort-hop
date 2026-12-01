import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { HubError } from '../dist/family-hub/github.mjs';
import { activoAppointments, addDays, isDone, occurrencesBetween, today, wallTime } from '../dist/family-hub/model.mjs';
import { cloudJsonState } from './cloud-json.mjs';

export const CALENDAR_ROOT = '/calendar/feed/';
export const CALENDAR_PATH = /^\/calendar\/feed\/([A-Za-z0-9_-]{43})\.ics$/;
const TYPES = new Set(['appointment', 'task', 'reminder']);
const tokenDigest = value => createHash('sha256').update(value).digest();
const compactDate = value => value.replace(/-/g, '');
const utcStamp = date => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

function calendarText(value) {
  return value.replace(/\\/g, '\\\\').replace(/\r\n|[\r\n]/g, '\\n')
    .replace(/[;,]/g, character => '\\' + character)
    .replace(/[\u0000-\u001f\u007f]/g, '');
}

function fold(line) {
  let output = '';
  let length = 0;
  for (const character of line) {
    const bytes = Buffer.byteLength(character);
    if (length + bytes > 75) {
      output += '\r\n ';
      length = 1;
    }
    output += character;
    length += bytes;
  }
  return output;
}

export function renderCalendar(entries, now = new Date()) {
  const start = today(now);
  const from = addDays(start, -7);
  const through = addDays(start, 90);
  const events = [];
  for (const { entry } of entries) {
    const appointments = entry.activo ? activoAppointments(entry) : [entry];
    for (const item of appointments) {
      if (!TYPES.has(item.type) || item.status === 'done') continue;
      for (const date of occurrencesBetween(item, from, through)) {
        if (isDone(item, date)) continue;
        const slot = entry.activo ? '-' + date + '-' + item.dueTime.replace(':', '') : '';
        const occurrence = !entry.activo && item.recurrence ? '-' + date : '';
        events.push({ item, date, uid: item.id + slot + occurrence + '@family-hub' });
      }
    }
  }
  events.sort((left, right) => left.date.localeCompare(right.date) ||
    (left.item.dueTime || '').localeCompare(right.item.dueTime || '') || left.uid.localeCompare(right.uid));
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Family Hub//Family Calendar//EN',
    'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Family Hub'];
  for (const { item, date, uid } of events) {
    lines.push('BEGIN:VEVENT', 'UID:' + uid, 'DTSTAMP:' + utcStamp(new Date(item.updatedAt)));
    if (item.dueTime) lines.push('DTSTART:' + utcStamp(wallTime(date, item.dueTime)));
    else lines.push('DTSTART;VALUE=DATE:' + compactDate(date));
    lines.push('SUMMARY:' + calendarText(item.title), 'END:VEVENT');
  }
  lines.push('END:VCALENDAR', '');
  return lines.map(fold).join('\r\n');
}

export function createCalendarService({ state, origin, storage, now = () => new Date() }) {
  const url = new URL(origin);
  if (url.origin !== origin || url.protocol !== 'https:') throw new TypeError('Invalid Calendar origin.');

  async function update(change) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const snapshot = await state.load();
      if (!change(snapshot.data)) return;
      try {
        await state.save(snapshot);
        return;
      } catch (error) {
        if (Number(error.code) !== 412) throw error;
      }
    }
    throw new HubError('calendarUnavailable', 503);
  }

  return {
    async status(username) {
      const { data } = await state.load();
      return { active: Object.hasOwn(data, username) };
    },
    async create(username) {
      const token = randomBytes(32).toString('base64url');
      const record = { digest: tokenDigest(token).toString('hex'), createdAt: now().toISOString() };
      await update(data => {
        data[username] = record;
        return true;
      });
      return { active: true, url: origin + CALENDAR_ROOT + token + '.ics' };
    },
    revoke: username => update(data => Object.hasOwn(data, username) && delete data[username]),
    async accepts(token) {
      const candidate = tokenDigest(token);
      const { data } = await state.load();
      return Object.values(data).some(({ digest }) => typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest) &&
        timingSafeEqual(candidate, Buffer.from(digest, 'hex')));
    },
    async feed() {
      const { entries } = await storage.load();
      return renderCalendar(entries, now());
    }
  };
}

export function createCloudCalendarService({ bucket, origin, storage }) {
  return createCalendarService({ state: cloudJsonState(bucket, 'calendar-feeds.json'), origin, storage });
}
