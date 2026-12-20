// Dealscope's arithmetic. Every figure it shows comes from here, from the listing
// and the investor's own assumptions. Works in the browser and in Node.

export const DEFAULTS = Object.freeze({
  downPct: 25,
  ratePct: 6.5,
  years: 30,
  closingPct: 3,
  costMode: 'simple', // 'simple': costs are a share of rent; 'detailed': each cost on its own line
  costsPct: 35, // simple mode: everything but the mortgage, as a % of rent
  vacancyPct: 5,
  managementPct: 8,
  maintenancePct: 5,
  capexPct: 5,
  taxPct: 1.2, // property tax per year, as a % of price (a listing's own tax figure wins)
  insurancePerYear: 1200,
  utilitiesPerMonth: 0,
  otherPerMonth: 0,
  minCashFlow: 250, // per month; blank to switch off
  minCashOnCash: 8, // % per year
  minCapRate: null,
  minDscr: null,
  rentByBeds: {}, // e.g. { 2: 1650, 3: 2100 }: used when a listing has no rent
});

const num = (v) => (v === '' || v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));

/** Fills in any missing assumptions with the defaults and turns text into numbers. */
export function cleanAssumptions(a = {}) {
  const out = { ...DEFAULTS, ...a };
  for (const k of Object.keys(DEFAULTS)) {
    if (k === 'costMode' || k === 'rentByBeds') continue;
    const n = num(out[k]);
    out[k] = n === null && ['minCashFlow', 'minCashOnCash', 'minCapRate', 'minDscr'].includes(k) ? null : (n ?? DEFAULTS[k]);
  }
  out.costMode = out.costMode === 'detailed' ? 'detailed' : 'simple';
  const beds = {};
  for (const [k, v] of Object.entries(out.rentByBeds || {})) if (num(v) > 0 && /^\d+$/.test(k)) beds[k] = num(v);
  out.rentByBeds = beds;
  return out;
}

/** Monthly loan payment: principal and interest. */
export function payment(loan, ratePct, years) {
  if (!(loan > 0)) return 0;
  const n = years * 12;
  const r = ratePct / 100 / 12;
  if (r === 0) return loan / n;
  return (loan * r) / (1 - (1 + r) ** -n);
}

/** The rent to use for a listing, and where it came from. */
export function rentFor(listing, a) {
  if (num(listing.rent) > 0) return { rent: num(listing.rent), source: listing.rentSource || 'yours' };
  const beds = num(listing.beds);
  if (beds !== null && a.rentByBeds[String(Math.round(beds))]) return { rent: a.rentByBeds[String(Math.round(beds))], source: 'your rents by bedroom' };
  return { rent: null, source: null };
}

const round2 = (n) => Math.round(n * 100) / 100;

