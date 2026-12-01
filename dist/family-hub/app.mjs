import {
  ZONE, TYPES, STATUSES, PRIORITIES, FREQUENCIES, DATED, today, utcDay, addDays, addMonths, monday,
  dateLabel, dateTimeLabel, wallTime, occurrencesBetween, nextPending, isDone, occurrenceReminder,
  activoAppointments, toggleCompletion, validateEntry
} from './model.mjs';
import { FamilyHubStore } from './api.mjs';
import { text } from './strings.mjs';

const $ = selector => document.querySelector(selector);
const main = $('#main');
const dialog = $('#dialog');
const themeMedia = matchMedia('(prefers-color-scheme: dark)');
const routes = ['dashboard', 'calendar', 'activo', 'tasks', 'shopping', 'projects', 'notes', 'settings'];
const activoBookingUrl = 'https://activo.site.agendapro.com/mx';
const checkedTypes = ['task', 'reminder', 'shopping', 'milestone', 'project'];
const icons = {
  activo: '<path d="M4 14h4l3-8 3 12 3-4h3"/>',
  dashboard: '<rect x="3" y="3" width="7" height="7" rx="1.4"/><rect x="14" y="3" width="7" height="7" rx="1.4"/><rect x="3" y="14" width="7" height="7" rx="1.4"/><rect x="14" y="14" width="7" height="7" rx="1.4"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4m8-4v4m-8 7h2m4 0h2m-8 3h2"/>',
  tasks: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="m8 9 2 2 4-4m-6 9h8"/>',
  shopping: '<path d="M4 9h16l-1.5 11h-13zM8 9l4-6 4 6m-6 4v3m4-3v3"/>',
  projects: '<path d="M3 7h7l2 2h9v10H3zM3 7V5h7l2 2"/>',
  notes: '<path d="M5 3h14v14l-4 4H5zM14 21v-5h5M8 8h8m-8 4h8"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="m10 3-.8 2.4-2 .8L5 5l-2 3 1.8 1.8v2.4L3 14l2 3 2.2-.9 2 .9.8 2.5h4l.8-2.5 2-.9 2.2.9 2-3-1.8-1.8V9.8L21 8l-2-3-2.2 1.2-2-.8L14 3z"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  moon: '<path d="M20.5 14a8.6 8.6 0 0 1-10.6-10A8.8 8.8 0 1 0 20.5 14z"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4m-4 4v2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="m6 6 12 12M6 18 18 6"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 6-2 7-2 8h16c0-1-2-2-2-8m-8 12a2 2 0 0 0 4 0"/>',
  download: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>',
  refresh: '<path d="M20 7v5h-5M4 17v-5h5m-4-3.5a7.5 7.5 0 0 1 12.3-2L20 12M4 12l2.7 5.5A7.5 7.5 0 0 0 19 15.5"/>',
  flag: '<path d="M5 21V4m0 1c5-4 9 4 14 0v10c-5 4-9-4-14 0"/>'
};
const typeIcon = { appointment: 'calendar', task: 'tasks', reminder: 'bell', shopping: 'shopping', project: 'projects', milestone: 'flag', note: 'notes' };

function pref(key, value) {
  try {
    if (value === undefined) return localStorage.getItem('family-hub:' + key);
    localStorage.setItem('family-hub:' + key, value);
  } catch {
    return null;
  }
  return value;
}

let language = pref('language') || (navigator.language.startsWith('es') ? 'es' : 'en');
if (!Object.hasOwn(text, language)) language = 'en';
let theme = pref('theme');
let route = 'dashboard';
let requestedRoute = location.hash === '#activo' ? 'activo' : 'dashboard';
let mode = 'locked';
let store = null;
let family = null;
let familySha = null;
let entries = new Map();
let busy = false;
let syncedAt = 0;
let calDate = today();
let calMode = 'month';
const filters = { tasks: 'all', shopping: 'all' };
let installPrompt;
let noticeTimer;
let opener;
let pushSetup = null;
let pushMessage = 'pushLoading';
let calendarState = null;
let calendarBusy = false;

