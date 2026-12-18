import { calendarLayout, clockAt, clockLabel, eventTiming } from './calendar.mjs';
import { applyEdit, EditConflict, budgetTotals, expenseBudget } from './sync.mjs';

const base = '/api/yellowstone';
const sessionKey = 'yellowstone-planner-session';
const $ = (id) => document.getElementById(id);
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const dateText = (date, format) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...format }).format(new Date(date + 'T00:00:00Z'));
const publicPlaces = {
  airport: ['Bozeman Airport', 45.7773, -111.1604],
  west: ['West Yellowstone', 44.662, -111.104],
  bozeman: ['Downtown Bozeman', 45.6786, -111.0475],
  bigsky: ['Big Sky · Mountain Village', 45.2848, -111.4015],
  faithful: ['Old Faithful', 44.4597, -110.8282],
  canyon: ['Grand Canyon of the Yellowstone', 44.719, -110.495],
  discovery: ['Grizzly & Wolf Discovery Center', 44.6571, -111.099],
  rendezvous: ['Rendezvous Ski Trails', 44.6537, -111.1104],
  hebgen: ['Hebgen Lake', 44.848, -111.231],
  hotsprings: ['Bozeman Hot Springs', 45.6592, -111.1862],
  museum: ['Museum of the Rockies', 45.6582, -111.0458],
};
let places = publicPlaces;
const segments = [
  ['arrival', 'Bozeman Airport to West Yellowstone', '91 mi · about 1h 45m', 'airport', 'west'],
  ['snow', 'West Entrance to Old Faithful', 'Guided oversnow route · approximate', 'west', 'faithful'],
  ['transfer', 'West Yellowstone to Bozeman', '89 mi · about 1h 45m', 'west', 'bozeman'],
  null,
  ['ski', 'Bozeman to Big Sky Resort', '51 mi · about 1h 18m each way', 'bozeman', 'bigsky'],
  ['departure', 'Bozeman to the airport', '10 mi · about 16 min', 'bozeman', 'airport'],
];
let trip;
let token = sessionStorage.getItem(sessionKey) || '';
let preview = false;
let tab = 'itinerary';
let dayIndex = 0;
let wholeTrip = false;
let bookingFilter = 'All';
let mobileBag = 0;
let lastPackingStroke;
let refreshing = false;
let edit;
let pendingConflict;
let saving = false;
let googleScript;
let map;
let mapLayers;
const pinMarkers = new Map();
let routes = {};
let routeRequest;
let fitPending = true;

function el(tag, cls, text) {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  if (text !== undefined) element.textContent = text;
  return element;
}

function button(label, action, css = 'quiet') {
  const result = el('button', css, label);
  result.type = 'button';
  result.addEventListener('click', action);
  return result;
}

function editControl(key, name, action, label = 'Edit') {
  const control = button('', () => {
    action();
    if ($('editor').open) edit.returnKey = key;
  }, 'edit-control');
  control.dataset.editKey = key;
  control.setAttribute('aria-label', 'Edit ' + name);
  control.title = 'Edit ' + name;
  control.append(el('span', 'edit-face', label));
  return control;
}

function link(label, url) {
  const result = el('a', '', label);
  result.href = url;
  result.target = '_blank';
  result.rel = 'noopener noreferrer';
  return result;
}

function badge(status) {
  const result = el('span', 'badge', status);
  result.dataset.status = status;
  return result;
}

function mapsLink(from, to) {
  const position = ([, lat, lon]) => lat + ',' + lon;
  const params = new URLSearchParams({ api: '1', origin: position(places[from]), destination: position(places[to]), travelmode: 'driving' });
  return 'https://www.google.com/maps/dir/?' + params;
}

async function request(path = '', options = {}) {
  const response = await fetch(base + path, {
    ...options,
    cache: 'no-store',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.message || 'The planner is unavailable. Try again.');
    error.status = response.status;
    throw error;
  }
  return data;
}

function setSync(label, state = '') {
  if ($('sync').textContent !== label) $('sync').textContent = label;
  $('sync').dataset.state = state;
}

function resetSession() {
  token = '';
  trip = undefined;
  places = publicPlaces;
  sessionStorage.removeItem(sessionKey);
  $('event-popup').close();
  $('event-body').replaceChildren();
  $('editor').close();
  $('edit-fields').replaceChildren();
  for (const id of ['dates', 'agenda', 'route', 'bookings', 'budget', 'pack-list', 'pack-notice', 'bag-filters', 'trip-dates']) $(id).replaceChildren();
  mapLayers?.clearLayers();
  pinMarkers.clear();
  edit = undefined;
  pendingConflict = null;
  $('workspace').hidden = true;
  $('sync').hidden = true;
  $('sign-out').hidden = true;
  $('gate').hidden = false;
}

async function signOut() {
  try {
    if (token) await fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + token } });
  } catch {
    // The browser can still clear its session if the network is unavailable.
  } finally {
    resetSession();
    await showSignIn();
  }
}

async function signIn({ credential }) {
  $('gate-status').textContent = 'Signing in…';
  try {
    const result = await request('/session', { method: 'POST', body: JSON.stringify({ credential }) });
    token = result.token;
    sessionStorage.setItem(sessionKey, token);
    const current = await request('/plan');
    openTrip(current);
  } catch (error) {
    $('gate-status').textContent = error.message;
  }
}

async function showSignIn(config) {
  try {
    const { googleClientId } = config || await request();
    if (!googleClientId) throw new Error('Google sign-in is unavailable.');
    if (!googleScript) {
      googleScript = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://accounts.google.com/gsi/client';
        script.onload = resolve;
        script.onerror = reject;
        document.head.append(script);
      });
      await googleScript;
      window.google.accounts.id.initialize({ client_id: googleClientId, callback: signIn, ux_mode: 'popup' });
    } else {
      await googleScript;
    }
    $('google-button').replaceChildren();
    window.google.accounts.id.renderButton($('google-button'), { theme: 'outline', size: 'large' });
    $('gate-status').textContent = '';
  } catch (error) {
    $('gate-status').textContent = error.message || 'Google sign-in could not load. Refresh to try again.';
  }
}

function accept(current, fit = false) {
  if (trip && current.revision <= trip.revision) return;
  if (trip && tab === 'itinerary') {
    const stops = plan => {
      const day = plan.days[dayIndex];
      const linked = plan.bookings.filter(b => b.itineraryDay === day.date);
      return [day.stayPlace, ...day.activities.map(a => a.place), ...linked.map(b => b.place), plan.mapPlaces];
    };
    fit ||= JSON.stringify(stops(trip.plan)) !== JSON.stringify(stops(current.plan));
  }
  places = { ...publicPlaces };
  for (const point of current.plan.mapPlaces || []) {
    places['trip-' + point.id] = [point.name, point.latitude, point.longitude, point.address];
  }
  trip = current;
  render(fit);
}

