import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { start, fakeRentCast, KEY } from './helpers.js';
import { staticFile } from '../server.mjs';

test('without a key: the app works, RentCast asks for one', async () => {
  const t = await start();
  try {
    assert.deepEqual(await t.json('/api/status'), { server: true, signedIn: true, passwordSet: false });
    const s = await t.json('/api/server');
    assert.equal(s.rentcast, false);
    const r = await t.call('/api/rentcast/listings', { method: 'POST', body: { zipCode: '62701' } });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /RentCast key/);
    const page = await fetch(`${t.base}/app/`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
  } finally { await t.close(); }
});

test('listings, rent estimates, the monthly limit and the cache', async () => {
  const rc = await fakeRentCast();
  const t = await start({ DEALSCOPE_RENTCAST_BASE: rc.base });
  try {
    await t.json('/api/settings', { method: 'PUT', body: { rentcastKey: KEY, monthlyLimit: 3 } });
    // The key is kept owner-only and never comes back.
    assert.equal(fs.statSync(path.join(t.dataDir, 'config.json')).mode & 0o777, 0o600);
    const s = await t.json('/api/server');
    assert.equal(s.rentcast, true);
    assert.ok(!JSON.stringify(s).includes(KEY));
    // A bad ZIP is turned down before any request is spent.
    let r = await t.call('/api/rentcast/listings', { method: 'POST', body: { zipCode: '627' } });
    assert.equal(r.status, 400);
    assert.equal(rc.calls.length, 0);
    const l = await t.json('/api/rentcast/listings', { method: 'POST', body: { zipCode: '62701', maxPrice: 300000, minBeds: 3 } });
    assert.equal(l.listings.length, 2);
    assert.equal(l.listings[0].address, '1 Maple St, Springfield, IL 62701');
    assert.equal(l.listings[0].source, 'rentcast');
    assert.equal(l.requestsLeft, 2);
    assert.deepEqual(rc.calls[0].query, { zipCode: '62701', status: 'Active', price: '0:300000', bedrooms: '3:100', limit: '50' });
    assert.equal(rc.calls[0].key, KEY);
    const rent = await t.json('/api/rentcast/rent', { method: 'POST', body: { address: '1 Maple St, Springfield, IL 62701', beds: 3, baths: 2 } });
    assert.deepEqual([rent.rent, rent.low, rent.high, rent.comparables, rent.requestsLeft], [2150, 1900, 2400, 3, 1]);
    // The same address again comes from the cache and costs nothing.
    const again = await t.json('/api/rentcast/rent', { method: 'POST', body: { address: '1 Maple St, Springfield, IL 62701', beds: 3, baths: 2 } });
    assert.equal(again.cached, true);
    assert.equal(again.requestsLeft, 1);
    r = await t.call('/api/rentcast/rent', { method: 'POST', body: { address: '77 Nowhere Lane, Elsewhere, TX 75001' } });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /no rent estimate/);
    // Now the limit is used up.
    r = await t.call('/api/rentcast/listings', { method: 'POST', body: { zipCode: '62701' } });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /this month's 3 RentCast requests/);
    // Next month it starts again.
    t.clock.t += 32 * 86400e3;
    assert.equal((await t.json('/api/server')).requestsLeft, 3);
  } finally { await t.close(); await rc.close(); }
});

test('a wrong key gives a clear message', async () => {
  const rc = await fakeRentCast();
  const t = await start({ DEALSCOPE_RENTCAST_BASE: rc.base, DEALSCOPE_RENTCAST_KEY: 'wrong' });
  try {
    const r = await t.call('/api/rentcast/listings', { method: 'POST', body: { city: 'Springfield', state: 'IL' } });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /turned down the key/);
    assert.equal((await t.json('/api/server')).keyFromServer, true);
  } finally { await t.close(); await rc.close(); }
});

test('saved searches find new listings that pass and send one alert', async () => {
  const rc = await fakeRentCast();
  const hooks = [];
  const t = await start({ DEALSCOPE_RENTCAST_BASE: rc.base, DEALSCOPE_RENTCAST_KEY: KEY }, {
    fetch: (u, o) => { if (String(u).startsWith('https://hooks.example')) { hooks.push(JSON.parse(o.body)); return Promise.resolve(new Response('ok')); } return fetch(u, o); },
  });
  try {
    await t.json('/api/settings', { method: 'PUT', body: { alertUrl: 'https://hooks.example/abc' } });
    const assumptions = { minCashFlow: 250, minCashOnCash: null, rentByBeds: { 3: 2100, 4: 3100 } };
    const made = await t.json('/api/searches', { method: 'POST', body: { name: 'Springfield under $600k', params: { zipCode: '62701', maxPrice: 600000 }, assumptions } });
    assert.equal(made.result.found, 3);
    assert.equal(made.result.passes, 2);
    assert.deepEqual(made.search.matches.map((m) => m.address).sort(), ['1 Maple St, Springfield, IL 62701', '9 Oak Ave, Springfield, IL 62701']);
    assert.equal(hooks.length, 0, 'no alert for what was already there');
    // A new listing appears; the daily run finds it.
    rc.state.listings.push({ id: '3-Elm-Ct', formattedAddress: '3 Elm Ct, Springfield, IL 62701', price: 180000, bedrooms: 3, bathrooms: 1, propertyType: 'Townhouse' });
    t.clock.t += 86400e3;
    await t.server.tick();
    assert.equal(hooks.length, 1);
    assert.match(hooks[0].text, /1 new listing passes your numbers in "Springfield under \$600k"/);
    assert.match(hooks[0].text, /3 Elm Ct/);
    const s = (await t.json('/api/server')).searches[0];
    assert.equal(s.matches[0].address, '3 Elm Ct, Springfield, IL 62701');
    assert.ok(!('seen' in s));
    // Running again the same day doesn't spend requests.
    const before = rc.calls.length;
    await t.server.tick();
    assert.equal(rc.calls.length, before);
    assert.equal((await t.call(`/api/searches/${s.id}`, { method: 'DELETE' })).status, 200);
  } finally { await t.close(); await rc.close(); }
});

test('with a password: sign in; without one, only this computer', async () => {
  const t = await start({ DEALSCOPE_PASSWORD: 'long enough password' });
  try {
    assert.equal((await t.call('/api/server')).status, 401);
    assert.equal((await t.json('/api/status')).signedIn, false);
    assert.equal((await t.call('/api/login', { method: 'POST', body: { password: 'nope' } })).status, 401);
    assert.equal((await t.call('/api/login', { method: 'POST', body: { password: 'long enough password' } })).status, 200);
    assert.equal((await t.call('/api/server')).status, 200);
    const r = await fetch(`${t.base}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: '' }, body: '{}' });
    assert.equal(r.status, 401);
  } finally { await t.close(); }
  const u = await start();
  try {
    assert.equal((await u.call('/api/server', { headers: { 'X-Forwarded-For': '203.0.113.5' } })).status, 401);
  } finally { await u.close(); }
  assert.equal(staticFile('/app/../server.mjs'), null);
  assert.equal(staticFile('/data/config.json'), null);
  assert.ok(staticFile('/lib/calc.js'));
});
