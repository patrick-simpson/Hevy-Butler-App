// THE FOUNTAIN ACCOUNT: how quickly the SodaStream Fountain pays for itself.
//
// Each drink is logged by its size, syrup strength and fizz level. From the
// prices of a CO2 tank and a pack of syrup, the app works out how much syrup
// and CO2 that drink used and what it cost. Each day you made drinks is then
// set against what you'd have spent on Sam's Club Blooms that day; the
// difference pays off the machine, and after that it's profit.
//
// The account lives on the phone first, so a tap never waits on the signal,
// and is then copied to fountain.json in the private repo, so it survives a
// new phone or a cleared browser. Money is kept in cents (fractions allowed,
// rounded only for display).

import { store } from "./store.js";
import { GitHubError } from "./github.js";
import { buzz } from "./dom.js";
import { dayKeyET } from "./time.js";

export const PURCHASE = { name: "SodaStream Fountain", cost: 15900 };

/** Starting prices. The owner can change them on the Fountain page. */
export const DEFAULT_PRICES = {
  co2_tank: 1399,       // cents for one CO2 tank
  co2_liters: 28,       // liters of drink one tank fizzes at Medium (SodaStream: up to 120 × 8 oz)
  syrup_pack: 1799,     // cents for a pack of syrup
  syrup_bottles: 4,     // bottles in that pack
  syrup_ml: 440,        // syrup in one bottle
  syrup_liters: 7,      // liters of drink one bottle makes at Regular strength
  bloom: 133,           // cents for one 12 oz Sam's Club Bloom
  bloom_per_day: 1,     // Blooms you'd otherwise drink in a day
  caffeine_bottle: 2856, // mg of caffeine in one bottle of syrup (SodaStream Energy: 119 mg × about 24 servings)
  bloom_caffeine: 180,  // mg of caffeine in one Bloom can
};

/** The FDA's rule of thumb for healthy adults. */
export const CAFFEINE_DAY_LIMIT = 400;

export const SIZES = [8, 16, 24];   // the Fountain's own cup sizes, in fl oz
export const STRENGTHS = [
  { id: "light", name: "Light", x: 0.75 },
  { id: "regular", name: "Regular", x: 1 },
  { id: "strong", name: "Strong", x: 1.25 },
];
export const FIZZ = [
  { id: "still", name: "Still", x: 0 },
  { id: "light", name: "Light", x: 0.6 },
  { id: "medium", name: "Medium", x: 1 },
  { id: "strong", name: "Strong", x: 1.4 },
];
const OZ_L = 0.0295735;
const TBSP_ML = 14.787;

export const strengthOf = (id) => STRENGTHS.find((s) => s.id === id) || STRENGTHS[1];
export const fizzOf = (id) => FIZZ.find((f) => f.id === id) || FIZZ[2];

