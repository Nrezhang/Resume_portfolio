const recordId = 'yellowstone-plan';
const isoDay = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
const text = (value, limit = 4000) => typeof value === 'string' && value.length <= limit;
const named = (value) => text(value, 180) && value.trim().length > 0;
const status = (value, options) => options.includes(value);
const id = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
const cents = (value) => value === null || (Number.isSafeInteger(value) && value >= 0 && value <= 100000000);
const clock = (value) => value === '' || (typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value));

function eventUrl(value) {
  if (value === '') return true;
  if (!text(value, 2000)) return false;
  try { return new URL(value).protocol === 'https:'; }
  catch { return false; }
}

function list(values, validate) {
  return Array.isArray(values) && values.length <= 100 && Array.from(values).every(validate) &&
    new Set(values.map((value) => value.id)).size === values.length;
}

function validPayment(item) {
  return cents(item.estimate) && cents(item.actual) &&
    status(item.payer, ['', '0', '1']) && status(item.split, ['even', '0', '1']);
}

function optionalPayment(item) {
  return ['estimate', 'actual', 'payer', 'split'].every(key => item[key] === undefined) || validPayment(item);
}

function validSchedule(item) {
  const { time = '', endTime = '', clockBasis } = item;
  if (!clock(time) || !clock(endTime) || (clockBasis !== undefined && clockBasis !== 'mountain')) return false;
  if (!endTime) return true;
  return Boolean(time) && (endTime > time || (endTime === '00:00' && time !== '00:00'));
}

function validPlan(plan) {
  if (!plan || Buffer.byteLength(JSON.stringify(plan)) > 175000) return false;
  return Array.isArray(plan.travelers) && plan.travelers.length === 2 && Array.from(plan.travelers).every(named) &&
    (plan.mapPlaces === undefined || list(plan.mapPlaces, (point) => point && id(point.id) &&
      named(point.name) && named(point.address) &&
      Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90 &&
      Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180)) &&
    Array.isArray(plan.days) && plan.days.length === 6 &&
    Array.from(plan.days).every((day, index) => {
      return day && isoDay(day.date) && (index === 0 || plan.days[index - 1].date < day.date) &&
        named(day.title) && (day.stayPlace === undefined || id(day.stayPlace)) && text(day.stay, 180) && text(day.notes) &&
        list(day.activities, (activity) => activity && id(activity.id) && named(activity.title) &&
          clock(activity.time) && validSchedule(activity) && optionalPayment(activity) && text(activity.place, 180) && text(activity.notes) &&
          (activity.url === undefined || eventUrl(activity.url)) && status(activity.status, ['Planned', 'Proposed', 'Confirmed']));
    }) &&
    (plan.packing === undefined || list(plan.packing, (item) => item && id(item.id) && named(item.title) &&
      status(item.priority, ['Essential', 'Optional']) && (item.bag0 || item.bag1) &&
      [item.bag0, item.bag1].every((state) => status(state, ['', 'To buy', 'To pack', 'Packed'])))) &&
    list(plan.bookings, (booking) => booking && id(booking.id) && named(booking.title) &&
      text(booking.date, 80) && text(booking.details) && eventUrl(booking.url) && validSchedule(booking) && (!booking.time || booking.itineraryDay) &&
      (booking.place === undefined || text(booking.place, 180)) &&
      (booking.itineraryDay === undefined || booking.itineraryDay === '' || plan.days.some(day => day.date === booking.itineraryDay)) &&
      optionalPayment(booking) &&
      status(booking.status, ['To book', 'Optional', 'Confirmed'])) &&
    list(plan.expenses, (expense) => expense && id(expense.id) && named(expense.title) &&
      validPayment(expense));
}

const validUpdate = ({ plan, revision } = {}) =>
  Number.isSafeInteger(revision) && revision >= 0 && revision < Number.MAX_SAFE_INTEGER && validPlan(plan);

module.exports = { recordId, validPlan, validUpdate };
