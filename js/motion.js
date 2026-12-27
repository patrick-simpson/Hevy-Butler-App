// How the ledger moves: leaves turn, drawers slide, pens draw.
//
// The app rebuilds the whole page on every change, so nothing on it lives long
// enough for a CSS transition. Instead app.js calls before() just ahead of a
// rebuild and after() just behind it; the difference between the two is what
// moves. Rules kept here:
// - The page is always finished and usable at once. Movement is laid on top, so
//   dropping an animation half way can never leave a half-shown screen.
// - Only transform and opacity move.
// - With "reduce motion" set on the phone, nothing here does anything.

import { h, prefersReducedMotion } from "./dom.js";

const EASE = "cubic-bezier(.22,.8,.3,1)";      // sets off quickly, settles softly
const SWING = "cubic-bezier(.42,.02,.4,1)";    // a leaf: lifted, then falls away
const TURN_MS = 300;
const FOLD_MS = 260;

const still = () => prefersReducedMotion() || typeof Element.prototype.animate !== "function";

// ------------------------------------------------------------- the leaves --

// The order of the sections in the book: going to a later one turns the leaf
// forward, going to an earlier one turns it back.
const ORDER = ["welcome", "ledger", "accounts", "awaiting", "ask", "book", "rules", "fountain", "diary"];

let turning = null;

/** Finish any leaf still turning, at once. */
function settle() {
  if (!turning) return;
  const t = turning;
  turning = null;
  t.anims.forEach((a) => a.cancel());
  t.leaf.remove();
  t.main.classList.remove("is-turning");
  t.main.style.transformOrigin = "";
}

/**
 * Only what is on the screen need be on the leaf: a long page would take longer
 * to lay out again than to turn. Collects the parts out of sight in `gone`, and
 * returns where the top of what is left stands on the screen.
 */
function trim(page, gone) {
  const tall = window.innerHeight;
  const foot = (el, depth) => {
    for (const kid of el.children) {
      const r = kid.getBoundingClientRect();
      if (r.top > tall) gone.push(kid);
      else if (r.bottom > tall && depth < 5) foot(kid, depth + 1);
    }
  };
  foot(page, 0);
  let top = page.getBoundingClientRect().top;
  for (const kid of page.children) {
    const r = kid.getBoundingClientRect();
    if (r.bottom < 0) { gone.push(kid); continue; }
    if (gone.length && kid !== page.firstElementChild) { top = r.top; kid.style.marginTop = "0"; }
    break;
  }
  return top;
}

/** Before a new section goes in: lift the old page off, scrolled as it stands. */
export function takeLeaf(main) {
  settle();
  if (still() || !main.querySelector(".page") || document.visibilityState !== "visible") return null;
  const box = main.getBoundingClientRect();
  const page = main.querySelector(".page");
  const gone = [];
  const top = trim(page, gone);
  const inner = h("div", { class: "leaf-in" }, page);
  gone.forEach((el) => el.remove());
  for (const el of inner.querySelectorAll("[id]")) el.removeAttribute("id");
  for (const el of inner.querySelectorAll("input[name]")) el.removeAttribute("name");
  inner.style.transform = `translateY(${top}px)`;
  const sheet = h("div", { class: "leaf-sheet" }, inner, h("div", { class: "leaf-shade" }));
  const leaf = h("div", { class: "leaf", "aria-hidden": "true", inert: true }, h("div", { class: "leaf-cast" }), sheet);
  leaf.style.left = `${box.left}px`;
  leaf.style.width = `${box.width}px`;
  return leaf;
}

