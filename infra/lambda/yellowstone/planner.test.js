const assert = require('node:assert/strict');
const test = require('node:test');
const { handler, __testables } = require('../index');
const { validPlan } = require('./plan');
const example = require('./plan.example.json');

function event(method, route, { token, body } = {}) {
  return {
    rawPath: '/api' + route,
    requestContext: { http: { method } },
    headers: token ? { authorization: 'Bearer ' + token } : {},
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}

test('a trip session cannot edit the portfolio, and an old admin session cannot edit the trip', async (t) => {
  __testables.resetAuthConfigForTests();
  t.after(__testables.resetAuthConfigForTests);
  const { dynamo, secrets, googleClient } = __testables.clients;
  t.mock.method(secrets, 'send', async () => ({
    SecretString: JSON.stringify({
      googleClientId: 'test-client', allowedEmails: ['owner@example.com'], yellowstoneAllowedEmails: ['guest@example.com'],
    }),
  }));
  t.mock.method(googleClient, 'verifyIdToken', async () => ({
    getPayload: () => ({ email: 'guest@example.com', email_verified: true }),
  }));
  const sessions = new Map([[__testables.sessionKey('old-admin'), { expiresAt: { N: '9999999999' } }]]);
  t.mock.method(dynamo, 'send', async (command) => {
    const input = command.input;
    if (command.constructor.name === 'PutItemCommand') {
      sessions.set(input.Item.id.S, input.Item);
      return {};
    }
    return { Item: sessions.get(input.Key.id.S) };
  });

  const login = await handler(event('POST', '/yellowstone/session', { body: { credential: 'verified credential' } }));
  assert.equal(login.statusCode, 200);
  const { token } = JSON.parse(login.body);
  assert.equal(sessions.get(__testables.sessionKey(token)).scope.S, 'yellowstone');

  const editorDenied = await handler(event('PUT', '/content', { token, body: {} }));
  assert.equal(editorDenied.statusCode, 401);
  const publicDenied = await handler(event('GET', '/yellowstone/plan'));
  assert.equal(publicDenied.statusCode, 401);
  const wrongScope = await handler(event('PUT', '/yellowstone/plan', { token: 'old-admin', body: { plan: example, revision: 0 } }));
  assert.equal(wrongScope.statusCode, 401);
});

test('trip write checks the revision atomically and returns a conflict to the losing editor', async (t) => {
  const { dynamo } = __testables.clients;
  let item = { id: { S: 'yellowstone-plan' }, content: { S: JSON.stringify(example) }, revision: { N: '0' } };
  t.mock.method(dynamo, 'send', async (command) => {
    const input = command.input;
    if (command.constructor.name === 'GetItemCommand') {
      if (input.Key.id.S === 'yellowstone-plan') return { Item: item };
      return { Item: { scope: { S: 'yellowstone' }, expiresAt: { N: '9999999999' } } };
    }
    assert.equal(input.ConditionExpression, '#revision = :revision');
    assert.equal(input.Item.id.S, 'yellowstone-plan');
    if (input.ExpressionAttributeValues[':revision'].N !== item.revision.N) {
      throw Object.assign(new Error(), { name: 'ConditionalCheckFailedException' });
    }
    item = input.Item;
    return {};
  });
  const first = structuredClone(example);
  const second = structuredClone(example);
  first.days[0].title = 'First edit';
  second.days[0].title = 'Second edit';
  const update = (plan) => handler(event('PUT', '/yellowstone/plan', { token: 'trip', body: { plan, revision: 0 } }));
  const responses = await Promise.all([update(first), update(second)]);
  assert.deepEqual(responses.map(({ statusCode }) => statusCode).sort(), [200, 409]);
  const read = await handler(event('GET', '/yellowstone/plan', { token: 'trip' }));
  assert.equal(read.headers['cache-control'], 'no-store');
  assert.equal(JSON.parse(read.body).revision, 1);
  assert.equal(JSON.parse(read.body).plan.days[0].title, JSON.parse(responses.find(({ statusCode }) => statusCode === 200).body).plan.days[0].title);
});

test('separate field edits merge and same field edits conflict', async () => {
  const { applyEdit, EditConflict } = await import('./public/sync.mjs');
  const before = example.days[0];
  const latest = structuredClone(example);
  latest.days[0].title = 'Latest title';
  const edit = { group: 'day', date: before.date, before, after: { title: before.title, notes: 'New notes' } };
  const merged = applyEdit(latest, edit);
  assert.equal(merged.days[0].title, 'Latest title');
  assert.equal(merged.days[0].notes, 'New notes');

  edit.after.title = 'My title';
  assert.throws(() => applyEdit(latest, edit), EditConflict);
  assert.equal(applyEdit(latest, edit, true).days[0].title, 'My title');
  assert.ok(validPlan(merged));
  merged.bookings.push({ id: 'test', title: 'Booking', date: '', status: 'Confirmed', details: '', url: 'javascript:alert(1)' });
  assert.equal(validPlan(merged), false);
});

test('packing is optional for older trips and each bag can change independently', async () => {
  const { applyEdit } = await import('./public/sync.mjs');
  const item = { id: 'item', title: 'Sample item', priority: 'Essential', bag0: 'To buy', bag1: '' };
  const change = (plan, before, after) => applyEdit(plan, { group: 'packing', before, after });
  const initial = change(example, null, item);
  assert.ok(validPlan(initial));
  const joined = change(initial, item, { bag1: 'To pack' });
  const packed = change(joined, item, { bag0: 'Packed' });
  assert.deepEqual(packed.packing, [{ ...item, bag0: 'Packed', bag1: 'To pack' }]);
  assert.ok(validPlan(packed));
  for (const invalid of [{ bag0: '', bag1: '' }, { bag1: 'yes' }, { priority: 'unknown' }]) {
    assert.equal(validPlan({ ...initial, packing: [{ ...item, ...invalid }] }), false);
  }
});

test('private locations validate coordinates and accept older plans without pins', () => {
  const point = { id: 'stay', name: 'Example stay', address: 'Example address', latitude: 45, longitude: -110 };
  const plan = structuredClone(example);
  assert.ok(validPlan(plan));
  plan.mapPlaces = [point];
  plan.days[0].stayPlace = 'trip-stay';
  assert.ok(validPlan(plan));
  assert.equal(validPlan({ ...plan, mapPlaces: [{ ...point, latitude: 92 }] }), false);
  assert.equal(validPlan({ ...plan, mapPlaces: [{ ...point, longitude: null }] }), false);
});

test('bookings can carry an itinerary day, place and budget amounts without requiring legacy bookings to change', () => {
  const booking = { id: 'tour', title: 'Tour', date: '', details: '', url: '', status: 'Confirmed' };
  const validBooking = fields => validPlan({ ...example, bookings: [{ ...booking, ...fields }] });
  const linked = { itineraryDay: example.days[0].date, place: 'museum', estimate: null, actual: 10000, payer: '0', split: 'even' };
  assert.equal(validBooking({}), true);
  assert.equal(validBooking(linked), true);
  assert.equal(validBooking({ ...linked, itineraryDay: '2099-01-01' }), false);
  assert.equal(validBooking({ ...linked, actual: -1 }), false);
  assert.equal(validBooking({ ...linked, place: {} }), false);
});

test('calendar events keep their pin and price when rescheduled; old untimed records remain valid', async () => {
  const { applyEdit } = await import('./public/sync.mjs');
  const { calendarLayout, eventTiming } = await import('./public/calendar.mjs');
  const [first, second] = example.days;
  const pin = {id:'cafe', name:'Cafe', address:'Main St', latitude:45, longitude:-111};
  const event = {id:'coffee', title:'Coffee', place:'trip-cafe', status:'Planned', notes:'',
    time:'09:00', endTime:'10:30', estimate:1000, actual:null, split:'even', payer:''};
  const added = applyEdit(example, {group:'activities', date:first.date, after:event, newPlace:pin});
  const moved = applyEdit(added, {group:'activities', date:first.date, targetDate:second.date, before:event, after:event});
  assert.ok(validPlan(moved));
  assert.deepEqual(moved.mapPlaces, [pin]);
  assert.equal(moved.days[1].activities[0].estimate, 1000);
  assert.equal(moved.days[0].activities.length, 0);
  assert.equal(eventTiming(event), '9 AM – 10:30 AM · 1h 30m');
  const entry = time => ({item:{time}});
  const blocks = calendarLayout([{item:event}, entry('09:30'), entry('10:30'), entry('')]);
  assert.deepEqual(blocks.map(b => [b.lane,b.lanes]), [[0,2],[1,2],[0,1]]);
  for (const nextStart of ['07:30', '07:45']) {
    const morning = calendarLayout([{item:{time:'07:20', endTime:'07:30'}}, {item:{time:nextStart, endTime:'16:00'}}]);
    assert.deepEqual(morning.map(b => [b.lane, b.lanes]), [[0,1],[0,1]]);
  }
  moved.days[1].activities[0].endTime = '08:30';
  assert.equal(validPlan(moved), false);
});

test('address lookup requires a trip session and returns usable matches for a street address', async t => {
  const route = '/yellowstone/address';
  assert.equal((await handler(event('POST', route, {body:{address:'12 Main St'}}))).statusCode, 401);
  t.mock.method(__testables.clients.dynamo, 'send', async () => ({ Item: { scope:{S:'yellowstone'}, expiresAt:{N:'9999999999'} } }));
  const lookup = address => handler(event('POST', route, {token:'trip', body:{address}}));
  assert.equal((await lookup('')).statusCode, 400);
  const fetchMock = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.searchParams.get('address'), '12 Main St, Bozeman, MT');
    return {ok:true, json:async () => ({result:{addressMatches:[
      {matchedAddress:'12 MAIN ST', coordinates:{x:-111, y:45}},
      {matchedAddress:'Invalid', coordinates:{x:null, y:45}}
    ]}})};
  });
  const result = await lookup('12 Main St, Unit 300, Bozeman, MT');
  assert.deepEqual(JSON.parse(result.body).matches, [{address:'12 MAIN ST', latitude:45, longitude:-111}]);
  fetchMock.mock.mockImplementation(async () => { throw new Error('offline'); });
  assert.equal((await lookup('12 Main St')).statusCode, 503);
});

