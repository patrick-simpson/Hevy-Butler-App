// THE FOUNTAIN ACCOUNT: how quickly the SodaStream Fountain pays for itself.
//
// Every Fountain drink is built from 8 fl oz cycles: Small is one, Medium two,
// Large three. Each pour is logged by its size, flavor dial (0-4, plus Boost
// presses), fizz level and the store drink it replaced. Per 8 fl oz cycle:
//   syrup = 0.1 fl oz per flavor step (dial 4 = 0.4 fl oz; each Boost +0.1)
//   CO2   = a share of the cylinder set per fizz level (Light 0.833% = 120
//           pours, the official ceiling; Medium and Strong are estimates)
// so for a pour:
//   co2Cost   = (co2Percent × cycles / 100) × cylinder refill price
//   syrupCost = (syrupOz × cycles / bottle fl oz) × bottle price
//   netSavings = replaced drink's store price − (co2Cost + syrupCost)
// Net savings pay off the machine; after that, it's profit. Each pour also
// draws down the CO2 cylinder and syrup bottle in use.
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

export const SIZES = [
  { cycles: 1, name: "Small", oz: 8 },
  { cycles: 2, name: "Medium", oz: 16 },
  { cycles: 3, name: "Large", oz: 24 },
];
export const FLAVORS = [
  { dial: 0, name: "No Flavor", note: "plain" },
  { dial: 1, name: "Hint", note: "25%" },
  { dial: 2, name: "Light", note: "50%" },
  { dial: 3, name: "Medium", note: "75%" },
  { dial: 4, name: "Classic", note: "100%" },
];
export const SYRUP_PER_STEP = 0.1;   // fl oz per flavor step (and per Boost press) per 8 fl oz cycle
export const MAX_BOOST = 4;
export const FIZZ = [
  { id: "still", name: "Still" },
  { id: "light", name: "Light" },
  { id: "medium", name: "Medium" },
  { id: "strong", name: "Strong" },
];
export const REPLACED = [
  { id: "bloom", name: "Sam’s Club Bloom", size: "12 oz" },
  { id: "monster", name: "Sam’s Club Monster", size: "16 oz" },
  { id: "can", name: "Grocery single can", size: "12 oz" },
];

/** The owner's numbers. All editable under Settings on the Fountain page. */
export const DEFAULT_SETTINGS = {
  syrup_bottle_price: 450,   // cents ($17.99 for a 4-pack)
  syrup_bottle_oz: 14.9,
  cylinder_price: 1700,      // cents for a cylinder refill
  co2_light: 0.833,          // % of a cylinder per 8 fl oz cycle (official: up to 120 glasses)
  co2_medium: 1.25,          // estimated: 1.5 × Light
  co2_strong: 1.667,         // estimated: 2 × Light
  caffeine_bottle: 2856,     // mg in a bottle of energy syrup (119 mg × about 24 servings)
  price_bloom: 133, caffeine_bloom: 180,
  price_monster: 183, caffeine_monster: 160,
  price_can: 256, caffeine_can: 180,
};

/** The FDA's rule of thumb for healthy adults. */
export const CAFFEINE_DAY_LIMIT = 400;

export const sizeOf = (cycles) => SIZES.find((x) => x.cycles === cycles) || SIZES[1];
export const flavorOf = (dial) => FLAVORS.find((x) => x.dial === dial) || FLAVORS[4];
export const fizzOf = (id) => FIZZ.find((x) => x.id === id) || FIZZ[2];
export const replacedOf = (id) => REPLACED.find((x) => x.id === id) || REPLACED[0];
export const co2PercentFor = (fizzId, settings) => (fizzId === "still" ? 0 : { ...DEFAULT_SETTINGS, ...settings }[`co2_${fizzOf(fizzId).id}`]);

