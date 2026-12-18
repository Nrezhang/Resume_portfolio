const { createServer } = require('node:http');
const { readFileSync, writeFileSync, renameSync, existsSync } = require('node:fs');
const { resolve } = require('node:path');
const { validPlan, validUpdate } = require('./plan');

const seedPath = process.argv[2] && resolve(process.argv[2]);
if (!seedPath) throw new Error('Usage: node dev.js /path/to/plan.json [port]');
const savePath = seedPath + '.local-state';
const seed = JSON.parse(readFileSync(seedPath, 'utf8'));
if (!validPlan(seed)) throw new Error('The preview trip is invalid.');
let state = existsSync(savePath) ? JSON.parse(readFileSync(savePath, 'utf8')) : { plan: seed, revision: 0 };
const files = {
  '/yellowstone': ['index.html', 'text/html'],
  '/yellowstone/app.js': ['app.js', 'text/javascript'],
  '/yellowstone/lodge.jpg': ['lodge.jpg', 'image/jpeg'],
  '/yellowstone/style.css': ['style.css', 'text/css'],
  '/yellowstone/calendar.mjs': ['calendar.mjs', 'text/javascript'],
  '/yellowstone/sync.mjs': ['sync.mjs', 'text/javascript'],
  '/yellowstone/routes.json': ['routes.json', 'application/json'],
};
files['/yellowstone/'] = files['/yellowstone'];
files['/yellowstone/index.html'] = files['/yellowstone'];

function json(response, status, data) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(data));
}

createServer(async (request, response) => {
  const { pathname } = new URL(request.url, 'http://127.0.0.1');
  if (pathname === '/') {
    response.writeHead(302, { location: '/yellowstone' });
    return response.end();
  }
  if (request.method === 'GET' && Object.hasOwn(files, pathname)) {
    const [file, type] = files[pathname];
    response.writeHead(200, { 'content-type': type.startsWith('image/') ? type : type + '; charset=utf-8', 'cache-control': 'no-store' });
    return response.end(readFileSync(resolve(__dirname, 'public', file)));
  }
  if (pathname === '/api/yellowstone' && request.method === 'GET') {
    return json(response, 200, { localPreview: true });
  }
  const addressSearch = pathname === '/api/yellowstone/address' && request.method === 'POST';
  if (!addressSearch && pathname !== '/api/yellowstone/plan') return json(response, 404, { message: 'Not found.' });
  if (request.method === 'GET') return json(response, 200, state);
  if (!addressSearch && request.method !== 'PUT') return json(response, 405, { message: 'Method not allowed.' });

  try {
    let raw = '';
    for await (const chunk of request) {
      raw += chunk;
      if (Buffer.byteLength(raw) > 180000) return json(response, 413, { message: 'Trip data is too large.' });
    }
    const update = JSON.parse(raw);
    if (addressSearch) {
      const result = await require('./address').findAddress(update?.address);
      return json(response, result.status, result.body);
    }
    if (!update || !validUpdate(update)) return json(response, 400, { message: 'Some trip fields are invalid.' });
    if (update.revision !== state.revision) {
      return json(response, 409, { message: 'Someone else updated the trip. Reload the latest copy and try again.' });
    }
    const next = { plan: update.plan, revision: update.revision + 1 };
    writeFileSync(savePath + '.tmp', JSON.stringify(next, null, 2), { mode: 0o600 });
    renameSync(savePath + '.tmp', savePath);
    state = next;
    return json(response, 200, state);
  } catch (error) {
    return json(response, error instanceof SyntaxError ? 400 : 500, { message: 'Could not save this edit.' });
  }
}).listen(Number(process.argv[3] || 3107), '127.0.0.1', function () {
  console.log('Yellowstone preview: http://127.0.0.1:' + this.address().port + '/yellowstone');
});
