/*
  The three algorithms from the rummy post, written so they can be watched.

  Each one returns its answer plus a trace — a list of plain objects that say
  what the algorithm did, in order. The widgets in viz.js only replay traces;
  none of the game logic lives in the DOM layer, and all of it runs in Node so
  test/rummy.test.js can check the three against each other.

  Two table shapes:
    - a *hand* table, 4 suits × 13 ranks (A, 2, …, K): how many copies of each
      card are on the table. Backtracking works on this directly.
    - a *grid*, 4 suits × 14 columns (low A, 2, …, K, high A): the same cards
      with every Ace already placed low or high. The sweeps work on this, one
      grid per way of splitting the Aces.
*/

export const SUITS = ["♥", "♠", "♣", "♦"];
export const SUIT_LETTERS = ["H", "S", "C", "D"];
export const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];
export const COLUMNS = ["A", ...RANKS.slice(1), "A"];

/* ------------------------------------------------------------- tables -- */

export function emptyHand() {
  return SUITS.map(() => RANKS.map(() => 0));
}

export function emptyGrid() {
  return SUITS.map(() => COLUMNS.map(() => 0));
}

export function cloneTable(t) {
  return t.map(row => row.slice());
}

/* "4H 4S 10D AH QC" → hand table. Repeats mean extra copies. */
export function parseCards(text) {
  const t = emptyHand();
  for (const tok of String(text).trim().split(/[\s,]+/).filter(Boolean)) {
    const m = /^(A|K|Q|J|T|10|[2-9])([HSCD])$/i.exec(tok);
    if (!m) throw new Error(`bad card "${tok}"`);
    const rank = m[1].toUpperCase() === "T" ? "10" : m[1].toUpperCase();
    t[SUIT_LETTERS.indexOf(m[2].toUpperCase())][RANKS.indexOf(rank)]++;
  }
  return t;
}

/* "00010000000000/00010011000000/…" (rows H, S, C, D) → grid. */
export function parseGrid(text) {
  const rows = String(text).trim().split(/[\s/]+/).filter(Boolean);
  if (rows.length !== 4) throw new Error("grid needs 4 rows");
  return rows.map(r => {
    if (r.length !== 14 || /[^0-9]/.test(r)) throw new Error(`bad grid row "${r}"`);
    return [...r].map(Number);
  });
}

export function cardCount(t) {
  let n = 0;
  for (const row of t) for (const c of row) n += c;
  return n;
}

/* A grid back to the cards it holds: both Ace columns are the same card. */
export function gridToHand(g) {
  return g.map(row => [row[0] + row[13], ...row.slice(1, 13)]);
}

/* Place `low[s]` of suit s's Aces low and the rest high. */
export function handToGrid(t, low) {
  return t.map((row, s) => [low[s], ...row.slice(1), row[0] - low[s]]);
}

/* Every way to split the Aces: low[s] ranges over 0..aces of suit s. */
export function aceSplits(t) {
  const out = [[]];
  for (let s = 0; s < 4; s++) {
    const next = [];
    for (const p of out) for (let k = 0; k <= t[s][0]; k++) next.push([...p, k]);
    out.length = 0;
    out.push(...next);
  }
  return out;
}

export function cardLabel(s, r) {
  return RANKS[r] + SUITS[s];
}

const tableKey = t => t.map(row => row.join(",")).join("|");

/* ------------------------------------------------------ backtracking -- */

/*
  Exactly the post's brute force. Base cases: no cards left (valid), fewer
  than 3 left (dead). Otherwise take the first card c and try every set and
  every run that contains it, recursing on whatever is left.

  "First" is rank-major (all the Aces, then all the 2s, …) so the tree reads
  the way you would scan the table.

  Melds are found per *card*, not per copy, so with duplicates the same meld
  is never tried twice from one node.
*/
function firstCard(t) {
  for (let r = 0; r < 13; r++) for (let s = 0; s < 4; s++) if (t[s][r] > 0) return [s, r];
  return null;
}

/* Runs live on 14 positions: 0 = low A, 1..12 = 2..K, 13 = high A. */
const posRank = p => (p === 13 ? 0 : p);

