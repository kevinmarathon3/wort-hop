export const ZONE = 'America/Mexico_City';
export const TYPES = ['appointment', 'task', 'reminder', 'shopping', 'project', 'milestone', 'note'];
export const STATUSES = ['open', 'in_progress', 'done'];
export const PRIORITIES = ['low', 'normal', 'high'];
export const FREQUENCIES = ['daily', 'weekly', 'monthly', 'yearly'];
export const DATED = ['appointment', 'reminder', 'milestone'];
export const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DAY = 86400000;
const dateClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});

function clockParts(value) {
  return Object.fromEntries(dateClock.formatToParts(value).filter(part => part.type !== 'literal')
    .map(part => [part.type, part.value]));
}

export function today(now = new Date()) {
  const { year, month, day } = clockParts(now);
  return [year.padStart(4, '0'), month, day].join('-');
}

export function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '1900-01-01') return false;
  const date = utcDay(value);
  return !Number.isNaN(+date) && date.toISOString().slice(0, 10) === value;
}

export function validTime(value) {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function validStamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return false;
  const date = new Date(value);
  return !Number.isNaN(+date) && date.toISOString() ===
    (value.length === 20 ? value.slice(0, -1) + '.000Z' : value);
}

export function utcDay(value) {
  return new Date(value + 'T00:00:00Z');
}

export function addDays(value, count) {
  return new Date(+utcDay(value) + count * DAY).toISOString().slice(0, 10);
}

export function addMonths(value, count) {
  const date = utcDay(value);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + count);
  const end = new Date(date);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  date.setUTCDate(Math.min(day, end.getUTCDate()));
  return date.toISOString().slice(0, 10);
}

export function monday(value) {
  return addDays(value, -((utcDay(value).getUTCDay() + 6) % 7));
}

export function wallTime(date, time = '09:00') {
  const expected = Date.parse(date + 'T' + time + ':00Z');
  let actual = expected;
  let shifted = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const parts = clockParts(actual);
    const shown = Date.parse(parts.year.padStart(4, '0') + '-' + parts.month + '-' + parts.day + 'T' +
      parts.hour + ':' + parts.minute + ':' + parts.second + 'Z');
    if (shown === expected) return new Date(actual);
    if (shown > expected) shifted = actual;
    actual += expected - shown;
  }
  // Historical spring-forward gaps use the corresponding time after the jump.
  if (shifted !== null) return new Date(shifted);
  throw new RangeError('The local time does not exist in ' + ZONE);
}

export function dateLabel(value, locale, options) {
  return new Intl.DateTimeFormat(locale, { timeZone: 'UTC', ...options }).format(utcDay(value));
}

export function dateTimeLabel(date, time, locale) {
  const label = dateLabel(date, locale, { weekday: 'short', day: 'numeric', month: 'short' });
  if (!time) return label;
  const hours = new Intl.DateTimeFormat(locale, { timeZone: ZONE, hour: 'numeric', minute: '2-digit' });
  return label + ' · ' + hours.format(wallTime(date, time));
}

function monthsBetween(first, last) {
  return (Number(last.slice(0, 4)) - Number(first.slice(0, 4))) * 12 +
    Number(last.slice(5, 7)) - Number(first.slice(5, 7));
}

function* occurrenceDates(entry, from, through) {
  const { dueDate, recurrence } = entry;
  if (!dueDate || dueDate > through || from > through) return;
  if (!recurrence) {
    if (dueDate >= from) yield dueDate;
    return;
  }
  if (recurrence.until && recurrence.until < through) through = recurrence.until;
  if (dueDate > through || from > through) return;
  const { frequency, interval } = recurrence;
  const byDays = frequency === 'daily' || frequency === 'weekly';
  const step = interval * ({ weekly: 7, yearly: 12 }[frequency] || 1);
  const distance = byDays ? (+utcDay(from) - +utcDay(dueDate)) / DAY : monthsBetween(dueDate, from);
  const jump = byDays ? addDays : addMonths;
  let index = Math.max(0, Math.floor(distance / step));
  while (true) {
    const occurrence = jump(dueDate, index * step);
    if (occurrence > through || occurrence.startsWith('+')) break;
    if (occurrence >= from) yield occurrence;
    index++;
  }
}

export function occurrencesBetween(entry, from, through) {
  return [...occurrenceDates(entry, from, through)];
}

export function isDone(entry, date) {
  return entry.status === 'done' ||
    Boolean(entry.recurrence && date && entry.completedOccurrences.some(item => item.date === date));
}

export function nextPending(entry, from, through) {
  if (entry.status === 'done') return null;
  const completed = new Set(entry.completedOccurrences.map(item => item.date));
  for (const date of occurrenceDates(entry, from, through)) {
    if (!completed.has(date)) return date;
  }
  return null;
}

export function occurrenceReminder(reminder, entry, date) {
  return new Date(+wallTime(date, entry.dueTime || '09:00') - reminder.offsetMinutes * 60000).toISOString();
}

export function toggleCompletion(entry, date, now = new Date().toISOString()) {
  if (entry.recurrence && entry.status !== 'done') {
    return {
      ...entry, updatedAt: now,
      completedOccurrences: isDone(entry, date)
        ? entry.completedOccurrences.filter(item => item.date !== date)
        : [...entry.completedOccurrences, { date, completedAt: now }].sort((a, b) => a.date.localeCompare(b.date))
    };
  }
  const status = entry.status === 'done' ? 'open' : 'done';
  return { ...entry, status, updatedAt: now, completedAt: status === 'done' ? now : null };
}

function plainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value);
}

