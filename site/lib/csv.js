// Reads listing spreadsheets (CSV): Redfin's "Download all" file, or any sheet
// with a price column. Writes results back out as CSV.

/** Splits CSV text into rows of cells, handling quotes and line breaks inside quotes. */
export function parseCsv(text) {
  const s = String(text).replace(/^\uFEFF/, '');
  const delim = (s.split('\n')[0].match(/;/g) || []).length > (s.split('\n')[0].match(/,/g) || []).length ? ';' : s.split('\n')[0].includes('\t') && !s.split('\n')[0].includes(',') ? '\t' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === delim) { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

/** "$210,000" or "210k" or "1.2M" as a number; null if it isn't one. */
export function toNumber(v) {
  if (v === null || v === undefined) return null;
  const t = String(v).trim().toLowerCase().replace(/[$£€\s,]/g, '').replace(/\/(mo|month)$/, '');
  if (!t || t === '-' || t === '—') return null;
  const m = /^(-?\d+(?:\.\d+)?)(k|m)?$/.exec(t);
  if (!m) return null;
  return Number(m[1]) * (m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : 1);
}

// Header names Dealscope recognises, by field. Compared lower-case, spaces squashed.
const FIELDS = {
  address: ['address', 'street address', 'property address', 'formattedaddress', 'formatted address', 'street', 'property'],
  city: ['city'],
  state: ['state', 'state or province', 'province'],
  zip: ['zip', 'zip code', 'zipcode', 'zip or postal code', 'postal code', 'postcode'],
  price: ['price', 'list price', 'asking price', 'listing price', 'sale price'],
  rent: ['rent', 'monthly rent', 'estimated rent', 'rent estimate', 'market rent', 'gross rent'],
  beds: ['beds', 'bedrooms', 'bed', 'br'],
  baths: ['baths', 'bathrooms', 'bath', 'ba'],
  sqft: ['square feet', 'sqft', 'sq ft', 'squarefootage', 'square footage', 'living area', 'size'],
  hoa: ['hoa/month', 'hoa', 'hoa fee', 'hoa per month', 'monthly hoa'],
  taxAnnual: ['tax', 'taxes', 'property tax', 'annual tax', 'annual property tax', 'tax per year'],
  rehab: ['rehab', 'repairs', 'repair budget', 'renovation'],
  type: ['property type', 'type', 'home type', 'propertytype'],
  url: ['url', 'link', 'listing url', 'listing link'],
  notes: ['notes', 'note', 'comments'],
};
const squash = (h) => String(h).trim().toLowerCase().replace(/\s+/g, ' ');

/** Which column holds each field, by header name. */
export function guessColumns(header) {
  const cols = {};
  const names = header.map(squash);
  for (const [field, options] of Object.entries(FIELDS)) {
    let i = names.findIndex((n) => options.includes(n));
    // Redfin's link column is called "URL (SEE https://... FOR INFO ON PRICING)".
    if (i < 0 && field === 'url') i = names.findIndex((n) => n.startsWith('url'));
    if (i >= 0 && !Object.values(cols).includes(i)) cols[field] = i;
  }
  return cols;
}

let counter = 0;
export const newId = () => `l${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/**
 * Turns CSV text into listings. Returns {listings, skipped, columns, problem}.
 * Rows without a price are skipped and counted.
 */
export function readListings(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) return { listings: [], skipped: 0, columns: {}, problem: 'The file needs a header row and at least one listing.' };
  // Redfin puts a disclaimer row after the header; skip rows that are mostly empty.
  const header = rows[0];
  const columns = guessColumns(header);
  if (columns.price === undefined) return { listings: [], skipped: rows.length - 1, columns, problem: 'Dealscope couldn\'t find a price column. Name it "Price".' };
  const get = (r, f) => (columns[f] === undefined ? '' : String(r[columns[f]] ?? '').trim());
  const listings = [];
  let skipped = 0;
  for (const r of rows.slice(1)) {
    const price = toNumber(get(r, 'price'));
    if (!price) { skipped++; continue; }
    const place = [get(r, 'city'), [get(r, 'state'), get(r, 'zip')].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    const street = get(r, 'address');
    const url = get(r, 'url');
    listings.push({
      id: newId(),
      address: (street && place && !(get(r, 'city') && street.toLowerCase().includes(get(r, 'city').toLowerCase())) ? `${street}, ${place}` : street || place) || 'No address',
      price,
      rent: toNumber(get(r, 'rent')),
      rentSource: toNumber(get(r, 'rent')) ? 'from your file' : undefined,
      beds: toNumber(get(r, 'beds')),
      baths: toNumber(get(r, 'baths')),
      sqft: toNumber(get(r, 'sqft')),
      hoa: toNumber(get(r, 'hoa')),
      taxAnnual: toNumber(get(r, 'taxAnnual')),
      rehab: toNumber(get(r, 'rehab')),
      type: get(r, 'type'),
      url: /^https?:\/\//i.test(url) ? url : '',
      notes: get(r, 'notes'),
      source: 'import',
    });
  }
  return { listings, skipped, columns, problem: listings.length ? '' : 'No rows had a price.' };
}

/** One CSV cell, quoted, and made safe to open in a spreadsheet (no formulas). */
export function csvCell(v) {
  let t = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(t) && !/^-?\d/.test(t)) t = `'${t}`;
  return `"${t.replace(/"/g, '""')}"`;
}

/** Scored listings as a CSV for a spreadsheet. */
export function resultsCsv(scored) {
  const head = ['Address', 'Verdict', 'Price', 'Rent', 'Rent from', 'Costs a month', 'Cash flow a month', 'Cash needed', 'Cash-on-cash %', 'Cap rate %', 'DSCR', 'Beds', 'Baths', 'Sq ft', 'Link', 'Notes'];
  const lines = [head.map(csvCell).join(',')];
  for (const { listing: l, result: r } of scored) {
    lines.push([l.address, r.verdict, r.price, r.rent, r.rentSource, r.costs, r.cashFlow, Math.round(r.cashNeeded), r.cashOnCash, r.capRate, r.dscr, l.beds, l.baths, l.sqft, l.url, l.notes].map(csvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
