// Runs Dealscope.
//   /app/   the app. It also runs on its own (on GitHub Pages, or opened from disk);
//           the server adds RentCast listings, rent estimates and saved searches.
// Settings:
//   PORT, HOST                 where to listen (default 127.0.0.1:8080; set HOST=0.0.0.0 on a server)
//   DEALSCOPE_PASSWORD         the password (needed when not on your own computer)
//   DEALSCOPE_RENTCAST_KEY     your RentCast API key (or enter it in the app)
//   DEALSCOPE_DATA_DIR         where the server keeps its files (default ./data)
//   DEALSCOPE_TRUST_PROXY      set to 1 behind a proxy such as Render's
//   DEALSCOPE_SECRET           signs sign-in cookies (made and kept in the data folder if not set)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Store, InputError } from './src/store.js';
import { rentcast, RentCastError } from './src/rentcast.js';
import { analyze, signed } from './site/lib/calc.js';
import { sameText, loadSecret, sessions, readCookie, sessionCookie, limiter, COOKIE } from './src/auth.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(here, 'site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json; charset=utf-8', '.csv': 'text/csv; charset=utf-8' };
const CSP = "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const LOOPBACK = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
const DAY = 86400e3;

export function staticFile(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel.endsWith('/')) rel += 'index.html';
  const parts = rel.split('/').filter(Boolean);
  if (!parts.length || !['app', 'lib', 'shared', 'fonts', 'examples', 'logo.svg', 'favicon.svg', 'index.html', 'docs.css', 'example.png'].includes(parts[0])) return null;
  if (parts.some((p) => p === '..' || p.startsWith('.'))) return null;
  const file = path.join(SITE, ...parts);
  return file.startsWith(SITE + path.sep) ? file : null;
}