export function validateFamily(value) {
  if (!plainObject(value) || value.schemaVersion !== 1 || value.timeZone !== ZONE ||
      !Array.isArray(value.members) || value.members.length < 1 || value.members.length > 12 ||
      value.members.some(member => !plainObject(member) || typeof member.id !== 'string' ||
        !/^[a-z0-9][a-z0-9-]{0,39}$/.test(member.id) || typeof member.name !== 'string' || member.name.length > 60) ||
      new Set(value.members.map(member => member.id)).size !== value.members.length) {
    throw new TypeError('invalidFamily');
  }
  return value;
}

export function validateEntry(entry, id = entry?.id) {
  const string = (value, length) => typeof value === 'string' && value.length <= length;
  const nullableDate = value => value === null || validDate(value);
  const recurrence = entry?.recurrence;
  if (!plainObject(entry) || entry.schemaVersion !== 1 || !ID.test(entry.id) || entry.id !== id ||
      !TYPES.includes(entry.type) || !string(entry.title, 120) || !entry.title.trim() ||
      !string(entry.details, 8000) || !string(entry.list, 60) ||
      !STATUSES.includes(entry.status) || !PRIORITIES.includes(entry.priority) ||
      !validStamp(entry.createdAt) || !validStamp(entry.updatedAt) ||
      Date.parse(entry.updatedAt) < Date.parse(entry.createdAt) || !nullableDate(entry.dueDate) ||
      (entry.dueTime !== null && (!entry.dueDate || !validTime(entry.dueTime))) ||
      (DATED.includes(entry.type) && !entry.dueDate) ||
      !(entry.status === 'done' ? validStamp(entry.completedAt) : entry.completedAt === null) ||
      (entry.projectId !== null && (!ID.test(entry.projectId) || entry.projectId === entry.id)) ||
      !Array.isArray(entry.assigneeIds) || entry.assigneeIds.length > 12 ||
      entry.assigneeIds.some(member => typeof member !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(member)) ||
      new Set(entry.assigneeIds).size !== entry.assigneeIds.length ||
      (recurrence !== null && (!plainObject(recurrence) || !entry.dueDate ||
        !FREQUENCIES.includes(recurrence.frequency) || !Number.isInteger(recurrence.interval) ||
        recurrence.interval < 1 || recurrence.interval > 99 || !nullableDate(recurrence.until) ||
        (recurrence.until && recurrence.until < entry.dueDate))) ||
      !Array.isArray(entry.completedOccurrences) || (!recurrence && entry.completedOccurrences.length) ||
      entry.completedOccurrences.some(item => !plainObject(item) || !validDate(item.date) || !validStamp(item.completedAt) ||
        !occurrencesBetween(entry, item.date, item.date).length) ||
      new Set(entry.completedOccurrences.map(item => item.date)).size !== entry.completedOccurrences.length ||
      !Array.isArray(entry.reminders) || entry.reminders.length > 8 || (!entry.dueDate && entry.reminders.length) ||
      entry.reminders.some(item => !plainObject(item) || !ID.test(item.id) || !validStamp(item.notifyAt) ||
        !Number.isInteger(item.offsetMinutes) || item.offsetMinutes < 0 || item.offsetMinutes > 43200 ||
        Date.parse(item.notifyAt) !== Date.parse(occurrenceReminder(item, entry, entry.dueDate))) ||
      new Set(entry.reminders.map(item => item.id)).size !== entry.reminders.length ||
      new Set(entry.reminders.map(item => item.offsetMinutes)).size !== entry.reminders.length) {
    throw new TypeError('invalidEntry');
  }
  if (entry.dueDate && entry.dueTime) wallTime(entry.dueDate, entry.dueTime);
  const request = entry.chatgptRequest;
  if (request !== undefined && (!plainObject(request) || entry.type !== 'note' || entry.dueDate !== null ||
      !entry.details.trim() || !string(request.response, 2000) ||
      (entry.status === 'open' ? request.response !== '' : !request.response.trim()))) {
    throw new TypeError('invalidEntry');
  }
  const activo = entry.activo;
  if (activo !== undefined && (!plainObject(activo) || request !== undefined || entry.type !== 'note' ||
      entry.dueDate !== null || entry.assigneeIds.length !== 2 || !validDate(activo.visitDate) ||
      (activo.preferredTime !== null && !validTime(activo.preferredTime)) || !validDate(activo.openDate) ||
      !validTime(activo.openTime) || (activo.openDate + 'T' + activo.openTime >
        activo.visitDate + 'T' + (activo.preferredTime || '23:59')) || !Array.isArray(activo.confirmations) ||
      activo.confirmations.some(pass => !plainObject(pass) || !entry.assigneeIds.includes(pass.memberId) ||
        !validDate(pass.date) || !validTime(pass.time) || !validStamp(pass.confirmedAt) || !string(pass.reference, 100)) ||
      new Set(activo.confirmations.map(pass => pass.memberId)).size !== activo.confirmations.length ||
      entry.status !== ['open', 'in_progress', 'done'][activo.confirmations.length])) {
    throw new TypeError('invalidEntry');
  }
  return entry;
}

export function activoAppointments(entry) {
  if (!entry.activo) return [];
  const { activo, ...base } = entry;
  const slots = new Map();
  for (const pass of activo.confirmations) {
    const slot = pass.date + 'T' + pass.time;
    if (!slots.has(slot)) slots.set(slot, {
      ...base, type: 'appointment', dueDate: pass.date, dueTime: pass.time, assigneeIds: [], status: 'open', completedAt: null
    });
    slots.get(slot).assigneeIds.push(pass.memberId);
  }
  return [...slots.values()];
}
