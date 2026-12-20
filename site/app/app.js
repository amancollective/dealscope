// The Dealscope app. Listings and your numbers are kept in this browser. When the
// Dealscope server is running, the Find listings tab adds RentCast searches,
// rent estimates and saved searches.
import { DEFAULTS, cleanAssumptions, analyze, maxOffer, scoreAll, money, signed, pct } from '../lib/calc.js';
import { readListings, resultsCsv, newId } from '../lib/csv.js';

const $ = (id) => document.getElementById(id);
const ROOT = new URL('../', location.href);
const KEY = 'dealscope:v1';
const VERDICT = { pass: 'Passes', close: 'Close', fail: 'Doesn\'t pass', missing: 'Needs details' };

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'text') e.textContent = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid);
  return e;
}
let toastTimer;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 4000); }
const showError = (id, msg) => { $(id).textContent = msg || ''; $(id).hidden = !msg; };
const numOrNull = (v) => (v === '' || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));

// ----- saved state -----
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || '{}');
    return { assumptions: cleanAssumptions(s.assumptions), listings: Array.isArray(s.listings) ? s.listings : [] };
  } catch { return { assumptions: cleanAssumptions(), listings: [] }; }
}
const state = load();
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { toast('Your browser wouldn\'t save. Download your results to keep them.'); }
}

// ----- tabs -----
const TABS = ['listings', 'numbers', 'find'];
function showTab() {
  const tab = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'listings';
  for (const t of TABS) $(t).hidden = t !== tab;
  for (const a of document.querySelectorAll('#tabs a')) { if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
  if (tab === 'find') refreshServer();
}
window.addEventListener('hashchange', showTab);

// ----- listings -----
function renderListings() {
  const scored = scoreAll(state.listings, state.assumptions);
  const n = scored.length;
  const passing = scored.filter((s) => s.result.verdict === 'pass');
  $('empty').hidden = n > 0;
  $('table-wrap').hidden = !n;
  $('foot').hidden = !n;
  $('export').disabled = !n;
  if (!n) {
    $('summary').textContent = 'No listings yet';
    $('summary-lead').textContent = 'Add listings and Dealscope scores each one with your numbers.';
  } else {
    $('summary').textContent = `${passing.length} of ${n} ${n === 1 ? 'listing passes' : 'listings pass'} your numbers`;
    const best = passing[0];
    const missing = scored.filter((s) => s.result.verdict === 'missing').length;
    $('summary-lead').textContent = [
      best ? `${best.listing.address.split(',')[0]} is the strongest, at about ${signed(best.result.cashFlow)} a month.` : 'None pass yet. Open one to see the highest price that would.',
      missing ? `${missing} ${missing === 1 ? 'needs' : 'need'} a rent or price.` : '',
    ].filter(Boolean).join(' ');
  }
  $('rows').replaceChildren(...scored.map(({ listing: l, result: r }) => el('tr', { tabindex: '0', onclick: () => openSheet(l.id), onkeydown: (e) => { if (e.key === 'Enter') openSheet(l.id); } },
    el('td', {}, el('div', { class: 'addr', text: l.address }), el('div', { class: 'sub', text: [l.beds != null ? `${l.beds} bed` : '', l.baths != null ? `${l.baths} bath` : '', l.sqft ? `${l.sqft.toLocaleString()} sq ft` : '', l.type].filter(Boolean).join(' · ') })),
    el('td', { class: 'r', text: money(r.price || null) }),
    el('td', { class: 'r', text: r.rent ? money(r.rent) : '–', title: r.rentSource ? `Rent: ${r.rentSource}` : null }),
    el('td', { class: `r ${r.cashFlow > 0 ? 'pos' : r.cashFlow < 0 ? 'neg' : ''}`, text: r.verdict === 'missing' ? '–' : signed(r.cashFlow) }),
    el('td', { class: 'r', text: r.verdict === 'missing' ? '–' : pct(r.cashOnCash) }),
    el('td', { class: 'r', text: r.verdict === 'missing' ? '–' : pct(r.capRate) }),
    el('td', {}, el('span', { class: `badge ${r.verdict}`, text: VERDICT[r.verdict] })))));
}

function addListings(list, how) {
  const known = new Set(state.listings.map((l) => l.address.toLowerCase()));
  const fresh = list.filter((l) => !known.has(String(l.address).toLowerCase()));
  state.listings.push(...fresh);
  save();
  renderListings();
  toast(`${how}: ${fresh.length} ${fresh.length === 1 ? 'listing' : 'listings'} added${list.length > fresh.length ? `, ${list.length - fresh.length} already here` : ''}.`);
  return fresh.length;
}

$('import').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  if (file.size > 5 * 1048576) return toast('That file is over 5 MB. Split it into smaller files.');
  const r = readListings(await file.text());
  if (r.problem) return toast(r.problem);
  addListings(r.listings, `From ${file.name}`);
  if (r.skipped) toast(`${r.listings.length} added. ${r.skipped} ${r.skipped === 1 ? 'row had' : 'rows had'} no price and ${r.skipped === 1 ? 'was' : 'were'} left out.`);
});
$('examples').addEventListener('click', async () => {
  try {
    const text = await (await fetch(new URL('examples/example-listings.csv', ROOT))).text();
    addListings(readListings(text).listings, 'Examples');
    if (!Object.keys(state.assumptions.rentByBeds).length) {
      state.assumptions.rentByBeds = { 2: 1600, 3: 2050 };
      save();
      renderNumbers();
      renderListings();
      toast('Example listings added, with example rents by bedroom for the two without a rent. Change them under Your numbers.');
    }
  } catch { toast('The examples didn\'t load. Try again.'); }
});
$('add').addEventListener('click', () => {
  const l = { id: newId(), address: 'New listing', price: null, rent: null, source: 'hand' };
  state.listings.push(l);
  save();
  renderListings();
  openSheet(l.id);
  $('edit-form').elements.address.select();
});
$('export').addEventListener('click', () => {
  const blob = new Blob([resultsCsv(scoreAll(state.listings, state.assumptions))], { type: 'text/csv' });
  const a = el('a', { href: URL.createObjectURL(blob), download: `dealscope-${new Date().toISOString().slice(0, 10)}.csv` });
  document.body.append(a); a.click(); a.remove();
});
$('clear').addEventListener('click', () => {
  if (!confirm(`Remove all ${state.listings.length} listings from this browser? Download your results first if you want to keep them.`)) return;
  state.listings = [];
  save();
  renderListings();
});