function openTrip(current) {
  $('gate').hidden = true;
  $('workspace').hidden = false;
  $('sync').hidden = false;
  $('sign-out').hidden = preview;
  accept(current, true);
  setSync(preview ? 'Local preview' : 'Up to date');
}

async function refresh({ quiet = false } = {}) {
  if (!trip || refreshing || saving) return;
  refreshing = true;
  try {
    const current = await request('/plan');
    if (!trip) return;
    const changed = current.revision > trip.revision;
    accept(current);
    setSync(preview ? 'Local preview' : changed && quiet ? 'Trip updated' : 'Up to date');
  } catch (error) {
    if (error.status === 401) {
      resetSession();
      await showSignIn();
      $('gate-status').textContent = 'Your session ended. Sign in again.';
    } else {
      setSync('Could not sync', 'error');
    }
  } finally {
    refreshing = false;
  }
}

async function start() {
  if (location.protocol === 'https:' && location.hostname !== 'www.henryszhang.dev') {
    location.replace('https://www.henryszhang.dev/yellowstone');
    return;
  }
  try {
    const config = await request();
    preview = config.localPreview === true && location.hostname === '127.0.0.1';
    if (preview || token) {
      try { return openTrip(await request('/plan')); }
      catch (error) {
        if (error.status !== 401) throw error;
        resetSession();
      }
    }
    await showSignIn(config);
  } catch (error) {
    $('gate-status').textContent = error.message;
  }
}

function render(fit = false) {
  if (!trip) return;
  const { days, travelers } = trip.plan;
  const first = dateText(days[0].date, { month: 'short', day: 'numeric', year: 'numeric' });
  const last = dateText(days.at(-1).date, { month: 'short', day: 'numeric', year: 'numeric' });
  $('trip-dates').textContent = first + ' – ' + last + ' · ' + travelers.join(' & ');
  for (const section of ['itinerary', 'bookings', 'budget', 'packing']) $(section).hidden = tab !== section;
  for (const toggle of document.querySelectorAll('[data-tab]')) toggle.setAttribute('aria-pressed', String(toggle.dataset.tab === tab));
  if (tab === 'itinerary') renderItinerary(fit);
  if (tab === 'bookings') renderBookings();
  if (tab === 'budget') renderBudget();
  if (tab === 'packing') renderPacking();
}

function renderItinerary(fit) {
  const { days } = trip.plan;
  const day = days[dayIndex];
  const dateButtons = days.map((value, index) => {
    const select = button('', () => {
      dayIndex = index;
      wholeTrip = false;
      render(true);
      $('dates').children[index].focus();
    }, '');
    select.setAttribute('aria-pressed', String(index === dayIndex));
    const dateTop = el('span', 'date-top');
    const formattedDate = dateText(value.date, { weekday: 'short', month: 'short', day: 'numeric' });
    dateTop.append(el('span', 'date-label', formattedDate));
    const holiday = { '12-31': ['NYE', 'New Year’s Eve'], '01-01': ['NYD', 'New Year’s Day'] }[value.date.slice(5)];
    if (holiday) {
      const chip = el('span', 'date-holiday', holiday[0]);
      dateTop.append(chip);
      select.classList.add('holiday-date');
      select.dataset.holiday = holiday[0];
    }
    select.setAttribute('aria-label', [formattedDate, holiday?.[1], value.title].filter(Boolean).join(', '));
    select.append(dateTop, el('span', 'date-title', value.title));
    return select;
  });
  $('dates').replaceChildren(...dateButtons);

  const heading = el('div', 'day-head');
  heading.append(el('h2', '', day.title), editControl(day.date, 'day: ' + day.title, () => openEditor('day', day), 'Edit day'));
  const items = [heading];
  if (day.stayPlace && Object.hasOwn(places, day.stayPlace)) {
    const [name, , , address] = places[day.stayPlace];
    const stay = el('div', 'stay');
    const show = button(name, () => focusPin(day.stayPlace), 'location-link');
    show.setAttribute('aria-label', 'Show overnight stay on map: ' + name);
    stay.append('Stay · ', show);
    if (address) stay.append(el('p', 'details', address));
    items.push(stay);
  } else if (day.stay) items.push(el('p', 'stay', 'Stay · ' + day.stay));
  if (day.notes) items.push(el('p', 'notes', day.notes));
  const previous = $('agenda').dataset.date === day.date ? $('agenda').querySelector('.calendar-scroll')?.scrollTop : 0;
  items.push(renderCalendar(day));
  $('agenda').replaceChildren(...items);
  $('agenda').dataset.date = day.date;
  $('agenda').querySelector('.calendar-scroll').scrollTop = previous || 0;
  updateMap(fit);
}

function notesWithLinks(raw) {
  const notes = el('p', 'event-notes');
  let offset = 0;
  for (const match of raw.matchAll(/\[([^\]\n]+)\]\((https:\/\/[^\s()]+)\)/g)) {
    notes.append(raw.slice(offset, match.index), link(match[1], match[2]));
    offset = match.index + match[0].length;
  }
  notes.append(raw.slice(offset));
  return notes;
}

