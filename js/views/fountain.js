// THE FOUNTAIN ACCOUNT: log each pour by size, flavor dial, Boost, fizz and the
// store drink it replaced; watch the SodaStream Fountain pay for itself, and
// the CO2 cylinder and syrup bottle in use run down.

import { h, s } from "../dom.js";
import { toDate, clockET, longDayET, shortDayET } from "../time.js";
import {
  SIZES, FLAVORS, FIZZ, REPLACED, MAX_BOOST, SYRUP_PER_STEP, DEFAULT_SETTINGS, CAFFEINE_DAY_LIMIT,
  sizeOf, flavorOf, fizzOf, replacedOf, co2PercentFor, money, floz, pour,
  summarize, fState, loadFountain, retryFountain, logPour, undoLast, removeEntry, newSupply, setSettings, resetAll,
} from "../fountain.js";

const DAYS_SHOWN = 14;
let showAll = false;
let editingSettings = false;

// The last pour's settings are remembered as the next one's starting point.
const CHOICE_KEY = "ledger.fountainPour";
let choice = loadChoice();
function loadChoice() {
  const fallback = { cycles: 2, flavor: 4, boost: 0, fizz: "medium", replaced: "bloom" };
  try {
    const c = JSON.parse(localStorage.getItem(CHOICE_KEY) || "null");
    if (!c || typeof c !== "object") return fallback;
    return {
      cycles: sizeOf(c.cycles).cycles,
      flavor: flavorOf(c.flavor).dial,
      boost: Math.max(0, Math.min(MAX_BOOST, Number(c.boost) | 0)),
      fizz: fizzOf(c.fizz).id,
      replaced: replacedOf(c.replaced).id,
    };
  } catch (_) { return fallback; }
}
function saveChoice() {
  try { localStorage.setItem(CHOICE_KEY, JSON.stringify(choice)); } catch (_) { /* fine without it */ }
}

const pct = (n) => `${(Math.round(n * 1000) / 1000).toString()}%`;
const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
const mg = (n) => `${Math.round(n)} mg`;
const row = (label, value, cls) => h("div", { class: ["fountain-row", cls] }, h("dt", null, label), h("dd", { class: "num" }, value));

export function renderFountain(ctx) {
  // GitHub's copy is fetched when the page opens (and at most every 30 seconds after).
  if (!ctx.demo && !fState.loading && Date.now() - fState.triedAt > 30 * 1000) setTimeout(loadFountain, 0);
  else retryFountain();

  const sum = summarize(fState.doc);
  const t = ctx.title;
  return h("div", { class: "page fountain" },
    h("header", { class: "page-head" },
      h("p", { class: "eyebrow" }, "Section VI"),
      h("h1", { class: "display" }, "The fountain account"),
      h("p", { class: "lede" },
        `A SodaStream Fountain, acquired for ${money(sum.cost)}. Every glass drawn at home rather than bought in a can goes toward its keep, ${t}, and I keep the reckoning.`)),
    hero(sum, t),
    logForm(ctx, sum),
    supplies(ctx, sum),
    today(sum, t),
    levels(sum, t),
    figures(sum),
    history(ctx, sum),
    settingsSection(ctx, sum),
    housekeeping(ctx, sum));
}

// ----------------------------------------------------------------- hero --