// ----- the deal sheet -----
let current = null;
function openSheet(id) {
  current = state.listings.find((l) => l.id === id);
  if (!current) return;
  fillSheet();
  const f = $('edit-form');
  for (const k of ['address', 'price', 'rent', 'hoa', 'taxAnnual', 'rehab', 'beds', 'baths', 'sqft', 'url', 'notes']) f.elements[k].value = current[k] ?? '';
  $('rent-hint').textContent = current.rent ? (current.rentSource ? `From: ${current.rentSource}` : '') : state.assumptions.rentByBeds[current.beds] ? `Empty: using your ${current.beds}-bedroom rent` : '';
  $('rent-estimate').hidden = !server.rentcast;
  showError('edit-error');
  if (!$('sheet').open) $('sheet').showModal();
}
function fillSheet() {
  const l = current;
  const r = analyze(l, state.assumptions);
  $('sh-title').textContent = l.address;
  $('sh-sub').textContent = [l.beds != null ? `${l.beds} bed` : '', l.baths != null ? `${l.baths} bath` : '', l.sqft ? `${l.sqft.toLocaleString()} sq ft` : '', l.type, `Deal sheet, ${new Date().toLocaleDateString()}`].filter(Boolean).join(' · ');
  const body = $('sh-body');
  if (r.verdict === 'missing') { body.replaceChildren(el('div', { class: 'card' }, el('p', { class: 'quiet', text: r.note }))); return; }
  const top = maxOffer(l, state.assumptions);
  body.replaceChildren(
    el('div', { class: 'figures' },
      el('div', { class: 'figure' }, el('b', { class: r.cashFlow >= 0 ? 'pos' : 'neg', text: signed(r.cashFlow) }), el('span', { text: 'Cash flow a month' })),
      el('div', { class: 'figure' }, el('b', { text: pct(r.cashOnCash) }), el('span', { text: 'Cash-on-cash a year' })),
      el('div', { class: 'figure' }, el('b', { text: pct(r.capRate) }), el('span', { text: 'Cap rate' })),
      el('div', { class: 'figure' }, el('b', { text: money(r.cashNeeded) }), el('span', { text: 'Cash needed to buy' }))),
    el('div', { class: 'two' },
      el('div', { class: 'card' },
        el('h3', { text: 'Each month' }),
        el('table', { class: 'lines' }, el('tbody', {},
          el('tr', {}, el('td', { text: `Rent (${r.rentSource})` }), el('td', { class: 'r', text: money(r.rent) })),
          r.lines.map((x) => el('tr', {}, el('td', { text: x.label }), el('td', { class: 'r', text: `-${money(x.monthly)}` }))),
          el('tr', { class: 'total' }, el('td', { text: 'Cash flow' }), el('td', { class: 'r', text: signed(r.cashFlow) }))))),
      el('div', { class: 'card' },
        el('h3', { text: `${VERDICT[r.verdict]} your numbers` }),
        r.checks.length ? el('ul', { class: 'checks' }, r.checks.map((c) => el('li', { class: c.ok ? '' : 'no', text: `${c.name}: ${c.unit === '$/mo' ? signed(c.value) : c.unit === '%' ? pct(c.value) : c.value ?? '–'} (you want ${c.unit === '$/mo' ? money(c.target) : c.unit === '%' ? pct(c.target) : `${c.target}×`})` }))) : el('p', { class: 'quiet', text: 'You have no checks switched on.' }),
        el('p', { class: 'quiet' }, top ? `It would pass at a price up to about ${money(top)}${r.price > top ? `, ${money(r.price - top)} under the asking price` : ''}.` : 'No price makes this pass at this rent.'),
        el('h3', { text: 'To buy' }),
        el('table', { class: 'lines' }, el('tbody', {},
          el('tr', {}, el('td', { text: `Down payment (${state.assumptions.downPct}%)` }), el('td', { class: 'r', text: money(r.down) })),
          el('tr', {}, el('td', { text: `Closing costs (${state.assumptions.closingPct}%)` }), el('td', { class: 'r', text: money(r.closing) })),
          r.rehab ? el('tr', {}, el('td', { text: 'Repairs before renting' }), el('td', { class: 'r', text: money(r.rehab) })) : null,
          el('tr', { class: 'total' }, el('td', { text: 'Cash needed' }), el('td', { class: 'r', text: money(r.cashNeeded) })))),
        el('p', { class: 'mute', text: `Net operating income ${money(r.noi)} a year. Debt service coverage ${r.dscr ?? '–'}×. ${r.onePercent ? 'Meets' : 'Doesn\'t meet'} the 1% rule.` }))),
    el('p', { class: 'mute', text: 'Estimates from your numbers, not financial advice. Check rent, taxes, insurance and repairs before you make an offer.' }),
    l.url ? el('p', { class: 'mute no-print' }, el('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer', text: 'Open the listing' })) : null);
}
$('sh-close').addEventListener('click', () => $('sheet').close());
$('sh-print').addEventListener('click', () => window.print());
$('edit-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target;
  const url = f.elements.url.value.trim();
  if (url && !/^https?:\/\//i.test(url)) return showError('edit-error', 'The link should start with https://');
  const before = current.rent;
  Object.assign(current, {
    address: f.elements.address.value.trim() || 'No address',
    price: numOrNull(f.elements.price.value), rent: numOrNull(f.elements.rent.value), hoa: numOrNull(f.elements.hoa.value),
    taxAnnual: numOrNull(f.elements.taxAnnual.value), rehab: numOrNull(f.elements.rehab.value), beds: numOrNull(f.elements.beds.value),
    baths: numOrNull(f.elements.baths.value), sqft: numOrNull(f.elements.sqft.value), url, notes: f.elements.notes.value.trim(),
  });
  if (current.rent !== before) current.rentSource = current.rent ? 'yours' : undefined;
  save();
  renderListings();
  fillSheet();
  showError('edit-error');
  toast('Saved.');
});
$('remove').addEventListener('click', () => {
  state.listings = state.listings.filter((l) => l !== current);
  save();
  $('sheet').close();
  renderListings();
});
$('rent-estimate').addEventListener('click', async () => {
  try {
    const r = await api('/rentcast/rent', { method: 'POST', body: { address: current.address, beds: current.beds, baths: current.baths, sqft: current.sqft, type: current.type } });
    current.rent = r.rent;
    current.rentSource = `RentCast estimate, range ${money(r.low)} to ${money(r.high)}`;
    save();
    openSheet(current.id);
    renderListings();
    toast(r.cached ? 'Rent from RentCast (saved from an earlier estimate, no request used).' : `Rent from RentCast. ${r.requestsLeft} requests left this month.`);
  } catch (e) { showError('edit-error', e.message); }
});