const t = key => text[language][key] ?? text.en[key] ?? key;
const locale = () => language === 'es' ? 'es-MX' : 'en-US';
const escape = value => String(value ?? '').replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const icon = name => '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">' + icons[name] + '</svg>';
const tile = (name, color = '') => '<span class="tile ' + color + '">' + icon(name) + '</span>';
const typeText = type => t(type === 'shopping' ? 'shopItem' : type);
const fullDate = date => dateLabel(date, locale(), { weekday: 'long', month: 'long', day: 'numeric' });
const dateMonth = date => dateLabel(date, locale(), { month: 'long', year: 'numeric' });
const timeStamp = value => new Intl.DateTimeFormat(locale(), { timeZone: ZONE, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
const memberName = (id, fallbackIndex) => {
  const index = family.members.findIndex(member => member.id === id);
  return family.members[index]?.name || (index >= 0 || fallbackIndex !== undefined
    ? t('member') + ' ' + ((fallbackIndex ?? index) + 1) : id);
};

function button(action, label, options = {}) {
  const { value, date, css = 'button', glyph, pressed, aria, disabled = false } = options;
  return '<button type="button" class="' + css + '" data-action="' + action + '"' +
    (value !== undefined ? ' data-value="' + escape(value) + '"' : '') +
    (date ? ' data-date="' + escape(date) + '"' : '') +
    (pressed !== undefined ? ' aria-pressed="' + pressed + '"' : '') +
    (aria ? ' aria-label="' + escape(aria) + '"' : '') + (disabled ? ' disabled' : '') + '>' +
    (glyph ? icon(glyph) : '') + escape(label) + '</button>';
}

function setTheme() {
  const dark = theme === 'dark' || (theme !== 'light' && themeMedia.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('#theme-color').content = dark ? '#14221c' : '#f7f7f0';
  $('#theme').innerHTML = icon(dark ? 'sun' : 'moon');
  $('#theme').title = t(dark ? 'light' : 'dark');
  $('#theme').setAttribute('aria-label', $('#theme').title);
}

function renderFrame() {
  document.documentElement.lang = language;
  $('#language').value = language;
  for (const node of document.querySelectorAll('[data-text]')) node.textContent = t(node.dataset.text);
  const nav = $('#navigation');
  nav.setAttribute('aria-label', t('planner'));
  nav.innerHTML = mode === 'locked' ? '' : routes.map(name =>
    '<button type="button" class="nav-button" data-action="route" data-value="' + name + '"' +
    (route === name ? ' aria-current="page"' : '') + '>' + icon(name) + escape(t(name)) + '</button>').join('');
  nav.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const connection = $('#connection');
  connection.className = 'connection ' + mode;
  connection.innerHTML = '<span class="status-dot" aria-hidden="true"></span>' + escape(
    navigator.onLine === false ? t('offline') : t(mode === 'private' ? 'connected' : mode));
  $('#lock').hidden = mode === 'locked';
  $('#lock').textContent = t('lock');
  for (const node of [$('#zone'), $('#mobile-zone')]) node.innerHTML = icon('clock') + escape(t('zone'));
  $('#install').hidden = !installPrompt;
  $('#install').innerHTML = icon('download') + escape(t('install'));
  setTheme();
}

function pageHead(heading, type, date, primary) {
  return '<div class="page-head"><div><p>' + escape(fullDate(today())) + '</p><h1>' +
    escape(t(heading)) + '</h1></div>' +
    (type || primary ? '<div class="actions">' + (mode === 'private' ? button('sync', '', {
      css: 'icon-button', glyph: 'refresh', aria: t('sync'), disabled: busy
    }) : '') + (primary || button('new', t('newEntry'), { value: type, date, css: 'button primary', glyph: 'plus' })) + '</div>' : '') +
    '</div>';
}

function landing() {
  return pageHead('dashboardTitle') + '<div class="welcome"><section class="hero"><h2>' +
    escape(t('welcome')) + '</h2><p>' + escape(t('welcomeDetail')) + '</p><div class="actions">' +
    button('connect', t('connect'), { css: 'button primary', glyph: 'lock' }) +
    button('demo', t('tryDemo'), { css: 'button secondary' }) +
    '</div></section><section class="panel intro-side"><h2>' + escape(t('access')) + '</h2><p class="muted">' +
    escape(t('accessInfo')) + '</p><p class="intro-detail">' + icon('lock') + escape(t('inPrivate')) +
    '</p><p class="intro-detail">' + icon('clock') + escape(t('sessionOnly')) +
    '</p></section></div>';
}

const getEntries = () => [...entries.values()].map(row => row.entry);
const byTitle = (a, b) => a.title.localeCompare(b.title, locale());
const compareDated = (a, b) => (a.date || '9999-99-99').localeCompare(b.date || '9999-99-99') ||
  (a.entry.dueTime || '').localeCompare(b.entry.dueTime || '') || byTitle(a.entry, b.entry);

function listDate(entry, includeDoneToday = false) {
  if (!entry.dueDate || !entry.recurrence || entry.status === 'done') return entry.dueDate;
  const day = today();
  if (includeDoneToday && isDone(entry, day)) return day;
  return nextPending(entry, day, '9999-12-31');
}

function row(entry, date = listDate(entry), stamp = null) {
  const done = isDone(entry, date);
  const overdue = date && !done && date < today() && ['task', 'milestone', 'project'].includes(entry.type);
  const check = checkedTypes.includes(entry.type) && (!entry.recurrence || date || entry.status === 'done')
    ? button('toggle', '', { value: entry.id, date, css: 'check', glyph: done ? 'check' : undefined,
      pressed: done, aria: t(done ? 'undoAction' : 'doneAction') + ' · ' + entry.title, disabled: busy })
    : tile(typeIcon[entry.type], entry.type);
  const metadata = [
    stamp ? timeStamp(stamp) : date ? dateTimeLabel(date, entry.dueTime, locale()) : '',
    entry.assigneeIds.map(id => memberName(id)).join(', '),
    entry.recurrence ? t(entry.recurrence.frequency) : '',
    entry.status === 'in_progress' ? t('in_progress') : '',
    entry.status === 'done' && !checkedTypes.includes(entry.type) ? t('done') : ''
  ].filter(Boolean).map(value => '<span>' + escape(value) + '</span>').join('');
  return '<li class="entry-row' + (done ? ' done' : '') + '">' + check +
    '<button type="button" class="entry-main" data-action="edit" data-value="' + entry.id + '"><strong>' +
    escape(entry.title) + '</strong><span class="row-meta">' + metadata +
    (entry.priority !== 'normal' ? '<span class="pill ' + entry.priority + '">' + escape(t(entry.priority)) + '</span>' : '') +
    (overdue ? '<span class="pill overdue">' + escape(t('overdue')) + '</span>' : '') + '</span></button></li>';
}

function listing(items, empty = 'noEntries') {
  return items.length ? '<ul class="entry-list">' +
    items.map(item => row(item.entry, item.date === undefined ? listDate(item.entry) : item.date, item.stamp)).join('') +
    '</ul>' : '<p class="empty">' + escape(t(empty)) + '</p>';
}

function panel(title, glyph, color, items, fallback, href) {
  return '<section class="panel"><div class="panel-head"><div>' + tile(glyph, color) + '<h2>' +
    escape(t(title)) + '</h2></div>' + (href ? button('route', t(href), { value: href, css: 'text-button' }) : '') +
    '</div>' + listing(items, fallback) + '</section>';
}

function calendarEntries(from, through) {
  return getEntries().flatMap(entry => entry.activo ? activoAppointments(entry) : [entry])
    .flatMap(entry => occurrencesBetween(entry, from, through).map(date => ({ entry, date }))).sort(compareDated);
}

function remindersWithin(start, end) {
  return getEntries().filter(entry => entry.status !== 'done' && entry.reminders.length)
    .flatMap(entry => occurrencesBetween(entry, today(start), addDays(today(end), 31))
      .filter(date => !isDone(entry, date))
      .flatMap(date => entry.reminders.map(reminder => ({ entry, date, stamp: occurrenceReminder(reminder, entry, date) }))))
    .filter(item => Date.parse(item.stamp) >= +start && Date.parse(item.stamp) < +end)
    .sort((a, b) => a.stamp.localeCompare(b.stamp));
}

function dashboard() {
  const day = today();
  const end = addDays(day, 6);
  const all = getEntries();
  const horizon = addDays(day, 90);
  const upcoming = calendarEntries(day, horizon)
    .filter(item => item.entry.type === 'appointment' && !isDone(item.entry, item.date));
  if (upcoming.length < 4) {
    for (const entry of all.flatMap(item => item.activo ? activoAppointments(item) : [item]).filter(item => item.type === 'appointment')) {
      const date = nextPending(entry, addDays(horizon, 1), '9999-12-31');
      if (date) upcoming.push({ entry, date });
    }
    upcoming.sort(compareDated);
  }
  const tasks = all.filter(entry => entry.type === 'task' && entry.status !== 'done')
    .map(entry => ({ entry, date: listDate(entry) })).sort(compareDated);
  const deadlines = all.filter(entry => ['task', 'milestone', 'project'].includes(entry.type) && entry.status !== 'done')
    .map(entry => ({ entry, date: listDate(entry) })).filter(item => item.date && item.date <= end).sort(compareDated);
  const now = new Date();
  const shopping = all.filter(entry => entry.type === 'shopping' && entry.status !== 'done')
    .map(entry => ({ entry, date: listDate(entry) })).sort(compareDated);
  const stats = [
    ['todayCount', calendarEntries(day, day).filter(({ entry, date }) => !isDone(entry, date)).length],
    ['activeTasks', tasks.length],
    ['upcomingCount', upcoming.filter(item => item.date <= end).length]
  ].map(([label, count]) => '<div><dt>' + escape(t(label)) + '</dt><dd>' + count + '</dd></div>').join('');
  return pageHead('dashboardTitle', 'task') + '<section class="hero"><h2>' + escape(t('todayHeading')) +
    '</h2><dl class="hero-stat">' + stats + '</dl></section><div class="dashboard-grid">' +
    panel('upcoming', 'calendar', 'appointment', upcoming.slice(0, 4), 'noAppointments', 'calendar') +
    panel('nextDue', 'flag', '', deadlines.slice(0, 4), 'noPending', 'tasks') +
    panel('reminderHeading', 'bell', 'reminder', remindersWithin(now, wallTime(addDays(day, 7), '00:00')).slice(0, 4), 'noNotifications') +
    panel('shopping', 'shopping', 'shopping', shopping.slice(0, 4), 'noPending', 'shopping') + '</div>';
}

function calendar() {
  const day = today();
  const startMonth = calDate.slice(0, 7) + '-01';
  const start = monday(calMode === 'month' ? startMonth : calDate);
  const end = calMode === 'month' ? addDays(monday(addDays(addMonths(startMonth, 1), -1)), 6) : addDays(start, 6);
  const items = calendarEntries(start, end);
  const days = [];
  for (let date = start; date <= end; date = addDays(date, 1)) days.push(date);
  const itemMarkup = (item, interactive) => {
    const { entry, date } = item;
    const css = 'cal-item ' + entry.type + (isDone(entry, date) ? ' done' : '');
    return interactive ? button('edit', entry.title, { css, value: entry.id }) :
      '<span class="' + css + '">' + escape(entry.title) + '</span>';
  };
  let grid;
  if (calMode === 'month') {
    grid = '<div class="weekdays" aria-hidden="true">' + days.slice(0, 7).map(date =>
      '<div>' + escape(dateLabel(date, locale(), { weekday: 'short' })) + '</div>').join('') +
      '</div><div class="month-grid">' + days.map(date => {
        const scheduled = items.filter(item => item.date === date);
        return '<button type="button" class="day-cell' + (date.slice(0, 7) === calDate.slice(0, 7) ? '' : ' outside') +
          '" data-action="day" data-value="' + date + '" aria-pressed="' + (date === calDate) +
          '" aria-label="' + escape(fullDate(date) + ' · ' + scheduled.length) + '"><span class="day-number' +
          (date === day ? ' current' : '') + '">' + utcDay(date).getUTCDate() + '</span>' +
          scheduled.slice(0, 2).map(item => itemMarkup(item, false)).join('') +
          (scheduled.length ? '<span class="cal-count">' + scheduled.length + '</span>' : '') +
          (scheduled.length > 2 ? '<span class="cal-more">+' + (scheduled.length - 2) + '</span>' : '') + '</button>';
      }).join('') + '</div>';
  } else {
    grid = '<div class="week-grid">' + days.map(date => '<section class="week-day">' +
      button('day', dateLabel(date, locale(), { weekday: 'short', day: 'numeric' }), {
        value: date, css: 'text-button', aria: fullDate(date), pressed: date === calDate
      }) + items.filter(item => item.date === date).map(item => itemMarkup(item, true)).join('') + '</section>').join('') + '</div>';
  }
  return pageHead('calendar', 'appointment', calDate) + '<section class="panel calendar"><div class="cal-controls"><h2>' +
    escape(calMode === 'month' ? dateMonth(calDate) : dateLabel(start, locale(), { month: 'short', day: 'numeric' }) +
      ' – ' + dateLabel(end, locale(), { month: 'short', day: 'numeric', year: 'numeric' })) + '</h2><div class="segment" aria-label="' +
    escape(t('view')) + '">' + ['month', 'week'].map(value => button('calmode', t(value), { value, pressed: calMode === value })).join('') +
    '</div><div class="toolbar">' + button('shift', t('prev'), { value: -1 }) + button('day', t('today'), { value: day }) +
    button('shift', t('next'), { value: 1 }) + '</div></div>' + grid + '</section><section class="panel cal-day"><div class="panel-head"><h2>' +
    escape(fullDate(calDate)) + '</h2></div>' + listing(calendarEntries(calDate, calDate), 'noDated') + '</section>';
}

function groupedList(kind) {
  const type = kind === 'tasks' ? 'task' : 'shopping';
  const groups = new Map();
  for (const entry of getEntries().filter(entry => entry.type === type).sort(byTitle)) {
    const key = entry.list;
    const date = listDate(entry, true);
    const match = filters[kind];
    if ((match === 'open' && isDone(entry, date)) || (match === 'done' && !isDone(entry, date))) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ entry, date });
  }
  return pageHead(kind, type) + '<div class="filter-bar"><div class="segment" aria-label="' + escape(t('status')) + '">' +
    ['all', 'open', 'done'].map(value => button('filter', t(value), { value, pressed: filters[kind] === value })).join('') +
    '</div></div><div class="stack">' + (groups.size ? [...groups.entries()].sort(([a], [b]) => a.localeCompare(b, locale()))
      .map(([name, items]) => '<section class="panel"><div class="panel-head"><h2>' +
        escape(name || t(type === 'task' ? 'sharedList' : 'shoppingList')) + '</h2></div>' +
        listing(items.sort(compareDated)) + '</section>').join('') :
      '<section class="panel"><p class="empty">' + escape(t('noEntries')) + '</p></section>') + '</div>';
}

function projects() {
  const all = getEntries();
  const top = all.filter(entry => entry.type === 'project').sort(byTitle);
  const child = all.filter(entry => entry.type === 'milestone' || (entry.type === 'task' && entry.projectId));
  const childPanel = items => listing(items.map(entry => ({ entry, date: listDate(entry) })).sort(compareDated), 'noLinkedItems');
  const withoutProject = child.filter(entry => !top.some(project => project.id === entry.projectId));
  return pageHead('projects', 'project') + '<div class="stack">' + top.map(entry =>
    '<section class="panel"><div class="panel-head"><h2>' + escape(entry.title) + '</h2><div class="actions">' +
    button('edit', t('editor'), { value: entry.id, css: 'text-button' }) +
    button('milestone', t('addMilestone'), { value: entry.id, css: 'text-button', glyph: 'plus' }) + '</div></div>' +
    '<p class="row-meta"><span class="pill ' + entry.status + '">' + escape(t(entry.status)) + '</span>' +
    (entry.dueDate ? '<span>' + escape(dateTimeLabel(listDate(entry) || entry.dueDate, entry.dueTime, locale())) + '</span>' : '') +
    '</p>' + (entry.details ? '<p class="note-content">' + escape(entry.details) + '</p>' : '') +
    '<div class="project-child">' + childPanel(child.filter(item => item.projectId === entry.id)) + '</div></section>').join('') +
    (withoutProject.length ? '<section class="panel"><h2>' + escape(t('unlinked')) + '</h2>' +
      childPanel(withoutProject) + '</section>' : '') +
    (!top.length && !withoutProject.length ? '<section class="panel"><p class="empty">' + escape(t('noEntries')) + '</p></section>' : '') +
    '</div>';
}

function noteCard(entry) {
  const request = entry.chatgptRequest;
  const edit = !request ? button('edit', t('editor'), { value: entry.id, css: 'text-button' }) :
    entry.status === 'done' ? button('ask-delete', t('delete'), { value: entry.id, css: 'text-button' }) :
      button('chatgpt-note', t('editRequest'), { value: entry.id, css: 'text-button' });
  return '<article class="panel"><div class="panel-head"><div>' + tile('notes', 'note') +
    '<h2>' + escape(entry.title) + '</h2></div>' + edit + '</div>' +
    (request ? '<span class="pill ' + entry.status + '">' + escape(t({
      open: 'queued', in_progress: 'needsInput', done: 'done'
    }[entry.status])) + '</span>' : '') +
    '<p class="note-content">' + escape(entry.details) + '</p>' +
    (request?.response ? '<p class="note-content"><strong>ChatGPT</strong><br>' + escape(request.response) + '</p>' : '') +
    '<p class="help">' + escape(timeStamp(entry.updatedAt)) + '</p></article>';
}

function notes() {
  const all = getEntries().filter(entry => entry.type === 'note' && !entry.activo).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const notes = all.filter(entry => !entry.chatgptRequest);
  const requests = all.filter(entry => entry.chatgptRequest);
  return pageHead('notes', 'note') + '<div class="stack"><section class="panel"><div class="panel-head"><h2>' +
    escape(t('chatgptRequests')) + '</h2>' + button('chatgpt-note', t('askChatgpt'), { glyph: 'plus' }) + '</div><p class="help">' +
    escape(t('chatgptRequestHelp')) + '</p></section>' +
    (requests.length ? '<div class="notes-grid">' + requests.map(noteCard).join('') + '</div>' : '') +
    '<div class="notes-grid">' + (notes.length ? notes.map(noteCard).join('') :
      '<section class="panel"><p class="empty">' + escape(t('noNotes')) + '</p></section>') + '</div></div>';
}

function activo() {
  const requests = getEntries().filter(entry => entry.activo).sort((a, b) =>
    a.activo.visitDate.localeCompare(b.activo.visitDate));
  const add = button('activo-request', t('addActivo'), { glyph: 'plus', css: 'button primary' });
  return pageHead('activoTitle', null, null, add) + '<div class="stack"><p class="help">' + escape(t('activoHelp')) + '</p>' +
    (requests.length ? requests.map(activoCard).join('') : '<section class="panel"><p class="empty">' +
      escape(t('noActivoDates')) + '</p></section>') + '</div>';
}

function activoCard(entry) {
  const { visitDate, preferredTime, openDate, openTime, confirmations } = entry.activo;
  const past = Date.now() > +wallTime(visitDate, preferredTime || '23:59');
  const ready = !past && Date.now() >= +wallTime(openDate, openTime);
  const label = confirmations.length === 2 ? 'activoBothConfirmed' : confirmations.length ? 'activoPartial' :
    past ? 'activoPast' : ready ? 'activoReady' : 'queued';
  const actions = (ready && confirmations.length < 2 ? '<a class="button primary" href="' + activoBookingUrl +
    '" target="_blank" rel="noopener noreferrer">' + escape(t('openActivo')) + '</a>' : '') +
    (!confirmations.length ? button('activo-request', t('editDates'), { value: entry.id }) : '');
  return '<article class="panel stack"><div class="panel-head"><h2>' +
    escape(dateTimeLabel(visitDate, preferredTime, locale())) + '</h2><span class="pill ' + entry.status + '">' +
    escape(t(label)) + '</span></div><p class="help">' + escape(t('bookingOpens')) + ' · ' +
    escape(dateTimeLabel(openDate, openTime, locale())) + '</p><ul class="entry-list">' + entry.assigneeIds.map(id => {
      const pass = confirmations.find(item => item.memberId === id);
      return '<li class="entry-row"><div class="entry-main"><strong>' + escape(memberName(id)) + '</strong><span class="row-meta">' +
        '<span>' + escape(pass ? dateTimeLabel(pass.date, pass.time, locale()) : t('awaitingConfirmation')) + '</span>' +
        (pass?.reference ? '<span>' + escape(pass.reference) + '</span>' : '') + '</span></div>' +
        button('activo-confirm', t(pass ? 'editConfirmation' : 'recordConfirmation'), { value: entry.id, date: id }) + '</li>';
    }).join('') + '</ul>' + (actions ? '<div class="actions">' + actions + '</div>' : '') + '</article>';
}

function settings() {
  return pageHead('settings') + '<div class="settings stack"><section class="panel"><div class="panel-head"><h2>' +
    escape(t('people')) + '</h2></div><form class="form" data-form="settings"><p class="help">' + escape(t('settingsHelp')) +
    '</p><div class="fields">' + family.members.map((member, index) => field(t('member') + ' ' + (index + 1),
      input('member-' + index, member.name, 'text', ' maxlength="60"'))).join('') + '</div>' +
    '<p class="form-error" role="alert"></p><div class="form-actions"><button type="submit" class="button primary"' +
    (busy ? ' disabled' : '') + '>' + escape(t('save')) + '</button></div></form></section><section class="panel stack"><h2>' +
    escape(t('access')) + '</h2><p class="help">' + escape(t('refreshHelp')) + '</p><div class="actions">' +
    (mode === 'private' ? button('sync', t('sync'), { glyph: 'refresh', disabled: busy }) : '') +
    (!installPrompt ? button('install', t('install'), { glyph: 'download' }) : '') +
    '</div></section>' + (mode === 'private' ? '<section class="panel stack" id="push-settings">' +
      pushSettings() + '</section><section class="panel stack" id="calendar-settings" aria-labelledby="apple-calendar-heading">' +
      calendarSettings() + '</section>' : '') + '</div>';
}

function calendarSettings() {
  const active = calendarState?.active;
  const url = calendarState?.url;
  const primary = { css: 'button primary', disabled: calendarBusy };
  let controls = '';
  if (calendarState?.unavailable) controls = button('calendar-load', t('calendarRetry'), primary);
  else if (calendarState) {
    controls = url ? button('calendar-copy', t('calendarCopy'), primary) :
      button('calendar-create', t(active ? 'calendarReplace' : 'calendarCreate'), primary);
    if (active) controls += button('calendar-revoke', t('calendarRevoke'), { disabled: calendarBusy });
  }
  return '<h2 id="apple-calendar-heading">' + escape(t('appleCalendar')) + '</h2>' +
    '<p class="help">' + escape(t('calendarHelp')) + '</p>' +
    (!calendarState || calendarState.unavailable || (active && !url) ?
      '<p class="help" role="status">' + escape(t(!calendarState ? 'calendarLoading' :
        calendarState.unavailable ? 'calendarUnavailable' : 'calendarActive')) + '</p>' : '') +
    (url ? field(t('calendarLink'), input('apple-calendar-link', url, 'url', ' readonly spellcheck="false"')) +
      '<p class="help">' +
      escape(t('calendarInstructions')) + '</p><p class="help">' + escape(t('calendarPrivate')) + '</p>' : '') +
    (controls ? '<div class="actions">' + controls + '</div>' : '');
}

function renderCalendarSettings() {
  const panel = $('#calendar-settings');
  if (panel) panel.innerHTML = calendarSettings();
}

async function changeCalendar(action) {
  const active = store;
  if (!active || calendarBusy) return;
  if (action === 'calendar-copy') {
    const link = $('[name="apple-calendar-link"]');
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.value);
      if (active === store) announce(t('calendarCopied'));
    } catch {
      link.focus();
      link.select();
      if (active === store) announce(t('calendarSelect'));
    }
    return;
  }
  const creating = action === 'calendar-create';
  const revoking = action === 'calendar-revoke';
  if (creating && calendarState?.active && !window.confirm(t('calendarReplaceConfirm'))) return;
  if (revoking && !window.confirm(t('calendarRevokeConfirm'))) return;
  calendarBusy = true;
  renderCalendarSettings();
  try {
    const result = creating ? await active.createCalendar() : revoking ? await active.revokeCalendar() :
      await active.calendarStatus();
    if (active !== store) return;
    calendarState = result || { active: false };
    if (revoking) announce(t('calendarRevoked'));
  } catch (error) {
    if (active !== store) return;
    if (error.code === 'unauthorized') showError(error);
    else if (creating || revoking) announce(t('calendarUnavailable'), true);
    else calendarState = { unavailable: true };
  } finally {
    if (active === store) {
      calendarBusy = false;
      renderCalendarSettings();
      if (creating || revoking) $('#calendar-settings button')?.focus({ preventScroll: true });
    }
  }
}