function hero(sum, t) {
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
      h("p", { class: "fountain-caption" }, `The fountain has paid for itself, ${t}. This is clear profit since.`),
      progress("Paid off"),
      h("p", { class: "fountain-under" },
        `Settled in full${when ? ` on ${longDayET(when)}` : ""}. ${money(sum.saved)} saved in all, and counting.`));
  }

  let estimate;
  if (sum.count && sum.perPour > 0) {
    estimate = `At your average of ${money(sum.perPour)} a glass, some ${plural(sum.poursLeft, "more glass", "more glasses")} should settle it${sum.daysLeft ? `: about ${plural(sum.daysLeft, "day")} at your present pace` : ""}.`;
  } else if (sum.count) {
    estimate = `Thus far the glasses have cost more than the cans they replaced, ${t}, so I cannot yet name the day.`;
  } else {
    const p = pour({ cycles: 2, flavor: 4, boost: 0, fizz: "medium", replaced: "bloom" }, sum.settings);
    estimate = p.saved > 0
      ? `Nothing entered yet, ${t}. A Medium glass on Classic at Medium fizz, in place of a Bloom, puts ${money(p.saved)} toward it: some ${Math.ceil(sum.remaining / p.saved)} such glasses would settle the account.`
      : `Nothing entered yet, ${t}.`;
  }
  return h("section", { class: "fountain-hero", "aria-label": "Where the account stands" },
    h("p", { class: "fountain-status" }, "Outstanding on the fountain"),
    h("p", { class: "fountain-figure num" }, money(sum.remaining)),
    progress("Paid off so far"),
    h("p", { class: "fountain-under" },
      h("strong", { class: "num" }, `${whole}% paid off`),
      ` · ${money(Math.max(0, sum.saved))} of ${money(sum.cost)} recovered.`),
    h("p", { class: "fountain-under meta" }, estimate));
}

// ------------------------------------------------------------- log form --

function choiceGroup(name, legend, options, current, onPick, cls) {
  return h("fieldset", { class: ["fountain-choice", cls] },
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
          h("span", { class: "fountain-opt-main" }, o.label),
          o.sub ? h("span", { class: "fountain-opt-sub" }, o.sub) : null);
      })));
}

function describe(e) {
  const size = sizeOf(e.cycles);
  const flavor = e.flavor === 0 && !e.boost ? "no flavor" : `${flavorOf(e.flavor).name}${e.boost ? ` + ${e.boost} Boost` : ""}`;
  return `a ${size.name} (${size.oz} oz), ${flavor}, ${fizzOf(e.fizz).name.toLowerCase()} fizz`;
}

function logForm(ctx, sum) {
  const t = ctx.title;
  const set = (key) => (value) => { choice[key] = value; saveChoice(); ctx.render(); };
  const st = sum.settings;
  const p = pour(choice, st);
  const r = replacedOf(choice.replaced);
  const co2 = choice.fizz === "still" ? "no CO2" : `${pct(p.co2Pct)} of the cylinder (${money(p.co2Cost)})`;
  const syrup = p.syrupOz ? `${floz(p.syrupOz)} of syrup (${money(p.syrupCost)})` : "no syrup";
  const savesLine = p.saved >= 0
    ? `It puts ${money(p.saved)} toward the fountain, against a ${r.name} at ${money(p.storePrice)}.`
    : `It costs ${money(-p.saved)} more than a ${r.name} at ${money(p.storePrice)} would, ${t}.`;

  return h("section", { class: "section fountain-log" },
    h("h2", { class: "section-label" }, "Enter a glass"),
    choiceGroup("size", "Size", SIZES.map((x) => ({ value: x.cycles, label: x.name, sub: `${x.oz} oz` })), choice.cycles, set("cycles")),
    choiceGroup("flavor", "Flavor dial", FLAVORS.map((x) => ({ value: x.dial, label: String(x.dial), sub: x.dial === 0 ? "None" : x.name })), choice.flavor, set("flavor"), "is-dial"),
    h("div", { class: "fountain-boost" },
      h("span", { class: "fountain-boost-label" }, "Boost presses"),
      h("button", {
        id: "fountain-boost-minus", type: "button", class: "btn fountain-step", "aria-label": "One fewer Boost press",
        disabled: choice.boost <= 0, onClick: () => set("boost")(Math.max(0, choice.boost - 1)),
      }, "−"),
      h("span", { class: "fountain-boost-count num", "aria-live": "polite" }, String(choice.boost)),
      h("button", {
        id: "fountain-boost-plus", type: "button", class: "btn fountain-step", "aria-label": "One more Boost press",
        disabled: choice.boost >= MAX_BOOST, onClick: () => set("boost")(Math.min(MAX_BOOST, choice.boost + 1)),
      }, "+"),
      h("span", { class: "fountain-boost-note" }, `+${SYRUP_PER_STEP} fl oz each, per 8 oz`)),
    choiceGroup("fizz", "Fizz", FIZZ.map((x) => ({ value: x.id, label: x.name })), choice.fizz, set("fizz")),
    choiceGroup("replaced", "In place of", REPLACED.map((x) => ({ value: x.id, label: x.name.replace("Sam’s Club ", "Sam’s "), sub: `${x.size} · ${money(st[`price_${x.id}`])}` })), choice.replaced, set("replaced"), "is-replaced"),
    h("p", { class: "fountain-preview", role: "status" },
      `This glass takes ${syrup} and ${co2}: ${money(p.cost)} in all. `,
      h("strong", null, savesLine),
      ` About ${mg(p.caffeine)} of caffeine, ${t}; the ${r.name.replace("Sam’s Club ", "")} carries ${mg(p.storeCaffeine)}.`),
    h("button", {
      id: "fountain-log",
      type: "button",
      class: "btn btn-primary fountain-log-btn",
      onClick: () => {
        const e = logPour(choice);
        if (e) { const net = e.store_price - e.syrup_cost - e.co2_cost; ctx.slip(`Noted, ${t}: ${describe(e)}. ${net >= 0 ? `${money(net)} toward the fountain.` : `${money(-net)} dearer than the can.`}`); }
      },
    }, "Enter this glass"),
    h("div", { class: "actions" },
      h("button", {
        id: "fountain-undo",
        type: "button",
        class: "btn",
        disabled: !sum.count,
        onClick: () => {
          const e = undoLast();
          if (e) ctx.slip(`Struck out, ${t}: ${describe(e)}.`);
        },
      }, "Undo last"),
      syncLine(ctx)));
}