// ----- your numbers -----
const NUMBER_FIELDS = ['downPct', 'ratePct', 'years', 'closingPct', 'costsPct', 'vacancyPct', 'managementPct', 'maintenancePct', 'capexPct', 'taxPct', 'insurancePerYear', 'utilitiesPerMonth', 'otherPerMonth', 'minCashFlow', 'minCashOnCash', 'minCapRate', 'minDscr'];
function renderNumbers() {
  const f = $('numbers-form');
  const a = state.assumptions;
  for (const k of NUMBER_FIELDS) f.elements[k].value = a[k] ?? '';
  for (const r of f.querySelectorAll('input[name=costMode]')) r.checked = r.value === a.costMode;
  $('simple-costs').hidden = a.costMode !== 'simple';
  $('detailed-costs').hidden = a.costMode !== 'detailed';
  $('beds').replaceChildren(...[0, 1, 2, 3, 4, 5].map((b) => el('label', {}, b === 0 ? 'Studio' : `${b} bedroom${b > 1 ? 's' : ''}`, el('span', { class: 'suffix' }, el('input', { 'data-beds': String(b), type: 'number', min: '0', step: '25', value: a.rentByBeds[b] ?? '' }), el('i', { text: '$ a month' })))));
}
$('numbers-form').addEventListener('input', () => {
  const f = $('numbers-form');
  const next = { costMode: f.querySelector('input[name=costMode]:checked')?.value ?? 'simple', rentByBeds: {} };
  for (const k of NUMBER_FIELDS) next[k] = f.elements[k].value === '' ? (['minCashFlow', 'minCashOnCash', 'minCapRate', 'minDscr'].includes(k) ? null : DEFAULTS[k]) : Number(f.elements[k].value);
  for (const i of f.querySelectorAll('[data-beds]')) if (Number(i.value) > 0) next.rentByBeds[i.dataset.beds] = Number(i.value);
  state.assumptions = cleanAssumptions(next);
  $('simple-costs').hidden = state.assumptions.costMode !== 'simple';
  $('detailed-costs').hidden = state.assumptions.costMode !== 'detailed';
  save();
  renderListings();
});
$('numbers-form').addEventListener('submit', (e) => e.preventDefault());
$('reset-numbers').addEventListener('click', () => {
  if (!confirm('Go back to the starting numbers? Your rents by bedroom are kept.')) return;
  state.assumptions = cleanAssumptions({ rentByBeds: state.assumptions.rentByBeds });
  save();
  renderNumbers();
  renderListings();
});

