import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze, payment, maxOffer, scoreAll, cleanAssumptions, signed, money } from '../site/lib/calc.js';
import { readListings, parseCsv, toNumber, resultsCsv, csvCell } from '../site/lib/csv.js';

const close = (a, b, d = 0.01) => assert.ok(Math.abs(a - b) <= d, `${a} is not within ${d} of ${b}`);

test('the loan payment matches the standard formula', () => {
  close(payment(157500, 6.5, 30), 995.51);
  close(payment(100000, 0, 10), 833.33);
  assert.equal(payment(0, 6, 30), 0);
});

test('simple mode: the landing page example adds up', () => {
  // 3 bed at $210,000, rent $2,100, 25% down, 6.5%, costs 35% of rent, at least $250 a month.
  const r = analyze({ price: 210000, rent: 2100 }, { minCashOnCash: null });
  close(r.mortgage, 995.51);
  close(r.costs, 1730.51);
  close(r.cashFlow, 369.49);
  assert.equal(r.verdict, 'pass');
  assert.equal(signed(r.cashFlow), '+$369');
  assert.equal(money(r.price), '$210,000');
  // Cash needed: 25% down + 3% closing.
  close(r.cashNeeded, 52500 + 6300);
  // NOI and cap rate exclude the mortgage.
  close(r.noi, (2100 - 735) * 12);
  close(r.capRate, (2100 - 735) * 12 / 210000 * 100);
});

test('detailed mode lists each cost, uses the listing\'s own tax and HOA', () => {
  const a = { costMode: 'detailed', taxPct: 1.2, insurancePerYear: 1200, minCashFlow: 0, minCashOnCash: null };
  const r = analyze({ price: 200000, rent: 2000, hoa: 50 }, a);
  const labels = r.lines.map((l) => l.label);
  assert.ok(labels.some((l) => /Vacancy \(5%\)/.test(l)));
  assert.ok(labels.some((l) => /Property tax \(1.2% of price/.test(l)));
  assert.ok(labels.includes('HOA'));
  close(r.lines.find((l) => /Property tax/.test(l.label)).monthly, 200);
  const own = analyze({ price: 200000, rent: 2000, taxAnnual: 3000 }, a);
  close(own.lines.find((l) => /Property tax/.test(l.label)).monthly, 250);
  assert.match(own.lines.find((l) => /Property tax/.test(l.label)).label, /from the listing/);
  // operating = vacancy 100 + mgmt 160 + maint 100 + capex 100 + tax 200 + insurance 100 + hoa 50
  close(r.operating, 810);
});

test('verdicts: pass, close and fail; missing rent or price', () => {
  const a = { minCashFlow: 250, minCashOnCash: null };
  assert.equal(analyze({ price: 210000, rent: 2100 }, a).verdict, 'pass');
  assert.equal(analyze({ price: 210000, rent: 1900 }, a).verdict, 'close'); // about $239: within $100
  assert.equal(analyze({ price: 300000, rent: 1900 }, a).verdict, 'fail');
  assert.equal(analyze({ price: 210000 }, a).verdict, 'missing');
  assert.equal(analyze({ rent: 2000 }, a).verdict, 'missing');
  // Rents by bedroom fill the gap.
  const withBeds = analyze({ price: 210000, beds: 3 }, { ...a, rentByBeds: { 3: 2100 } });
  assert.equal(withBeds.verdict, 'pass');
  assert.equal(withBeds.rentSource, 'your rents by bedroom');
  // Switched-off targets aren't checked.
  assert.equal(analyze({ price: 300000, rent: 1900 }, { minCashFlow: '', minCashOnCash: '' }).verdict, 'pass');
});

test('the highest offer that still passes', () => {
  const a = { minCashFlow: 250, minCashOnCash: null };
  const top = maxOffer({ price: 210000, rent: 2100 }, a);
  assert.ok(top > 210000 && top < 240000, String(top));
  assert.equal(analyze({ price: top, rent: 2100 }, a).verdict, 'pass');
  assert.notEqual(analyze({ price: top + 2000, rent: 2100 }, a).verdict, 'pass');
  assert.equal(maxOffer({ price: 210000 }, a), null);
  assert.equal(maxOffer({ price: 100000, rent: 100 }, a), null);
});

test('scoring sorts passes first, then by cash flow', () => {
  const s = scoreAll([{ id: 'a', price: 300000, rent: 1900 }, { id: 'b', price: 210000, rent: 2100 }, { id: 'c', price: 160000, rent: 1800 }, { id: 'd', price: 1 }], { minCashOnCash: null });
  assert.deepEqual(s.map((x) => x.listing.id), ['c', 'b', 'a', 'd']);
  assert.equal(cleanAssumptions({ downPct: '20' }).downPct, 20);
});

test('reading a Redfin download and a plain sheet', () => {
  const redfin = [
    'SALE TYPE,SOLD DATE,PROPERTY TYPE,ADDRESS,CITY,STATE OR PROVINCE,ZIP OR POSTAL CODE,PRICE,BEDS,BATHS,LOCATION,SQUARE FEET,LOT SIZE,YEAR BUILT,DAYS ON MARKET,$/SQUARE FEET,HOA/MONTH,STATUS,"URL (SEE https://www.redfin.com/buy-a-home/comparative-market-analysis FOR INFO ON PRICING)",SOURCE,MLS#',
    '"In accordance with local MLS rules, some MLS listings are not included in the download"',
    'MLS Listing,,Single Family Residential,1 Maple St,Springfield,IL,62701,210000,3,2,Downtown,1400,5000,1950,4,150,,Active,https://www.redfin.com/IL/Springfield/1-Maple-St/home/1,MLS,123',
    'MLS Listing,,Condo/Co-op,"22 River Rd, Unit 4",Springfield,IL,62702,175000,2,1,,900,,1990,12,194,250,Active,https://www.redfin.com/IL/Springfield/22-River-Rd/home/2,MLS,124',
  ].join('\n');
  const r = readListings(redfin);
  assert.equal(r.listings.length, 2);
  assert.equal(r.skipped, 1);
  assert.equal(r.listings[0].address, '1 Maple St, Springfield, IL 62701');
  assert.equal(r.listings[1].address, '22 River Rd, Unit 4, Springfield, IL 62702');
  assert.equal(r.listings[1].hoa, 250);
  assert.equal(r.listings[0].url, 'https://www.redfin.com/IL/Springfield/1-Maple-St/home/1');
  const plain = readListings('Address;Price;Rent;Beds\n"9 Oak Ave";$295,000;$3,100;4\nNo price;;;');
  assert.equal(plain.listings.length, 1);
  assert.equal(plain.listings[0].rent, 3100);
  assert.equal(plain.listings[0].rentSource, 'from your file');
  assert.match(readListings('Name,Beds\nA,2').problem, /price column/);
  assert.equal(toNumber('210k'), 210000);
  assert.equal(toNumber('1.2M'), 1200000);
  assert.equal(toNumber('$1,650/mo'), 1650);
  assert.equal(toNumber('n/a'), null);
  assert.deepEqual(parseCsv('a,"b ""c""",d\r\n1,2,3'), [['a', 'b "c"', 'd'], ['1', '2', '3']]);
  // Spreadsheet formulas don't survive the export.
  assert.equal(csvCell('=HYPERLINK("x")'), '"\'=HYPERLINK(""x"")"');
  assert.equal(csvCell(-21.5), '"-21.5"');
  const out = resultsCsv(scoreAll(r.listings.map((l) => ({ ...l, rent: 2000 })), {}));
  assert.match(out, /1 Maple St/);
});