function pushSettings() {
  const enabled = pushSetup?.subscription && pref('push-enabled') === 'yes';
  const message = pushSetup ? (enabled ? 'pushEnabled' : 'pushHelp') : pushMessage;
  return '<h2>' + escape(t('notifications')) + '</h2><p class="help">' + escape(t(message)) + '</p>' +
    (pushSetup ? '<div class="actions">' + (enabled ?
      button('push-test', t('pushTest'), { glyph: 'bell' }) + button('push-off', t('pushDisable')) :
      button('push-on', t('pushEnable'), { glyph: 'bell' })) + '</div>' : '');
}

function renderPushSettings() {
  const panel = $('#push-settings');
  if (panel) panel.innerHTML = pushSettings();
}

async function preparePush() {
  const active = store;
  if (!active) return;
  pushSetup = null;
  pushMessage = 'pushUnavailable';
  try {
    if (!('PushManager' in window) || !('Notification' in window) || !('serviceWorker' in navigator)) {
      pushMessage = 'pushInstall';
    } else if (Notification.permission === 'denied') {
      pushMessage = 'pushDenied';
    } else {
      pushMessage = 'pushLoading';
      renderPushSettings();
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration) throw new Error('pushUnavailable');
      const [{ publicKey }, subscription] = await Promise.all([active.pushKey(), registration.pushManager.getSubscription()]);
      if (active !== store) return;
      const key = publicKey.replace(/-/g, '+').replace(/_/g, '/');
      pushSetup = { registration, subscription, key: Uint8Array.from(atob(key), char => char.charCodeAt(0)) };
    }
  } catch {
    if (active === store) pushMessage = 'pushUnavailable';
  } finally {
    if (active === store) renderPushSettings();
  }
}