// ----- the server: RentCast and saved searches -----
const server = { checked: false, present: false, rentcast: false };
const STANDALONE = location.protocol === 'file:' || location.hostname.endsWith('github.io');
async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(new URL(`api${path}`, ROOT), { method, headers: { Accept: 'application/json', ...(method !== 'GET' ? { 'X-Dealscope': '1' } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `Something went wrong (${res.status}).`); e.status = res.status; e.data = data; throw e; }
  return data;
}
async function refreshServer() {
  if (STANDALONE) { $('no-server').hidden = false; return; }
  let status;
  try { status = await api('/status'); } catch { status = null; }
  server.present = Boolean(status?.server);
  $('no-server').hidden = server.present;
  $('signin').hidden = !server.present || status.signedIn;
  $('server-ui').hidden = !server.present || !status.signedIn;
  if (status && !status.signedIn && !status.passwordSet) $('login-lead').textContent = 'Dealscope only opens on the computer it runs on until DEALSCOPE_PASSWORD is set.';
  if (!server.present || !status.signedIn) return;
  const s = await api('/server');
  server.rentcast = s.rentcast;
  const f = $('settings-form');
  f.elements.rentcastKey.value = '';
  f.elements.rentcastKey.placeholder = s.rentcast ? 'Saved. Type a new key to replace it.' : 'Paste your key';
  f.elements.rentcastKey.disabled = s.keyFromServer;
  $('key-hint').textContent = s.keyFromServer ? 'Set on the server with DEALSCOPE_RENTCAST_KEY.' : 'Kept on the server, never sent to this page.';
  f.elements.monthlyLimit.value = s.monthlyLimit;
  f.elements.alertUrl.value = s.alertUrl;
  $('logout').hidden = !status.passwordSet;
  $('usage').textContent = `${s.requestsLeft} of ${s.monthlyLimit} RentCast requests left this month.`;
  $('searches').replaceChildren(...(s.searches.length ? s.searches.map(searchBlock) : [el('p', { class: 'mute', text: 'None yet. Search an area, then choose Save and watch daily.' })]));
}
function searchBlock(s) {
  return el('div', { class: 'search' },
    el('div', { class: 'row' }, el('b', { text: s.name }), el('span', { class: 'mute', text: s.lastRun ? `Checked ${new Date(s.lastRun).toLocaleString()}` : 'Not checked yet' })),
    s.lastError ? el('p', { class: 'error', text: s.lastError }) : null,
    s.noRents ? el('p', { class: 'hint', text: 'Add rents by bedroom under Your numbers, then save this search again: listings from a search have no rent, so without them nothing can pass.' }) : null,
    s.matches.length ? el('div', {}, s.matches.slice(0, 10).map((m) => el('div', { class: 'match' }, `${m.address}: ${money(m.price)}, about ${signed(m.cashFlow)} a month `, el('button', { class: 'btn small', type: 'button', text: 'Add to listings', onclick: () => addListings([{ ...m, id: newId(), source: 'rentcast' }], 'From a saved search') })))) : el('p', { class: 'mute', text: 'No listings have passed yet.' }),
    el('div', { class: 'row' },
      el('button', { class: 'btn small', type: 'button', text: 'Check now', onclick: async () => { try { const r = await api(`/searches/${s.id}/run`, { method: 'POST' }); toast(`${r.result.found} listings, ${r.result.passes} new that pass.`); refreshServer(); } catch (e) { toast(e.message); } } }),
      el('button', { class: 'btn small', type: 'button', text: 'Stop watching', onclick: async () => { await api(`/searches/${s.id}`, { method: 'DELETE' }).catch((e) => toast(e.message)); refreshServer(); } })));
}
const searchParams = () => {
  const f = $('search-form');
  return { zipCode: f.elements.zipCode.value.trim(), city: f.elements.city.value.trim(), state: f.elements.state.value.trim().toUpperCase(), maxPrice: numOrNull(f.elements.maxPrice.value), minBeds: numOrNull(f.elements.minBeds.value), propertyType: f.elements.propertyType.value };
};
$('search-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  showError('search-error');
  try {
    const r = await api('/rentcast/listings', { method: 'POST', body: searchParams() });
    const added = addListings(r.listings, 'From RentCast');
    $('usage').textContent = `${r.requestsLeft} RentCast requests left this month.`;
    if (added) location.hash = '#listings';
  } catch (err) { showError('search-error', err.message); }
});
$('save-search').addEventListener('click', async () => {
  showError('search-error');
  const p = searchParams();
  try {
    const r = await api('/searches', { method: 'POST', body: { name: p.zipCode || `${p.city}, ${p.state}`, params: p, assumptions: state.assumptions } });
    toast(`Saved. ${r.result.found ?? 0} listings now, ${r.result.passes ?? 0} pass. Dealscope checks again every day.`);
    refreshServer();
  } catch (err) { showError('search-error', err.message); }
});
$('settings-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  showError('settings-error');
  try {
    await api('/settings', { method: 'PUT', body: { rentcastKey: f.elements.rentcastKey.value, monthlyLimit: Number(f.elements.monthlyLimit.value), alertUrl: f.elements.alertUrl.value } });
    toast('Saved.');
    refreshServer();
  } catch (err) { showError('settings-error', err.message); }
});
$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  showError('login-error');
  try { await api('/login', { method: 'POST', body: { password: $('login-password').value } }); $('login-password').value = ''; refreshServer(); } catch (err) { showError('login-error', err.message); }
});
$('logout').addEventListener('click', async () => { await api('/logout', { method: 'POST' }).catch(() => {}); refreshServer(); });

renderNumbers();
renderListings();
showTab();
if (!STANDALONE) api('/status').then((s) => { if (s.signedIn) return api('/server').then((x) => { server.rentcast = x.rentcast; }); }).catch(() => {});