export function money(cents) {
  return (Math.round(cents) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}
export function tbsp(ml) {
  const t = ml / TBSP_ML;
  return t < 0.95 ? `${Math.round(t * 3)} tsp` : `${(Math.round(t * 10) / 10).toString()} tbsp`;
}

// --------------------------------------------------------------- the math --

/** What one drink uses and costs, at the given prices. */
export function usage(oz, strengthId, fizzId, prices) {
  const p = { ...DEFAULT_PRICES, ...(prices || {}) };
  const liters = oz * OZ_L;
  const syrupMl = liters * (p.syrup_ml / p.syrup_liters) * strengthOf(strengthId).x;
  const syrupCost = (syrupMl / p.syrup_ml) * (p.syrup_pack / p.syrup_bottles);
  const co2Share = (liters / p.co2_liters) * fizzOf(fizzId).x;   // fraction of a tank
  const co2Cost = co2Share * p.co2_tank;
  const caffeine = (syrupMl / p.syrup_ml) * p.caffeine_bottle;   // mg: the caffeine is in the syrup
  return { oz, liters, syrupMl, syrupCost, co2Share, co2Cost, cost: syrupCost + co2Cost, caffeine };
}

export const bloomDay = (prices) => {
  const p = { ...DEFAULT_PRICES, ...(prices || {}) };
  return p.bloom * p.bloom_per_day;
};

// ---------------------------------------------------------------- the file --

export function emptyDoc() {
  return { version: 2, purchase: { ...PURCHASE }, prices: { ...DEFAULT_PRICES }, prices_at: null, entries: [], removed: [], reset_at: null };
}

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

function cleanPrices(p) {
  const out = { ...DEFAULT_PRICES };
  if (!p || typeof p !== "object") return out;
  for (const k of Object.keys(DEFAULT_PRICES)) {
    const v = num(p[k]);
    if (v !== null && v > 0) out[k] = v;
  }
  return out;
}

function cleanEntry(e) {
  if (!e || typeof e !== "object" || !e.id || !e.at || !(num(e.oz) > 0)) return null;
  if (Number.isNaN(Date.parse(e.at))) return null;
  const strength = strengthOf(e.strength).id;
  const fizz = fizzOf(e.fizz).id;
  const fallback = usage(e.oz, strength, fizz, DEFAULT_PRICES);
  const pick = (v, d) => (num(v) !== null && v >= 0 ? v : d);
  return {
    id: String(e.id),
    at: String(e.at),
    oz: e.oz,
    strength,
    fizz,
    syrup_ml: pick(e.syrup_ml, fallback.syrupMl),
    co2_share: pick(e.co2_share, fallback.co2Share),
    syrup_cost: pick(e.syrup_cost, fallback.syrupCost),
    co2_cost: pick(e.co2_cost, fallback.co2Cost),
    caffeine_mg: pick(e.caffeine_mg, (pick(e.syrup_ml, fallback.syrupMl) / DEFAULT_PRICES.syrup_ml) * DEFAULT_PRICES.caffeine_bottle),
    bloom_day: pick(e.bloom_day, bloomDay(DEFAULT_PRICES)),
  };
}

export function normalize(doc) {
  const out = emptyDoc();
  if (!doc || typeof doc !== "object") return out;
  if (doc.purchase && num(doc.purchase.cost) !== null) out.purchase = { name: String(doc.purchase.name || PURCHASE.name), cost: Math.round(doc.purchase.cost) };
  out.prices = cleanPrices(doc.prices);
  out.prices_at = typeof doc.prices_at === "string" ? doc.prices_at : null;
  out.reset_at = typeof doc.reset_at === "string" ? doc.reset_at : null;
  out.removed = Array.isArray(doc.removed) ? [...new Set(doc.removed.map(String))] : [];
  const seen = new Set();
  for (const raw of Array.isArray(doc.entries) ? doc.entries : []) {
    const e = cleanEntry(raw);   // entries from the first version (button taps) have no size and are dropped
    if (!e || seen.has(e.id)) continue;
    seen.add(e.id);
    out.entries.push(e);
  }
  return tidy(out);
}

/** Drops struck-out entries and those from before a reset, and sorts oldest first. */
function tidy(doc) {
  const removed = new Set(doc.removed);
  const resetAt = doc.reset_at ? Date.parse(doc.reset_at) : 0;
  doc.entries = doc.entries
    .filter((e) => !removed.has(e.id) && !(resetAt && Date.parse(e.at) <= resetAt))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || (a.id < b.id ? -1 : 1));
  return doc;
}

const later = (p, q) => (!p ? q : !q ? p : Date.parse(p) >= Date.parse(q) ? p : q);

/** Two copies of the account (this phone's and GitHub's) made into one: nothing logged on either is lost. */
export function merge(a, b) {
  const x = normalize(a);
  const y = normalize(b);
  const out = emptyDoc();
  out.purchase = x.purchase;
  const newer = later(x.prices_at, y.prices_at);
  const pricesFrom = newer && newer === y.prices_at && newer !== x.prices_at ? y : x;
  out.prices = { ...pricesFrom.prices };
  out.prices_at = pricesFrom.prices_at;
  out.reset_at = later(x.reset_at, y.reset_at);
  out.removed = [...new Set([...x.removed, ...y.removed])];
  const byId = new Map();
  for (const e of [...y.entries, ...x.entries]) byId.set(e.id, e);
  out.entries = [...byId.values()];
  return tidy(out);
}