/** The new section is in place beneath: turn the leaf from one to the other. */
export function turnLeaf(main, leaf, from, to) {
  if (!leaf) return;
  const back = ORDER.indexOf(to) < ORDER.indexOf(from);
  document.body.append(leaf);
  const opt = { duration: TURN_MS, easing: SWING, fill: "both" };
  const flat = "perspective(1700px) rotateY(0deg)";
  const up = "perspective(1700px) rotateY(-91deg)";
  const sheet = leaf.querySelector(".leaf-sheet");
  const shade = leaf.querySelector(".leaf-shade");
  const cast = leaf.querySelector(".leaf-cast");
  const anims = [];
  if (back) {
    // The new page is the leaf that swings in, over the old one lying still.
    leaf.classList.add("is-under");
    main.classList.add("is-turning");
    main.style.transformOrigin = `0 ${Math.round(window.innerHeight / 2 - main.offsetTop)}px`;
    anims.push(main.animate([{ transform: up }, { transform: flat }], { ...opt, easing: "cubic-bezier(.3,.3,.3,1)" }));
    anims.push(shade.animate([{ opacity: 0 }, { opacity: 0.16 }], opt));
  } else {
    anims.push(sheet.animate([{ transform: flat }, { transform: up }], opt));
    anims.push(shade.animate([{ opacity: 0 }, { opacity: 0.2 }], opt));
    anims.push(cast.animate([{ opacity: 0.18 }, { opacity: 0 }], opt));
  }
  const t = { leaf, main, anims };
  turning = t;
  anims[0].finished.then(() => { if (turning === t) settle(); }, () => { /* overtaken by another tap */ });
}

// -------------------------------------------------------------- the folds --
//
// A fold is a part of the page that opens under a line: <div class="fold"
// data-fold="key"> with one child. It slides out from under the line above it,
// and everything below moves down with it, like a drawer.

/** A part of the page that opens and closes. key must be the same each time. */
export function fold(key, ...children) {
  return h("div", { class: "fold", dataset: { fold: key } }, h("div", { class: "fold-in" }, children));
}

const running = new Map();   // key -> {anims, from, to}: folds on the move

function shownNow(key) {
  const r = running.get(key);
  if (!r) return null;
  const p = r.anim.effect.getComputedTiming().progress;
  return r.from + (r.to - r.from) * (p === null ? 1 : p);
}

/** Let go of a fold that is on the move. Returns how much of it was showing. */
function halt(key) {
  const shown = shownNow(key);
  const r = running.get(key);
  running.delete(key);
  if (r) r.anims.forEach((a) => a.cancel());
  return shown;
}

/** What sits below the fold, near enough to the screen to be seen moving. */
function below(node, main, reach) {
  const found = [];
  for (let el = node; el && el !== main; el = el.parentElement) {
    for (let next = el.nextElementSibling; next; next = next.nextElementSibling) {
      if (next.classList.contains("fold-ghost")) continue;
      const r = next.getBoundingClientRect();
      if (r.top > window.innerHeight + reach) break;
      if (r.bottom > -reach) found.push(next);
    }
  }
  return found;
}

function slide(els, from, to, opt) {
  return els.map((el) => el.animate(
    [{ transform: `translateY(${from}px)` }, { transform: `translateY(${to}px)` }], { ...opt, composite: "add" }));
}

function track(key, anims, from, to, done) {
  const r = { anim: anims[0], anims, from, to };
  running.set(key, r);
  const finish = () => {
    if (running.get(key) !== r) return;      // overtaken by a newer tap
    running.delete(key);
    done();
  };
  r.anim.finished.then(finish, finish);
}

function open(main, node, shown) {
  const full = node.offsetHeight;
  if (!full) return;
  const opt = { duration: FOLD_MS, easing: EASE };
  const followers = below(node, main, full);
  node.classList.add("is-moving");
  const anims = slide([node.firstElementChild, ...followers], shown - full, 0, opt);
  track(node.dataset.fold, anims, shown, full, () => node.classList.remove("is-moving"));
  drawCharts(node);
}