function syncLine(ctx) {
  let text;
  let warn = false;
  if (ctx.demo) text = "The sample household: these entries stay on this phone.";
  else if (fState.saving) text = "Copying it into your private ledger…";
  else if (fState.dirty && fState.error) { text = `Noted on this phone, but not yet copied to GitHub (${fState.error}). I shall try again.`; warn = true; }
  else if (fState.dirty) text = "Noted on this phone; I’ll copy it to GitHub directly.";
  else if (fState.syncedAt) text = "Safely copied into your private ledger.";
  else if (fState.loading) text = "Fetching the account from GitHub…";
  else if (fState.error) { text = `I couldn’t fetch the account from GitHub (${fState.error}).`; warn = true; }
  else text = "";
  return h("p", { class: ["marginal", "fountain-sync", warn && "warn"], role: "status" }, text);
}

// ------------------------------------------------------------- supplies --

function gauge(label, leftShare, figure, detail, since, buttonId, buttonText, onNew) {
  const share = Math.max(0, Math.min(1, leftShare));
  const low = leftShare <= 0.15;
  const bar = s("svg", { class: ["fountain-bar", "fountain-gauge-bar", low && "is-low"], viewBox: "0 0 100 6", preserveAspectRatio: "none", "aria-hidden": "true", focusable: "false" },
    s("rect", { class: "fountain-bar-track", x: 0, y: 0, width: 100, height: 6 }),
    s("rect", { class: "fountain-bar-fill", x: 0, y: 0, width: (share * 100).toFixed(2), height: 6 }));
  const sinceDate = toDate(since);
  return h("div", { class: "fountain-gauge" },
    h("p", { class: "fountain-gauge-head" },
      h("span", { class: "fountain-gauge-label" }, label),
      h("span", { class: ["fountain-gauge-figure", "num", low && "is-low"] }, figure)),
    h("div", { role: "meter", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.round(share * 100), "aria-label": `${label} left` }, bar),
    h("p", { class: "fountain-gauge-detail meta" }, low && leftShare > 0 ? "Running low. " : "", detail,
      sinceDate ? ` In service since ${shortDayET(sinceDate)}.` : " I’ve counted every glass entered so far; tell me below when a fresh one goes in."),
    h("button", { id: buttonId, type: "button", class: "btn btn-quiet fountain-new", onClick: onNew }, buttonText));
}