function renderCalendar(day) {
  const entries = [
    ...day.activities.map(item => ({ group: 'activities', item })),
    ...bookingsOn(day.date).map(item => ({ group: 'bookings', item })),
  ];
  const blocks = calendarLayout(entries);
  const open = entries.filter(({ item }) => !item.time);
  const section = el('div', 'daily-calendar');
  const header = el('div', 'list-head calendar-head');
  header.append(el('h3', '', 'Day calendar'), button('Add event', () => openEditor('activities', null, day.date), ''));
  const scroll = el('div', 'calendar-scroll');
  scroll.tabIndex = 0;
  scroll.setAttribute('aria-label', 'Hourly calendar');
  const ruler = el('div', 'calendar-ruler');
  const first = Math.min(8, ...blocks.map(b => Math.floor(b.start / 60)));
  const last = Math.min(24, Math.max(20, ...blocks.map(b => Math.ceil(b.displayEnd / 60))));
  // Shared grid lines keep the hour ruler aligned when a short event needs a larger tap target.
  const hours = Array.from({ length: last - first + 1 }, (_, i) => (first + i) * 60);
  const boundaries = [...new Set([...hours, ...blocks.flatMap(b => [b.start, b.displayEnd])])].sort((a, b) => a - b);
  const row = new Map(boundaries.map((minute, i) => [minute, i + 1]));
  ruler.style.gridTemplateRows = boundaries.slice(1).map((end, i) =>
    'minmax(calc(var(--hour) * ' + ((end - boundaries[i]) / 60) + '), auto)').join(' ');
  ruler.style.setProperty('--max-lanes', Math.max(1, ...blocks.map(b => b.lanes)));
  const popup = $('event-popup');
  function showDetails({ item, group }, trigger) {
    popup.dataset.group = group;
    popup.dataset.id = item.id;
    $('event-title').textContent = item.title;
    $('event-when').textContent = (group === 'bookings' ? 'Booking' : 'Activity') + ' · ' + eventTiming(item) + ' · ' + item.status;
    const body = $('event-body');
    body.replaceChildren();
    const place = places[item.place];
    if (place) {
      body.append(el('strong', '', place[0]));
      if (place[3]) body.append(el('p', 'details', place[3]));
    }
    const payment = eventPayment(item);
    if (payment) body.append(el('p', 'details', payment));
    if (item.notes || item.details) body.append(notesWithLinks(item.notes || item.details));
    if (item.url?.startsWith('https://')) body.append(link('Open event link', item.url));
    $('event-edit').setAttribute('aria-label', 'Edit ' + groupNames[group] + ': ' + item.title);
    $('event-edit').onclick = () => { popup.close(); openEditor(group, item, day.date); };
    $('event-map').hidden = !place || !window.L;
    $('event-map').onclick = () => {
      delete popup.dataset.id;
      popup.close();
      focusPin(item.place);
      pinMarkers.get(item.place)?.getElement()?.focus({preventScroll: true});
    };
    if (!popup.open) {
      const from = trigger?.getBoundingClientRect();
      popup.showModal();
      if (from && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const to = popup.getBoundingClientRect();
        popup.animate([
          { transformOrigin: 'top left', transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.width / to.width}, ${from.height / to.height})` },
          { transformOrigin: 'top left', transform: 'none' },
        ], { duration: 210, easing: 'cubic-bezier(.2,.8,.2,1)' });
      }
    }
  }
  if (popup.open) {
    const current = entries.find(({group, item}) => group === popup.dataset.group && item.id === popup.dataset.id);
    if (current) showDetails(current);
    else popup.close();
  }
  for (let h = first; h < last; h++) {
    const time = clockAt(h * 60);
    const line = el('div', 'hour-line');
    line.style.gridRow = row.get(h * 60) + ' / ' + row.get((h + 1) * 60);
    line.append(el('span', 'hour-label', clockLabel(time)), button('+', () => openEditor('activities', null, day.date, mobileBag, {time}), 'hour-add'));
    line.lastChild.setAttribute('aria-label', 'Add event at ' + clockLabel(time));
    ruler.append(line);
  }
  for (const block of blocks) {
    const { item, group, start, displayEnd, lane, lanes } = block;
    const card = button('', () => showDetails(block, card), 'calendar-event');
    card.dataset.kind = group;
    card.dataset.eventId = item.id;
    card.setAttribute('aria-haspopup', 'dialog');
    card.dataset.short = String(displayEnd - start <= 50);
    card.style.gridRow = row.get(start) + ' / ' + row.get(displayEnd);
    card.style.setProperty('--lane', lane);
    card.style.setProperty('--lanes', lanes);
    const time = eventTiming(item);
    card.setAttribute('aria-label', item.title + ', ' + time + ', ' + item.status);
    card.title = item.title + ' · ' + time + ' · ' + item.status;
    card.append(el('strong', '', item.title), el('small', '', time));
    if (places[item.place]) card.append(el('span', 'calendar-place', places[item.place][0] + ' · ' + item.status));
    ruler.append(card);
  }
  scroll.append(ruler);
  const shelf = el('details', 'open-events');
  const summary = el('summary', '', 'Time open · ' + open.length);
  shelf.append(summary);
  const previousShelf = $('agenda').dataset.date === day.date && $('agenda').querySelector('.open-events');
  shelf.open = previousShelf ? previousShelf.open : !blocks.length;
  for (const entry of open) {
    const row = button('', () => showDetails(entry, row), 'open-event');
    row.dataset.kind = entry.group;
    row.dataset.eventId = entry.item.id;
    row.setAttribute('aria-haspopup', 'dialog');
    row.append(el('span', '', entry.item.title), badge(entry.item.status));
    shelf.append(row);
  }
  const sub = el('div', 'calendar-key');
  const legacyTimes = entries.some(({item}) => item.time && !item.clockBasis);
  sub.append(el('span', '', legacyTimes ? 'Local times as entered' : 'Mountain time'), el('span', 'key-activity', 'Activity'), el('span', 'key-booking', 'Booking'));
  section.append(header, sub);
  if (open.length) section.append(shelf);
  section.append(scroll);
  return section;
}

function bookingsOn(date) {
  return trip.plan.bookings.filter(booking => booking.itineraryDay === date);
}

function eventPayment(item) {
  if (item.actual != null) return money.format(item.actual / 100) + ' paid';
  return item.estimate == null ? '' : money.format(item.estimate / 100) + ' estimated';
}

function bookingRow(booking) {
  const row = el('li', 'row booking');
  const detail = el('div');
  detail.append(el('h3', '', booking.title), badge(booking.status));
  const dates = [booking.itineraryDay, booking.time && eventTiming(booking), booking.date].filter(Boolean).join(' · ');
  if (dates) detail.append(el('p', 'details', dates));
  const payment = eventPayment(booking);
  if (payment) detail.append(el('p', 'details', payment));
  if (Object.hasOwn(places, booking.place)) {
    const [name, , , address] = places[booking.place];
    const location = tab === 'itinerary' && window.L
      ? button(name, () => focusPin(booking.place), 'location-link') : el('span', '', name);
    const line = el('p', 'details');
    line.append(location);
    if (address) line.append(' · ' + address);
    detail.append(line);
  }
  if (booking.details) detail.append(el('p', '', booking.details));
  if (booking.url) detail.append(link('Open booking link', booking.url));
  row.append(detail, editControl(booking.id, booking.title, () => openEditor('bookings', booking)));
  return row;
}

function renderBookings() {
  const { bookings } = trip.plan;
  const section = el('div', 'card');
  const header = el('div', 'section-head');
  const lead = el('div');
  lead.append(el('h2', '', 'Bookings'));
  header.append(lead, button('Add booking', () => openEditor('bookings'), ''));
  const filters = el('div', 'booking-filters');
  filters.setAttribute('role', 'group');
  filters.setAttribute('aria-label', 'Filter bookings');
  for (const status of ['All', 'To book', 'Confirmed', 'Optional']) {
    const count = status === 'All' ? bookings.length : bookings.filter((booking) => booking.status === status).length;
    const filter = button('', () => {
      bookingFilter = status;
      renderBookings();
      [...$('bookings').querySelectorAll('[data-booking-filter]')].find((item) => item.dataset.bookingFilter === status)?.focus();
    }, 'quiet');
    filter.append(el('span', '', status), el('span', 'filter-count', String(count)));
    filter.dataset.bookingFilter = status;
    filter.setAttribute('aria-pressed', String(bookingFilter === status));
    filters.append(filter);
  }
  const list = el('ul', 'list');
  for (const booking of bookings.filter(({ status }) => bookingFilter === 'All' || bookingFilter === status)) {
    list.append(bookingRow(booking));
  }
  if (!list.children.length) list.append(el('li', 'helper', 'No bookings in this view.'));
  section.append(header, filters, list);
  $('bookings').replaceChildren(section);
}

function packingRow(item, key, name) {
  const row = el('li', 'pack-row');
  const label = el('label', 'pack-check');
  const check = el('input');
  check.type = 'checkbox';
  check.checked = item[key] === 'Packed';
  check.dataset.packKey = key + item.id;
  check.setAttribute('aria-label', item.title + ' packed for ' + name);
  const title = el('span', 'pack-writing', item.title);
  if (check.checked && lastPackingStroke?.key === check.dataset.packKey) {
    const age = performance.now() - lastPackingStroke.time;
    if (age < 240) {
      title.classList.add('inking');
      title.style.animationDelay = '-' + age + 'ms';
    }
  }
  check.addEventListener('change', () => {
    lastPackingStroke = check.checked ? { key: check.dataset.packKey, time: performance.now() } : null;
    title.classList.toggle('inking', check.checked);
    save({ group: 'packing', before: item, after: { [key]: check.checked ? 'Packed' : 'To pack' } });
  });
  label.append(check, title);
  if (item[key] === 'To buy') label.append(el('small', 'buy-note', 'to buy'));
  const editButton = editControl(key + item.id, item.title, () => openEditor('packing', item), '');
  editButton.dataset.packKey = 'edit-' + key + item.id;
  row.append(label, editButton);
  return row;
}

function packingPage(name, index, sharedOnly, openSuggestions) {
  const { travelers, packing = [] } = trip.plan;
  const key = 'bag' + index;
  const assigned = packing.filter(item => item[key]);
  const items = assigned.filter(item => !sharedOnly || (item.bag0 && item.bag1));
  const page = el('section', 'pack-page');
  page.dataset.selected = String(index === mobileBag);
  page.setAttribute('aria-label', name + '’s packing list');
  const head = el('header', 'pack-page-head');
  head.append(el('h3', '', name + '’s bag'),
    el('span', 'pack-tally', assigned.filter(item => item[key] === 'Packed').length + '/' + assigned.length + ' packed'));
  page.append(head);
  for (const priority of ['Essential', 'Optional']) {
    const group = items.filter(item => item.priority === priority);
    if (!group.length) continue;
    page.append(el('h4', 'pack-category', priority === 'Essential' ? 'Essentials' : 'Optional'));
    const list = el('ul', 'pack-lines');
    list.append(...group.map(item => packingRow(item, key, name)));
    page.append(list);
  }
  if (!items.length) page.append(el('p', 'empty-bag', sharedOnly ? 'No shared items yet.' : 'Your list is empty.'));
  const add = button('+ Add item', () => openEditor('packing', null, undefined, index), 'pack-add');
  add.dataset.packKey = 'new-' + key;
  add.setAttribute('aria-label', 'Add item to ' + name + '’s bag');
  page.append(add);
  const suggestions = packing.filter(item => !item[key]);
  if (suggestions.length && !sharedOnly) {
    const other = travelers[1 - index];
    const details = el('details', 'pack-copy');
    details.open = openSuggestions ?? !assigned.length;
    details.dataset.bag = key;
    const summary = el('summary', '', 'From ' + other + '’s bag');
    summary.dataset.packKey = 'from-' + key;
    summary.append(el('small', '', String(suggestions.length)));
    const list = el('ul', 'pack-lines');
    for (const item of suggestions) {
      const row = el('li');
      const copy = button('', () => save({ group: 'packing', before: item, after: { [key]: 'To pack' } }), 'pack-copy-item');
      copy.dataset.packKey = key + item.id;
      copy.setAttribute('aria-label', 'Add ' + item.title + ' to ' + name + '’s list');
      copy.append(el('span', 'pack-plus', '+'), el('span', '', item.title));
      row.append(copy);
      list.append(row);
    }
    details.append(summary, list);
    page.append(details);
  }
  return page;
}

function renderPacking(focusKey = document.activeElement.dataset.packKey) {
  const { travelers } = trip.plan;
  const openByBag = new Map(Array.from($('pack-list').querySelectorAll('details'), d => [d.dataset.bag, d.open]));
  $('bag-filters').replaceChildren(...travelers.map((name, index) => {
    const control = button(name, () => { mobileBag = index; renderPacking(); }, 'pack-tab');
    control.dataset.packKey = 'tab-' + index;
    control.setAttribute('aria-pressed', String(mobileBag === index));
    return control;
  }));
  $('pack-list').replaceChildren(...travelers.map((name, i) =>
    packingPage(name, i, $('shared-packing').checked, openByBag.get('bag' + i))));
  if (focusKey) Array.from($('packing').querySelectorAll('[data-pack-key]'))
    .find(control => control.dataset.packKey === focusKey)?.focus({ preventScroll: true });
}

function renderBudget() {
  const { travelers, bookings } = trip.plan;
  const sources = new Map();
  for (const booking of bookings) sources.set(booking, { group: 'bookings' });
  for (const day of trip.plan.days) {
    for (const activity of day.activities) sources.set(activity, { group: 'activities', date: day.date });
  }
  const pricedEvents = [...sources.keys()].filter(item => item.estimate != null || item.actual != null);
  const expenses = [...trip.plan.expenses, ...pricedEvents];
  const totals = budgetTotals(expenses);
  const section = el('div', 'card');
  const header = el('div', 'section-head');
  const lead = el('div');
  lead.append(el('h2', '', 'Trip budget'), el('p', 'helper', 'Projected total includes payments and remaining estimates for both travelers. Unpriced items are excluded.'));
  header.append(lead, button('Add expense', () => openEditor('expenses'), ''));
  const summary = el('div', 'summary');
  for (const [label, value] of [
    ['Paid so far', totals.paid],
    ['Estimated left to pay', totals.remaining],
    ['Projected trip total', totals.projected],
  ]) {
    const metric = el('div', 'metric');
    metric.append(el('div', 'metric-label', label), el('div', 'metric-value', money.format(value / 100)));
    summary.append(metric);
  }
  const list = el('ul', 'list');
  for (const expense of expenses) {
    const row = el('li', 'row expense');
    const detail = el('div');
    const { paid, remaining, status } = expenseBudget(expense);
    const title = el('div', 'expense-name');
    title.append(el('h3', '', expense.title), badge(status));
    const split = expense.split === 'even' ? 'Split 50/50' : 'For ' + travelers[expense.split];
    const payer = paid > 0 && (expense.payer === '' ? 'Payer unassigned' : 'Paid by ' + travelers[expense.payer]);
    detail.append(title, el('p', 'details', [payer, split].filter(Boolean).join(' · ')));
    const source = sources.get(expense);
    if (source && Object.hasOwn(places, expense.place)) detail.append(el('p', 'details', places[expense.place][0]));
    const amount = el('div', 'amount');
    if (paid > 0) amount.append(el('p', '', money.format(paid / 100) + ' paid'));
    if (remaining > 0) amount.append(el('p', paid > 0 ? 'details' : '', money.format(remaining / 100) + ' left'));
    if (expense.estimate === 0 && paid === 0) amount.append(el('p', '', money.format(0)));
    row.append(detail, amount, editControl([source?.group || 'expenses', source?.date, expense.id].join(':'), expense.title, () =>
      openEditor(source?.group || 'expenses', expense, source?.date)));
    list.append(row);
  }
  if (!list.children.length) list.append(el('li', 'helper', 'No expenses yet.'));
  section.append(header, summary, list);
  $('budget').replaceChildren(section);
}

function focusPin(place) {
  const marker = pinMarkers.get(place);
  if (!marker) return;
  if (window.matchMedia('(max-width: 850px)').matches) $('map-title').scrollIntoView({ block: 'start' });
  const zoom = places[place]?.[3] ? Math.max(map.getZoom(), 16) : map.getZoom();
  map.setView(marker.getLatLng(), zoom, { animate: false });
  marker.openPopup();
}

function updateMap(fit) {
  const segment = segments[dayIndex];
  const day = trip.plan.days[dayIndex];
  const currentSegments = wholeTrip ? segments.filter(Boolean) : segment ? [segment] : [];
  $('map-toggle').textContent = wholeTrip ? 'Show selected day' : 'Show whole trip';
  $('map-toggle').setAttribute('aria-pressed', String(wholeTrip));
  const overview = el('div');
  const title = wholeTrip ? 'All trip routes' : segment?.[1] || 'Local destinations';
  const label = wholeTrip ? 'Solid: driving · dashed: guided oversnow' : segment?.[2] || 'Select a pin to see the area.';
  overview.append(el('strong', '', title), el('small', '', label));
  const details = [overview];
  if (!wholeTrip && segment) {
    const stay = day.stayPlace || trip.plan.days[dayIndex - 1]?.stayPlace;
    const endpoint = id => id === 'bozeman' && Object.hasOwn(places, stay) ? stay : id;
    details.push(segment[0] === 'snow'
      ? link('Winter access', 'https://www.nps.gov/thingstodo/ride-a-snowmobile-or-snowcoach-in-yellowstone.htm')
      : link('Driving directions', mapsLink(endpoint(segment[3]), endpoint(segment[4]))));
  }
  $('route').replaceChildren(...details);

  if (!window.L) {
    $('map').replaceChildren(el('p', 'map-fallback', 'The map could not load. Route details and directions are below.'));
    return;
  }
  const L = window.L;
  if (!map) {
    map = L.map('map', { scrollWheelZoom: false }).setView([45.1, -111.05], 8);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    mapLayers = L.featureGroup().addTo(map);
  }
  if (!routeRequest) {
    routeRequest = fetch('/yellowstone/routes.json').then((response) => {
      if (!response.ok) throw new Error('Routes unavailable.');
      return response.json();
    }).then((data) => {
      routes = data;
      if (trip && tab === 'itinerary') updateMap(true);
    }).catch(() => {
      $('route').append(el('small', '', 'Route lines are unavailable. Use the destination pins and directions.'));
    });
  }
  const dayStops = [...day.activities, ...bookingsOn(day.date)];
  const pins = new Set(wholeTrip ? Object.keys(places) : dayStops.map(({ place }) => place));
  if (day.stayPlace) pins.add(day.stayPlace);
  mapLayers.clearLayers();
  pinMarkers.clear();
  for (const [id, , , from, to] of currentSegments) {
    pins.add(from);
    pins.add(to);
    if (routes[id]) L.polyline(routes[id], {
      color: id === 'snow' ? '#905f15' : '#1f634b',
      opacity: .9, weight: id === 'snow' ? 4 : 5,
      dashArray: id === 'snow' ? '7 8' : undefined,
    }).addTo(mapLayers);
  }
  if (![...pins].some((id) => places[id])) pins.add('bozeman');
  for (const id of pins) {
    if (!Object.hasOwn(places, id)) continue;
    const [name, latitude, longitude, address] = places[id];
    const content = el('div');
    content.append(el('strong', '', name));
    if (address) content.append(el('p', '', address));
    const stops = dayStops.filter(({ place }) => id === place);
    for (const stop of stops) content.append(el('p', '', stop.title + (stop.time ? ' · ' + eventTiming(stop) : '')));
    if (!['faithful', 'canyon'].includes(id)) {
      const params = new URLSearchParams({ api: '1', query: latitude + ',' + longitude });
      content.append(link('Open location', 'https://www.google.com/maps/search/?' + params));
    }
    const icon = L.divIcon({ className: 'location-pin', iconSize: [22, 22], html: '<span></span>' });
    const marker = L.marker([latitude, longitude], { icon, title: name, alt: name }).bindPopup(content).addTo(mapLayers);
    if (id === day.stayPlace) {
      marker.setZIndexOffset(1000);
      marker.bindTooltip(el('span', '', name), {
        permanent: true, direction: 'top', offset: [0, -12], className: 'stay-pin-label',
      });
    }
    pinMarkers.set(id, marker);
  }
  fitPending ||= fit;
  if (fitPending) {
    map.invalidateSize();
    if (mapLayers.getBounds().isValid()) {
      const padding = day.stayPlace ? [64, 44] : [25, 25];
      map.fitBounds(mapLayers.getBounds(), { padding, maxZoom: 12, animate: false });
    }
    fitPending = false;
  }
}

function locationField() {
  return ['place', 'Map location', 'select', [['', 'No map location'], ['new-pin', 'Enter a street address…'], ...Object.entries(places).map(([id, [name]]) => [id, name])]];
}

function paymentFields() {
  return [
    ['estimate', 'Estimated price (USD)', 'number'], ['actual', 'Actual payment (USD)', 'number'],
    ['payer', 'Who paid?', 'select', [['', 'Unassigned'], ...trip.plan.travelers.map((name, index) => [String(index), name])]],
    ['split', 'Split', 'select', [['even', '50/50'], ...trip.plan.travelers.map((name, index) => [String(index), name + ' only'])]],
  ];
}

function attachPinFields(fields, select, initial) {
  const draft = edit;
  const panel = el('fieldset', 'pin-fields');
  panel.append(el('legend', '', 'New location'));
  function field(name, label, placeholder) {
    const wrapper = el('label', '', label);
    const input = el('input');
    input.name = name;
    input.maxLength = 180;
    input.placeholder = placeholder;
    input.value = initial[name] || '';
    wrapper.append(input);
    panel.append(wrapper);
    return input;
  }
  const address = field('pinAddress', 'Street address', 'Street number, street, city, state');
  const search = button('Find address', () => lookup());
  panel.append(search);
  field('pinName', 'Place name (optional)', 'Restaurant, hotel, or trailhead');
  const status = el('p', 'details');
  status.setAttribute('role', 'status');
  const choices = el('div', 'address-matches');
  const mapDetails = el('details', 'address-map');
  mapDetails.append(el('summary', '', 'Choose spot on map'));
  const canvas = el('div', 'pin-picker');
  mapDetails.append(canvas);
  panel.append(status, choices);
  if (window.L) panel.append(mapDetails);
  fields.append(panel);
  let picker, marker, currentSearch;
  draft.point = initial.point;
  function showPoint(point) {
    draft.point = point;
    choices.replaceChildren();
    status.textContent = point.address ? 'Matched address: ' + point.address : 'Map location selected.';
    if (picker) {
      const position = [point.latitude, point.longitude];
      if (marker) marker.setLatLng(position);
      else marker = L.circleMarker(position, {radius: 7, color: '#962f3c', fillOpacity: .9}).addTo(picker);
      picker.setView(position, 16);
    }
  }
  function clearMatch() {
    currentSearch = null;
    draft.point = null;
    choices.replaceChildren();
    status.textContent = '';
    if (marker) { marker.remove(); marker = null; }
  }
  const active = () => edit === draft && panel.isConnected && $('editor').open && select.value === 'new-pin';
  function lookup() {
    const query = address.value.trim();
    if (query.length < 4) {
      status.textContent = 'Enter the street number, street, city and state.';
      address.focus();
      return Promise.resolve(false);
    }
    if (currentSearch) return currentSearch;
    choices.replaceChildren();
    status.textContent = 'Finding address…';
    const task = request('/address', { method: 'POST', body: JSON.stringify({address: query}) }).then(({matches}) => {
      if (!active() || currentSearch !== task) return false;
      if (matches.length === 1) { showPoint(matches[0]); return true; }
      status.textContent = matches.length ? 'Choose the matching address.' : 'No match. Check the street number and city, or choose the spot on the map.';
      for (const match of matches) choices.append(button(match.address, () => showPoint(match)));
      return false;
    }).catch(error => {
      if (active() && currentSearch === task) status.textContent = error.message;
      return false;
    }).finally(() => { if (currentSearch === task) currentSearch = null; });
    currentSearch = task;
    return task;
  }
  draft.resolveAddress = () => choices.childElementCount ? Promise.resolve(false) : lookup();
  address.addEventListener('input', clearMatch);
  address.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); lookup(); }
  });
  const update = () => { panel.disabled = panel.hidden = select.value !== 'new-pin'; };
  select.addEventListener('change', () => { currentSearch = null; update(); });
  update();
  if (draft.point) showPoint(draft.point);
  mapDetails.addEventListener('toggle', () => {
    if (!mapDetails.open || !active()) return;
    if (!picker) {
      picker = L.map(canvas, {scrollWheelZoom:false}).setView(map?.getCenter() || places.bozeman.slice(1), Math.max(map?.getZoom() || 12, 10));
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
      }).addTo(picker);
      picker.on('click', ({latlng}) => {
        currentSearch = null;
        showPoint({latitude: latlng.lat, longitude: latlng.lng});
      });
    }
    picker.invalidateSize();
    if (draft.point) showPoint(draft.point);
  });
  $('editor').addEventListener('close', () => picker?.remove(), {once:true});
}

function eventFields(booking) {
  const days = trip.plan.days.map(day => [day.date, dateText(day.date, {weekday: 'short', month: 'short', day: 'numeric'})]);
  return [
    ['title', 'Event name', 'text', true],
    ['itineraryDay', 'Day', 'select', booking ? [['', 'Unscheduled'], ...days] : days],
    ['time', 'Start (Mountain)', 'time'], ['endTime', 'End (Mountain)', 'time'],
    locationField(), ['status', 'Status', 'select', booking ? ['To book', 'Optional', 'Confirmed'] : ['Planned', 'Proposed', 'Confirmed']],
    [booking ? 'details' : 'notes', 'Description (optional)', 'textarea'],
    ['url', 'Link (optional)', 'url'],
    ...(booking ? [['date', 'Additional dates or date range', 'text']] : []),
    ...paymentFields(),
  ];
}

const fieldsFor = {
  day: () => [
    ['title', 'Day title', 'text', true], ['stay', 'Accommodation', 'text'], ['notes', 'Daily notes', 'textarea'],
  ],
  activities: () => eventFields(false),
  bookings: () => eventFields(true),
  packing: () => [
    ['title', 'Item', 'text', true], ['priority', 'Priority', 'select', ['Essential', 'Optional']],
    ...trip.plan.travelers.map((name, index) => ['bag' + index, name + '’s bag', 'select',
      [['', 'Leave off list'], 'To pack', 'To buy', 'Packed']]),
  ],
  expenses: () => [
    ['title', 'Expense', 'text', true], ...paymentFields(),
  ],
};

const defaults = {
  activities: { status: 'Planned', split: 'even' }, bookings: { status: 'To book', split: 'even' }, expenses: { split: 'even' },
};
const groupNames = { packing: 'packing item', activities: 'activity', bookings: 'booking', expenses: 'expense' };

function openEditor(group, item = null, date = item?.date, bagIndex = mobileBag, initial = {}) {
  if (saving) return;
  if (group === 'packing') {
    defaults.packing = { priority: 'Essential',
      bag0: bagIndex === 0 || $('shared-packing').checked ? 'To pack' : '',
      bag1: bagIndex === 1 || $('shared-packing').checked ? 'To pack' : '' };
  }
  edit = { group, before: item === null ? null : structuredClone(item), date: group === 'activities' || group === 'day' ? date : undefined };
  $('edit-title').textContent = group === 'day' ? 'Edit day'
    : (item ? 'Edit ' : 'Add ') + groupNames[group];
  $('edit-fields').replaceChildren();
  $('edit-notice').textContent = '';
  $('apply-conflict').hidden = true;
  pendingConflict = null;
  $('remove-item').hidden = !item || !groupNames[group];
  const isEvent = group === 'bookings' || group === 'activities';
  const fields = $('edit-fields');
  fields.classList.toggle('event-fields', isEvent);
  const costs = el('details', 'event-costs');
  costs.open = tab === 'budget';
  const costToggle = el('summary', '', 'Budget & payment');
  const icon = el('span', 'disclosure-icon');
  icon.setAttribute('aria-hidden', 'true');
  icon.append(el('span', '', '+'), el('span', '', '−'));
  costToggle.append(icon);
  const costFields = el('div', 'cost-fields');
  costs.append(costToggle, costFields);
  if (isEvent && !item) {
    $('edit-title').textContent = 'Add event';
    const kind = el('label', '', 'Event type');
    const select = el('select');
    select.setAttribute('aria-label', 'Event type');
    for (const [key, name] of [['activities', 'Activity'], ['bookings', 'Booking']]) {
      select.add(new Option(name, key, false, group === key));
    }
    kind.append(select); fields.append(kind);
    select.addEventListener('change', () => {
      const draft = Object.fromEntries(new FormData($('edit-form')));
      draft.details = draft.notes ?? draft.details;
      draft.notes = draft.details;
      draft.point = edit.point;
      if (draft.status !== 'Confirmed') delete draft.status;
      openEditor(select.value, null, draft.itineraryDay || trip.plan.days[dayIndex].date, bagIndex, draft);
      fields.querySelector('select').focus({ preventScroll: true });
    });
  }
  for (const [name, label, type, choice] of fieldsFor[group]()) {
    const wrapper = el('label', '', label);
    const input = el(['textarea', 'select'].includes(type) ? type : 'input');
    input.name = name;
    input.setAttribute('aria-label', label);
    if (type === 'select') {
      for (const option of choice) {
        const [value, optionLabel] = Array.isArray(option) ? option : [option, option];
        const node = el('option', '', optionLabel);
        node.value = value;
        input.append(node);
      }
    } else if (type === 'textarea') input.maxLength = 4000;
    else {
      input.type = type;
      if (type === 'url') input.placeholder = 'https://';
      input.required = choice === true;
      if (type === 'number') {
        input.min = 0;
        input.max = 1000000;
        input.step = '0.01';
        input.inputMode = 'decimal';
      } else input.maxLength = type === 'url' ? 2000 : name === 'date' ? 80 : 180;
    }
    let value = item?.[name] ?? defaults[group]?.[name] ?? '';
    if (isEvent && name === 'itineraryDay') value = group === 'activities' ? date : item ? item.itineraryDay || '' : trip.plan.days[dayIndex].date;
    if (Object.hasOwn(initial, name)) value = initial[name];
    if (name === 'place' && value && !Array.from(input.options).some(option => option.value === value)) {
      input.add(new Option(value, value));
    }
    input.value = type === 'number' && value !== '' && !Object.hasOwn(initial, name) ? (value / 100).toFixed(2) : value;
    wrapper.append(input);
    wrapper.dataset.field = name;
    if (isEvent && ['estimate','actual','payer','split'].includes(name)) costFields.append(wrapper);
    else fields.append(wrapper);
    if (isEvent && name === 'place') attachPinFields(fields, input, initial);
  }
  if (isEvent) {
    fields.append(costs);
    if (item?.time && !item.clockBasis) {
      fields.querySelector('[data-field="time"]').title = 'Existing start is in the originally entered local time. Enter new times in Mountain time.';
      fields.querySelector('[data-field="endTime"]').after(el('p', 'details', 'Older event: check the time zone before updating its times to Mountain time.'));
    }
  }
  if (!$('editor').open) {
    $('save-item').classList.remove('saved');
    $('save-item').lastElementChild.textContent = 'Save changes';
    $('editor').showModal();
  }
}

function showConflict(error, operation) {
  $('edit-notice').textContent = error.message;
  pendingConflict = error.canKeep ? operation : null;
  $('apply-conflict').hidden = !pendingConflict;
}

async function save(operation, keep = false) {
  if (saving) return;
  saving = true;
  const quickCheck = operation.group === 'packing' && !$('editor').open;
  const packFocus = document.activeElement.dataset.packKey;
  if (quickCheck) {
    $('pack-notice').textContent = '';
    $('pack-list').inert = true;
  }
  $('save-item').disabled = true;
  $('remove-item').disabled = true;
  $('apply-conflict').disabled = true;
  $('close-editor').disabled = true;
  $('edit-notice').textContent = '';
  $('apply-conflict').hidden = true;
  setSync('Saving…');
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const snapshot = trip;
      const plan = applyEdit(snapshot.plan, operation, keep);
      if (JSON.stringify(plan) === JSON.stringify(snapshot.plan)) {
        $('editor').close();
        setSync(preview ? 'Local preview' : 'Up to date');
        return;
      }
      try {
        const current = await request('/plan', {
          method: 'PUT', body: JSON.stringify({ plan, revision: snapshot.revision }),
        });
        accept(current, Boolean(operation.newPlace || operation.after?.place !== operation.before?.place));
        setSync(preview ? 'Saved locally' : 'Saved for both travelers');
        if (!quickCheck) {
          const control = $('save-item');
          if (operation.after && $('editor').open) {
            control.classList.add('saved');
            control.lastElementChild.textContent = 'Saved';
            await new Promise(resolve => setTimeout(resolve, 450));
          }
          $('editor').close();
        }
        return;
      } catch (error) {
        if (error.status !== 409) throw error;
        accept(await request('/plan'));
      }
    }
    throw new Error('The trip is still changing. Try saving again.');
  } catch (error) {
    if (quickCheck) {
      $('pack-notice').textContent = error instanceof EditConflict
        ? 'This item changed on the other device. Review the checklist and try again.'
        : 'Could not update the checklist. ' + error.message;
      setSync('Not saved', 'error');
    } else if (error instanceof EditConflict) {
      showConflict(error, operation);
      setSync('Review conflicting edit', 'error');
    } else {
      $('edit-notice').textContent = error.status === 401 ? 'Your session ended. Copy your changes before signing in again.' : error.message;
      setSync('Not saved', 'error');
    }
  } finally {
    saving = false;
    if (quickCheck) {
      $('pack-list').inert = false;
      if (trip && tab === 'packing') renderPacking(packFocus);
    }
    $('save-item').disabled = false;
    $('remove-item').disabled = false;
    $('apply-conflict').disabled = false;
    $('close-editor').disabled = false;
  }
}

$('edit-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  const after = {};
  for (const [name, , type] of fieldsFor[edit.group]()) {
    const value = String(data.get(name) || '').trim();
    after[name] = type === 'number' ? (value === '' ? null : Math.round(Number(value) * 100)) : value;
  }
  const operation = { ...edit };
  if (edit.group === 'activities' || edit.group === 'bookings') {
    if (after.endTime && (!after.time || (after.endTime <= after.time && !(after.endTime === '00:00' && after.time !== '00:00')))) {
      $('edit-notice').textContent = 'Choose an end after the start. Use midnight for the end of the day.';
      return;
    }
    if (after.time && !after.itineraryDay) {
      $('edit-notice').textContent = 'Choose a day for this time.';
      return;
    }
    if (!edit.before || edit.before.time !== after.time || (edit.before.endTime || '') !== after.endTime) after.clockBasis = 'mountain';
    if (edit.group === 'activities') {
      operation.targetDate = after.itineraryDay;
      delete after.itineraryDay;
    }
    if (after.place === 'new-pin') {
      if (!edit.point) {
        const draft = edit;
        draft.resolveAddress().then(found => {
          if (found && edit === draft && draft.point && $('editor').open &&
              $('edit-form').elements.place.value === 'new-pin') $('edit-form').requestSubmit();
        });
        return;
      }
      const id = crypto.randomUUID();
      const name = String(data.get('pinName') || '').trim();
      const entered = String(data.get('pinAddress') || '').trim();
      const address = entered || edit.point.address || name;
      if (!address) {
        $('edit-notice').textContent = 'Give this map location a place name or street address.';
        return;
      }
      operation.newPlace = { id, name: name || edit.point.address || entered, address,
        latitude: edit.point.latitude, longitude: edit.point.longitude };
      after.place = 'trip-' + id;
    }
  }
  if (edit.group === 'packing' && !after.bag0 && !after.bag1) {
    $('edit-notice').textContent = 'Choose at least one bag for this item.';
    return;
  }
  if (after.url && !after.url.startsWith('https://')) {
    $('edit-notice').textContent = 'Enter a link that starts with https://.';
    return;
  }
  if (groupNames[edit.group]) after.id = edit.before?.id || crypto.randomUUID();
  save({ ...operation, after });
});
$('edit-form').addEventListener('input', () => {
  $('edit-notice').textContent = '';
  $('apply-conflict').hidden = true;
  pendingConflict = null;
});
$('remove-item').addEventListener('click', () => {
  if (window.confirm('Remove this ' + groupNames[edit.group] + ' from the shared trip?')) save({ ...edit, after: null });
});
$('apply-conflict').addEventListener('click', () => pendingConflict && save(pendingConflict, true));
$('event-close').addEventListener('click', () => $('event-popup').close());
function restoreCalendarFocus() {
  const popup = $('event-popup');
  if (popup.open || $('editor').open) return;
  if (popup.dataset.id && trip && tab === 'itinerary') {
    const trigger = Array.from($('agenda').querySelectorAll('[data-event-id]')).find(node =>
      node.dataset.kind === popup.dataset.group && node.dataset.eventId === popup.dataset.id);
    (trigger || $('agenda')).focus({preventScroll: true});
  }
  delete popup.dataset.id;
}
$('event-popup').addEventListener('close', restoreCalendarFocus);
$('editor').addEventListener('close', restoreCalendarFocus);
$('close-editor').addEventListener('click', () => $('editor').close());
$('editor').addEventListener('close', () => {
  // A saved edit can replace the button that originally opened the dialog.
  if (trip && !$('editor').open && document.activeElement === document.body) {
    const opener = Array.from($(tab).querySelectorAll('[data-edit-key]')).find(node => node.dataset.editKey === edit?.returnKey);
    (opener || document.querySelector('[data-tab][aria-pressed="true"]')).focus({ preventScroll: true });
  }
});
$('editor').addEventListener('cancel', (event) => { if (saving) event.preventDefault(); });
$('trip-tools').addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !$('trip-tools').open) return;
  $('trip-tools').open = false;
  $('trip-tools').querySelector('summary').focus();
});
document.addEventListener('pointerdown', (event) => {
  if (!$('trip-tools').contains(event.target)) $('trip-tools').open = false;
});
$('refresh').addEventListener('click', () => { $('trip-tools').open = false; refresh(); });
$('export').addEventListener('click', () => {
  if (!trip) return;
  $('trip-tools').open = false;
  const data = new Blob([JSON.stringify(trip.plan, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(data);
  const download = el('a');
  download.href = url;
  download.download = 'yellowstone-trip.json';
  download.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
$('shared-packing').addEventListener('change', () => renderPacking());
$('sign-out').addEventListener('click', signOut);
$('map-toggle').addEventListener('click', () => { wholeTrip = !wholeTrip; updateMap(true); });
// Keep native scrolling and only stretch on an outward pull that begins at an edge.
const dates = $('dates');
let edgePull;
function releaseDates() {
  edgePull = null;
  dates.classList.remove('pulling');
  dates.style.removeProperty('--pull');
}
dates.addEventListener('touchstart', event => {
  releaseDates();
  const limit = dates.scrollWidth - dates.clientWidth;
  if (limit <= 1 || event.touches.length !== 1 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const side = dates.scrollLeft <= 1 ? 1 : dates.scrollLeft >= limit - 1 ? -1 : 0;
  if (side) edgePull = { side, x: event.touches[0].clientX, y: event.touches[0].clientY };
}, { passive: true });
dates.addEventListener('touchmove', event => {
  if (!edgePull) return;
  const dx = event.touches[0].clientX - edgePull.x;
  if (event.touches.length !== 1 || dx * edgePull.side < 0 ||
      Math.abs(event.touches[0].clientY - edgePull.y) > Math.abs(dx)) return releaseDates();
  dates.classList.add('pulling');
  dates.style.setProperty('--pull', (edgePull.side * 20 * (1 - Math.exp(-Math.abs(dx) / 80))) + 'px');
}, { passive: true });
dates.addEventListener('touchend', releaseDates);
dates.addEventListener('touchcancel', releaseDates);

for (const toggle of document.querySelectorAll('[data-tab]')) {
  toggle.addEventListener('click', () => {
    if (tab === toggle.dataset.tab) return;
    tab = toggle.dataset.tab;
    render(true);
    // Use the same starting position regardless of the section's content height.
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  });
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh({ quiet: true }); });
window.addEventListener('focus', () => refresh({ quiet: true }));
window.addEventListener('online', () => refresh({ quiet: true }));
window.addEventListener('offline', () => { if (trip) setSync('Offline · edits cannot save', 'error'); });
setInterval(() => { if (!document.hidden) refresh({ quiet: true }); }, 3000);
start();