const same = (a, b) => JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));

// ---------------------------------------------------------------- the sums --

export function summarize(doc, now = new Date()) {
  const d = normalize(doc);
  const cost = d.purchase.cost;
  const days = [];
  const byKey = new Map();
  const t = { oz: 0, syrupMl: 0, co2Share: 0, syrupCost: 0, co2Cost: 0, caffeine: 0 };
  const bySize = {};
  for (const e of d.entries) {
    const key = dayKeyET(new Date(e.at));
    let day = byKey.get(key);
    if (!day) {
      day = { key, at: e.at, entries: [], cost: 0, bloom: 0, saved: 0, caffeine: 0 };
      byKey.set(key, day);
      days.push(day);
    }
    day.entries.push(e);
    day.cost += e.syrup_cost + e.co2_cost;
    day.bloom = Math.max(day.bloom, e.bloom_day);
    day.caffeine += e.caffeine_mg;
    t.caffeine += e.caffeine_mg;
    t.oz += e.oz;
    t.syrupMl += e.syrup_ml;
    t.co2Share += e.co2_share;
    t.syrupCost += e.syrup_cost;
    t.co2Cost += e.co2_cost;
    bySize[e.oz] = (bySize[e.oz] || 0) + 1;
  }
  let saved = 0;
  let bloomTotal = 0;
  let paidOffDay = null;
  for (const day of days) {
    day.saved = day.bloom - day.cost;
    saved += day.saved;
    bloomTotal += day.bloom;
    if (!paidOffDay && saved >= cost) paidOffDay = day;
  }
  const remaining = Math.max(0, cost - saved);
  const perDay = days.length ? saved / days.length : null;
  const today = byKey.get(dayKeyET(now)) || null;
  return {
    cost,
    prices: d.prices,
    count: d.entries.length,
    days,
    dayCount: days.length,
    today,
    totals: t,
    bySize,
    spent: t.syrupCost + t.co2Cost,
    bloomTotal,
    saved,
    remaining,
    profit: Math.max(0, saved - cost),
    paidOff: saved >= cost,
    paidOffAt: paidOffDay ? paidOffDay.entries[paidOffDay.entries.length - 1].at : null,
    percent: cost > 0 ? Math.min(100, Math.max(0, (saved / cost) * 100)) : 100,
    perDay,
    daysLeft: remaining > 0 && perDay > 0 ? Math.ceil(remaining / perDay) : null,
    entries: d.entries,
  };
}

// ---------------------------------------------------------- phone + GitHub --

export const fState = {
  doc: emptyDoc(),
  dirty: false,       // logged on this phone, not yet copied to GitHub
  saving: false,
  syncedAt: 0,
  error: null,        // the last reason a copy to GitHub failed
  loading: false,
  triedAt: 0,
};

let ctxRef = null;
let pushTimer = null;
let again = false;

function persist() {
  store.saveFountain(ctxRef && ctxRef.demo, fState.doc, fState.dirty, fState.syncedAt);
}

/** Called whenever the app connects, leaves or switches between live and the sample household. */
export function bindFountain(ctx) {
  ctxRef = ctx;
  clearTimeout(pushTimer);
  const saved = store.cachedFountain(ctx.demo);
  fState.doc = normalize(saved.doc);
  fState.dirty = !!saved.dirty;
  fState.syncedAt = saved.syncedAt || 0;
  fState.error = null;
  fState.triedAt = 0;
}

const live = () => ctxRef && ctxRef.client && !ctxRef.demo;

/** Fetches GitHub's copy, folds it into this phone's, and sends back anything GitHub lacks. */
export async function loadFountain() {
  if (!live() || fState.loading) return;
  fState.loading = true;
  fState.triedAt = Date.now();
  try {
    const file = await ctxRef.client.fountainFile();
    const merged = merge(fState.doc, file && file.json);
    fState.doc = merged;
    if (!file || !same(merged, file.json)) fState.dirty = true;
    else { fState.dirty = false; fState.syncedAt = Date.now(); fState.error = null; }
    persist();
    if (fState.dirty) schedulePush(0);
  } catch (err) {
    fState.error = reason(err);
  } finally {
    fState.loading = false;
    rerender();
  }
}