function supplies(ctx, sum) {
  const st = sum.settings;
  const sp = sum.supplies;
  const usual = choice;
  const u = pour(usual, st);
  const co2Pours = u.co2Pct > 0 ? Math.max(0, Math.floor(sp.co2Left / u.co2Pct)) : null;
  const syrupPours = u.syrupOz > 0 ? Math.max(0, Math.floor(sp.syrupLeft / u.syrupOz)) : null;
  const usualName = "the one above";
  const t = ctx.title;
  const confirmNew = (what, which) => () => {
    if (!window.confirm(`A fresh ${what}, ${t}? Its gauge will start full from now.`)) return;
    newSupply(which);
    ctx.slip(`Very good, ${t}. A fresh ${what}, noted.`);
  };
  return h("section", { class: "section fountain-supplies" },
    h("h2", { class: "section-label" }, "Below stairs: the supplies in use"),
    gauge("CO2 cylinder", sp.co2Left / 100,
      sp.co2Left > 0 ? `${pct(Math.round(sp.co2Left * 10) / 10)} left` : "empty",
      co2Pours === null ? "A still glass takes no CO2." : `Enough for some ${plural(co2Pours, "more glass", "more glasses")} like ${usualName}.`,
      sp.co2Since, "fountain-new-co2", "A fresh cylinder went in", confirmNew("CO2 cylinder", "co2")),
    gauge("Syrup bottle", sp.syrupLeft / st.syrup_bottle_oz,
      sp.syrupLeft > 0 ? `${floz(Math.round(sp.syrupLeft * 10) / 10)} of ${floz(st.syrup_bottle_oz)} left` : "empty",
      syrupPours === null ? "A glass with no flavor takes no syrup." : `Enough for some ${plural(syrupPours, "more glass", "more glasses")} like ${usualName}.`,
      sp.syrupSince, "fountain-new-syrup", "A fresh bottle went in", confirmNew("syrup bottle", "syrup")));
}

// ---------------------------------------------------------------- today --

function today(sum, title) {
  const t = sum.today;
  const section = h("section", { class: "section fountain-today" }, h("h2", { class: "section-label" }, "Today"));
  if (!t) {
    section.append(h("p", { class: "meta" }, `Nothing entered today, ${title}.`));
    return section;
  }
  const over = t.caffeine > CAFFEINE_DAY_LIMIT;
  section.append(h("dl", { class: "fountain-table" },
    row(`${plural(t.entries.length, "glass", "glasses")} cost`, money(t.cost)),
    row("The cans they replaced", money(t.store)),
    row(t.saved >= 0 ? "Put toward the fountain today" : "Cost more than the cans today", money(Math.abs(t.saved)), t.saved >= 0 ? "is-total is-good" : "is-total"),
    row("Caffeine today", mg(t.caffeine), "is-gap"),
    row(over ? `Over the ${CAFFEINE_DAY_LIMIT} mg a day guideline by` : `Within the ${CAFFEINE_DAY_LIMIT} mg a day guideline by`, mg(Math.abs(CAFFEINE_DAY_LIMIT - t.caffeine)), over ? "is-over" : null)),
    over ? h("p", { class: "marginal warn" }, `If I may, ${title}: that is rather a lot of caffeine for one day.`) : null);
  return section;
}

// -------------------------------------------------- what each level uses --

