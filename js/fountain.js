// THE FOUNTAIN ACCOUNT: how quickly the SodaStream Fountain pays for itself.
//
// Every drink made at home instead of bought in a can saves (store price minus
// syrup and CO2). Those savings pay off the machine; after that, it's profit.
//
// The account lives on the phone first, so a tap never waits on the signal,
// and is then copied to fountain.json in the private repo, so it survives a
// new phone or a cleared browser. Money is kept in whole cents throughout.

import { store } from "./store.js";
import { GitHubError } from "./github.js";
import { buzz } from "./dom.js";

export const PURCHASE = { name: "SodaStream Fountain", cost: 15900 };

export const DRINKS = [
  { kind: "monster", name: "Sam’s Club Monster", size: "16 oz", store: 183, soda: 54 },
  { kind: "bloom", name: "Sam’s Club Bloom", size: "12 oz", store: 133, soda: 41 },
  { kind: "can", name: "Grocery single can", size: "12 oz", note: "Bloom or energy at Walmart or Target", store: 256, soda: 41 },
];

export const drinkOf = (kind) => DRINKS.find((d) => d.kind === kind) || null;

export function money(cents) {
  return (Math.round(cents) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
}

// ---------------------------------------------------------------- the file --

export function emptyDoc() {
  return { version: 1, purchase: { ...PURCHASE }, entries: [], removed: [], reset_at: null };
}

function cleanEntry(e) {
  if (!e || typeof e !== "object" || !e.id || !e.at || !drinkOf(e.kind)) return null;
  const d = drinkOf(e.kind);
  const store_ = Number.isFinite(e.store) ? Math.round(e.store) : d.store;
  const soda = Number.isFinite(e.soda) ? Math.round(e.soda) : d.soda;
  return { id: String(e.id), at: String(e.at), kind: e.kind, store: store_, soda };
}

export function normalize(doc) {
  const out = emptyDoc();
  if (!doc || typeof doc !== "object") return out;
  if (doc.purchase && Number.isFinite(doc.purchase.cost)) out.purchase = { name: String(doc.purchase.name || PURCHASE.name), cost: Math.round(doc.purchase.cost) };
  out.reset_at = typeof doc.reset_at === "string" ? doc.reset_at : null;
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

/** Two copies of the account (this phone's and GitHub's) made into one: nothing logged on either is lost. */
export function merge(a, b) {
  const x = normalize(a);
  const y = normalize(b);
  const later = (p, q) => (!p ? q : !q ? p : Date.parse(p) >= Date.parse(q) ? p : q);
  const out = emptyDoc();
  out.purchase = x.purchase;
  out.reset_at = later(x.reset_at, y.reset_at);
  out.removed = [...new Set([...x.removed, ...y.removed])];
  const byId = new Map();
  for (const e of [...y.entries, ...x.entries]) byId.set(e.id, e);
  out.entries = [...byId.values()];
  return tidy(out);
}

const same = (a, b) => JSON.stringify(normalize(a)) === JSON.stringify(normalize(b));

// ---------------------------------------------------------------- the sums --

export function summarize(doc) {
  const d = normalize(doc);
  const cost = d.purchase.cost;
  const counts = Object.fromEntries(DRINKS.map((x) => [x.kind, 0]));
  let storeTotal = 0;
  let sodaTotal = 0;
  let paidOffAt = null;
  for (const e of d.entries) {
    counts[e.kind] += 1;
    storeTotal += e.store;
    sodaTotal += e.soda;
    if (!paidOffAt && storeTotal - sodaTotal >= cost) paidOffAt = e.at;
  }
  const count = d.entries.length;
  const saved = storeTotal - sodaTotal;
  const remaining = Math.max(0, cost - saved);
  const average = count ? saved / count : null;
  return {
    cost,
    count,
    counts,
    storeTotal,
    sodaTotal,
    saved,
    remaining,
    profit: Math.max(0, saved - cost),
    paidOff: saved >= cost,
    paidOffAt,
    percent: cost > 0 ? Math.min(100, Math.max(0, (saved / cost) * 100)) : 100,
    average,
    drinksLeft: remaining > 0 && average > 0 ? Math.ceil(remaining / average) : 0,
    // Were it all one kind of drink from here on:
    leftByKind: Object.fromEntries(DRINKS.map((x) => [x.kind, remaining > 0 ? Math.ceil(remaining / (x.store - x.soda)) : 0])),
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
    const changed = !same(merged, fState.doc);
    fState.doc = merged;
    if (!file || !same(merged, file.json)) fState.dirty = true;
    else { fState.dirty = false; fState.syncedAt = Date.now(); fState.error = null; }
    persist();
    if (changed) rerender();
    if (fState.dirty) schedulePush(0);
    else rerender();
  } catch (err) {
    fState.error = reason(err);
    rerender();
  } finally {
    fState.loading = false;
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
        // Anything tapped while the copy was on its way stays dirty for the next one.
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

export function logDrink(kind) {
  const d = drinkOf(kind);
  if (!d) return null;
  // Never two entries in the same millisecond, so "the last one" is always clear.
  const last = fState.doc.entries[fState.doc.entries.length - 1];
  const at = new Date(Math.max(Date.now(), last ? Date.parse(last.at) + 1 : 0)).toISOString();
  const entry = { id: newId(), at, kind, store: d.store, soda: d.soda };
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

export function resetAll() {
  const last = fState.doc.entries[fState.doc.entries.length - 1];
  const at = new Date(Math.max(Date.now(), last ? Date.parse(last.at) : 0)).toISOString();
  change((doc) => { doc.entries = []; doc.removed = []; doc.reset_at = at; });
}