/** The fold has gone from the page: its old self slides back under the line. */
function close(main, was, shown, slipped) {
  const home = was.home && document.getElementById(was.home);
  if (!home || !was.height) return;
  const ghost = was.node;
  ghost.className = "fold fold-ghost is-moving";
  ghost.removeAttribute("data-fold");
  ghost.setAttribute("aria-hidden", "true");
  ghost.inert = true;
  for (const el of ghost.querySelectorAll("[id]")) el.removeAttribute("id");
  home.append(ghost);
  Object.assign(ghost.style, { top: "0px", left: "0px", width: `${was.width}px`, height: `${was.height}px` });
  const at = ghost.getBoundingClientRect();
  ghost.style.top = `${was.top + slipped - at.top}px`;
  ghost.style.left = `${was.left - at.left}px`;
  const opt = { duration: FOLD_MS, easing: EASE, fill: "forwards" };
  const line = was.top + slipped - 2;
  const followers = [];
  for (let el = home; el && el !== main; el = el.parentElement) {
    for (const kid of el === home ? home.querySelectorAll(":scope > *, :scope > .body > *") : []) {
      if (kid !== ghost && !kid.contains(ghost) && kid.getBoundingClientRect().top >= line) followers.push(kid);
    }
    followers.push(...below(el, main, was.height));
  }
  const inner = slide([ghost.firstElementChild], shown - was.height, -was.height, opt);
  slide([...new Set(followers)], shown, 0, { ...opt, fill: "none" });
  track(was.key, inner, shown, 0, () => ghost.remove());
}

// ------------------------------------------------------------- the charts --

/** The pen draws the line from left to right, then marks the best. */
function drawCharts(root) {
  if (still()) return;
  for (const wrap of root.querySelectorAll(".chart-wrap")) {
    const opt = { duration: 520, delay: 130, easing: "cubic-bezier(.45,.1,.35,1)", fill: "backwards" };
    // The window slides right while the drawing inside slides left by the same
    // amount, so the ink stands still and is uncovered.
    const pane = wrap.querySelector(".chart-pane");
    if (!pane) continue;
    pane.classList.add("is-drawing");
    const a = pane.animate([{ transform: "translateX(-100%)" }, { transform: "none" }], opt);
    pane.firstElementChild.animate([{ transform: "translateX(100%)" }, { transform: "none" }], opt);
    const done = () => pane.classList.remove("is-drawing");
    a.finished.then(done, done);
    const best = wrap.querySelector(".chart-mark");
    if (best) best.animate([{ opacity: 0, transform: "translateY(-5px)" }, { opacity: 1, transform: "none" }],
      { duration: 180, delay: 600, easing: EASE, fill: "backwards" });
  }
}

const BARS = ".fountain-bar-fill, .acc-bar-now, .acc-bar-before";
const widthOf = (el) => Number(el.getAttribute(el.localName === "line" ? "x2" : "width")) || 0;

/** Bars on a page just opened fill from the left as each comes into view. */
function fillBars(main) {
  const bars = [...main.querySelectorAll(BARS)].filter((b) => widthOf(b) > 0);
  if (!bars.length || typeof IntersectionObserver !== "function") return;
  const waiting = new Map();
  const seen = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      seen.unobserve(e.target);
      (waiting.get(e.target) || []).forEach((a) => a.play());
    }
  });
  for (const bar of bars) {
    const a = bar.animate([{ transform: "scaleX(0)" }, { transform: "none" }],
      { duration: 480, delay: 120, easing: EASE, fill: "backwards" });
    a.pause();
    const svg = bar.ownerSVGElement;
    waiting.set(svg, [...(waiting.get(svg) || []), a]);
  }
  for (const svg of waiting.keys()) seen.observe(svg);
}

// --------------------------------------------- the rebuild, before and after --

const ARRIVALS = "#acc-confirm, #acc-pending, #acc-latest, #ask-pending, .ask-exchange[id], .acc-req-note";