async function changePush(action, control) {
  const active = store;
  const setup = pushSetup;
  if (!active || !setup) return;
  for (const button of control.parentElement.querySelectorAll('button')) button.disabled = true;
  try {
    if (action === 'push-on') {
      const subscription = setup.subscription ?? await setup.registration.pushManager.subscribe({
        userVisibleOnly: true, applicationServerKey: setup.key
      });
      setup.subscription = subscription;
      await active.enablePush(subscription.toJSON(), language);
      pref('push-enabled', 'yes');
      announce(t('pushEnabled'));
    } else if (action === 'push-off') {
      await active.disablePush(setup.subscription.endpoint);
      pref('push-enabled', 'no');
      await setup.subscription.unsubscribe();
      setup.subscription = null;
      announce(t('pushDisabled'));
    } else {
      await active.testPush(setup.subscription.endpoint);
      announce(t('pushTestSent'));
    }
  } catch (error) {
    if (Notification.permission === 'denied') {
      pushSetup = null;
      pushMessage = 'pushDenied';
      announce(t('pushDenied'));
    } else {
      announce(t(Object.hasOwn(text[language], error.code || '') ? error.code : 'pushUnavailable'));
    }
  } finally {
    if (active === store) renderPushSettings();
  }
}

function render() {
  renderFrame();
  if (mode === 'locked') main.innerHTML = landing();
  else main.innerHTML = ({
    dashboard, calendar, activo, tasks: () => groupedList('tasks'), shopping: () => groupedList('shopping'), projects, notes, settings
  })[route]();
}

