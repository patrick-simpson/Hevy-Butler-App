// THE FOUNTAIN ACCOUNT: log each drink by size, syrup strength and fizz; watch
// the SodaStream Fountain pay for itself against a Sam's Club Bloom a day.

import { h, s } from "../dom.js";
import { toDate, clockET, longDayET } from "../time.js";
import {
  SIZES, STRENGTHS, FIZZ, DEFAULT_PRICES, CAFFEINE_DAY_LIMIT, strengthOf, fizzOf, money, tbsp, usage, bloomDay,
  summarize, fState, loadFountain, retryFountain, logDrink, undoLast, removeEntry, setPrices, resetAll,
} from "../fountain.js";

const DAYS_SHOWN = 14;
let showAll = false;
let editingPrices = false;

// The last drink's settings are remembered as the next one's starting point.
const CHOICE_KEY = "ledger.fountainChoice";
let choice = loadChoice();
function loadChoice() {
  const fallback = { size: 16, custom: "", strength: "regular", fizz: "medium" };
  try {
    const c = JSON.parse(localStorage.getItem(CHOICE_KEY) || "null");
    if (!c || typeof c !== "object") return fallback;
    return {
      size: c.size === "other" || SIZES.includes(c.size) ? c.size : 16,
      custom: typeof c.custom === "string" ? c.custom : "",
      strength: strengthOf(c.strength).id,
      fizz: fizzOf(c.fizz).id,
    };
  } catch (_) { return fallback; }
}
function saveChoice() {
  try { localStorage.setItem(CHOICE_KEY, JSON.stringify(choice)); } catch (_) { /* fine without it */ }
}
function chosenOz() {
  if (choice.size !== "other") return choice.size;
  const v = Number(String(choice.custom).replace(/[^0-9.]/g, ""));
  return v > 0 && v <= 128 ? Math.round(v * 10) / 10 : null;
}

const pct = (share) => {
  const p = share * 100;
  return `${p < 10 ? p.toFixed(1) : Math.round(p)}%`;
};
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const mg = (n) => `${Math.round(n)} mg`;

export function renderFountain(ctx) {
  // GitHub's copy is fetched when the page opens (and at most every 30 seconds after).
  if (!ctx.demo && !fState.loading && Date.now() - fState.triedAt > 30 * 1000) setTimeout(loadFountain, 0);
  else retryFountain();

  const sum = summarize(fState.doc);
  return h("div", { class: "page fountain" },
    h("header", { class: "page-head" },
      h("p", { class: "eyebrow" }, "Section VI"),
      h("h1", { class: "display" }, "The fountain account"),
      h("p", { class: "lede" },
        `A SodaStream Fountain, bought for ${money(sum.cost)}. Each day you make your drinks instead of buying a Sam’s Club Bloom pays a little of it back.`)),
    hero(sum),
    logForm(ctx, sum),
    today(sum),
    levels(sum),
    figures(sum),
    history(ctx, sum),
    pricesSection(ctx, sum),
    housekeeping(ctx, sum));
}

// ----------------------------------------------------------------- hero --