function meldsWith(t, s, r) {
  const melds = [];

  // Sets: c plus 2 or 3 cards of the same rank in other suits.
  const others = [0, 1, 2, 3].filter(o => o !== s && t[o][r] > 0);
  const pick = (from, k, acc) => {
    if (acc.length === k) { melds.push({ kind: "set", rank: r, suits: [s, ...acc].sort() }); return; }
    for (let i = from; i < others.length; i++) pick(i + 1, k, [...acc, others[i]]);
  };
  pick(0, 2, []);
  pick(0, 3, []);

  // Runs: every window of 3..13 positions in suit s that covers c and whose
  // cards are all on the table. An Ace covers position 0 and position 13.
  const positions = r === 0 ? [0, 13] : [r];
  const seen = new Set();
  for (const p of positions) {
    for (let start = Math.max(0, p - 12); start <= p; start++) {
      for (let len = 3; len <= 13 && start + len <= 14; len++) {
        if (start + len - 1 < p) continue;
        let ok = true;
        for (let q = start; q < start + len; q++) {
          if (t[s][posRank(q)] < 1) { ok = false; break; }
        }
        if (!ok) continue;
        const id = `${start}:${len}`;
        if (seen.has(id)) continue;
        seen.add(id);
        melds.push({ kind: "run", suit: s, start, len });
      }
    }
  }
  return melds;
}

export function meldCards(m) {
  if (m.kind === "set") return m.suits.map(s => [s, m.rank]);
  const out = [];
  for (let q = m.start; q < m.start + m.len; q++) out.push([m.suit, posRank(q)]);
  return out;
}

export function meldLabel(m) {
  if (m.kind === "set") return m.suits.map(s => RANKS[m.rank] + SUITS[s]).join(" ");
  const cards = meldCards(m);
  const a = cards[0], b = cards[cards.length - 1];
  if (cards.length <= 4) return cards.map(([s, r]) => cardLabel(s, r)).join(" ");
  return `${cardLabel(a[0], a[1])}…${cardLabel(b[0], b[1])}`;
}

/*
  Returns { solvable, calls, truncated, nodes, events }.
    nodes:  { id, parent, depth, meld, key, left, status, seen, table }
            status ∈ "solved" | "dead" | "fail" | "open"
            seen   = how many earlier nodes had this exact leftover table
    events: { type: "enter" | "exit", node }, in DFS order.
  The search stops at the first solution, like the real thing. Recording stops
  after maxNodes; counting stops (and the answer is unknown) after maxCalls.
*/
export function backtrack(table, opts = {}) {
  const maxNodes = opts.maxNodes ?? 400;
  const maxCalls = opts.maxCalls ?? 200000;
  const t = cloneTable(table);
  const nodes = [];
  const events = [];
  const seenKeys = new Map();
  let calls = 0;
  let truncated = false;
  let gaveUp = false;

  function visit(parent, depth, meld) {
    calls++;
    if (calls > maxCalls) { gaveUp = true; return false; }
    const key = tableKey(t);
    const seen = seenKeys.get(key) || 0;
    seenKeys.set(key, seen + 1);
    const left = cardCount(t);

    let node = null;
    if (nodes.length < maxNodes) {
      node = { id: nodes.length, parent, depth, meld, key, left, status: "open", seen, table: cloneTable(t) };
      nodes.push(node);
      events.push({ type: "enter", node: node.id });
    } else {
      truncated = true;
    }
    const finish = (status, ok) => {
      if (node) { node.status = status; events.push({ type: "exit", node: node.id }); }
      return ok;
    };

    if (left === 0) return finish("solved", true);
    if (left < 3) return finish("dead", false);

    const [s, r] = firstCard(t);
    for (const m of meldsWith(t, s, r)) {
      const cards = meldCards(m);
      for (const [ms, mr] of cards) t[ms][mr]--;
      const ok = visit(node ? node.id : null, depth + 1, m);
      for (const [ms, mr] of cards) t[ms][mr]++;
      if (ok) return finish("solved", true);
      if (gaveUp) return finish("fail", false);
    }
    return finish("fail", false);
  }

  const solvable = visit(null, 0, null);
  return { solvable: gaveUp ? null : solvable, calls, truncated, gaveUp, nodes, events };
}

/* ------------------------------------------------- one-deck sweep -- */