function levels(sum, t) {
  const st = sum.settings;
  const size = sizeOf(choice.cycles);
  const ofBottle = (oz) => `${((oz / st.syrup_bottle_oz) * 100).toFixed(2)}%`;
  const flavorRows = FLAVORS.map((x) => {
    const p = pour({ cycles: size.cycles, flavor: x.dial, boost: 0, fizz: "still", replaced: choice.replaced }, st);
    return h("tr", { class: x.dial === choice.flavor ? "is-chosen" : null },
      h("th", { scope: "row" }, `${x.dial} · ${x.name}`),
      h("td", { class: "num" }, floz(p.syrupOz)),
      h("td", { class: "num" }, ofBottle(p.syrupOz)),
      h("td", { class: "num" }, mg(p.caffeine)),
      h("td", { class: "num" }, money(p.syrupCost)));
  });
  const boostOz = SYRUP_PER_STEP * size.cycles;
  flavorRows.push(h("tr", { class: choice.boost ? "is-chosen" : null },
    h("th", { scope: "row" }, "Each Boost"),
    h("td", { class: "num" }, `+${floz(boostOz)}`),
    h("td", { class: "num" }, `+${ofBottle(boostOz)}`),
    h("td", { class: "num" }, `+${mg((boostOz / st.syrup_bottle_oz) * st.caffeine_bottle)}`),
    h("td", { class: "num" }, `+${money((boostOz / st.syrup_bottle_oz) * st.syrup_bottle_price)}`)));

  const fizzRows = FIZZ.map((x) => {
    const base = co2PercentFor(x.id, st);
    const p = pour({ cycles: size.cycles, flavor: 0, boost: 0, fizz: x.id, replaced: choice.replaced }, st);
    return h("tr", { class: x.id === choice.fizz ? "is-chosen" : null },
      h("th", { scope: "row" }, x.name),
      h("td", { class: "num" }, base ? pct(p.co2Pct) : "none"),
      h("td", { class: "num" }, base ? String(Math.round(100 / p.co2Pct)) : "—"),
      h("td", { class: "num" }, money(p.co2Cost)));
  });

  return h("section", { class: "section fountain-levels" },
    h("h2", { class: "section-label" }, `What each setting takes, ${size.name} ${size.oz} oz`),
    h("p", { class: "meta fountain-levels-note" },
      `The Fountain draws every glass in 8 fl oz measures: a Small is one, a Medium two, a Large three. ${size.cycles === 1 ? "These figures are for one." : `These figures are for ${size.cycles === 2 ? "two" : "three"}.`}`),
    h("table", { class: "fountain-grid" },
      h("caption", null, `Syrup (a ${floz(st.syrup_bottle_oz)} bottle at ${money(st.syrup_bottle_price)})`),
      h("thead", null, h("tr", null,
        h("th", { scope: "col" }, "Dial"), h("th", { scope: "col" }, "Syrup"), h("th", { scope: "col" }, "Bottle"),
        h("th", { scope: "col" }, "Caffeine"), h("th", { scope: "col" }, "Cost"))),
      h("tbody", null, flavorRows)),
    h("table", { class: "fountain-grid" },
      h("caption", null, `CO2 (a cylinder refill at ${money(st.cylinder_price)})`),
      h("thead", null, h("tr", null,
        h("th", { scope: "col" }, "Fizz"), h("th", { scope: "col" }, "Cylinder"), h("th", { scope: "col" }, "Pours per cylinder"), h("th", { scope: "col" }, "Cost"))),
      h("tbody", null, fizzRows)),
    h("p", { class: "marginal" },
      `SodaStream rates a cylinder at up to 120 Small glasses at Light fizz (0.833% apiece). They don’t say what Medium and Strong take, so 1.5 and 2 times Light are my estimates, ${t}; correct them under Settings if experience says otherwise.`));
}

// -------------------------------------------------------------- figures --

function figures(sum) {
  const t = sum.totals;
  const st = sum.settings;
  return h("section", { class: "section fountain-stats" },
    h("h2", { class: "section-label" }, "The reckoning"),
    h("dl", { class: "fountain-table" },
      row("Glasses drawn", String(sum.count), "is-total"),
      SIZES.filter((x) => sum.bySize[x.cycles]).map((x) => row(`${x.name} (${x.oz} oz)`, String(sum.bySize[x.cycles]), "is-sub")),
      REPLACED.filter((x) => sum.byReplaced[x.id]).map((x) => row(`in place of a ${x.name}`, String(sum.byReplaced[x.id]), "is-sub")),
      row("Ounces drawn", `${Math.round(t.oz)} oz`),
      row("Syrup used", `${floz(Math.round(t.syrupOz * 10) / 10)} · ${(t.syrupOz / st.syrup_bottle_oz).toFixed(2)} bottles`, "is-gap"),
      row("CO2 used", `${(t.co2Pct / 100).toFixed(2)} cylinders`),
      row("Spent on syrup", money(t.syrupCost)),
      row("Spent on CO2", money(t.co2Cost)),
      row("Spent on supplies in all", money(sum.spent), "is-total"),
      row("The cans would have cost", money(t.store)),
      row("Net saving", money(sum.saved), "is-total"),
      sum.paidOff
        ? row("Profit beyond the machine", money(sum.profit), "is-good")
        : row("Still outstanding", money(sum.remaining)),
      sum.perPour !== null ? row("Average saving a glass", money(sum.perPour)) : null,
      row("Caffeine in all", mg(t.caffeine), "is-gap"),
      sum.dayCount ? row("Caffeine on an average day", mg(t.caffeine / sum.dayCount)) : null));
}