function hero(sum) {
  const bar = s("svg", { class: "fountain-bar", viewBox: "0 0 100 6", preserveAspectRatio: "none", "aria-hidden": "true", focusable: "false" },
    s("rect", { class: "fountain-bar-track", x: 0, y: 0, width: 100, height: 6 }),
    s("rect", { class: "fountain-bar-fill", x: 0, y: 0, width: sum.percent.toFixed(2), height: 6 }));
  const whole = sum.paidOff ? 100 : Math.floor(sum.percent);
  const progress = (label) => h("div", { class: "fountain-progress", role: "progressbar", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": whole, "aria-label": label }, bar);

  if (sum.paidOff) {
    const when = toDate(sum.paidOffAt);
    return h("section", { class: "fountain-hero is-paid", "aria-label": "Where the account stands" },
      h("p", { class: "fountain-status" }, "PAID OFF!"),
      h("p", { class: "fountain-figure num" }, money(sum.profit)),
      h("p", { class: "fountain-caption" }, "clear profit so far, beyond the machine’s price"),
      progress("Paid off"),
      h("p", { class: "fountain-under" },
        `100% paid off${when ? ` on ${longDayET(when)}` : ""}. ${money(sum.saved)} saved in all.`));
  }

  let estimate;
  if (sum.dayCount && sum.perDay > 0) {
    estimate = `About ${plural(sum.daysLeft, "more day")} to go, at your average of ${money(sum.perDay)} saved a day.`;
  } else if (sum.dayCount) {
    estimate = "So far your drinks have cost more than the Blooms they replaced, so there’s no end date yet.";
  } else {
    const u = usage(16, "regular", "medium", sum.prices);
    const perDay = bloomDay(sum.prices) - u.cost;
    estimate = perDay > 0
      ? `Nothing logged yet. One regular 16 oz drink a day instead of a ${money(sum.prices.bloom)} Bloom saves ${money(perDay)}: about ${plural(Math.ceil(sum.remaining / perDay), "day")} to break even.`
      : "Nothing logged yet.";
  }
  return h("section", { class: "fountain-hero", "aria-label": "Where the account stands" },
    h("p", { class: "fountain-status" }, "Left to break even"),
    h("p", { class: "fountain-figure num" }, money(sum.remaining)),
    progress("Paid off so far"),
    h("p", { class: "fountain-under" },
      h("strong", { class: "num" }, `${whole}% paid off`),
      ` · ${money(Math.max(0, sum.saved))} of ${money(sum.cost)} saved.`),
    h("p", { class: "fountain-under meta" }, estimate));
}

// ------------------------------------------------------------- log form --

let previewEl = null;

function choiceGroup(name, legend, options, current, onPick) {
  return h("fieldset", { class: "fountain-choice" },
    h("legend", null, legend),
    h("div", { class: "fountain-seg" },
      options.map((o) => {
        const id = `fountain-${name}-${o.value}`;
        return h("label", { class: ["fountain-opt", current === o.value && "is-on"], for: id },
          h("input", {
            id, class: "visually-hidden", type: "radio", name: `fountain-${name}`, value: String(o.value),
            checked: current === o.value,
            onChange: () => onPick(o.value),
          }),
          h("span", null, o.label));
      })));
}

function previewText() {
  const oz = chosenOz();
  if (!oz) return "Type how many ounces you poured.";
  const u = usage(oz, choice.strength, choice.fizz, fState.doc.prices);
  const co2 = choice.fizz === "still" ? "no CO2" : `${pct(u.co2Share)} of a CO2 tank (${money(u.co2Cost)})`;
  const p = fState.doc.prices;
  return `Uses ${Math.round(u.syrupMl)} mL of syrup, about ${tbsp(u.syrupMl)} (${money(u.syrupCost)}), and ${co2}. This drink costs ${money(u.cost)} and has about ${mg(u.caffeine)} of caffeine (a Bloom can has ${mg(p.bloom_caffeine)}).`;
}

function logForm(ctx, sum) {
  const pick = (key) => (value) => { choice[key] = value; saveChoice(); ctx.render(); };
  previewEl = h("p", { class: "fountain-preview", role: "status" }, previewText());
  const custom = choice.size === "other"
    ? h("label", { class: "fountain-custom" },
      h("span", null, "Ounces"),
      h("input", {
        id: "fountain-custom-oz", class: "field-input", type: "text", inputmode: "decimal", autocomplete: "off",
        value: choice.custom, placeholder: "e.g. 20",
        onInput: (ev) => { choice.custom = ev.target.value; saveChoice(); if (previewEl) previewEl.textContent = previewText(); },
      }))
    : null;

  return h("section", { class: "section fountain-log" },
    h("h2", { class: "section-label" }, "Log a drink"),
    choiceGroup("size", "Size", [...SIZES.map((oz) => ({ value: oz, label: `${oz} oz` })), { value: "other", label: "Other" }], choice.size, pick("size")),
    custom,
    choiceGroup("strength", "Syrup", STRENGTHS.map((x) => ({ value: x.id, label: x.name })), choice.strength, pick("strength")),
    choiceGroup("fizz", "Fizz", FIZZ.map((x) => ({ value: x.id, label: x.name })), choice.fizz, pick("fizz")),
    previewEl,
    h("button", {
      id: "fountain-log",
      type: "button",
      class: "btn btn-primary fountain-log-btn",
      onClick: () => {
        const oz = chosenOz();
        if (!oz) { ctx.slip("Type how many ounces you poured first.", { tone: "warn" }); return; }
        const e = logDrink(oz, choice.strength, choice.fizz);
        if (e) ctx.slip(`Logged: ${describe(e)}, ${money(e.syrup_cost + e.co2_cost)}.`);
      },
    }, "Log this drink"),
    h("div", { class: "actions" },
      h("button", {
        id: "fountain-undo",
        type: "button",
        class: "btn",
        disabled: !sum.count,
        onClick: () => {
          const e = undoLast();
          if (e) ctx.slip(`Taken back: ${describe(e)}.`);
        },
      }, "Undo last"),
      syncLine(ctx)));
}

function describe(e) {
  const fizz = e.fizz === "still" ? "still" : `${fizzOf(e.fizz).name.toLowerCase()} fizz`;
  return `${e.oz} oz, ${strengthOf(e.strength).name.toLowerCase()} syrup, ${fizz}`;
}

function syncLine(ctx) {
  let text;
  let warn = false;
  if (ctx.demo) text = "Sample household: these drinks stay on this phone.";
  else if (fState.saving) text = "Copying to your private ledger…";
  else if (fState.dirty && fState.error) { text = `Saved on this phone. Not yet copied to GitHub: ${fState.error}. It will try again.`; warn = true; }
  else if (fState.dirty) text = "Saved on this phone; copying to GitHub shortly.";
  else if (fState.syncedAt) text = "Safe in your private ledger.";
  else if (fState.loading) text = "Reading the account from GitHub…";
  else if (fState.error) { text = `Couldn’t read the account from GitHub: ${fState.error}.`; warn = true; }
  else text = "";
  return h("p", { class: ["marginal", "fountain-sync", warn && "warn"], role: "status" }, text);
}

// ---------------------------------------------------------------- today --

function today(sum) {
  const t = sum.today;
  const row = (label, value, cls) => h("div", { class: ["fountain-row", cls] }, h("dt", null, label), h("dd", { class: "num" }, value));
  const bloomLine = `${plural(sum.prices.bloom_per_day, "Sam’s Club Bloom", "Sam’s Club Blooms")} would cost`;
  return h("section", { class: "section fountain-today" },
    h("h2", { class: "section-label" }, "Today"),
    t
      ? h("dl", { class: "fountain-table" },
        row(`${plural(t.entries.length, "drink")} made cost`, money(t.cost)),
        row(bloomLine, money(t.bloom)),
        row(t.saved >= 0 ? "Saved today" : "Cost more than the Blooms today", money(Math.abs(t.saved)), t.saved >= 0 ? "is-total is-good" : "is-total"),
        row("Caffeine today", mg(t.caffeine), "is-gap"),
        row(`${plural(sum.prices.bloom_per_day, "Bloom")} would have had`, mg(sum.prices.bloom_caffeine * sum.prices.bloom_per_day)),
        row(t.caffeine > CAFFEINE_DAY_LIMIT ? `Over the ${CAFFEINE_DAY_LIMIT} mg a day guideline by` : `Left of the ${CAFFEINE_DAY_LIMIT} mg a day guideline`, mg(Math.abs(CAFFEINE_DAY_LIMIT - t.caffeine)), t.caffeine > CAFFEINE_DAY_LIMIT ? "is-over" : null))
      : h("p", { class: "meta" }, `No drinks logged today. Today counts toward the machine once you log one: it saves what ${bloomLine.replace(" would cost", "")} would have cost, less what your drinks cost.`));
}

// -------------------------------------------------- what each level uses --

function levels(sum) {
  const oz = chosenOz() || 16;
  const p = sum.prices;
  const rows = (items, current, fn) => items.map((x) => h("tr", { class: x.id === current ? "is-chosen" : null }, fn(x)));
  return h("section", { class: "section fountain-levels" },
    h("h2", { class: "section-label" }, `What each setting uses, for ${oz} oz`),
    h("table", { class: "fountain-grid" },
      h("caption", null, "Syrup"),
      h("thead", null, h("tr", null, h("th", { scope: "col" }, "Strength"), h("th", { scope: "col" }, "Syrup"), h("th", { scope: "col" }, "Caffeine"), h("th", { scope: "col" }, "Cost"))),
      h("tbody", null, rows(STRENGTHS, choice.strength, (x) => {
        const u = usage(oz, x.id, "still", p);
        return [h("th", { scope: "row" }, x.name), h("td", { class: "num" }, `${Math.round(u.syrupMl)} mL · ${tbsp(u.syrupMl)}`), h("td", { class: "num" }, mg(u.caffeine)), h("td", { class: "num" }, money(u.syrupCost))];
      }))),
    h("table", { class: "fountain-grid" },
      h("caption", null, "CO2"),
      h("thead", null, h("tr", null, h("th", { scope: "col" }, "Fizz"), h("th", { scope: "col" }, "Share of a tank"), h("th", { scope: "col" }, "Cost"))),
      h("tbody", null, rows(FIZZ, choice.fizz, (x) => {
        const u = usage(oz, "regular", x.id, p);
        return [h("th", { scope: "row" }, x.name), h("td", { class: "num" }, x.id === "still" ? "none" : pct(u.co2Share)), h("td", { class: "num" }, money(u.co2Cost))];
      }))),
    h("p", { class: "marginal" },
      `A bottle of syrup (${p.syrup_ml} mL, ${money(p.syrup_pack / p.syrup_bottles)}) makes about ${p.syrup_liters} L at Regular; Light uses a quarter less, Strong a quarter more. A CO2 tank (${money(p.co2_tank)}) fizzes about ${p.co2_liters} L at Medium; Light uses 60% of that, Strong 140%. Caffeine comes with the syrup: about ${p.caffeine_bottle} mg a bottle (fizz doesn’t change it). These are estimates: change them under “Your numbers” if your bottles go further or less far.`));
}

// -------------------------------------------------------------- figures --

function figures(sum) {
  const row = (label, value, cls) => h("div", { class: ["fountain-row", cls] }, h("dt", null, label), h("dd", { class: "num" }, value));
  const t = sum.totals;
  const sizes = Object.keys(sum.bySize).map(Number).sort((a, b) => a - b);
  return h("section", { class: "section fountain-stats" },
    h("h2", { class: "section-label" }, "The figures"),
    h("dl", { class: "fountain-table" },
      row("Drinks made", String(sum.count), "is-total"),
      sizes.map((oz) => row(`${oz} oz`, String(sum.bySize[oz]), "is-sub")),
      row("Days with drinks", String(sum.dayCount)),
      row("Ounces poured", `${Math.round(t.oz)} oz`),
      row("Syrup used", `${Math.round(t.syrupMl)} mL · ${(t.syrupMl / sum.prices.syrup_ml).toFixed(1)} bottles`, "is-gap"),
      row("CO2 used", `${(t.co2Share).toFixed(2)} tanks`),
      row("Caffeine, all told", mg(t.caffeine)),
      sum.dayCount ? row("Average caffeine per day", mg(t.caffeine / sum.dayCount)) : null,
      row("Spent on syrup", money(t.syrupCost)),
      row("Spent on CO2", money(t.co2Cost)),
      row("Total spent on supplies", money(sum.spent), "is-total"),
      row("Blooms would have cost", money(sum.bloomTotal)),
      row("Net saved", money(sum.saved), "is-total"),
      sum.paidOff
        ? row("Profit beyond the machine", money(sum.profit), "is-good")
        : row("Still to pay off", money(sum.remaining)),
      sum.perDay !== null ? row("Average saved per day", money(sum.perDay)) : null));
}

// -------------------------------------------------------------- history --

function history(ctx, sum) {
  const section = h("section", { class: "section fountain-history" },
    h("h2", { class: "section-label" }, "The drinks, newest first"));
  if (!sum.count) {
    section.append(h("p", { class: "meta" }, "Nothing logged yet."));
    return section;
  }
  const days = sum.days.slice().reverse();
  const shown = showAll ? days : days.slice(0, DAYS_SHOWN);
  for (const day of shown) {
    const d = toDate(day.at);
    const list = h("ol", { class: "fountain-day-list" });
    for (const e of day.entries.slice().reverse()) list.append(item(ctx, e));
    section.append(
      h("h3", { class: "day-head fountain-day-head" },
        h("span", null, d ? longDayET(d) : "Undated"),
        h("span", { class: ["fountain-day-saved", "num", day.saved < 0 && "is-loss"] },
          `${day.saved >= 0 ? `saved ${money(day.saved)}` : `${money(-day.saved)} over`} · ${mg(day.caffeine)}`)),
      list);
  }
  if (days.length > DAYS_SHOWN) {
    section.append(h("div", { class: "actions" },
      h("button", {
        id: "fountain-more", type: "button", class: "btn btn-quiet",
        onClick: () => { showAll = !showAll; ctx.render(); },
      }, showAll ? "Show only the latest" : `Show all ${days.length} days`)));
  }
  return section;
}

function item(ctx, e) {
  const d = toDate(e.at);
  const [clock, ampm] = (d ? clockET(d) : "").split(" ");
  const co2 = e.fizz === "still" ? "no CO2" : `${pct(e.co2_share)} of a tank`;
  return h("li", { class: "entry fountain-entry" },
    h("div", { class: "margin" },
      h("span", { class: "time num" }, clock || ""),
      ampm ? h("span", { class: "ampm" }, ampm.toLowerCase()) : null),
    h("div", { class: "body fountain-entry-body" },
      h("p", { class: "fountain-entry-text" },
        h("span", { class: "kind-label" }, `${e.oz} oz`),
        h("span", { class: "kind-note" }, ` · ${strengthOf(e.strength).name} syrup · ${fizzOf(e.fizz).name} fizz`),
        h("span", { class: "fountain-entry-sums meta" }, `${Math.round(e.syrup_ml)} mL syrup, ${co2}, ${mg(e.caffeine_mg)} caffeine · ${money(e.syrup_cost + e.co2_cost)}`)),
      h("button", {
        type: "button",
        class: "btn btn-quiet fountain-strike",
        "aria-label": `Delete the ${e.oz} oz drink logged at ${d ? clockET(d) : "an unknown time"}`,
        onClick: () => {
          const when = d ? `${clockET(d)} on ${longDayET(d)}` : "an unknown time";
          if (!window.confirm(`Delete the ${e.oz} oz drink logged at ${when}?`)) return;
          removeEntry(e.id);
          ctx.slip(`Deleted: ${describe(e)}.`);
        },
      }, "Delete")));
}

// --------------------------------------------------------------- prices --

const PRICE_FIELDS = [
  { key: "co2_tank", label: "CO2 tank price", money: true },
  { key: "co2_liters", label: "Liters one tank fizzes (at Medium)", step: "1" },
  { key: "syrup_pack", label: "Syrup pack price", money: true },
  { key: "syrup_bottles", label: "Bottles in the pack", step: "1" },
  { key: "syrup_ml", label: "Syrup in a bottle (mL)", step: "1" },
  { key: "syrup_liters", label: "Liters one bottle makes (at Regular)", step: "0.1" },
  { key: "bloom", label: "Price of a Sam’s Club Bloom", money: true },
  { key: "bloom_per_day", label: "Blooms you’d drink a day", step: "1" },
  { key: "caffeine_bottle", label: "Caffeine in a syrup bottle (mg)", step: "1" },
  { key: "bloom_caffeine", label: "Caffeine in a Bloom can (mg)", step: "1" },
];

function pricesSection(ctx, sum) {
  const p = sum.prices;
  const section = h("section", { class: "section fountain-prices" },
    h("h2", { class: "section-label" }, "Your numbers"));
  if (!editingPrices) {
    const row = (label, value) => h("div", { class: "fountain-row" }, h("dt", null, label), h("dd", { class: "num" }, value));
    section.append(
      h("dl", { class: "fountain-table" },
        PRICE_FIELDS.map((f) => row(f.label, f.money ? money(p[f.key]) : String(p[f.key])))),
      h("div", { class: "actions" },
        h("button", { id: "fountain-edit-prices", type: "button", class: "btn", onClick: () => { editingPrices = true; ctx.render(); } }, "Change numbers")));
    return section;
  }
  const inputs = {};
  const form = h("form", {
    class: "fountain-price-form",
    onSubmit: (ev) => {
      ev.preventDefault();
      const next = {};
      for (const f of PRICE_FIELDS) {
        const v = Number(String(inputs[f.key].value).replace(/[$,\s]/g, ""));
        if (!(v > 0)) { ctx.slip(`“${f.label}” needs a number above zero.`, { tone: "warn" }); inputs[f.key].focus(); return; }
        next[f.key] = f.money ? Math.round(v * 100) : v;
      }
      editingPrices = false;
      setPrices(next);
      ctx.slip("Saved. The new numbers count for drinks logged from now on.");
    },
  },
  PRICE_FIELDS.map((f) => {
    const id = `fountain-price-${f.key}`;
    inputs[f.key] = h("input", {
      id, class: "field-input", type: "text", inputmode: "decimal", autocomplete: "off",
      value: f.money ? (p[f.key] / 100).toFixed(2) : String(p[f.key]),
    });
    return h("label", { class: "fountain-price", for: id }, h("span", null, f.label), inputs[f.key]);
  }),
  h("p", { class: "marginal" }, "New numbers count for drinks logged from now on; drinks already logged keep the figures of their day."),
  h("div", { class: "actions" },
    h("button", { type: "submit", class: "btn btn-primary" }, "Save numbers"),
    h("button", { type: "button", class: "btn btn-quiet", onClick: () => { editingPrices = false; ctx.render(); } }, "Cancel"),
    h("button", {
      type: "button", class: "btn btn-quiet",
      onClick: () => {
        for (const f of PRICE_FIELDS) inputs[f.key].value = f.money ? (DEFAULT_PRICES[f.key] / 100).toFixed(2) : String(DEFAULT_PRICES[f.key]);
      },
    }, "Starting values")));
  section.append(form);
  return section;
}

// --------------------------------------------------------- housekeeping --

function housekeeping(ctx, sum) {
  return h("section", { class: "section fountain-house" },
    h("h2", { class: "section-label" }, "Housekeeping"),
    h("p", { class: "meta" }, "Starts the account again from the full price. Every drink logged is wiped, here and on GitHub. Your numbers are kept."),
    h("div", { class: "actions" },
      h("button", {
        id: "fountain-reset",
        type: "button",
        class: "btn btn-danger",
        disabled: !sum.count,
        onClick: () => {
          if (!window.confirm(`Reset all data? This wipes all ${plural(sum.count, "drink")} logged and starts again from ${money(sum.cost)}. It can’t be undone.`)) return;
          resetAll();
          showAll = false;
          ctx.slip("The fountain account has been started afresh.", { tone: "firm" });
        },
      }, "Reset all data")));
}