/*
  State: 4 numbers, the length of the current run in each suit, capped at 3
  ("3+") because a run of 3 and a run of 7 behave identically from here on —
  both may stop, both may continue. That cap is what lets paths merge.

  At each column every card either joins a set (3 or 4 suits at this rank)
  or goes to its suit's run (extending it, or starting one). A suit whose run
  is 1 or 2 and doesn't get a card here is a broken run: that path dies.
*/
const runLabel = n => (n >= 3 ? "3+" : String(n));
export const oneDeckStateLabel = st => st.map((n, s) => SUITS[s] + runLabel(n)).join(" ");

function subsets(items) {
  const out = [[]];
  for (const x of items) {
    const n = out.length;
    for (let i = 0; i < n; i++) out.push([...out[i], x]);
  }
  return out;
}

function brokenRuns(state, keeps) {
  const broken = [];
  for (let s = 0; s < 4; s++) if (!keeps[s] && (state[s] === 1 || state[s] === 2)) broken.push(s);
  return broken;
}

/* "♠♣ runs of 1 broken, ♥ run of 2 broken" */
function brokenReason(state, broken) {
  const parts = [];
  for (const len of [1, 2]) {
    const ss = broken.filter(s => state[s] === len);
    if (ss.length) parts.push(`${ss.map(s => SUITS[s]).join("")} run${ss.length > 1 ? "s" : ""} of ${len} broken`);
  }
  return parts.join(", ");
}

const cutShort = ss => `${ss.map(s => SUITS[s]).join("")} run${ss.length > 1 ? "s" : ""} cut short`;

/*
  Returns { valid, columns } where columns[j] describes column j:
    { col, incoming: [state], outgoing: [{ state, from: [i…], via: [label…] }],
      killed: [{ from: i, label, reason }] }
  plus a final { end: true, … } entry that checks no run is left at 1 or 2.
*/
export function sweepOneDeck(grid) {
  let frontier = [[0, 0, 0, 0]];
  const columns = [];

  for (let col = 0; col < 14; col++) {
    const present = [0, 1, 2, 3].filter(s => grid[s][col] > 0);
    const out = new Map();
    const killed = [];

    frontier.forEach((state, i) => {
      for (const set of subsets(present)) {
        if (set.length === 1 || set.length === 2) continue;
        const runs = present.filter(s => !set.includes(s));
        const keeps = [0, 1, 2, 3].map(s => runs.includes(s));
        const label = describeChoice(set, runs);
        const broken = brokenRuns(state, keeps);
        if (broken.length) { killed.push({ from: i, label, reason: brokenReason(state, broken) }); continue; }
        const next = state.map((n, s) => (keeps[s] ? Math.min(3, n + 1) : 0));
        addOut(out, next, i, label);
      }
    });

    columns.push({ col, incoming: frontier, outgoing: [...out.values()], killed });
    frontier = [...out.values()].map(o => o.state);
  }

  // After the last column, every run must have stopped at 0 or 3+.
  const out = new Map();
  const killed = [];
  frontier.forEach((state, i) => {
    const broken = brokenRuns(state, [false, false, false, false]);
    if (broken.length) killed.push({ from: i, label: "end", reason: brokenReason(state, broken) });
    else addOut(out, [0, 0, 0, 0], i, "end");
  });
  columns.push({ end: true, incoming: frontier, outgoing: [...out.values()], killed });

  return { valid: out.size > 0, columns };
}

function describeChoice(set, runs) {
  const parts = [];
  if (set.length) parts.push("set " + set.map(s => SUITS[s]).join(""));
  if (runs.length) parts.push("run " + runs.map(s => SUITS[s]).join(""));
  return parts.join(" · ") || "empty";
}

function addOut(out, state, from, label) {
  const key = String(state);
  let o = out.get(key);
  if (!o) { o = { state, from: [], via: [] }; out.set(key, o); }
  if (!o.from.includes(from)) o.from.push(from);
  o.via.push(label);
}

/* ------------------------------------------------ multi-deck sweep -- */

/*
  With duplicates a suit can carry several runs at once, so a suit's state is
  (n1, n2, n3): how many of its runs have length 1, length 2, and 3 or more.
  That's 12 numbers no matter how many decks are in play.

  At a column holding c[s] copies of each suit:
    1. pick x[s] ≤ c[s] cards per suit to go into sets. Any x is fine as long
       as it splits into sets of 3 or 4 different suits — which works exactly
       when some k has max(x) ≤ k and 3k ≤ Σx ≤ 4k.
    2. the other c[s] − x[s] cards of each suit go to runs. Every run of 1 or
       2 must take one (else it's broken); any number of 3+ runs may take one;
       leftover cards start new runs.
*/
export const multiStateLabel = st => st.map((v, s) => `${SUITS[s]}${v.join("·")}`).join(" ");

