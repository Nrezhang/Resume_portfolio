const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

export class EditConflict extends Error {
  constructor(message, canKeep = true) {
    super(message);
    this.canKeep = canKeep;
  }
}

function patchFields(current, before, after, keep) {
  const next = { ...current };
  const fields = Object.keys(after).filter((field) => !same(before[field], after[field]));
  if (!keep && fields.some((field) => !same(current[field], before[field]) && !same(current[field], after[field]))) {
    throw new EditConflict('You both changed the same field. Cancel to see the latest version, or keep your edit.');
  }
  for (const field of fields) next[field] = after[field];
  return next;
}

export function applyEdit(plan, { group, date, targetDate, before, after, newPlace }, keep = false) {
  const next = structuredClone(plan);
  if (group === 'travelers') {
    const patched = patchFields(next.travelers, before, after, keep);
    next.travelers = [patched[0], patched[1]];
    return next;
  }

  const day = date && next.days.find((item) => item.date === date);
  if (date && !day) throw new EditConflict('This day is no longer in the trip.', false);
  if (group === 'day') {
    Object.assign(day, patchFields(day, before, after, keep));
    return next;
  }

  if (newPlace && after?.place === 'trip-' + newPlace.id) {
    next.mapPlaces ??= [];
    const existing = next.mapPlaces.find(point => point.id === newPlace.id);
    if (existing && !same(existing, newPlace)) throw new EditConflict('This map pin has changed.', false);
    if (!existing) next.mapPlaces.push(newPlace);
  }
  if (group === 'packing') next.packing ??= [];
  const items = day ? day.activities : next[group];
  const index = items.findIndex(({ id }) => id === (before ?? after).id);
  if (!before) {
    if (index === -1) items.push(after);
    else if (!same(items[index], after)) throw new EditConflict('An item with this ID already exists.', false);
  } else if (!after) {
    if (index === -1) return next;
    if (!keep && !same(items[index], before)) throw new EditConflict('This item changed before you could remove it.');
    items.splice(index, 1);
  } else {
    if (index === -1) throw new EditConflict('This item was removed on another device.', false);
    items[index] = patchFields(items[index], before, after, keep);
  }
  if (group === 'activities' && after && targetDate && targetDate !== date) {
    const target = next.days.find(item => item.date === targetDate);
    if (!target || target.activities.some(item => item.id === after.id)) throw new EditConflict('Cannot move this event to that day.', false);
    const sourceIndex = items.findIndex(item => item.id === after.id);
    target.activities.push(items.splice(sourceIndex, 1)[0]);
  }
  return next;
}

export function budgetTotals(expenses) {
  let estimated = 0;
  let actual = 0;
  let estimates = 0;
  let actuals = 0;
  let unassigned = 0;
  let balance = 0;
  for (const expense of expenses) {
    if (expense.estimate !== null) {
      estimated += expense.estimate;
      estimates++;
    }
    if (expense.actual === null) continue;
    actual += expense.actual;
    actuals++;
    if (expense.payer === '') {
      unassigned++;
      continue;
    }
    const firstShare = expense.split === 'even' ? Math.ceil(expense.actual / 2) : expense.split === '0' ? expense.actual : 0;
    balance += (expense.payer === '0' ? expense.actual : 0) - firstShare;
  }
  return { estimated, actual, estimates, actuals, unassigned, balance };
}