// -------------------------------------------------------------- history --

function history(ctx, sum) {
  const t = ctx.title;
  const section = h("section", { class: "section fountain-history" },
    h("h2", { class: "section-label" }, "The glasses, latest first"));
  if (!sum.count) {
    section.append(h("p", { class: "meta" }, `No glasses entered yet, ${t}.`));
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
  const net = e.store_price - e.syrup_cost - e.co2_cost;
  const size = sizeOf(e.cycles);
  const flavor = `dial ${e.flavor}${e.boost ? ` + ${e.boost} Boost` : ""}`;
  return h("li", { class: "entry fountain-entry" },
    h("div", { class: "margin" },
      h("span", { class: "time num" }, clock || ""),
      ampm ? h("span", { class: "ampm" }, ampm.toLowerCase()) : null),
    h("div", { class: "body fountain-entry-body" },
      h("p", { class: "fountain-entry-text" },
        h("span", { class: "kind-label" }, `${size.name} ${size.oz} oz`),
        h("span", { class: "kind-note" }, ` · ${flavor} · ${fizzOf(e.fizz).name} fizz`),
        h("span", { class: "fountain-entry-sums meta" },
          `in place of a ${replacedOf(e.replaced).name} (${money(e.store_price)}): ${e.syrup_oz ? `${floz(e.syrup_oz)} syrup` : "no syrup"}, ${e.co2_pct ? `${pct(e.co2_pct)} of the cylinder` : "no CO2"}, ${money(e.syrup_cost + e.co2_cost)}. `,
          h("span", { class: net >= 0 ? "fountain-good" : "fountain-loss" }, net >= 0 ? `Saved ${money(net)}` : `${money(-net)} over`),
          ` · ${mg(e.caffeine_mg)}`)),
      h("button", {
        type: "button",
        class: "btn btn-quiet fountain-strike",
        "aria-label": `Strike out the ${size.name} glass entered at ${d ? clockET(d) : "an unknown time"}`,
        onClick: () => {
          const when = d ? `${clockET(d)} on ${longDayET(d)}` : "an unknown time";
          if (!window.confirm(`Strike out the ${size.name} glass entered at ${when}, ${ctx.title}?`)) return;
          removeEntry(e.id);
          ctx.slip(`Struck out, ${ctx.title}: ${describe(e)}.`);
        },
      }, "Strike out")));
}

// ------------------------------------------------------------- settings --

const FIELD_GROUPS = [
  { head: "Syrup", fields: [
    { key: "syrup_bottle_price", label: "Bottle price", money: true },
    { key: "syrup_bottle_oz", label: "Bottle size (fl oz)" },
    { key: "caffeine_bottle", label: "Caffeine in a bottle (mg)" },
  ] },
  { head: "CO2", fields: [
    { key: "cylinder_price", label: "Cylinder refill price", money: true },
    { key: "co2_light", label: "Light fizz: % of a cylinder per 8 fl oz" },
    { key: "co2_medium", label: "Medium fizz: % per 8 fl oz" },
    { key: "co2_strong", label: "Strong fizz: % per 8 fl oz" },
  ] },
  ...REPLACED.map((r) => ({ head: `${r.name} (${r.size})`, fields: [
    { key: `price_${r.id}`, label: "Store price", money: true },
    { key: `caffeine_${r.id}`, label: "Caffeine (mg)" },
  ] })),
];
const ALL_FIELDS = FIELD_GROUPS.flatMap((g) => g.fields);
const showValue = (f, v) => (f.money ? money(v) : String(v));

function settingsSection(ctx, sum) {
  const st = sum.settings;
  const section = h("section", { class: "section fountain-prices" },
    h("h2", { class: "section-label" }, "Settings"),
    h("p", { class: "meta" }, `The figures I reckon by, ${ctx.title}. New figures apply to glasses entered from now on; earlier entries keep the figures of their day.`));
  if (!editingSettings) {
    for (const g of FIELD_GROUPS) {
      section.append(h("p", { class: "fountain-set-head" }, g.head),
        h("dl", { class: "fountain-table" }, g.fields.map((f) => row(f.label, showValue(f, st[f.key])))));
    }
    section.append(h("div", { class: "actions" },
      h("button", { id: "fountain-edit-settings", type: "button", class: "btn", onClick: () => { editingSettings = true; ctx.render(); } }, "Change the figures")));
    return section;
  }
  const inputs = {};
  const form = h("form", {
    class: "fountain-price-form",
    onSubmit: (ev) => {
      ev.preventDefault();
      const next = {};
      for (const f of ALL_FIELDS) {
        const v = Number(String(inputs[f.key].value).replace(/[$,\s%]/g, ""));
        const zeroOk = !f.money && f.key !== "syrup_bottle_oz";
        if (!(v > 0 || (zeroOk && v === 0))) { ctx.slip(`I need a number${zeroOk ? "" : " above nought"} for “${f.label}”, ${ctx.title}.`, { tone: "warn" }); inputs[f.key].focus(); return; }
        next[f.key] = f.money ? Math.round(v * 100) : v;
      }
      editingSettings = false;
      setSettings(next);
      ctx.slip(`The figures are updated, ${ctx.title}. I’ll use them from the next glass.`);
    },
  },
  FIELD_GROUPS.map((g) => h("fieldset", { class: "fountain-set-group" },
    h("legend", null, g.head),
    g.fields.map((f) => {
      const id = `fountain-set-${f.key}`;
      inputs[f.key] = h("input", {
        id, class: "field-input", type: "text", inputmode: "decimal", autocomplete: "off",
        value: f.money ? (st[f.key] / 100).toFixed(2) : String(st[f.key]),
      });
      return h("label", { class: "fountain-price", for: id }, h("span", null, f.label), inputs[f.key]);
    }))),
  h("div", { class: "actions" },
    h("button", { type: "submit", class: "btn btn-primary" }, "Save the figures"),
    h("button", { type: "button", class: "btn btn-quiet", onClick: () => { editingSettings = false; ctx.render(); } }, "Cancel"),
    h("button", {
      type: "button", class: "btn btn-quiet",
      onClick: () => { for (const f of ALL_FIELDS) inputs[f.key].value = f.money ? (DEFAULT_SETTINGS[f.key] / 100).toFixed(2) : String(DEFAULT_SETTINGS[f.key]); },
    }, "Starting values")));
  section.append(form);
  return section;
}

// --------------------------------------------------------- housekeeping --

function housekeeping(ctx, sum) {
  return h("section", { class: "section fountain-house" },
    h("h2", { class: "section-label" }, "Housekeeping"),
    h("p", { class: "meta" }, "Starts the account afresh from the full price. Every glass on record goes, here and on GitHub; the figures under Settings stay."),
    h("div", { class: "actions" },
      h("button", {
        id: "fountain-reset",
        type: "button",
        class: "btn btn-danger",
        disabled: !sum.count,
        onClick: () => {
          if (!window.confirm(`Reset all data, ${ctx.title}? All ${plural(sum.count, "glass", "glasses")} on record will go, here and on GitHub, and the account starts again at ${money(sum.cost)}. It cannot be undone.`)) return;
          resetAll();
          showAll = false;
          ctx.slip(`The fountain account is started afresh, ${ctx.title}.`, { tone: "firm" });
        },
      }, "Reset all data")));
}
