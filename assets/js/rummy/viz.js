/*
  Step-through widgets for the rummy post.

    <div class="rummy-viz" data-viz="backtrack" data-cards="5H 5S 5C …"></div>
    <div class="rummy-viz" data-viz="sweep1"    data-grid="0001…/…/…/…"></div>
    <div class="rummy-viz" data-viz="sweepN"    data-grid="0002…/…/…/…"></div>

  Every widget is: an editable card grid, a stage, and transport controls.
  The solver produces the whole trace up front; a step index picks how much of
  it to show, so stepping backwards is free and rendering is a pure function
  of (table, step). Editing a card re-runs the solver and rewinds.
*/
import {
  SUITS, RANKS, COLUMNS, parseCards, parseGrid, gridToHand, handToGrid,
  aceSplits, backtrack, sweepOneDeck, sweepMultiDeck, meldLabel, meldCards,
  oneDeckStateLabel, cardCount
} from "./solver.js";

const SPEEDS = [
  { label: "0.5×", ms: 1600 },
  { label: "1×", ms: 800 },
  { label: "2×", ms: 400 },
  { label: "4×", ms: 200 }
];
const MAX_CHIPS = 12;
const MAX_TILES = 32;

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "text") el.textContent = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) {
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const isRed = s => s === 0 || s === 3;
const suitSpan = s => h("span", { class: isRed(s) ? "rv-red" : "rv-blk", text: SUITS[s] });

export function mountRummyViz(el) {
  if (el.dataset.mounted) return;
  el.dataset.mounted = "1";
  el.classList.add("rv");
  try {
    const kind = el.dataset.viz;
    if (kind === "backtrack") mountBacktrack(el);
    else if (kind === "sweep1" || kind === "sweepN") mountSweep(el, kind === "sweepN");
    else throw new Error(`unknown viz "${kind}"`);
  } catch (err) {
    el.textContent = `visualization failed to load: ${err.message}`;
  }
}

/* ------------------------------------------------------------ shared -- */

/*
  Transport: owns the step index and the play timer. `render(step)` is called
  on every change; `count()` is how many steps the current trace has.
*/
function transport(el, { count, render, defaultSpeed = 1 }) {
  let step = 0;
  let timer = null;
  let speed = defaultSpeed;

  const readout = h("span", { class: "rv-readout mono" });
  const playBtn = h("button", { type: "button", class: "rv-btn rv-play", onclick: () => (timer ? stop() : play()) });
  const speedSel = h("select", { class: "rv-speed", "aria-label": "playback speed", onchange: e => {
    speed = Number(e.target.value);
    if (timer) { stop(); play(); }
  } }, SPEEDS.map((s, i) => h("option", { value: i, selected: i === speed, text: s.label })));

  const bar = h("div", { class: "rv-ctrl" },
    h("button", { type: "button", class: "rv-btn", title: "Back to the start", "aria-label": "reset", onclick: () => go(0) }, "⟲"),
    h("button", { type: "button", class: "rv-btn", title: "Step back", "aria-label": "step back", onclick: () => go(step - 1) }, "◀"),
    playBtn,
    h("button", { type: "button", class: "rv-btn", title: "Step forward", "aria-label": "step forward", onclick: () => go(step + 1) }, "▶"),
    h("button", { type: "button", class: "rv-btn", title: "Jump to the end", "aria-label": "jump to end", onclick: () => go(count()) }, "⇥"),
    speedSel,
    readout
  );

  function go(n) {
    step = Math.max(0, Math.min(count(), n));
    if (step >= count()) stop();
    readout.textContent = `step ${step} / ${count()}`;
    syncPlay();
    render(step);
  }
  function play() {
    if (step >= count()) step = 0;
    timer = setInterval(() => {
      if (!el.isConnected) { stop(); return; }   // page navigated away
      go(step + 1);
    }, SPEEDS[speed].ms);
    syncPlay();
  }
  function stop() {
    clearInterval(timer);
    timer = null;
    syncPlay();
  }
  function syncPlay() {
    playBtn.textContent = timer ? "❚❚ pause" : "▶▶ play";
    playBtn.setAttribute("aria-pressed", timer ? "true" : "false");
  }

  return { bar, go, stop, step: () => step };
}

/*
  The 4 × N card grid. `cols` are the column headers; `cellView(s, c)` returns
  { text, cls, label } for a cell; clicking calls `onEdit(s, c)`.
*/
function cardGrid({ cols, cellView, onEdit }) {
  const wrap = h("div", { class: "rv-grid-wrap" });
  const grid = h("div", { class: "rv-grid", role: "grid", style: `--cols:${cols.length}` });
  wrap.append(grid);
  const cells = [];

  grid.append(h("span", { class: "rv-gh" }));
  cols.forEach(c => grid.append(h("span", { class: "rv-gh mono", text: c })));
  for (let s = 0; s < 4; s++) {
    grid.append(h("span", { class: "rv-gs" }, suitSpan(s)));
    cells.push(cols.map((_, c) => {
      const b = h("button", { type: "button", class: "rv-cell mono", onclick: () => onEdit(s, c) });
      grid.append(b);
      return b;
    }));
  }

  return {
    el: wrap,
    paint(extra = () => "") {
      for (let s = 0; s < 4; s++) for (let c = 0; c < cols.length; c++) {
        const v = cellView(s, c);
        const b = cells[s][c];
        b.textContent = v.text;
        b.className = `rv-cell mono ${isRed(s) ? "rv-red" : "rv-blk"} ${v.cls || ""} ${extra(s, c)}`;
        b.setAttribute("aria-label", v.label);
      }
    },
    setColClass(fn) {
      grid.querySelectorAll(".rv-gh").forEach((g, i) => { g.className = "rv-gh mono " + (i ? fn(i - 1) : ""); });
    }
  };
}

function header(title, hint) {
  const verdict = h("span", { class: "rv-verdict mono" });
  return {
    el: h("div", { class: "rv-head" },
      h("span", { class: "rv-title" }, title),
      h("span", { class: "rv-hint" }, hint),
      verdict),
    verdict
  };
}

function setVerdict(el, kind, text) {
  el.className = `rv-verdict mono ${kind ? "rv-v-" + kind : ""}`;
  el.textContent = text;
}

/* ------------------------------------------------------ backtracking -- */

function mountBacktrack(el) {
  const max = Number(el.dataset.max || 3);
  let hand = parseCards(el.dataset.cards || "");
  let result, steps, exitAt, enterAt;

  const head = header("Brute-force backtracking", "click a card to add or remove it");
  const grid = cardGrid({
    cols: RANKS,
    cellView: (s, r) => {
      const node = currentNode();
      const left = node ? node.table[s][r] : hand[s][r];
      const total = hand[s][r];
      if (!total) return { text: "·", cls: "rv-zero", label: `${RANKS[r]}${SUITS[s]}: none` };
      if (left === 0) return { text: String(total), cls: "rv-used", label: `${RANKS[r]}${SUITS[s]}: all used` };
      return { text: String(left), label: `${RANKS[r]}${SUITS[s]}: ${left} left` };
    },
    onEdit: (s, r) => {
      hand[s][r] = hand[s][r] >= max ? 0 : hand[s][r] + 1;
      recompute();
    }
  });

  const tree = h("div", { class: "rv-tree", role: "list", "aria-label": "recursion tree" });
  const caption = h("p", { class: "rv-caption" });
  const stats = h("div", { class: "rv-stats mono" });
  const tp = transport(el, { count: () => steps.length, render, defaultSpeed: 2 });

  el.append(head.el, grid.el, caption, h("div", { class: "rv-stage" }, tree), stats, tp.bar);

  let cur = null;   // index into steps of the event being shown
  function currentNode() {
    if (cur === null) return null;
    return result.nodes[steps[cur].node];
  }

  function recompute() {
    tp.stop();
    result = backtrack(hand, { maxNodes: 300, maxCalls: 50000 });
    // Dead ends and solutions are known on entry; only a node that tried
    // melds and ran out needs its exit shown.
    steps = result.events.filter(e => e.type === "enter" || result.nodes[e.node].status === "fail");
    enterAt = new Map();
    exitAt = new Map();
    steps.forEach((e, i) => (e.type === "enter" ? enterAt : exitAt).set(e.node, i));
    buildTree();
    tp.go(0);
  }

  let rows = [];
  function buildTree() {
    tree.textContent = "";
    rows = result.nodes.map(n => {
      const badge = h("span", { class: "rv-badge mono" });
      const rep = n.seen ? h("span", {
        class: "rv-badge rv-b-rep mono",
        title: `This exact leftover table was already explored ${n.seen} time${n.seen > 1 ? "s" : ""}. Backtracking does it all again.`
      }, `↺ repeat`) : null;
      const label = n.meld ? meldChip(n.meld) : h("span", { class: "rv-meld rv-root mono" }, `start · ${n.left} cards`);
      const row = h("div", { class: "rv-row", role: "listitem", style: `--d:${n.depth}` },
        n.depth ? h("span", { class: "rv-elbow", "aria-hidden": "true" }, "└") : null,
        label, badge, rep);
      tree.append(row);
      return { row, badge };
    });
  }

  function render(step) {
    cur = step === 0 ? null : step - 1;
    const shownEnter = n => enterAt.get(n.id) <= cur;
    let repeats = 0;

    result.nodes.forEach((n, i) => {
      const { row, badge } = rows[i];
      const visible = cur !== null && shownEnter(n);
      row.hidden = !visible;
      if (!visible) return;
      if (n.seen) repeats++;
      const exited = exitAt.has(n.id) && exitAt.get(n.id) <= cur;
      let st = "open";
      if (n.status === "dead" || (n.status === "solved" && n.left === 0)) st = n.status;
      else if (n.status === "fail" && exited) st = "fail";
      else if (n.status === "solved" && step === steps.length) st = "solved";
      row.className = `rv-row rv-s-${st}${steps[cur]?.node === n.id ? " rv-current" : ""}`;
      badge.textContent = {
        open: "",
        dead: `✕ ${n.left} left`,
        fail: "✕ all branches failed",
        solved: n.left === 0 ? "✓ all melded" : "✓"
      }[st];
    });

    const node = currentNode();
    const meldSet = new Set(node && node.meld ? meldCards(node.meld).map(([s, r]) => `${s}:${r}`) : []);
    grid.paint((s, r) => (meldSet.has(`${s}:${r}`) ? "rv-hit" : ""));

    // Keep the current row in view without scrolling the page.
    const row = node && rows[node.id].row;
    if (row) {
      const top = row.offsetTop;   // .rv-tree is the offset parent
      if (top < tree.scrollTop) tree.scrollTop = top - 8;
      else if (top + row.offsetHeight > tree.scrollTop + tree.clientHeight) tree.scrollTop = top + row.offsetHeight - tree.clientHeight + 8;
    } else {
      tree.scrollTop = 0;
    }

    caption.textContent = describeStep(step, node);
    const shownCalls = cur === null ? 0 : result.nodes.filter(shownEnter).length;
    stats.textContent = `calls ${shownCalls}${result.truncated ? ` (of ${result.calls}, tree shows the first ${result.nodes.length})` : ""} · repeated subproblems ${repeats}`;

    if (step < steps.length) setVerdict(head.verdict, "", cardCount(hand) ? "" : "empty table");
    else if (result.solvable === null) setVerdict(head.verdict, "bad", `gave up after ${result.calls.toLocaleString()} calls`);
    else if (result.solvable) setVerdict(head.verdict, "ok", `✓ solvable · ${result.calls} calls`);
    else setVerdict(head.verdict, "bad", `✕ not solvable · ${result.calls} calls`);
  }

  function describeStep(step, node) {
    if (step === 0) return `${cardCount(hand)} cards on the table. Press step or play to start searching.`;
    const ev = steps[step - 1];
    if (ev.type === "exit") return `Every meld with this card led to a dead end, so back up and try the next option one level up.`;
    if (!node.meld) return `Take the first card and try every set and run that contains it.`;
    const what = `Play ${meldLabel(node.meld)} as a ${node.meld.kind}.`;
    if (node.status === "solved" && node.left === 0) return `${what} No cards left. Every card is in a meld.`;
    if (node.status === "dead") return `${what} Only ${node.left} card${node.left === 1 ? "" : "s"} left, too few for a meld. Dead end.`;
    const rep = node.seen ? " This leftover table was already searched on another branch, and we search it again." : "";
    return `${what} ${node.left} cards left, so recurse on the first remaining card.${rep}`;
  }

  recompute();
}

function meldChip(m) {
  const chip = h("span", { class: `rv-meld mono rv-m-${m.kind}` });
  meldCards(m).forEach(([s, r], i) => {
    if (i) chip.append(" ");
    chip.append(h("span", { class: isRed(s) ? "rv-red" : "rv-blk", text: RANKS[r] + SUITS[s] }));
  });
  return chip;
}

/* ------------------------------------------------------------ sweeps -- */

function mountSweep(el, multi) {
  const max = Number(el.dataset.max || (multi ? 4 : 1));
  const sweep = multi ? sweepMultiDeck : sweepOneDeck;
  let grid = parseGrid(el.dataset.grid);
  let trace, splits;

  const head = header(multi ? "Multi-deck sweep" : "One-deck sweep",
    multi ? "click a card to change its count" : "click a card to add or remove it");

  const view = cardGrid({
    cols: COLUMNS,
    cellView: (s, c) => {
      const v = grid[s][c];
      const name = `${c === 0 ? "low " : c === 13 ? "high " : ""}${COLUMNS[c]}${SUITS[s]}`;
      return { text: v ? String(v) : "·", cls: v ? "" : "rv-zero", label: `${name}: ${v}` };
    },
    onEdit: (s, c) => {
      const next = grid[s][c] + 1 > max ? 0 : grid[s][c] + 1;
      grid[s][c] = next;
      // Both Ace columns are the same card: their total can't exceed max.
      if (c === 0 || c === 13) {
        const o = 13 - c;
        if (next + grid[s][o] > max) grid[s][o] = max - next;
      }
      recompute();
    }
  });

  const tiles = h("div", { class: "rv-tiles" });
  const caption = h("p", { class: "rv-caption" });
  const stage = h("div", { class: "rv-stage rv-flow" });
  const legend = h("p", { class: "rv-legend mono" }, multi
    ? "state per suit: number of runs of length 1 · 2 · 3+"
    : "state per suit: length of the current run (3+ once it could stop)");
  const tp = transport(el, { count: () => trace.columns.length, render, defaultSpeed: 1 });

  el.append(head.el, view.el, tiles, caption, stage, legend, tp.bar);

  function recompute() {
    tp.stop();
    trace = sweep(grid);
    const hand = gridToHand(grid);
    const all = aceSplits(hand);
    const current = String(grid.map(row => row[0]));
    splits = all.length <= MAX_TILES
      ? all.map(low => ({ low, valid: sweep(handToGrid(hand, low)).valid, current: String(low) === current }))
      : null;
    paintTiles(hand, all.length);
    tp.go(0);
  }

  function paintTiles(hand, total) {
    tiles.textContent = "";
    const aceSuits = [0, 1, 2, 3].filter(s => hand[s][0] > 0);
    if (!aceSuits.length) return;
    tiles.append(h("span", { class: "rv-tiles-label" }, "Ace splits:"));
    if (!splits) {
      tiles.append(h("span", { class: "rv-tiles-label" }, `${total} ways, too many to list`));
      return;
    }
    for (const sp of splits) {
      const label = aceSuits.map(s => {
        const lo = sp.low[s], hi = hand[s][0] - lo;
        return multi ? `${SUITS[s]}${lo}↓${hi}↑` : `${SUITS[s]}${lo ? "low" : "high"}`;
      }).join(" ");
      tiles.append(h("button", {
        type: "button",
        class: `rv-tile mono ${sp.valid ? "rv-t-ok" : "rv-t-bad"} ${sp.current ? "rv-t-cur" : ""}`,
        title: `${sp.valid ? "Sweeps" : "Fails"}. Click to place the Aces this way.`,
        "aria-pressed": sp.current ? "true" : "false",
        onclick: () => {
          for (let s = 0; s < 4; s++) {
            const aces = grid[s][0] + grid[s][13];
            grid[s][0] = sp.low[s];
            grid[s][13] = aces - sp.low[s];
          }
          recompute();
        }
      }, label));
    }
    const ok = splits.filter(s => s.valid).length;
    tiles.append(h("span", { class: `rv-tiles-label ${ok ? "rv-v-ok" : "rv-v-bad"}` },
      ok ? `table is solvable (${ok} of ${splits.length} work)` : "no split works, so the table is not solvable"));
  }

  function render(step) {
    const n = trace.columns.length;
    const colIdx = step === 0 ? -1 : step - 1;   // trace entry being shown
    const entry = colIdx >= 0 ? trace.columns[colIdx] : null;
    const scan = entry && !entry.end ? entry.col : -1;
    const swept = c => (entry && (entry.end || c < scan)) ? "rv-swept" : "";

    view.paint((s, c) => `${swept(c)} ${c === scan ? "rv-scan" : ""}`);
    view.setColClass(c => `${swept(c)} ${c === scan ? "rv-scan" : ""}`);

    stage.textContent = "";
    if (!entry) {
      stage.append(flow([], [{ state: initialState(), from: [], via: ["start"] }], [], true));
      caption.textContent = "Start before the first column with no runs anywhere. Each step processes one column.";
    } else {
      stage.append(flow(entry.incoming, entry.outgoing, entry.killed, false));
      caption.textContent = describeColumn(entry);
    }

    if (step < n) setVerdict(head.verdict, "", "");
    else if (trace.valid) setVerdict(head.verdict, "ok", "✓ this Ace split sweeps");
    else setVerdict(head.verdict, "bad", "✕ this Ace split fails");
  }

  const initialState = () => (multi ? [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]] : [0, 0, 0, 0]);

  function describeColumn(e) {
    const merges = e.outgoing.filter(o => o.from.length > 1).length;
    const tally = `${e.incoming.length} state${e.incoming.length === 1 ? "" : "s"} in → ${e.outgoing.length} out` +
      (e.killed.length ? `, ${e.killed.length} option${e.killed.length === 1 ? "" : "s"} killed` : "") +
      (merges ? `, ${merges} merge${merges === 1 ? "" : "s"}` : "") + ".";
    if (e.end) {
      return `Past the last column, every run has to finish at 0 or 3+. ${tally}` +
        (e.outgoing.length ? " At least one path made it through." : " No path made it through.");
    }
    const cards = [0, 1, 2, 3].flatMap(s => grid[s][e.col] ? [`${grid[s][e.col] > 1 ? grid[s][e.col] + "×" : ""}${COLUMNS[e.col]}${SUITS[s]}`] : []);
    const where = `Column ${e.col === 0 ? "low A" : e.col === 13 ? "high A" : COLUMNS[e.col]}`;
    if (!cards.length) {
      return `${where}: no cards. Any run of 1 or 2 is cut short here. ${tally}`;
    }
    return `${where}: ${cards.join(" ")}. Each card either joins a set or goes to its suit's run. ${tally}` +
      (merges ? " Merged states are only searched once from here on." : "");
  }

  /* Incoming chips | edges | outgoing + killed chips. */
  function flow(incoming, outgoing, killed, initial) {
    const left = h("div", { class: "rv-col" });
    const right = h("div", { class: "rv-col" });
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", "rv-edges");
    svg.setAttribute("aria-hidden", "true");

    const inChips = incoming.slice(0, MAX_CHIPS).map(st => {
      const c = stateChip(st);
      left.append(c);
      return c;
    });
    if (incoming.length > MAX_CHIPS) left.append(h("div", { class: "rv-more" }, `+${incoming.length - MAX_CHIPS} more`));
    if (!incoming.length && !initial) left.append(h("div", { class: "rv-more" }, "no states left"));

    const outChips = outgoing.slice(0, MAX_CHIPS).map(o => {
      const c = stateChip(o.state, o);
      right.append(c);
      return c;
    });
    if (outgoing.length > MAX_CHIPS) right.append(h("div", { class: "rv-more" }, `+${outgoing.length - MAX_CHIPS} more`));

    // Kills, grouped by reason so a column doesn't list 20 copies.
    const groups = new Map();
    for (const k of killed) {
      const g = groups.get(k.reason) || { from: [], reason: k.reason, n: 0 };
      if (!g.from.includes(k.from)) g.from.push(k.from);
      g.n++;
      groups.set(k.reason, g);
    }
    const killChips = [...groups.values()].slice(0, MAX_CHIPS).map(g => {
      const c = h("div", { class: "rv-chip rv-dead mono", title: g.reason },
        h("span", { class: "rv-x" }, "✕ "), g.reason, g.n > 1 ? h("span", { class: "rv-sub" }, ` ×${g.n}`) : null);
      right.append(c);
      return { el: c, from: g.from };
    });
    if (groups.size > MAX_CHIPS) right.append(h("div", { class: "rv-more" }, `+${groups.size - MAX_CHIPS} more killed`));

    const mid = h("div", { class: "rv-mid" }, svg);
    const box = h("div", { class: initial ? "rv-flowbox rv-initial" : "rv-flowbox" }, left, mid, right);

    // Edges need real positions; draw once the chips are laid out.
    requestAnimationFrame(() => {
      if (!box.isConnected) return;
      const top = box.getBoundingClientRect().top;
      const yOf = c => { const r = c.getBoundingClientRect(); return r.top - top + r.height / 2; };
      const height = box.clientHeight;
      svg.setAttribute("viewBox", `0 0 100 ${height}`);
      svg.setAttribute("preserveAspectRatio", "none");
      svg.style.height = height + "px";
      const line = (a, b, cls) => {
        const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
        const ya = yOf(a), yb = yOf(b);
        p.setAttribute("d", `M0 ${ya} C50 ${ya} 50 ${yb} 100 ${yb}`);
        p.setAttribute("class", cls);
        p.setAttribute("vector-effect", "non-scaling-stroke");
        svg.append(p);
      };
      outgoing.slice(0, MAX_CHIPS).forEach((o, i) => {
        for (const f of o.from) if (inChips[f]) line(inChips[f], outChips[i], o.from.length > 1 ? "rv-e rv-e-merge" : "rv-e");
      });
      for (const k of killChips) for (const f of k.from) if (inChips[f]) line(inChips[f], k.el, "rv-e rv-e-dead");
    });

    return box;
  }

  function stateChip(st, out) {
    const chip = h("div", { class: "rv-chip mono" });
    if (multi) {
      st.forEach((v, s) => chip.append(h("span", { class: "rv-suit" }, suitSpan(s),
        v.map((n, i) => h("span", { class: `rv-n ${n ? "rv-n-on" : ""}`, title: `${n} run${n === 1 ? "" : "s"} of length ${["1", "2", "3+"][i]}` }, String(n))))));
    } else {
      st.forEach((n, s) => chip.append(h("span", { class: `rv-suit ${n ? "" : "rv-dimn"}` }, suitSpan(s), n >= 3 ? "3+" : String(n))));
    }
    if (out) {
      if (out.from.length > 1) {
        chip.classList.add("rv-merged");
        chip.append(h("span", { class: "rv-badge rv-b-merge" }, `⇉ merged ×${out.from.length}`));
      }
      const ways = [...new Set(out.via)];
      if (ways[0] && ways[0] !== "start" && ways[0] !== "empty" && ways[0] !== "end" && ways[0] !== "carry on") {
        chip.title = "via " + ways.join("\nor ");
        chip.append(h("span", { class: "rv-via" }, ways[0] + (ways.length > 1 ? ` (+${ways.length - 1})` : "")));
      }
    } else {
      chip.title = multi ? "" : oneDeckStateLabel(st);
    }
    return chip;
  }

  recompute();
}

export function mountAll(root = document) {
  root.querySelectorAll(".rummy-viz").forEach(mountRummyViz);
}