test('activity links are optional and use the same HTTPS validation as bookings', () => {
  const plan = structuredClone(example);
  const activity = { id: 'walk', title: 'Walk', status: 'Planned', place: '', time: '', notes: 'Meet outside.' };
  plan.days[0].activities.push(activity);
  assert.ok(validPlan(plan));
  activity.url = 'https://example.com/tour';
  assert.ok(validPlan(plan));
  activity.url = 'javascript:alert(1)';
  assert.equal(validPlan(plan), false);
});

test('budget subtracts payments per item and retains the full amount actually spent', async () => {
  const { budgetTotals, expenseBudget } = await import('./public/sync.mjs');
  const items = [
    [50000, 50000, 0, 'Paid'], [50000, 20000, 30000, 'Partly paid'],
    [20000, 50000, 0, 'Paid'], [1299, null, 1299, 'Unpaid'],
    [null, 1234, 0, 'Paid'], [null, null, 0, 'Unpriced'], [0, 0, 0, 'No cost'],
  ];
  for (const [estimate, actual, remaining, status] of items) {
    assert.deepEqual(expenseBudget({estimate, actual}), {paid: actual ?? 0, remaining, status});
  }
  assert.deepEqual(budgetTotals(items.map(([estimate, actual]) => ({estimate, actual}))),
    {paid: 121234, remaining: 31299, projected: 152533});
});