/** What the page looks like just before it is rebuilt (same section). */
export function before(main) {
  if (still() || !main.querySelector(".page")) return null;
  settle();
  const snap = { scroll: window.scrollY, folds: new Map(), moving: new Map(), switches: new Map(), numbers: new Map(), views: new Map(), ids: new Set(), bars: [], stamps: new Set() };
  for (const node of main.querySelectorAll("[data-fold]")) {
    const r = node.getBoundingClientRect();
    const home = node.parentElement.closest("[id]");
    snap.folds.set(node.dataset.fold, {
      key: node.dataset.fold, node, top: r.top, left: r.left, width: r.width, height: r.height,
      home: home && home !== main ? home.id : "",
      inside: (node.parentElement.closest("[data-fold]") || { dataset: {} }).dataset.fold,
    });
  }
  for (const key of running.keys()) snap.moving.set(key, shownNow(key));
  for (const el of main.querySelectorAll(".switch[id]")) snap.switches.set(el.id, el.getAttribute("aria-checked"));
  for (const el of main.querySelectorAll(".stepper-input[id], .fountain-boost-count")) snap.numbers.set(el.id || el.className, el.value ?? el.textContent);
  for (const el of main.querySelectorAll("[data-view]")) snap.views.set(el.dataset.part, el.dataset.view);
  for (const el of main.querySelectorAll(ARRIVALS)) snap.ids.add(el.id || el.className);
  for (const el of main.querySelectorAll("[data-stamp]")) snap.stamps.add(el.dataset.stamp);
  snap.bars = [...main.querySelectorAll(BARS)].map(widthOf);
  const bar = document.getElementById("save-bar");
  snap.bar = bar ? bar.getBoundingClientRect().top : null;
  return snap;
}

/** The page has been rebuilt: move from how it was to how it is. */
export function after(main, snap) {
  if (!snap) return;
  // Closing something near the foot of the page can shorten it so much that the
  // browser scrolls up; the page is then eased into its new place too.
  const slipped = snap.scroll - window.scrollY;

  const now = new Map([...main.querySelectorAll("[data-fold]")].map((n) => [n.dataset.fold, n]));
  const nested = (n) => { const p = n.parentElement.closest("[data-fold]"); return p && !snap.folds.has(p.dataset.fold); };
  const opened = [...now].filter(([k, n]) => !snap.folds.has(k) && !nested(n));
  const closed = [...snap.folds.values()].filter((w) => !now.has(w.key) && (!w.inside || now.has(w.inside)));
  const one = opened.length + closed.length === 1;
  if (one) {
    for (const [k, n] of opened) open(main, n, snap.moving.get(k) || 0);
    for (const w of closed) {
      close(main, w, snap.moving.has(w.key) ? snap.moving.get(w.key) : w.height, slipped);
      if (slipped > 0) main.animate([{ transform: `translateY(${-slipped}px)` }, { transform: "none" }], { duration: FOLD_MS, easing: EASE });
    }
  }
  // A fold still on the move when something else rebuilt the page carries on.
  for (const [k, shown] of snap.moving) {
    if (one && (opened.some(([o]) => o === k) || closed.some((w) => w.key === k))) continue;
    if (now.has(k) && snap.folds.has(k)) open(main, now.get(k), shown);
  }

  for (const [id, was] of snap.switches) {
    const el = document.getElementById(id);
    if (!el || el.getAttribute("aria-checked") === was) continue;
    const knob = el.querySelector(".switch-knob");
    const away = "translateX(calc(3.1rem - 1.25rem - 7px))";
    knob.animate([{ transform: was === "true" ? away : "none" }, { transform: was === "true" ? "none" : away }],
      { duration: 170, easing: "cubic-bezier(.3,1.25,.5,1)" });
  }
  for (const el of main.querySelectorAll(".stepper-input[id], .fountain-boost-count")) {
    const was = snap.numbers.get(el.id || el.className);
    const is = el.value ?? el.textContent;
    if (was === undefined || was === is) continue;
    const dy = Number(is) > Number(was) ? 9 : -9;
    el.animate([{ transform: `translateY(${dy}px)`, opacity: 0.2 }, { transform: "none", opacity: 1 }], { duration: 150, easing: EASE });
  }
  for (const el of main.querySelectorAll("[data-view]")) {
    const was = snap.views.get(el.dataset.part);
    if (was !== undefined && was !== el.dataset.view) el.animate([{ opacity: 0.1 }, { opacity: 1 }], { duration: 220, easing: "ease-out" });
  }
  // (A reply takes the place of the question that was waiting: only the letter is
  // laid down, by its own style, so the question above it doesn't blink.)
  const fresh = [...main.querySelectorAll(ARRIVALS)].filter((el) => !snap.ids.has(el.id || el.className) && !el.querySelector(".is-arriving"));
  if (fresh.length <= 2) fresh.forEach(layDown);
  for (const el of main.querySelectorAll("[data-stamp]")) if (!snap.stamps.has(el.dataset.stamp)) press(el);

  const bars = [...main.querySelectorAll(BARS)];
  if (bars.length === snap.bars.length) {
    bars.forEach((el, i) => {
      const is = widthOf(el);
      if (is <= 0 || is === snap.bars[i]) return;
      el.animate([{ transform: `scaleX(${snap.bars[i] / is})` }, { transform: "none" }], { duration: 420, easing: EASE });
    });
  }
  if (snap.bar !== null) glideBar(document.getElementById("save-bar"), snap.bar);
}