function announce(message, error = false) {
  const node = $('#notice');
  clearTimeout(noticeTimer);
  node.textContent = message;
  node.classList.toggle('error', error);
  node.hidden = !message;
  if (message && !error) noticeTimer = setTimeout(() => { node.hidden = true; }, 3800);
}

function showError(error, form) {
  const key = error.code || error.message;
  if (key === 'unauthorized' && mode === 'private') {
    lock();
    announce(t(key), true);
    return;
  }
  const message = text.en[key] ? t(key) : t('githubError');
  const output = form?.querySelector('.form-error');
  if (output) output.textContent = message;
  else announce(message, true);
}

let fieldNumber = 0;
function field(label, control, help = '') {
  const id = 'planner-field-' + fieldNumber++;
  const attributes = ' id="' + id + '"' + (help ? ' aria-describedby="' + id + '-help"' : '');
  return '<div class="field"><label for="' + id + '">' + escape(label) + '</label>' +
    control.replace(/^<(input|select|textarea)/, '<$1' + attributes) +
    (help ? '<span class="help" id="' + id + '-help">' + escape(help) + '</span>' : '') + '</div>';
}
const input = (name, value = '', type = 'text', attrs = '') =>
  '<input name="' + name + '" type="' + type + '" value="' + escape(value) + '"' + attrs + '>';
const option = (value, label, current) => '<option value="' + escape(value) + '"' +
  (value === current ? ' selected' : '') + '>' + escape(label) + '</option>';
const select = (name, values, current, label = t) => '<select name="' + name + '">' +
  values.map(value => option(value, label(value), current)).join('') + '</select>';
const actions = (label, extra = '') => '<div class="form-actions">' + extra + button('close', t('cancel')) +
  '<button type="submit" class="button primary">' + escape(t(label)) + '</button></div>';
const formError = '<p class="form-error" role="alert"></p>';

function openDialog(title, description, body) {
  if (!dialog.open) opener = document.activeElement;
  dialog.innerHTML = '<div class="dialog-head"><h2 id="dialog-title">' + escape(t(title)) + '</h2>' +
    button('close', '', { css: 'icon-button', glyph: 'x', aria: t('close') }) +
    '</div><div class="dialog-body"><p class="sr-only" id="dialog-description">' + escape(t(description)) +
    '</p>' + body + '</div>';
  if (!dialog.open) dialog.showModal();
  dialog.querySelector('[autofocus], input, select, button[type="submit"]')?.focus();
}

function restoreFocus() {
  if (opener?.isConnected) opener.focus({ preventScroll: true });
  else main.focus({ preventScroll: true });
  opener = null;
}

function closeDialog() {
  if (!dialog.open) return;
  dialog.close();
  dialog.replaceChildren();
  restoreFocus();
}

function connectDialog() {
  openDialog('connect', 'accessInfo', '<form class="form" data-form="connect">' +
    field(t('username'), input('username', '', 'text', ' required autofocus maxlength="32" autocomplete="username" spellcheck="false" autocapitalize="none"')) +
    field(t('password'), input('password', '', 'password', ' required maxlength="256" autocomplete="current-password"')) +
    formError + actions('connect') + '</form>');
}

function chatgptNote(id) {
  if (busy || (id && !entries.get(id)?.entry.chatgptRequest)) return;
  const record = entries.get(id);
  const entry = record?.entry;
  if (entry?.status === 'done') return;
  openDialog(id ? 'editRequest' : 'askChatgpt', 'chatgptRequestHelp',
    '<form class="form" data-form="chatgpt-note" data-id="' + escape(id) + '" data-sha="' + escape(record?.sha) + '">' +
    field(t('title'), input('title', entry?.title, 'text', ' required autofocus maxlength="120"')) +
    field(t('request'), '<textarea name="details" required maxlength="8000" rows="5">' + escape(entry?.details) +
      '</textarea>', t('chatgptRequestHelp')) + formError + actions('queueRequest',
      id ? button('ask-delete', t('delete'), { value: id, css: 'button danger' }) : '') + '</form>');
}

