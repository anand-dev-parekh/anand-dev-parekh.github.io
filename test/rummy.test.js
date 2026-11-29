import test from "node:test";
import assert from "node:assert/strict";
import { rng } from "../assets/js/raft/core.js";
import {
  parseCards, parseGrid, gridToHand, backtrack, sweepOneDeck, sweepMultiDeck,
  solveBySweep, emptyHand, cardCount
} from "../assets/js/rummy/solver.js";

const solvesBT = cards => backtrack(parseCards(cards)).solvable;
const solvesSweep = cards => solveBySweep(parseCards(cards)).solvable;

test("simple melds", () => {
  for (const f of [solvesBT, solvesSweep]) {
    assert.equal(f(""), true);
    assert.equal(f("7H 7D 7S"), true);
    assert.equal(f("4H 5H 6H"), true);
    assert.equal(f("AH 2H 3H"), true);          // low Ace
    assert.equal(f("QH KH AH"), true);          // high Ace
    assert.equal(f("KH AH 2H"), false);         // no wrap-around
    assert.equal(f("7H 7H 7S"), false);         // a set needs different suits
    assert.equal(f("4H 5H"), false);
    assert.equal(f("4H 5H 6H 7S"), false);
    assert.equal(f("4H 5H 6H 7H 8H 9H"), true);
    assert.equal(f("AH 2H 3H QH KH AH"), true); // two Aces, one each way
  }
});

test("the post's grids", () => {
  // One deck: 7♠ 8♠ is a run of 2 with nothing to finish it.
  const one = parseGrid("00010000000000/00010011000000/00010000000000/01110000000000");
  assert.equal(sweepOneDeck(one).valid, false);
  assert.equal(backtrack(gridToHand(one)).solvable, false);

  // Adding 9♠ fixes it.
  const fixed = parseGrid("00010000000000/00010011100000/00010000000000/01110000000000");
  assert.equal(sweepOneDeck(fixed).valid, true);
  assert.equal(backtrack(gridToHand(fixed)).solvable, true);

  // Multi deck example.
  const multi = parseGrid("00020000000000/00020011103000/00020000003000/01120000003000");
  assert.equal(sweepMultiDeck(multi).valid, true);
  assert.equal(backtrack(gridToHand(multi)).solvable, true);
});

/*
  Build a table out of 1–3 random melds (so it is solvable), then half the
  time nudge one card in or out (so it usually isn't). Melds stay inside a
  window of 6 ranks, so they overlap and the solvers have real choices.
*/
function randomHand(random, maxCopies) {
  const t = emptyHand();
  const pick = n => Math.floor(random() * n);
  const r0 = pick(13);
  const rank = () => (r0 + pick(6)) % 13;
  const fits = cards => cards.every(([s, r]) => t[s][r] < maxCopies);
  const melds = 1 + pick(3);
  for (let m = 0, tries = 0; m < melds && tries < 50; tries++) {
    let cards;
    if (random() < 0.5) {
      const r = rank();
      const suits = [0, 1, 2, 3].sort(() => random() - 0.5).slice(0, 3 + pick(2));
      cards = suits.map(s => [s, r]);
    } else {
      const s = pick(4), len = 3 + pick(3);
      const start = Math.min(r0 + pick(3), 14 - len);  // positions: 0 = low A … 13 = high A
      cards = [];
      for (let q = start; q < start + len; q++) cards.push([s, q === 13 ? 0 : q]);
    }
    if (!fits(cards)) continue;
    for (const [s, r] of cards) t[s][r]++;
    m++;
  }
  if (random() < 0.5) {
    const s = pick(4), r = rank();
    if (t[s][r] > 0 && random() < 0.5) t[s][r]--;
    else if (t[s][r] < maxCopies) t[s][r]++;
  }
  return t;
}

test("one-deck: backtracking and both sweeps agree", () => {
  const random = rng(7);
  let yes = 0, no = 0;
  for (let i = 0; i < 400; i++) {
    const hand = randomHand(random, 1);
    const bt = backtrack(hand).solvable;
    assert.equal(solveBySweep(hand, sweepOneDeck).solvable, bt, JSON.stringify(hand));
    assert.equal(solveBySweep(hand, sweepMultiDeck).solvable, bt, JSON.stringify(hand));
    if (bt) yes++; else no++;
  }
  assert.ok(yes > 60 && no > 60, `unbalanced samples (${yes} yes / ${no} no)`);
});

test("multi-deck: backtracking and the multi sweep agree", () => {
  const random = rng(11);
  let yes = 0, no = 0;
  for (let i = 0; i < 400; i++) {
    const hand = randomHand(random, 3);
    const bt = backtrack(hand).solvable;
    assert.equal(solveBySweep(hand).solvable, bt, JSON.stringify(hand));
    if (bt) yes++; else no++;
  }
  assert.ok(yes > 60 && no > 60, `unbalanced samples (${yes} yes / ${no} no)`);
});

test("trace sanity", () => {
  const grid = parseGrid("00010000000000/00010011100000/00010000000000/01110000000000");
  for (const sweep of [sweepOneDeck, sweepMultiDeck]) {
    const { columns } = sweep(grid);
    assert.equal(columns.length, 15);
    for (const c of columns) {
      for (const k of c.killed) assert.ok(k.reason, "killed state without a reason");
      for (const o of c.outgoing) {
        assert.ok(o.from.length >= 1);
        for (const f of o.from) assert.ok(f < c.incoming.length);
      }
    }
    for (let j = 1; j < columns.length; j++) {
      assert.equal(columns[j].incoming.length, columns[j - 1].outgoing.length);
    }
  }

  const bt = backtrack(parseCards("4H 5H 6H 7H 8H 9H 10H JH QH KS"));
  const enters = bt.events.filter(e => e.type === "enter").length;
  const exits = bt.events.filter(e => e.type === "exit").length;
  assert.equal(enters, bt.nodes.length);
  assert.equal(exits, bt.nodes.length);
  assert.ok(bt.nodes.some(n => n.seen > 0), "a long run should revisit a leftover table");
  for (const n of bt.nodes) if (n.parent !== null) assert.ok(n.parent < n.id);
  assert.equal(cardCount(bt.nodes[0].table), 10);
});