/** A section has just been opened. */
export function arrived(main) {
  if (!still()) fillBars(main);
}

/** A sheet laid on the page. */
function layDown(el) {
  el.animate([{ opacity: 0, transform: "translateY(-12px) rotate(-.5deg)" }, { opacity: 1, transform: "none" }], { duration: 260, easing: EASE });
}

/** A rubber stamp, brought down once. */
function press(el) {
  el.animate([
    { opacity: 0, transform: "rotate(-9deg) scale(1.7)" },
    { opacity: 1, transform: "rotate(-3deg) scale(.95)", offset: 0.6 },
    { opacity: 1, transform: "rotate(-4deg) scale(1)" },
  ], { duration: 280, easing: "cubic-bezier(.3,0,.4,1)" });
}

// ------------------------------------------------------------ the save bar --

/** The save bar moves between the foot of the page and the foot of the screen. */
export function glideBar(bar, wasTop) {
  if (!bar || still()) return;
  const r = bar.getBoundingClientRect();
  const d = Math.max(-r.height, Math.min(r.height, wasTop - r.top));
  if (Math.abs(d) < 2 || r.top > window.innerHeight) return;
  bar.animate([{ transform: `translateY(${d}px)`, opacity: 0.4 }, { transform: "none", opacity: 1 }], { duration: 220, easing: EASE });
}

/** Let go of a save bar held at the foot of the screen: it drops out of sight. */
export function dropBar(bar, letGo) {
  const was = bar.getBoundingClientRect().top;
  letGo(true);
  const away = bar.getBoundingClientRect().top - was;
  if (still() || away < 4) return;
  letGo(false);
  const a = bar.animate([{ transform: "none", opacity: 1 }, { transform: "translateY(100%)", opacity: 0 }], { duration: 220, easing: "ease-in", fill: "forwards" });
  const done = () => { letGo(true); a.cancel(); };
  a.finished.then(done, () => letGo(true));
}

// ----------------------------------------------------------- <details> folds --

/**
 * The folded letters and statements are <details>. Their contents sit in a
 * .fold too, so they open and close the same way.
 */
export function setupDetails(main) {
  main.addEventListener("click", (e) => {
    const summary = e.target.closest("summary");
    const details = summary && summary.parentElement;
    if (!details || details.localName !== "details" || still() || e.defaultPrevented) return;
    const body = details.querySelector(":scope > .fold");
    if (!body) return;
    e.preventDefault();
    const key = body.dataset.fold;
    const shown = halt(key);
    if (!details.open || details.classList.contains("is-closing")) {   // open it, or think better of closing it
      details.classList.remove("is-closing");
      details.open = true;
      open(main, body, shown || 0);
      return;
    }
    const full = body.offsetHeight;
    details.classList.add("is-closing");
    body.classList.add("is-moving");
    const anims = slide([body.firstElementChild, ...below(body, main, full)], (shown ?? full) - full, -full,
      { duration: FOLD_MS - 40, easing: EASE, fill: "forwards" });
    track(key, anims, shown ?? full, 0, () => {
      const y = window.scrollY;
      details.classList.remove("is-closing");
      details.open = false;
      body.classList.remove("is-moving");
      anims.forEach((a) => a.cancel());
      if (window.scrollY !== y) main.animate([{ transform: `translateY(${window.scrollY - y}px)` }, { transform: "none" }], { duration: 160, easing: EASE });
    });
  });
}