function buildChatgptNote(form) {
  const previous = entries.get(form.dataset.id)?.entry;
  const data = new FormData(form);
  const title = String(data.get('title')).trim();
  const details = String(data.get('details')).trim();
  if (!title) throw new Error('emptyTitle');
  if (!details) throw new Error('emptyRequest');
  const now = new Date().toISOString();
  return validateEntry({
    ...previous,
    schemaVersion: 1, id: previous?.id || (form.dataset.draftId ||= crypto.randomUUID()), type: 'note',
    title, details, createdAt: previous?.createdAt || now, updatedAt: now, dueDate: null, dueTime: null,
    assigneeIds: [], priority: 'normal', status: 'open', list: '', projectId: null, recurrence: null,
    completedAt: null, completedOccurrences: [], reminders: [], chatgptRequest: { response: '' }
  });
}

function activoRequest(id) {
  if (busy) return;
  const record = entries.get(id);
  const entry = record?.entry;
  const request = entry?.activo;
  if (id && (!request || request.confirmations.length)) return;
  const assigned = entry?.assigneeIds ?? family.members.slice(0, 2).map(member => member.id);
  openDialog(id ? 'editDates' : 'addActivo', 'activoHelp',
    '<form class="form" data-form="activo-request" data-id="' + escape(id) + '" data-sha="' + escape(record?.sha) + '">' +
    '<div class="fields">' + field(t('visitDate'), input('visitDate', request?.visitDate, 'date', ' required autofocus')) +
    field(t('preferredTime'), input('preferredTime', request?.preferredTime, 'time')) +
    field(t('bookingOpenDate'), input('openDate', request?.openDate, 'date', ' required')) +
    field(t('bookingOpenTime'), input('openTime', request?.openTime, 'time', ' required')) + '</div>' +
    '<fieldset><legend>' + escape(t('activoPeople')) + '</legend>' + family.members.map(member =>
      '<label><input type="checkbox" name="assignees" value="' + escape(member.id) + '"' +
      (assigned.includes(member.id) ? ' checked' : '') + '>' + escape(memberName(member.id)) + '</label>').join('') + '</fieldset>' +
    formError + actions('save', entry ? button('ask-delete', t('delete'), { value: entry.id, css: 'button danger' }) : '') + '</form>');
}

function activoConfirm(id, memberId) {
  if (busy) return;
  const record = entries.get(id);
  const entry = record?.entry;
  if (!entry?.activo || !entry.assigneeIds.includes(memberId)) return;
  const pass = entry.activo.confirmations.find(item => item.memberId === memberId);
  openDialog(pass ? 'editConfirmation' : 'recordConfirmation', 'confirmationHelp',
    '<form class="form" data-form="activo-confirm" data-id="' + escape(id) + '" data-sha="' + escape(record.sha) +
    '" data-member="' + escape(memberId) + '"><p class="help">' + escape(t('confirmationHelp')) + '</p>' +
    '<p><strong>' + escape(memberName(memberId)) + '</strong></p><div class="fields">' +
    field(t('visitDate'), input('date', pass?.date ?? entry.activo.visitDate, 'date', ' required autofocus')) +
    field(t('time'), input('time', pass?.time ?? entry.activo.preferredTime, 'time', ' required')) + '</div>' +
    field(t('bookingReference'), input('reference', pass?.reference, 'text', ' maxlength="100"')) + formError + actions('save') + '</form>');
}

function buildActivo(form, confirm) {
  const previous = entries.get(form.dataset.id)?.entry;
  const data = new FormData(form);
  const get = name => String(data.get(name) ?? '').trim();
  const now = new Date().toISOString();
  if (confirm) {
    const memberId = form.dataset.member;
    const existing = previous.activo.confirmations.find(pass => pass.memberId === memberId);
    const confirmations = previous.activo.confirmations.filter(pass => pass.memberId !== memberId);
    confirmations.push({ memberId, date: get('date'), time: get('time'), reference: get('reference'),
      confirmedAt: existing?.confirmedAt ?? now });
    const done = confirmations.length === previous.assigneeIds.length;
    return validateEntry({ ...previous, updatedAt: now, status: done ? 'done' : 'in_progress',
      completedAt: done ? previous.completedAt ?? now : null, activo: { ...previous.activo, confirmations } });
  }
  const assigneeIds = data.getAll('assignees');
  if (assigneeIds.length !== 2) throw new Error('activoTwoPeople');
  const visitDate = get('visitDate');
  const preferredTime = get('preferredTime') || null;
  const openDate = get('openDate');
  const openTime = get('openTime');
  if (openDate + 'T' + openTime > visitDate + 'T' + (preferredTime || '23:59')) throw new Error('activoOpenBeforeVisit');
  return validateEntry({
    ...previous, schemaVersion: 1, id: previous?.id || (form.dataset.draftId ||= crypto.randomUUID()),
    type: 'note', title: 'Activo · Regadera Daypass', details: '', createdAt: previous?.createdAt || now, updatedAt: now,
    dueDate: null, dueTime: null, assigneeIds, priority: 'normal', status: 'open', list: '', projectId: null,
    recurrence: null, completedAt: null, completedOccurrences: [], reminders: [],
    activo: { visitDate, preferredTime, openDate, openTime, confirmations: [] }
  });
}

function editor({ id, type = 'task', date = '', projectId = '' } = {}) {
  if (busy) return;
  const record = entries.get(id);
  const entry = record?.entry;
  if (entry?.chatgptRequest) return chatgptNote(id);
  if (entry?.activo) {
    route = 'activo';
    render();
    main.focus({ preventScroll: true });
    return;
  }
  const kind = entry?.type || type;
  const assignees = entry?.assigneeIds || [];
  const recurrence = entry?.recurrence;
  const projects = getEntries().filter(item => item.type === 'project' && item.id !== id).sort(byTitle);
  const chosenProject = entry?.projectId || projectId;
  if (chosenProject && !projects.some(project => project.id === chosenProject)) {
    projects.push({ id: chosenProject, title: t('unlinked') });
  }
  const project = '<select name="projectId">' + option('', t('noProject'), chosenProject) +
    projects.map(item => option(item.id, item.title, chosenProject)).join('') + '</select>';
  openDialog(entry ? 'editor' : 'newEntry', 'planner',
    '<form class="form" data-form="entry" data-id="' + (id || '') + '" data-sha="' + escape(record?.sha) + '">' +
    field(t('title'), input('title', entry?.title, 'text', ' required autofocus maxlength="120"')) +
    '<div class="fields">' + field(t('type'), select('type', TYPES, kind, typeText)) +
    field(t('status'), select('status', STATUSES, entry?.status || 'open')) +
    field(t('priority'), select('priority', PRIORITIES, entry?.priority || 'normal')) +
    '<div data-fields="list">' + field(t('list'), input('list', entry?.list, 'text', ' maxlength="60"')) + '</div>' +
    '<div data-fields="project">' + field(t('projectLink'), project) + '</div></div>' +
    field(t('details'), '<textarea name="details" maxlength="8000" rows="3">' + escape(entry?.details) + '</textarea>') +
    '<fieldset><legend>' + escape(t('assignees')) + '</legend>' +
    family.members.map(member => '<label><input type="checkbox" name="assignees" value="' + escape(member.id) + '"' +
      (assignees.includes(member.id) ? ' checked' : '') + '>' + escape(memberName(member.id)) + '</label>').join('') + '</fieldset>' +
    '<div class="fields"><div data-fields="date">' + field(t('date'), input('date', entry?.dueDate || date, 'date', ' min="1900-01-01" max="9999-12-31"')) +
    '</div>' + field(t('time'), input('time', entry?.dueTime, 'time')) +
    field(t('recurrence'), select('repeat', ['', ...FREQUENCIES], recurrence?.frequency || '', value => t(value || 'never'))) +
    '<div data-fields="repeat">' + field(t('interval'), input('interval', recurrence?.interval || 1, 'number', ' min="1" max="99"'), t('recurrenceHelp')) +
    '</div><div data-fields="repeat">' + field(t('until'), input('until', recurrence?.until, 'date', ' min="1900-01-01" max="9999-12-31"')) +
    '</div></div>' + field(t('offsets'), input('offsets', entry
      ? entry.reminders.map(item => item.offsetMinutes).join(', ')
      : (kind === 'reminder' ? '0' : ''), 'text', ' maxlength="64"'), t('offsetsHelp')) +
    (entry?.completedOccurrences.length ? '<p class="help">' + escape(t('repeatChanged')) + '</p>' : '') +
    formError + actions('save', entry ? button('ask-delete', t('delete'), { value: entry.id, css: 'button danger' }) : '') + '</form>');
  editorFields(dialog.querySelector('form'));
}