/** Everything Dealscope knows about one listing under these assumptions. */
export function analyze(listing, assumptions) {
  const a = cleanAssumptions(assumptions);
  const price = num(listing.price) ?? 0;
  const { rent, source } = rentFor(listing, a);
  const hoa = num(listing.hoa) ?? 0;
  const rehab = num(listing.rehab) ?? 0;
  const down = price * a.downPct / 100;
  const loan = price - down;
  const mortgage = payment(loan, a.ratePct, a.years);
  const closing = price * a.closingPct / 100;
  const cashNeeded = down + closing + rehab;
  const out = { price, rent, rentSource: source, down, loan, closing, rehab, cashNeeded, mortgage, lines: [], checks: [] };
  if (!price) return { ...out, verdict: 'missing', note: 'Add a price to score this listing.' };
  if (!rent) return { ...out, verdict: 'missing', note: 'Add a rent, or your rents by bedroom, to score this listing.' };

  const lines = [];
  if (a.costMode === 'simple') {
    lines.push({ label: `Running costs (${a.costsPct}% of rent)`, monthly: rent * a.costsPct / 100 });
  } else {
    const taxYear = num(listing.taxAnnual) ?? price * a.taxPct / 100;
    lines.push({ label: `Vacancy (${a.vacancyPct}%)`, monthly: rent * a.vacancyPct / 100 });
    lines.push({ label: `Management (${a.managementPct}%)`, monthly: rent * a.managementPct / 100 });
    lines.push({ label: `Maintenance (${a.maintenancePct}%)`, monthly: rent * a.maintenancePct / 100 });
    lines.push({ label: `Big repairs saved up (${a.capexPct}%)`, monthly: rent * a.capexPct / 100 });
    lines.push({ label: num(listing.taxAnnual) !== null ? 'Property tax (from the listing)' : `Property tax (${a.taxPct}% of price a year)`, monthly: taxYear / 12 });
    lines.push({ label: 'Insurance', monthly: a.insurancePerYear / 12 });
    if (a.utilitiesPerMonth) lines.push({ label: 'Utilities you pay', monthly: a.utilitiesPerMonth });
    if (a.otherPerMonth) lines.push({ label: 'Other', monthly: a.otherPerMonth });
  }
  if (hoa) lines.push({ label: 'HOA', monthly: hoa });
  const operating = lines.reduce((s, l) => s + l.monthly, 0);
  lines.push({ label: `Mortgage (${a.downPct}% down, ${a.ratePct}%, ${a.years} years)`, monthly: mortgage });
  const costs = operating + mortgage;
  const cashFlow = rent - costs;
  const noi = (rent - operating) * 12;
  const capRate = noi / price * 100;
  const cashOnCash = cashNeeded > 0 ? cashFlow * 12 / cashNeeded * 100 : null;
  const dscr = mortgage > 0 ? noi / (mortgage * 12) : null;

  const checks = [];
  if (a.minCashFlow !== null) checks.push({ name: 'Cash flow', value: cashFlow, target: a.minCashFlow, unit: '$/mo', ok: cashFlow >= a.minCashFlow, closeBy: 100 });
  if (a.minCashOnCash !== null) checks.push({ name: 'Cash-on-cash return', value: cashOnCash, target: a.minCashOnCash, unit: '%', ok: cashOnCash !== null && cashOnCash >= a.minCashOnCash, closeBy: 1.5 });
  if (a.minCapRate !== null) checks.push({ name: 'Cap rate', value: capRate, target: a.minCapRate, unit: '%', ok: capRate >= a.minCapRate, closeBy: 0.5 });
  if (a.minDscr !== null) checks.push({ name: 'Debt service coverage', value: dscr, target: a.minDscr, unit: '×', ok: dscr === null || dscr >= a.minDscr, closeBy: 0.1 });
  const failed = checks.filter((c) => !c.ok);
  const verdict = !failed.length ? 'pass' : failed.every((c) => c.value !== null && c.target - c.value <= c.closeBy) ? 'close' : 'fail';

  return {
    ...out,
    lines: lines.map((l) => ({ ...l, monthly: round2(l.monthly) })),
    operating: round2(operating),
    costs: round2(costs),
    cashFlow: round2(cashFlow),
    noi: round2(noi),
    capRate: round2(capRate),
    cashOnCash: cashOnCash === null ? null : round2(cashOnCash),
    dscr: dscr === null ? null : Math.round(dscr * 100) / 100,
    grossYield: round2(rent * 12 / price * 100),
    onePercent: rent / price >= 0.01,
    checks,
    verdict,
  };
}

/**
 * The highest price at which the listing still meets every target, rounded down
 * to the nearest $1,000, or null if no price does (or nothing can be scored).
 */
export function maxOffer(listing, assumptions) {
  const a = cleanAssumptions(assumptions);
  if (!rentFor(listing, a).rent) return null;
  const passes = (price) => analyze({ ...listing, price }, a).verdict === 'pass';
  let lo = 1000;
  if (!passes(lo)) return null;
  let hi = Math.max(num(listing.price) ?? 0, 100000) * 2;
  while (passes(hi) && hi < 1e9) hi *= 2;
  for (let i = 0; i < 60 && hi - lo > 100; i++) {
    const mid = (lo + hi) / 2;
    if (passes(mid)) lo = mid; else hi = mid;
  }
  return Math.floor(lo / 1000) * 1000;
}

/** Scores a list of listings and sorts them: passes first, then by cash flow. */
export function scoreAll(listings, assumptions) {
  const order = { pass: 0, close: 1, fail: 2, missing: 3 };
  return listings
    .map((l) => ({ listing: l, result: analyze(l, assumptions) }))
    .sort((x, y) => order[x.result.verdict] - order[y.result.verdict] || (y.result.cashFlow ?? -Infinity) - (x.result.cashFlow ?? -Infinity));
}

const money0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
/** $1,234 or -$56. */
export const money = (n) => (n === null || n === undefined || Number.isNaN(n) ? '–' : money0.format(Math.round(n)));
/** +$369 or -$21, for cash flow. */
export const signed = (n) => (n === null || n === undefined ? '–' : `${n >= 0 ? '+' : '-'}${money0.format(Math.abs(Math.round(n)))}`);
export const pct = (n, d = 1) => (n === null || n === undefined ? '–' : `${n.toFixed(d)}%`);