function schedulePush(ms = 1500) {
  if (!live()) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(push, ms);
}

async function push() {
  if (!live() || !fState.dirty) return;
  if (fState.saving) { again = true; return; }
  fState.saving = true;
  rerender();
  try {
    for (let attempt = 0; ; attempt++) {
      const file = await ctxRef.client.fountainFile();
      const merged = merge(fState.doc, file && file.json);
      try {
        await ctxRef.client.saveFountainFile({ ...merged, updated: new Date().toISOString() }, file && file.sha);
        // Anything logged while the copy was on its way stays dirty for the next one.
        fState.doc = merge(fState.doc, merged);
        fState.dirty = !same(fState.doc, merged);
        fState.syncedAt = Date.now();
        fState.error = null;
        break;
      } catch (err) {
        const retry = err instanceof GitHubError && (err.status === 409 || err.status === 422) && attempt < 2;
        if (!retry) throw err;
      }
    }
  } catch (err) {
    fState.error = reason(err);
  } finally {
    fState.saving = false;
    persist();
    rerender();
    if (again || fState.dirty) {
      again = false;
      if (fState.dirty && !fState.error) schedulePush(500);
    }
  }
}

function reason(err) {
  if (err instanceof GitHubError) {
    if (err.status === 0) return "no signal";
    if (err.status === 401) return "the GitHub key has expired";
    if (err.status === 403 || err.status === 404) return "the GitHub key may not write to the repository";
    return `GitHub said ${err.status}`;
  }
  return "something went wrong";
}

function rerender() {
  if (ctxRef && document.body.dataset.route === "fountain") ctxRef.render();
}

/** Back from no signal, or the page opened again: try any copy that's waiting. */
export function retryFountain() {
  if (live() && fState.dirty && !fState.saving) schedulePush(0);
}

function change(mutate) {
  const doc = normalize(fState.doc);
  mutate(doc);
  fState.doc = tidy(doc);
  fState.dirty = true;
  fState.error = null;
  persist();
  if (ctxRef) ctxRef.render();
  schedulePush();
}

function newId() {
  if (window.crypto && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Logs one drink, costed at today's prices (so a later price change never rewrites history). */
export function logDrink(oz, strengthId, fizzId) {
  if (!(oz > 0)) return null;
  const prices = fState.doc.prices;
  const u = usage(oz, strengthId, fizzId, prices);
  // Never two entries in the same millisecond, so "the last one" is always clear.
  const last = fState.doc.entries[fState.doc.entries.length - 1];
  const at = new Date(Math.max(Date.now(), last ? Date.parse(last.at) + 1 : 0)).toISOString();
  const entry = {
    id: newId(), at, oz,
    strength: strengthOf(strengthId).id,
    fizz: fizzOf(fizzId).id,
    syrup_ml: u.syrupMl, co2_share: u.co2Share,
    syrup_cost: u.syrupCost, co2_cost: u.co2Cost,
    caffeine_mg: u.caffeine,
    bloom_day: bloomDay(prices),
  };
  change((doc) => { doc.entries.push(entry); });
  buzz(12);
  return entry;
}

export function removeEntry(id) {
  const e = fState.doc.entries.find((x) => x.id === id);
  if (!e) return null;
  change((doc) => { doc.removed.push(id); });
  return e;
}

export function undoLast() {
  const e = fState.doc.entries[fState.doc.entries.length - 1];
  return e ? removeEntry(e.id) : null;
}

/** New prices apply to drinks logged from now on. */
export function setPrices(prices) {
  change((doc) => { doc.prices = cleanPrices({ ...doc.prices, ...prices }); doc.prices_at = new Date().toISOString(); });
}

export function resetAll() {
  const last = fState.doc.entries[fState.doc.entries.length - 1];
  const at = new Date(Math.max(Date.now(), last ? Date.parse(last.at) : 0)).toISOString();
  change((doc) => { doc.entries = []; doc.removed = []; doc.reset_at = at; });
}