function editorFields(form) {
  const { type, date, repeat, interval, until } = form.elements;
  form.querySelector('[data-fields="list"]').hidden = !['task', 'shopping'].includes(type.value);
  form.querySelector('[data-fields="project"]').hidden = !['task', 'milestone'].includes(type.value);
  for (const node of form.querySelectorAll('[data-fields="repeat"]')) node.hidden = !repeat.value;
  date.required = DATED.includes(type.value);
  interval.disabled = !repeat.value;
  until.disabled = !repeat.value;
}

function deleteDialog(id) {
  const record = entries.get(id);
  if (!record || busy) return;
  const entry = record.entry;
  const hint = entry.type === 'project' ? 'confirmProject' : entry.recurrence ? 'confirmSeries' : 'confirmDelete';
  openDialog('confirm', hint, '<form class="form" data-form="delete" data-id="' + id + '" data-sha="' +
    escape(record.sha) + '"><p><strong>' + escape(entry.title) + '</strong></p><p>' + escape(t(hint)) + '</p>' +
    formError + '<div class="form-actions">' + button('edit', t('cancel'), { value: id }) +
    '<button type="submit" class="button danger">' + escape(t('delete')) + '</button></div></form>');
}

function buildEntry(form) {
  const previous = entries.get(form.dataset.id)?.entry;
  const data = new FormData(form);
  const get = name => String(data.get(name) || '').trim();
  const title = get('title');
  if (!title) throw new Error('emptyTitle');
  const offsets = get('offsets') ? get('offsets').split(',').map(value => value.trim()) : [];
  if (offsets.length > 8 || offsets.some(value => !/^\d{1,5}$/.test(value) || Number(value) > 43200) ||
      new Set(offsets.map(Number)).size !== offsets.length) throw new Error('invalidOffsets');
  const dueDate = get('date') || null;
  const dueTime = get('time') || null;
  const repeat = get('repeat');
  const until = get('until') || null;
  if (!dueDate && (dueTime || repeat || offsets.length)) throw new Error('setDateFirst');
  if (repeat && until && until < dueDate) throw new Error('invalidDateInput');
  const type = get('type');
  const now = new Date().toISOString();
  const status = get('status');
  const entry = {
    ...previous,
    schemaVersion: 1, id: previous?.id || (form.dataset.draftId ||= crypto.randomUUID()), type, title, details: get('details'),
    createdAt: previous?.createdAt || now, updatedAt: now, dueDate, dueTime, status, priority: get('priority'),
    assigneeIds: [...new Set([
      ...data.getAll('assignees'), ...(previous?.assigneeIds || []).filter(id => !family.members.some(member => member.id === id))
    ])],
    list: ['task', 'shopping'].includes(type) ? get('list') : '',
    projectId: ['task', 'milestone'].includes(type) ? get('projectId') || null : null,
    recurrence: repeat ? { ...previous?.recurrence, frequency: repeat, interval: Number(get('interval')), until } : null,
    completedAt: status === 'done' ? previous?.completedAt || now : null,
    completedOccurrences: [], reminders: []
  };
  if (entry.recurrence) {
    entry.completedOccurrences = (previous?.completedOccurrences || []).filter(item =>
      occurrencesBetween(entry, item.date, item.date).length);
  }
  entry.reminders = offsets.map(Number).sort((a, b) => a - b).map(offsetMinutes => {
    const old = previous?.reminders.find(item => item.offsetMinutes === offsetMinutes);
    return { ...old, id: old?.id || crypto.randomUUID(), offsetMinutes,
      notifyAt: occurrenceReminder({ offsetMinutes }, entry, dueDate) };
  });
  return validateEntry(entry);
}

function applySnapshot(snapshot) {
  family = snapshot.family;
  familySha = snapshot.familySha;
  entries = new Map(snapshot.entries.map(record => [record.entry.id, record]));
  syncedAt = Date.now();
}

async function connect(form) {
  const data = new FormData(form);
  const passwordInput = form.elements.password;
  const username = String(data.get('username')).trim();
  const password = String(data.get('password'));
  passwordInput.value = '';
  const connecting = new FamilyHubStore();
  store = connecting;
  try {
    await connecting.signIn(username, password);
    const snapshot = await connecting.load();
    if (store !== connecting || !form.isConnected) return;
    applySnapshot(snapshot);
    mode = 'private';
    route = requestedRoute;
    requestedRoute = 'dashboard';
    closeDialog();
    render();
    main.focus({ preventScroll: true });
  } catch (error) {
    connecting.close();
    if (store === connecting) store = null;
    if (form.isConnected) throw error;
  }
}

function demo() {
  mode = 'demo';
  route = 'dashboard';
  family = { schemaVersion: 1, timeZone: ZONE, members: [{ id: 'member-1', name: 'Alex' }, { id: 'member-2', name: 'Sam' }] };
  familySha = '';
  entries = new Map();
  const day = today();
  const add = (type, titles, options = {}) => {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const title = titles[language === 'es' ? 1 : 0];
    const entry = { schemaVersion: 1, id, type, title, details: '', dueDate: null, dueTime: null, status: 'open',
      priority: 'normal', assigneeIds: [], list: '', projectId: null, recurrence: null,
      createdAt: now, updatedAt: now, completedAt: null, completedOccurrences: [], reminders: [], ...options };
    if (type === 'reminder') {
      entry.reminders.push({
        id: crypto.randomUUID(), offsetMinutes: 60, notifyAt: occurrenceReminder({ offsetMinutes: 60 }, entry, entry.dueDate)
      });
    }
    entries.set(id, { entry, sha: '' });
    return id;
  };
  add('appointment', ['Coffee with the family', 'Café en familia'], { dueDate: addDays(day, 2), dueTime: '11:30' });
  add('appointment', ['Bike tune-up', 'Ajuste de bicicletas'], { dueDate: addDays(day, 5), dueTime: '16:00' });
  add('task', ['Return library books', 'Devolver los libros'], { dueDate: day, assigneeIds: ['member-1'] });
  add('task', ['Book train tickets', 'Reservar boletos de tren'], { dueDate: addDays(day, 3), priority: 'high', assigneeIds: ['member-2'] });
  add('reminder', ['Water the plants', 'Regar las plantas'], { dueDate: addDays(day, 1), dueTime: '18:00',
    recurrence: { frequency: 'weekly', interval: 1, until: null } });
  add('shopping', ['Avocados', 'Aguacates']);
  add('shopping', ['Oats', 'Avena']);
  const projectId = add('project', ['Balcony garden', 'Jardín del balcón']);
  add('milestone', ['Choose the planters', 'Elegir las macetas'], { projectId, dueDate: addDays(day, 7) });
  add('note', ['Weekend ideas', 'Ideas para el fin de semana'], { details: language === 'es'
    ? 'Ir al mercado temprano y pasear por el parque.' : 'Go to the market early and take a walk in the park.' });
  render();
  main.focus({ preventScroll: true });
}