function setsSplit(x) {
  const total = x.reduce((a, b) => a + b, 0);
  if (total === 0) return true;
  const lo = Math.max(...x, Math.ceil(total / 4));
  return lo <= Math.floor(total / 3);
}

function forEachSetChoice(counts, fn) {
  const x = [0, 0, 0, 0];
  const rec = s => {
    if (s === 4) { if (setsSplit(x)) fn(x.slice()); return; }
    for (let k = 0; k <= counts[s]; k++) { x[s] = k; rec(s + 1); }
  };
  rec(0);
}

/* All ways one suit's runs can absorb r cards. Returns [{ next, label }] or a reason. */
function suitMoves([n1, n2, n3], r) {
  const must = n1 + n2;
  if (r < must) return { reason: `needs ${must - r} more to keep its short runs alive` };
  const moves = [];
  for (let e3 = 0; e3 <= Math.min(n3, r - must); e3++) {
    const fresh = r - must - e3;
    moves.push({ next: [fresh, n1, n2 + e3], e3, fresh });
  }
  return { moves };
}

export function sweepMultiDeck(grid) {
  const zero = () => [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]];
  let frontier = [zero()];
  const columns = [];

  for (let col = 0; col < 14; col++) {
    const counts = grid.map(row => row[col]);
    const out = new Map();
    const killed = [];

    frontier.forEach((state, i) => {
      // Putting no cards in sets is always allowed, so a state can only die
      // when some suit has more short runs than cards to extend them.
      const short = [0, 1, 2, 3].filter(s => counts[s] < state[s][0] + state[s][1]);
      if (short.length) {
        killed.push({ from: i, label: "short runs", reason: cutShort(short) });
        return;
      }
      forEachSetChoice(counts, x => {
        const per = [];
        for (let s = 0; s < 4; s++) {
          const m = suitMoves(state[s], counts[s] - x[s]);
          if (m.reason) return;   // these cards can't go to sets: a short run needs them
          per.push(m.moves);
        }
        // Cartesian product of each suit's options.
        const rec = (s, acc) => {
          if (s === 4) { addOut(out, acc.map(m => m.next), i, describeMulti(x, acc)); return; }
          for (const m of per[s]) rec(s + 1, [...acc, m]);
        };
        rec(0, []);
      });
    });

    columns.push({ col, incoming: frontier, outgoing: [...out.values()], killed });
    frontier = [...out.values()].map(o => o.state);
  }

  const out = new Map();
  const killed = [];
  frontier.forEach((state, i) => {
    const bad = [0, 1, 2, 3].filter(s => state[s][0] + state[s][1] > 0);
    if (bad.length) {
      killed.push({ from: i, label: "end", reason: cutShort(bad) });
    } else addOut(out, zero(), i, "end");
  });
  columns.push({ end: true, incoming: frontier, outgoing: [...out.values()], killed });

  return { valid: out.size > 0, columns };
}

function describeMulti(x, moves) {
  const parts = [];
  const setCards = x.reduce((a, b) => a + b, 0);
  if (setCards) parts.push("sets " + x.map((k, s) => (k ? SUITS[s] + (k > 1 ? "×" + k : "") : "")).join(""));
  const ext = moves.map((m, s) => (m.e3 ? `${SUITS[s]}+${m.e3}` : "")).filter(Boolean);
  if (ext.length) parts.push("extend 3+ " + ext.join(" "));
  const fresh = moves.map((m, s) => (m.fresh ? `${SUITS[s]}${m.fresh > 1 ? "×" + m.fresh : ""}` : "")).filter(Boolean);
  if (fresh.length) parts.push("new " + fresh.join(""));
  return parts.join(" · ") || "carry on";
}

/* ------------------------------------------------ whole-table answers -- */

/* Solvable iff some Ace split sweeps. Returns per-split results too. */
export function solveBySweep(hand, sweep = sweepMultiDeck) {
  const splits = aceSplits(hand).map(low => ({ low, valid: sweep(handToGrid(hand, low)).valid }));
  return { solvable: splits.some(s => s.valid), splits };
}
