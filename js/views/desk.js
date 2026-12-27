// THE BUTLER'S DESK: what is to be seen while he answers a question.
//
// The bell is rung; he comes up from below stairs, lays out a sheet and writes,
// dipping his pen at the foot of each one; then the ink is blotted and the
// letter is brought to you. data-phase on the desk says which of these is on,
// and styles.css does all the moving (transform and opacity only).
//
// The page may be rebuilt at any moment. So that nothing starts over when it is,
// every loop is set going from the moment its phase began, not from the moment
// it was drawn: --since holds how long ago that was.

import { h, s } from "../dom.js";

// Pen strokes that join end to end along the line: loops, arches, dips and tails.
const STROKES = [
  "c2 -.4 3.4 -4 2.1 -4.3s-2 4 1.3 4.3",          // e
  "c.8 -2 1.6 -4 2.6 -4.1s.6 3.6 1.4 4.1",        // n
  "c2.4 -1 4 -9.6 2.5 -9.8s-2 9.2 .9 9.8",        // l
  "c.6 -1.6 .9 -3.2 1 -4.2c0 2.6 .3 4.4 2 4.2",   // i
  "c1.6 -3.6 3.6 -4.6 3.8 -3.2s-2.6 3.4 .4 3.2",  // a
  "c1.8 -1 3 -4.2 2.4 -4.4c-.6 3 .2 8 -1.4 8s.6 -3 2.6 -3.6",   // g
];

/** Words, each a few strokes long, the same every time. */
function scrawl(...words) {
  let x = 2;
  return words.map((word) => {
    const d = `M${x} 10${[...word].map((c) => STROKES[Number(c)]).join("")}`;
    x += word.length * 3.9 + 4;
    return d;
  }).join("");
}

const LINES = [scrawl("240313", "014", "20351", "4102", "3104"), scrawl("1402", "530141", "24", "01321", "403"), scrawl("04152", "31", "20410")];

function sheet() {
  return h("div", { class: "desk-sheet" },
    LINES.map((d, i) => h("div", { class: `desk-line desk-line-${i + 1}` },
      h("div", { class: "desk-pane" },
        h("div", { class: "desk-ink" },
          s("svg", { viewBox: "0 0 106 14", preserveAspectRatio: "xMinYMax meet", focusable: "false" }, s("path", { d })))))),
    h("div", { class: "desk-rail" },
      s("svg", { class: "desk-pen", viewBox: "0 0 40 44", focusable: "false" },
        s("path", { class: "desk-feather", d: "M6 37 C9 22 19 7 37 2 C37 13 31 20 25 23 L28 23.5 C22 30 14 32 9 32 Z" }),
        s("path", { class: "desk-quill", d: "M2 43 L7.4 33.4 C13 23 21 13 33 6" }))));
}

function butler() {
  return s("svg", { class: "desk-butler", viewBox: "0 0 64 76", focusable: "false" },
    s("g", { class: "desk-hat" },
      s("path", { class: "hat-crown", d: "M19.6 11.2 Q32 8.2 44.4 11.2 L42.6 43.4 Q32 45.4 21.4 43.4 Z" }),
      s("path", { class: "hat-band", d: "M21.1 37.2 Q32 39.4 42.9 37.2 L42.6 43.4 Q32 45.4 21.4 43.4 Z" }),
      s("path", { class: "hat-brim", d: "M6.5 45.6 Q8.6 41.6 20.6 43 Q32 45.6 43.4 43 Q55.4 41.6 57.5 45.6 Q55 50.6 32 51.2 Q9 50.6 6.5 45.6 Z" })),
    s("path", { class: "desk-moustache", d: "M32 61 C28 56.6 21.5 57.4 18.6 61.6 C16.6 64.4 13.4 64.6 11.4 62 C12 67.6 17.4 69.8 22.4 68.4 C26.8 67.2 30 64.6 32 63.4 C34 64.6 37.2 67.2 41.6 68.4 C46.6 69.8 52 67.6 52.6 62 C50.6 64.6 47.4 64.4 45.4 61.6 C42.5 57.4 36 56.6 32 61 Z" }));
}

function bell() {
  return s("svg", { class: "desk-bell", viewBox: "0 0 96 60", focusable: "false" },
    s("g", { class: "desk-peal" },
      s("path", { d: "M17 22 C12 28 11 35 13 42" }), s("path", { d: "M9 17 C2 26 1 36 4 46" }),
      s("path", { d: "M79 22 C84 28 85 35 83 42" }), s("path", { d: "M87 17 C94 26 95 36 92 46" })),
    s("path", { class: "desk-knob", d: "M44.6 21 L45.4 13.6 Q42.6 12.6 43 10.6 Q48 7.6 53 10.6 Q53.4 12.6 50.6 13.6 L51.4 21 Z" }),
    s("g", { class: "desk-dome" },
      s("path", { class: "desk-dome-body", d: "M23.4 48.4 C23.6 30.6 34 20.2 48 20 C62 20.2 72.4 30.6 72.6 48.4 Z" }),
      s("path", { class: "desk-dome-shine", d: "M30 43 C31 34.6 35.4 28.6 41.6 26" })),
    s("path", { class: "desk-foot", d: "M18.6 48.6 Q48 46.8 77.4 48.6 L79 54.2 Q48 56.4 17 54.2 Z" }));
}

function inkwell() {
  return s("svg", { class: "desk-inkwell", viewBox: "0 0 30 30", focusable: "false" },
    s("path", { d: "M9.4 4.6 Q15 3.4 20.6 4.6 L20.2 10.4 C25.6 12.4 27.4 18 27 26.4 Q15 28.6 3 26.4 C2.6 18 4.4 12.4 9.8 10.4 Z" }));
}

/** The whole desk, as it stands in this phase. A picture only: the words beside it say the same. */
export function desk(phase, since) {
  const el = h("div", { class: "desk", "aria-hidden": "true" },
    h("div", { class: "desk-ring" }, bell()),
    butler(),
    h("div", { class: "desk-work" }, sheet(), inkwell()));
  setDesk(el, phase, since);
  return el;
}

/** Moves the desk on to another phase, where it stands. */
export function setDesk(el, phase, since) {
  const scene = { sending: "ring", waiting: "ring", fetching: "blot" }[phase] || "write";
  if (el.dataset.scene === scene) return;
  el.style.setProperty("--since", `${-Math.max(0, Date.now() - since)}ms`);
  el.dataset.scene = scene;
}