export function createServer({ env = process.env, dataDir, log = console.log, now = () => Date.now(), fetch: doFetch = fetch, schedule = true } = {}) {
  const dir = dataDir ?? env.DEALSCOPE_DATA_DIR ?? path.join(here, 'data');
  const store = new Store(dir, { now });
  const password = env.DEALSCOPE_PASSWORD || '';
  const trustProxy = env.DEALSCOPE_TRUST_PROXY === '1';
  const auth = sessions(loadSecret(env, dir), { now });
  const version = crypto.createHash('sha256').update(password).digest('hex').slice(0, 12);
  const loginLimit = limiter({ max: 10, windowMs: 15 * 60e3, now });
  const key = () => env.DEALSCOPE_RENTCAST_KEY || store.config.rentcastKey;
  const rc = () => rentcast({ key: key(), base: env.DEALSCOPE_RENTCAST_BASE || undefined, fetch: doFetch });

  const send = (res, status, data, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(JSON.stringify(data));
  };
  const remoteOf = (req) => (trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress : req.socket.remoteAddress);
  const signedIn = (req) => {
    const s = auth.read(readCookie(req.headers.cookie, COOKIE));
    if (s?.who === 'owner' && password && s.version === version) return true;
    return !password && LOOPBACK(remoteOf(req)) && !(req.headers['x-forwarded-for'] && !trustProxy);
  };
  async function readJson(req, max = 200000) {
    const chunks = [];
    let size = 0;
    for await (const c of req) { size += c.length; if (size > max) throw new InputError('That\'s too big.'); chunks.push(c); }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw new InputError("The request isn't valid JSON."); }
  }

  async function alert(search, found) {
    const url = store.config.alertUrl;
    if (!url || !found.length) return;
    const text = `Dealscope: ${found.length} new ${found.length === 1 ? 'listing passes' : 'listings pass'} your numbers in "${search.name}":\n${found.slice(0, 10).map((m) => `• ${m.address}: ${signed(m.cashFlow)} a month estimated`).join('\n')}`;
    try { await doFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, content: text }), signal: AbortSignal.timeout(15e3) }); } catch (e) { log(`Couldn't send the alert: ${e.message}`); }
  }

  /** Runs one saved search: new listings that pass become matches. */
  async function runSearch(s) {
    try {
      store.spend();
      const list = await rc().saleListings({ ...s.params, limit: 100 });
      const seen = new Set(s.seen);
      const fresh = list.filter((l) => !seen.has(l.id));
      const passes = [];
      for (const l of fresh) {
        const r = analyze(l, s.assumptions);
        if (r.verdict === 'pass') passes.push({ ...l, rent: r.rent, rentSource: r.rentSource, cashFlow: r.cashFlow, cashOnCash: r.cashOnCash, foundAt: store.iso() });
      }
      s.seen = [...new Set([...s.seen, ...list.map((l) => l.id)])].slice(-3000);
      s.matches = [...passes, ...s.matches].slice(0, 50);
      s.lastRun = store.iso();
      s.lastError = '';
      s.lastCount = list.length;
      s.noRents = !Object.keys(s.assumptions.rentByBeds || {}).length;
      store.save();
      if (s.firstRunDone) await alert(s, passes);
      s.firstRunDone = true;
      store.save();
      return { found: list.length, fresh: fresh.length, passes: passes.length };
    } catch (e) {
      s.lastRun = store.iso();
      s.lastError = e.message;
      store.save();
      if (e instanceof RentCastError || e instanceof InputError) return { error: e.message };
      throw e;
    }
  }
  // Saved searches run once a day, checked every hour.
  const tick = async () => {
    if (!key()) return;
    for (const s of store.searches) {
      if (s.lastRun && now() - Date.parse(s.lastRun) < DAY - 3600e3) continue;
      if (store.requestsLeft() <= 0) break;
      await runSearch(s).catch((e) => log(`Saved search: ${e.message}`));
    }
  };
  const timer = schedule ? setInterval(() => { tick(); }, 3600e3) : null;
  if (timer) timer.unref();

  async function api(req, res, url) {
    const method = req.method;
    const route = url.pathname.replace(/\/+$/, '');
    let m;
    if (route === '/api/status' && method === 'GET') {
      return send(res, 200, { server: true, signedIn: signedIn(req), passwordSet: Boolean(password) });
    }
    if (route === '/api/login' && method === 'POST') {
      if (req.headers['x-dealscope'] !== '1') return send(res, 403, { error: 'Sign in from the app.' });
      if (!loginLimit.take(remoteOf(req))) return send(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.' });
      const b = await readJson(req);
      if (!password || !sameText(String(b.password ?? ''), password)) return send(res, 401, { error: password ? 'That password isn\'t right.' : 'Set DEALSCOPE_PASSWORD to sign in from another computer.' });
      return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(auth.make('owner', version), { secure: trustProxy || req.socket.encrypted }) });
    }
    if (route === '/api/logout' && method === 'POST') return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', {}) });
    if (!signedIn(req)) return send(res, 401, { error: 'Please sign in.', passwordSet: Boolean(password) });
    if (method !== 'GET' && req.headers['x-dealscope'] !== '1') return send(res, 403, { error: 'Changes must come from the app.' });

    if (route === '/api/server' && method === 'GET') {
      return send(res, 200, {
        rentcast: Boolean(key()), keyFromServer: Boolean(env.DEALSCOPE_RENTCAST_KEY), alertUrl: store.config.alertUrl,
        monthlyLimit: store.config.monthlyLimit, requestsLeft: store.requestsLeft(),
        searches: store.searches.map(({ seen, ...s }) => s),
      });
    }
    if (route === '/api/settings' && method === 'PUT') { store.setSettings(await readJson(req)); return send(res, 200, { ok: true }); }
    if (route === '/api/rentcast/listings' && method === 'POST') {
      const b = await readJson(req);
      const client = rc();
      if (!key()) throw new InputError('Add your RentCast key in Settings first.');
      if (!(/^\d{5}$/.test(String(b.zipCode ?? '')) || (b.city && /^[A-Z]{2}$/.test(String(b.state ?? ''))))) throw new InputError('Give a five-digit ZIP code, or a city and two-letter state code.');
      store.spend();
      try { return send(res, 200, { listings: await client.saleListings({ ...b, limit: Math.min(Number(b.limit) || 50, 100) }), requestsLeft: store.requestsLeft() }); } catch (e) { if (e instanceof RentCastError) throw new InputError(e.message); throw e; }
    }
    if (route === '/api/rentcast/rent' && method === 'POST') {
      const b = await readJson(req);
      const l = { address: String(b.address ?? '').slice(0, 200), beds: b.beds ?? null, baths: b.baths ?? null, sqft: b.sqft ?? null, type: String(b.type ?? '') };
      const cached = store.cachedRent(l);
      if (cached) return send(res, 200, { ...cached, cached: true, requestsLeft: store.requestsLeft() });
      if (!key()) throw new InputError('Add your RentCast key in Settings first.');
      if (!l.address || l.address.length < 8) throw new InputError('A rent estimate needs the full address: street, city, state and ZIP.');
      store.spend();
      try {
        const r = await rc().rentEstimate(l);
        store.keepRent(l, r);
        return send(res, 200, { ...r, requestsLeft: store.requestsLeft() });
      } catch (e) { if (e instanceof RentCastError) throw new InputError(e.message); throw e; }
    }
    if (route === '/api/searches' && method === 'POST') {
      if (!key()) throw new InputError('Add your RentCast key in Settings first.');
      const s = store.addSearch(await readJson(req));
      const result = await runSearch(s);
      return send(res, 201, { search: (({ seen, ...x }) => x)(s), result });
    }
    if ((m = /^\/api\/searches\/([a-f0-9]{12})$/.exec(route)) && method === 'DELETE') return store.removeSearch(m[1]) ? send(res, 200, { ok: true }) : send(res, 404, { error: 'That search isn\'t here.' });
    if ((m = /^\/api\/searches\/([a-f0-9]{12})\/run$/.exec(route)) && method === 'POST') {
      const s = store.search(m[1]);
      if (!s) return send(res, 404, { error: 'That search isn\'t here.' });
      const result = await runSearch(s);
      if (result.error) return send(res, 400, { error: result.error });
      return send(res, 200, { search: (({ seen, ...x }) => x)(s), result });
    }
    return send(res, 404, { error: 'Not found.' });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname === '/health') return send(res, 200, { ok: true });
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
      if (url.pathname === '/' || url.pathname === '/app') { res.writeHead(302, { Location: '/app/' }); return res.end(); }
      const file = staticFile(url.pathname);
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found.'); }
      const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
      if (file.endsWith('.html')) headers['Content-Security-Policy'] = CSP;
      res.writeHead(200, headers);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      const status = e instanceof InputError ? 400 : 500;
      if (status === 500) log(e);
      if (res.headersSent) return res.end();
      send(res, status, { error: status === 500 ? 'Something went wrong.' : e.message });
    }
  });
  server.on('close', () => clearInterval(timer));
  Object.assign(server, { store, password, tick });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  let server;
  try { server = createServer(); } catch (e) { console.error(e.message); process.exit(1); }
  server.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`Dealscope is running at http://localhost:${port}/app/`);
    if (!server.password) console.log('  No DEALSCOPE_PASSWORD set, so it only works from this computer.');
  });
  process.on('SIGTERM', () => process.exit(0));
  process.on('SIGINT', () => process.exit(0));
}