function lock() {
  store?.close();
  store = null;
  family = null;
  familySha = null;
  entries.clear();
  busy = false;
  pushSetup = null;
  calendarState = null;
  calendarBusy = false;
  mode = 'locked';
  route = 'dashboard';
  calDate = today();
  closeDialog();
  announce('');
  render();
}

async function sync(announceSuccess = true) {
  if (busy || !store || dialog.open) return;
  const active = store;
  busy = true;
  render();
  try {
    const snapshot = await active.load();
    if (store !== active) return;
    applySnapshot(snapshot);
    if (announceSuccess) announce(t('synced'));
  } catch (error) {
    if (store === active) showError(error);
  } finally {
    if (store === active) {
      busy = false;
      render();
      if (announceSuccess) document.querySelector('[data-action="sync"]')?.focus({ preventScroll: true });
    }
  }
}

async function toggle(id, date, source) {
  const record = entries.get(id);
  if (!record || busy) return;
  const active = store;
  busy = true;
  source.disabled = true;
  try {
    const entry = toggleCompletion(record.entry, date);
    const sha = active ? await active.saveEntry(entry, record.sha) : '';
    if (active !== store || mode === 'locked') return;
    entries.set(id, { entry, sha });
    announce(t('saved'));
  } catch (error) {
    if (active === store) showError(error);
  } finally {
    if (active === store && mode !== 'locked') {
      busy = false;
      render();
      document.querySelector('[data-action="toggle"][data-value="' + id + '"]')?.focus({ preventScroll: true });
    }
  }
}

document.addEventListener('click', async event => {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const { action, value, date } = target.dataset;
  switch (action) {
    case 'route':
      if (mode === 'locked' || !routes.includes(value)) return;
      route = value;
      render();
      if (value === 'settings' && mode === 'private') {
        void preparePush();
        if (!calendarState || calendarState.unavailable) void changeCalendar('calendar-load');
      }
      window.scrollTo(0, 0);
      main.focus({ preventScroll: true });
      break;
    case 'theme':
      theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      pref('theme', theme);
      setTheme();
      break;
    case 'connect': connectDialog(); break;
    case 'demo': demo(); break;
    case 'lock': lock(); main.focus(); break;
    case 'close': if (!busy) closeDialog(); break;
    case 'new': editor({ type: value, date }); break;
    case 'chatgpt-note': chatgptNote(value); break;
    case 'activo-request': activoRequest(value); break;
    case 'activo-confirm': activoConfirm(value, date); break;
    case 'milestone': editor({ type: 'milestone', projectId: value }); break;
    case 'edit': editor({ id: value }); break;
    case 'ask-delete': deleteDialog(value); break;
    case 'sync': await sync(); break;
    case 'push-on':
    case 'push-off':
    case 'push-test': await changePush(action, target); break;
    case 'calendar-load':
    case 'calendar-create':
    case 'calendar-copy':
    case 'calendar-revoke': await changeCalendar(action); break;
    case 'toggle': await toggle(value, date, target); break;
    case 'calmode':
      calMode = value;
      render();
      document.querySelector('[data-action="calmode"][aria-pressed="true"]')?.focus({ preventScroll: true });
      break;
    case 'shift':
      calDate = calMode === 'month' ? addMonths(calDate, Number(value)) : addDays(calDate, 7 * Number(value));
      render();
      document.querySelector('[data-action="shift"][data-value="' + value + '"]')?.focus({ preventScroll: true });
      break;
    case 'day':
      calDate = value;
      render();
      document.querySelector('[data-action="day"][aria-pressed="true"]')?.focus({ preventScroll: true });
      break;
    case 'filter':
      filters[route] = value;
      render();
      document.querySelector('[data-action="filter"][aria-pressed="true"]')?.focus({ preventScroll: true });
      break;
    case 'install':
      if (!installPrompt) announce(t('installHelp'));
      else {
        const prompt = installPrompt;
        installPrompt = null;
        renderFrame();
        try { await prompt.prompt(); } catch { announce(t('installHelp')); }
      }
  }
});

document.addEventListener('submit', async event => {
  const form = event.target;
  if (!form.dataset.form) return;
  event.preventDefault();
  if (busy) return;
  const { id, sha, form: kind } = form.dataset;
  const submit = form.querySelector('[type="submit"]');
  form.querySelector('.form-error').textContent = '';
  busy = true;
  submit.disabled = true;
  const label = submit.textContent;
  submit.textContent = t(kind === 'connect' ? 'connecting' : 'saving');
  const active = store;
  let success = false;
  try {
    if (kind === 'connect') {
      await connect(form);
      return;
    }
    if (['entry', 'chatgpt-note', 'activo-request', 'activo-confirm'].includes(kind)) {
      const entry = kind === 'entry' ? buildEntry(form) : kind === 'chatgpt-note' ? buildChatgptNote(form) :
        buildActivo(form, kind === 'activo-confirm');
      const saved = active ? await active.saveEntry(entry, sha) : '';
      if (active !== store || mode === 'locked') return;
      entries.set(entry.id, { entry, sha: saved });
    }
    if (kind === 'delete') {
      if (active) await active.deleteEntry(id, sha);
      if (active !== store || mode === 'locked') return;
      entries.delete(id);
    }
    if (kind === 'settings') {
      const data = new FormData(form);
      const update = { ...family, members: family.members.map((member, index) =>
        ({ ...member, name: String(data.get('member-' + index) || '').trim() })) };
      const saved = active ? await active.saveFamily(update, familySha) : '';
      if (active !== store || mode === 'locked') return;
      family = update;
      familySha = saved;
    }
    success = true;
  } catch (error) {
    if (form.isConnected) showError(error, form);
  } finally {
    busy = false;
    if (kind === 'connect' && mode === 'private') {
      render();
    } else if (success) {
      closeDialog();
      render();
      main.focus({ preventScroll: true });
      announce(t({ delete: 'deleted', 'chatgpt-note': 'requestQueued' }[kind] || 'saved'));
    } else if (form.isConnected) {
      submit.disabled = false;
      submit.textContent = label;
    }
  }
});

document.addEventListener('change', event => {
  if (event.target.id === 'language') {
    language = event.target.value;
    pref('language', language);
    announce('');
    render();
  }
  const form = event.target.form;
  if (form?.dataset.form === 'entry') editorFields(form);
});

dialog.addEventListener('cancel', event => {
  event.preventDefault();
  if (!busy) closeDialog();
});
themeMedia.addEventListener('change', setTheme);
for (const name of ['online', 'offline']) window.addEventListener(name, renderFrame);
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installPrompt = event;
  renderFrame();
});
window.addEventListener('appinstalled', () => {
  installPrompt = null;
  renderFrame();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && Date.now() - syncedAt > 60000) void sync(false);
});
window.addEventListener('pagehide', () => {
  if (mode !== 'locked' || store) lock();
});
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('message', event => {
    if (event.data?.route !== 'activo') return;
    if (mode === 'locked') requestedRoute = 'activo';
    else {
      route = 'activo';
      render();
      void sync(false);
    }
  });
}
render();