export function money(cents) {
  return (Math.round(cents) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}
export const floz = (n) => `${(Math.round(n * 100) / 100).toString()} fl oz`;

// --------------------------------------------------------------- the math --

/** Everything one pour uses and costs, at the given settings. */
export function pour({ cycles, flavor, boost = 0, fizz, replaced }, settings) {
  const s = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  const size = sizeOf(cycles);
  const steps = flavorOf(flavor).dial + Math.max(0, Math.min(MAX_BOOST, boost | 0));
  const syrupOz = SYRUP_PER_STEP * steps * size.cycles;
  const syrupCost = (syrupOz / s.syrup_bottle_oz) * s.syrup_bottle_price;
  const co2Pct = co2PercentFor(fizz, s) * size.cycles;
  const co2Cost = (co2Pct / 100) * s.cylinder_price;
  const r = replacedOf(replaced);
  const storePrice = s[`price_${r.id}`];
  const cost = co2Cost + syrupCost;
  return {
    oz: size.oz,
    syrupOz,
    syrupCost,
    co2Pct,
    co2Cost,
    cost,
    storePrice,
    saved: storePrice - cost,
    caffeine: (syrupOz / s.syrup_bottle_oz) * s.caffeine_bottle,
    storeCaffeine: s[`caffeine_${r.id}`],
  };
}

// ---------------------------------------------------------------- the file --

export function emptyDoc() {
  return {
    version: 3, purchase: { ...PURCHASE },
    settings: { ...DEFAULT_SETTINGS }, settings_at: null,
    entries: [], removed: [], reset_at: null,
    co2_since: null, syrup_since: null,   // when the cylinder / bottle in use went in
  };
}

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

function cleanSettings(x) {
  const out = { ...DEFAULT_SETTINGS };
  if (!x || typeof x !== "object") return out;
  for (const k of Object.keys(DEFAULT_SETTINGS)) {
    const v = num(x[k]);
    if (v !== null && v >= 0 && !(v === 0 && /price|oz/.test(k))) out[k] = v;
  }
  return out;
}

function cleanEntry(e) {
  // Pours from earlier versions (no flavor dial) are no longer read.
  if (!e || typeof e !== "object" || !e.id || !e.at || num(e.flavor) === null || !num(e.cycles)) return null;
  if (Number.isNaN(Date.parse(e.at))) return null;
  const base = { cycles: sizeOf(e.cycles).cycles, flavor: flavorOf(e.flavor).dial, boost: Math.max(0, Math.min(MAX_BOOST, num(e.boost) || 0)), fizz: fizzOf(e.fizz).id, replaced: replacedOf(e.replaced).id };
  const fb = pour(base, DEFAULT_SETTINGS);
  const pick = (v, d) => (num(v) !== null && v >= 0 ? v : d);
  return {
    id: String(e.id),
    at: String(e.at),
    ...base,
    store_price: pick(e.store_price, fb.storePrice),
    syrup_oz: pick(e.syrup_oz, fb.syrupOz),
    syrup_cost: pick(e.syrup_cost, fb.syrupCost),
    co2_pct: pick(e.co2_pct, fb.co2Pct),
    co2_cost: pick(e.co2_cost, fb.co2Cost),
    caffeine_mg: pick(e.caffeine_mg, fb.caffeine),
    store_caffeine: pick(e.store_caffeine, fb.storeCaffeine),
  };
}

const isoOrNull = (v) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : null);

