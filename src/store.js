// What the Dealscope server keeps, in its data folder:
//   config.json     your RentCast key and alert webhook (readable by its owner only)
//   dealscope.json  saved searches, RentCast usage this month, cached rent estimates
// Listings and assumptions themselves live in your browser.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { cleanAssumptions } from '../site/lib/calc.js';

export class InputError extends Error {}

function writeJson(file, data, mode) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
}
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
}
const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const DAY = 86400e3;

export class Store {
  constructor(dir, { now = () => Date.now() } = {}) {
    this.dir = dir;
    this.now = now;
    fs.mkdirSync(dir, { recursive: true });
    this.configFile = path.join(dir, 'config.json');
    this.dataFile = path.join(dir, 'dealscope.json');
    this.config = { rentcastKey: '', alertUrl: '', monthlyLimit: 50, ...readJson(this.configFile, {}) };
    const d = readJson(this.dataFile, {});
    this.searches = d.searches ?? [];
    this.usage = d.usage ?? { month: '', count: 0 };
    this.rents = d.rents ?? {};
  }
  iso() { return new Date(this.now()).toISOString(); }
  saveConfig() { writeJson(this.configFile, this.config, 0o600); }
  save() { writeJson(this.dataFile, { searches: this.searches, usage: this.usage, rents: this.rents }); }

  month() { return this.iso().slice(0, 7); }
  requestsLeft() {
    if (this.usage.month !== this.month()) this.usage = { month: this.month(), count: 0 };
    return Math.max(0, this.config.monthlyLimit - this.usage.count);
  }
  /** Counts one RentCast request, or refuses if the month's limit is used up. */
  spend() {
    if (this.requestsLeft() <= 0) throw new InputError(`You've used this month's ${this.config.monthlyLimit} RentCast requests. Raise the limit in Settings, or wait for next month.`);
    this.usage.count++;
    this.save();
  }

  setSettings(input = {}) {
    if (input.rentcastKey === null) this.config.rentcastKey = '';
    else if (typeof input.rentcastKey === 'string' && input.rentcastKey.trim()) {
      const k = input.rentcastKey.trim();
      if (/\s/.test(k) || k.length > 200) throw new InputError('That doesn\'t look like a RentCast key.');
      this.config.rentcastKey = k;
    }
    if (input.alertUrl !== undefined) { const u = text(input.alertUrl, 500); if (u && !/^https:\/\/\S+$/.test(u)) throw new InputError('The alert address should start with https://'); this.config.alertUrl = u; }
    if (input.monthlyLimit !== undefined) { const n = Number(input.monthlyLimit); if (!(Number.isInteger(n) && n >= 0 && n <= 100000)) throw new InputError('The monthly limit should be a whole number.'); this.config.monthlyLimit = n; }
    this.saveConfig();
  }

  // ----- cached rent estimates (30 days) -----
  rentKey(l) { return [l.address, l.beds, l.baths, l.sqft].map((x) => String(x ?? '').toLowerCase().trim()).join('|'); }
  cachedRent(l) {
    const c = this.rents[this.rentKey(l)];
    return c && this.now() - Date.parse(c.at) < 30 * DAY ? c : null;
  }
  keepRent(l, r) {
    this.rents[this.rentKey(l)] = { ...r, at: this.iso() };
    const keys = Object.keys(this.rents);
    if (keys.length > 2000) for (const k of keys.slice(0, keys.length - 2000)) delete this.rents[k];
    this.save();
  }

  // ----- saved searches -----
  checkSearch(input) {
    const p = input.params ?? {};
    const params = {
      zipCode: text(p.zipCode, 5), city: text(p.city, 60), state: text(p.state, 2).toUpperCase(),
      maxPrice: Number(p.maxPrice) > 0 ? Math.round(Number(p.maxPrice)) : null,
      minBeds: Number(p.minBeds) > 0 ? Math.round(Number(p.minBeds)) : null,
      propertyType: text(p.propertyType, 30),
    };
    if (!params.zipCode && !(params.city && params.state)) throw new InputError('Give a ZIP code, or a city and state.');
    return { name: text(input.name, 80) || params.zipCode || `${params.city}, ${params.state}`, params, assumptions: cleanAssumptions(input.assumptions) };
  }
  search(id) { return this.searches.find((s) => s.id === id) ?? null; }
  addSearch(input) {
    if (this.searches.length >= 20) throw new InputError('Dealscope keeps up to 20 saved searches.');
    const s = { id: crypto.randomBytes(6).toString('hex'), ...this.checkSearch(input), createdAt: this.iso(), lastRun: null, lastError: '', seen: [], matches: [] };
    this.searches.push(s);
    this.save();
    return s;
  }
  removeSearch(id) { const n = this.searches.length; this.searches = this.searches.filter((s) => s.id !== id); this.save(); return this.searches.length < n; }
}
