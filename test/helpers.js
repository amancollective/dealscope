import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from '../server.mjs';

export const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dealscope-test-'));
export const NOW = Date.parse('2027-03-10T12:00:00Z');
export const KEY = 'rc_test_key_0123456789';

/** A pretend RentCast API. `listings` can be changed between calls. */
export async function fakeRentCast() {
  const calls = [];
  const state = {
    listings: [
      { id: '1-Maple-St', formattedAddress: '1 Maple St, Springfield, IL 62701', price: 210000, bedrooms: 3, bathrooms: 2, squareFootage: 1400, propertyType: 'Single Family', daysOnMarket: 4 },
      { id: '9-Oak-Ave', formattedAddress: '9 Oak Ave, Springfield, IL 62701', price: 295000, bedrooms: 4, bathrooms: 2, squareFootage: 2100, propertyType: 'Multi-Family', hoa: { fee: 0 } },
      { id: '5-Hill-Rd', formattedAddress: '5 Hill Rd, Springfield, IL 62701', price: 520000, bedrooms: 3, bathrooms: 3, propertyType: 'Single Family' },
    ],
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    calls.push({ path: url.pathname, query: Object.fromEntries(url.searchParams), key: req.headers['x-api-key'] });
    const out = (status, o) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.headers['x-api-key'] !== KEY) return out(401, { status: 401, error: 'auth/api-key-invalid', message: 'Invalid API key' });
    if (url.pathname === '/v1/listings/sale') {
      const [lo, hi] = (url.searchParams.get('price') ?? '0:99999999').split(':').map(Number);
      return out(200, state.listings.filter((l) => l.price >= lo && l.price <= hi));
    }
    if (url.pathname === '/v1/avm/rent/long-term') {
      if (!/Springfield/.test(url.searchParams.get('address') ?? '')) return out(404, { message: 'No data' });
      return out(200, { rent: 2150, rentRangeLow: 1900, rentRangeHigh: 2400, comparables: [{}, {}, {}] });
    }
    out(404, { message: 'Not found' });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { calls, state, base: `http://127.0.0.1:${server.address().port}/v1`, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}

export async function start(env = {}, { dataDir = tmpDir(), clock = { t: NOW }, fetch: doFetch } = {}) {
  const hooks = [];
  const server = createServer({ env, dataDir, log: () => {}, now: () => clock.t, schedule: false, fetch: doFetch ?? ((u, o) => { hooks.push({ url: String(u), body: o?.body }); return fetch(u, o); }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  const call = async (p, { method = 'GET', body, headers = {} } = {}) => {
    const r = await fetch(base + p, { method, headers: { ...(method !== 'GET' ? { 'X-Dealscope': '1' } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return r;
  };
  const json = async (p, o) => (await call(p, o)).json();
  return { server, base, call, json, hooks, dataDir, clock, close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }) };
}