export function normalize(doc) {
  const out = emptyDoc();
  if (!doc || typeof doc !== "object") return out;
  if (doc.purchase && num(doc.purchase.cost) !== null) out.purchase = { name: String(doc.purchase.name || PURCHASE.name), cost: Math.round(doc.purchase.cost) };
  if (doc.version === 3) {
    out.settings = cleanSettings(doc.settings);
    out.settings_at = isoOrNull(doc.settings_at);
  }
  out.reset_at = isoOrNull(doc.reset_at);
  out.co2_since = isoOrNull(doc.co2_since);
  out.syrup_since = isoOrNull(doc.syrup_since);
  out.removed = Array.isArray(doc.removed) ? [...new Set(doc.removed.map(String))] : [];
  const seen = new Set();
  for (const raw of Array.isArray(doc.entries) ? doc.entries : []) {
    const e = cleanEntry(raw);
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
  const newer = later(x.settings_at, y.settings_at);
  const from = newer && newer === y.settings_at && newer !== x.settings_at ? y : x;
  out.settings = { ...from.settings };
  out.settings_at = from.settings_at;
  out.reset_at = later(x.reset_at, y.reset_at);
  out.co2_since = later(x.co2_since, y.co2_since);
  out.syrup_since = later(x.syrup_since, y.syrup_since);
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
  const t = { oz: 0, syrupOz: 0, co2Pct: 0, syrupCost: 0, co2Cost: 0, store: 0, caffeine: 0 };
  const bySize = {};
  const byReplaced = {};
  let saved = 0;
  let paidOffAt = null;
  const co2Since = d.co2_since ? Date.parse(d.co2_since) : 0;
  const syrupSince = d.syrup_since ? Date.parse(d.syrup_since) : 0;
  let co2Used = 0;
  let syrupUsed = 0;
  for (const e of d.entries) {
    const net = e.store_price - e.syrup_cost - e.co2_cost;
    const key = dayKeyET(new Date(e.at));
    let day = byKey.get(key);
    if (!day) {
      day = { key, at: e.at, entries: [], cost: 0, store: 0, saved: 0, caffeine: 0 };
      byKey.set(key, day);
      days.push(day);
    }
    day.entries.push(e);
    day.cost += e.syrup_cost + e.co2_cost;
    day.store += e.store_price;
    day.saved += net;
    day.caffeine += e.caffeine_mg;
    t.oz += sizeOf(e.cycles).oz;
    t.syrupOz += e.syrup_oz;
    t.co2Pct += e.co2_pct;
    t.syrupCost += e.syrup_cost;
    t.co2Cost += e.co2_cost;
    t.store += e.store_price;
    t.caffeine += e.caffeine_mg;
    bySize[e.cycles] = (bySize[e.cycles] || 0) + 1;
    byReplaced[e.replaced] = (byReplaced[e.replaced] || 0) + 1;
    saved += net;
    if (!paidOffAt && saved >= cost) paidOffAt = e.at;
    const at = Date.parse(e.at);
    if (at > co2Since) co2Used += e.co2_pct;
    if (at > syrupSince) syrupUsed += e.syrup_oz;
  }
  const count = d.entries.length;
  const remaining = Math.max(0, cost - saved);
  const perPour = count ? saved / count : null;
  const poursLeft = remaining > 0 && perPour > 0 ? Math.ceil(remaining / perPour) : null;
  const poursPerDay = days.length ? count / days.length : null;
  const s = d.settings;
  const last = d.entries[d.entries.length - 1] || null;
  return {
    cost,
    settings: s,
    count,
    days,
    dayCount: days.length,
    today: byKey.get(dayKeyET(now)) || null,
    totals: t,
    bySize,
    byReplaced,
    spent: t.syrupCost + t.co2Cost,
    saved,
    remaining,
    profit: Math.max(0, saved - cost),
    paidOff: saved >= cost,
    paidOffAt,
    percent: cost > 0 ? Math.min(100, Math.max(0, (saved / cost) * 100)) : 100,
    perPour,
    poursLeft,
    daysLeft: poursLeft && poursPerDay ? Math.ceil(poursLeft / poursPerDay) : null,
    supplies: {
      co2Left: 100 - co2Used,                    // % of the cylinder in use
      co2Since: d.co2_since,
      syrupLeft: s.syrup_bottle_oz - syrupUsed,  // fl oz in the bottle in use
      syrupSince: d.syrup_since,
      last,
    },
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

function nextStamp() {
  // Never two events in the same millisecond, so "the last one" is always clear.
  const last = fState.doc.entries[fState.doc.entries.length - 1];
  return new Date(Math.max(Date.now(), last ? Date.parse(last.at) + 1 : 0)).toISOString();
}

/** Logs one pour, costed at today's settings (so a later change never rewrites history). */
export function logPour(choice) {
  const p = pour(choice, fState.doc.settings);
  const entry = {
    id: newId(),
    at: nextStamp(),
    cycles: sizeOf(choice.cycles).cycles,
    flavor: flavorOf(choice.flavor).dial,
    boost: Math.max(0, Math.min(MAX_BOOST, choice.boost | 0)),
    fizz: fizzOf(choice.fizz).id,
    replaced: replacedOf(choice.replaced).id,
    store_price: p.storePrice,
    syrup_oz: p.syrupOz,
    syrup_cost: p.syrupCost,
    co2_pct: p.co2Pct,
    co2_cost: p.co2Cost,
    caffeine_mg: p.caffeine,
    store_caffeine: p.storeCaffeine,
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

/** A fresh CO2 cylinder or syrup bottle went in: its gauge starts full from now. */
export function newSupply(which) {
  const at = nextStamp();
  change((doc) => { if (which === "co2") doc.co2_since = at; else doc.syrup_since = at; });
}

/** New settings apply to pours logged from now on. */
export function setSettings(next) {
  change((doc) => { doc.settings = cleanSettings({ ...doc.settings, ...next }); doc.settings_at = new Date().toISOString(); });
}

export function resetAll() {
  const at = nextStamp();
  change((doc) => { doc.entries = []; doc.removed = []; doc.reset_at = at; });
}
