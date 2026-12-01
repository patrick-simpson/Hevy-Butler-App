// THE FOUNTAIN ACCOUNT: tap a button for each drink made on the SodaStream
// instead of bought in a can; watch the machine pay for itself.

import { h, s } from "../dom.js";
import { toDate, clockET, longDayET, dayKeyET, ago } from "../time.js";
import {
  DRINKS, drinkOf, money, summarize, fState, loadFountain, retryFountain,
  logDrink, undoLast, removeEntry, resetAll,
} from "../fountain.js";

const HISTORY_SHOWN = 25;
let showAll = false;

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
        `A SodaStream Fountain, bought for ${money(sum.cost)}. Every drink made at home instead of bought in a can pays a little of it back.`)),
    hero(sum),
    buttons(ctx, sum),
    stats(sum),
    history(ctx, sum),
    housekeeping(ctx, sum));
}

// ----------------------------------------------------------------- hero --

function hero(sum) {
  const bar = s("svg", { class: "fountain-bar", viewBox: "0 0 100 6", preserveAspectRatio: "none", "aria-hidden": "true", focusable: "false" },
    s("rect", { class: "fountain-bar-track", x: 0, y: 0, width: 100, height: 6 }),
    s("rect", { class: "fountain-bar-fill", x: 0, y: 0, width: sum.percent.toFixed(2), height: 6 }));
  const pct = sum.paidOff ? 100 : Math.floor(sum.percent);

  if (sum.paidOff) {
    const when = toDate(sum.paidOffAt);
    return h("section", { class: "fountain-hero is-paid", "aria-label": "Where the account stands" },
      h("p", { class: "fountain-status" }, "PAID OFF!"),
      h("p", { class: "fountain-figure num" }, money(sum.profit)),
      h("p", { class: "fountain-caption" }, "clear profit so far, beyond the machine’s price"),
      h("div", { class: "fountain-progress", role: "progressbar", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": 100, "aria-label": "Paid off" }, bar),
      h("p", { class: "fountain-under" },
        `100% paid off${when ? ` on ${longDayET(when)}` : ""}. ${money(sum.saved)} saved in all.`));
  }

  let estimate;
  if (sum.count) {
    estimate = `About ${sum.drinksLeft} more drink${sum.drinksLeft === 1 ? "" : "s"} to go, at your average saving of ${money(sum.average)} a drink.`;
  } else {
    const [m, b, c] = DRINKS.map((d) => sum.leftByKind[d.kind]);
    estimate = `No drinks logged yet. That’s ${m} Monsters, ${b} Sam’s Blooms or ${c} grocery cans to break even.`;
  }
  return h("section", { class: "fountain-hero", "aria-label": "Where the account stands" },
    h("p", { class: "fountain-status" }, "Left to break even"),
    h("p", { class: "fountain-figure num" }, money(sum.remaining)),
    h("div", { class: "fountain-progress", role: "progressbar", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": pct, "aria-label": "Paid off so far" }, bar),
    h("p", { class: "fountain-under" },
      h("strong", { class: "num" }, `${pct}% paid off`),
      ` · ${money(sum.saved)} of ${money(sum.cost)} saved.`),
    h("p", { class: "fountain-under meta" }, estimate));
}

// -------------------------------------------------------------- buttons --

function buttons(ctx, sum) {
  return h("section", { class: "section fountain-log" },
    h("h2", { class: "section-label" }, "I made a drink instead of buying"),
    h("div", { class: "fountain-buttons" },
      DRINKS.map((d) => h("button", {
        id: `fountain-${d.kind}`,
        type: "button",
        class: "btn btn-primary fountain-btn",
        "aria-label": `Log a drink that replaced a ${d.name}, ${d.size}: saves ${money(d.store - d.soda)}`,
        onClick: () => {
          logDrink(d.kind);
          ctx.slip(`Logged: ${d.name}, ${d.size}. ${money(d.store - d.soda)} saved.`);
        },
      },
      h("span", { class: "fountain-btn-name" }, d.name),
      h("span", { class: "fountain-btn-detail" }, `${d.size} · saves ${money(d.store - d.soda)}`)))),
    h("p", { class: "marginal" }, "Savings are the store price less the syrup and CO2 it took."),
    h("div", { class: "actions" },
      h("button", {
        id: "fountain-undo",
        type: "button",
        class: "btn",
        disabled: !sum.count,
        onClick: () => {
          const e = undoLast();
          if (e) ctx.slip(`Taken back: ${drinkOf(e.kind).name}, ${money(e.store - e.soda)}.`);
        },
      }, "Undo last"),
      syncLine(ctx)));
}

function syncLine(ctx) {
  let text;
  let warn = false;
  if (ctx.demo) text = "Sample household: these taps stay on this phone.";
  else if (fState.saving) text = "Copying to your private ledger…";
  else if (fState.dirty && fState.error) { text = `Saved on this phone. Not yet copied to GitHub: ${fState.error}. It will try again.`; warn = true; }
  else if (fState.dirty) text = "Saved on this phone; copying to GitHub shortly.";
  else if (fState.syncedAt) text = `Safe in your private ledger, checked ${ago(new Date(fState.syncedAt))}.`;
  else if (fState.loading) text = "Reading the account from GitHub…";
  else if (fState.error) { text = `Couldn’t read the account from GitHub: ${fState.error}.`; warn = true; }
  else text = "";
  return h("p", { class: ["marginal", "fountain-sync", warn && "warn"], role: "status" }, text);
}

// ---------------------------------------------------------------- stats --

function stats(sum) {
  const row = (label, value, cls) => h("div", { class: ["fountain-row", cls] },
    h("dt", null, label), h("dd", { class: "num" }, value));
  return h("section", { class: "section fountain-stats" },
    h("h2", { class: "section-label" }, "The figures"),
    h("dl", { class: "fountain-table" },
      row("Drinks made", String(sum.count), "is-total"),
      DRINKS.map((d) => row(`${d.name}, ${d.size}`, String(sum.counts[d.kind]), "is-sub")),
      row("Would have cost at the store", money(sum.storeTotal), "is-gap"),
      row("Spent on syrup and CO2", money(sum.sodaTotal)),
      row("Net saved", money(sum.saved), "is-total"),
      sum.paidOff
        ? row("Profit beyond the machine", money(sum.profit), "is-good")
        : row("Still to pay off", money(sum.remaining)),
      sum.count ? row("Average saved per drink", money(sum.average)) : null));
}

// -------------------------------------------------------------- history --

function history(ctx, sum) {
  const section = h("section", { class: "section fountain-history" },
    h("h2", { class: "section-label" }, "The drinks, newest first"));
  if (!sum.count) {
    section.append(h("p", { class: "meta" }, "Nothing logged yet. Tap a button above after your next drink."));
    return section;
  }
  const newest = sum.entries.slice().reverse();
  const shown = showAll ? newest : newest.slice(0, HISTORY_SHOWN);
  let key = null;
  let list = null;
  for (const e of shown) {
    const d = toDate(e.at);
    const k = d ? dayKeyET(d) : "";
    if (k !== key) {
      key = k;
      list = h("ol", { class: "fountain-day-list" });
      section.append(h("h3", { class: "day-head" }, d ? longDayET(d) : "Undated"), list);
    }
    list.append(item(ctx, e, d));
  }
  if (newest.length > HISTORY_SHOWN) {
    section.append(h("div", { class: "actions" },
      h("button", {
        id: "fountain-more",
        type: "button",
        class: "btn btn-quiet",
        onClick: () => { showAll = !showAll; ctx.render(); },
      }, showAll ? "Show only the latest" : `Show all ${newest.length}`)));
  }
  return section;
}

function item(ctx, e, d) {
  const drink = drinkOf(e.kind);
  const [clock, ampm] = (d ? clockET(d) : "").split(" ");
  return h("li", { class: "entry fountain-entry" },
    h("div", { class: "margin" },
      h("span", { class: "time num" }, clock || ""),
      ampm ? h("span", { class: "ampm" }, ampm.toLowerCase()) : null),
    h("div", { class: "body fountain-entry-body" },
      h("p", { class: "fountain-entry-text" },
        h("span", { class: "kind-label" }, `${drink.name}, ${drink.size}`),
        h("span", { class: "kind-note" }, ` · saved ${money(e.store - e.soda)}`),
        h("span", { class: "fountain-entry-sums meta" }, ` (${money(e.store)} at the store, ${money(e.soda)} to make)`)),
      h("button", {
        type: "button",
        class: "btn btn-quiet fountain-strike",
        "aria-label": `Delete the ${drink.name} logged at ${d ? clockET(d) : "an unknown time"}`,
        onClick: () => {
          const when = d ? `${clockET(d)} on ${longDayET(d)}` : "an unknown time";
          if (!window.confirm(`Delete the ${drink.name} logged at ${when}?`)) return;
          removeEntry(e.id);
          ctx.slip(`Deleted: ${drink.name}, ${money(e.store - e.soda)}.`);
        },
      }, "Delete")));
}

// --------------------------------------------------------- housekeeping --

function housekeeping(ctx, sum) {
  return h("section", { class: "section fountain-house" },
    h("h2", { class: "section-label" }, "Housekeeping"),
    h("p", { class: "meta" }, "Starts the account again from the full price. Every drink logged is wiped, here and on GitHub."),
    h("div", { class: "actions" },
      h("button", {
        id: "fountain-reset",
        type: "button",
        class: "btn btn-danger",
        disabled: !sum.count,
        onClick: () => {
          if (!window.confirm(`Reset all data? This wipes all ${sum.count} drink${sum.count === 1 ? "" : "s"} logged and starts again from ${money(sum.cost)}. It can’t be undone.`)) return;
          resetAll();
          showAll = false;
          ctx.slip("The fountain account has been started afresh.", { tone: "firm" });
        },
      }, "Reset all data")));
}
