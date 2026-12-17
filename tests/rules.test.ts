import { describe, expect, it } from 'vitest';
import {
  CUT_SPEED, GOOD_PENALTY, POINTS, ROUND_S, closingLine, createWorld, distToSegment, multiplier,
  segmentHitsCard, slice, startRound, step, topWorry, type Card, type World,
} from '../src/rules';

/** A card sitting still at (x, y), so a test can aim a blade at it. */
const card = (over: Partial<Card> = {}): Card => ({
  id: 999, kind: 'worry', text: '失眠', comfort: '今晚睡个好觉',
  x: 0.5, y: 0.5, vx: 0, vy: 0, hw: 0.1, hh: 0.05, rot: 0, vrot: 0, age: 1, tint: 0, scale: 1, ...over,
});

const world = (seed = 1, aspect = 1): World => {
  const w = createWorld(seed, ROUND_S, aspect);
  startRound(w);
  w.cards = [];
  w.spawnIn = 99; // no random tosses unless a test asks for them
  return w;
};

describe('blade geometry', () => {
  it('a segment through the middle of a card hits it', () => {
    expect(segmentHitsCard(0.3, 0.5, 0.7, 0.5, card(), 1)).toBe(true);
  });

  it('a segment that stops short, or passes above, misses', () => {
    expect(segmentHitsCard(0.3, 0.5, 0.38, 0.5, card(), 1)).toBe(false);
    expect(segmentHitsCard(0.3, 0.2, 0.7, 0.2, card(), 1)).toBe(false);
  });

  it('a fast blade can jump clean over a card between two frames and still cut it', () => {
    // the whole card sits between x = 0.4 and 0.6; neither end point is inside it
    const c = card();
    expect(segmentHitsCard(0.2, 0.5, 0.2, 0.5, c, 1)).toBe(false);
    expect(segmentHitsCard(0.2, 0.5, 0.8, 0.5, c, 1)).toBe(true);
  });

  it('a rotated card is hit where it actually is', () => {
    // turned a quarter: the box is now tall and narrow
    const c = card({ rot: Math.PI / 2 });
    expect(segmentHitsCard(0.5, 0.3, 0.5, 0.7, c, 1)).toBe(true);
    expect(segmentHitsCard(0.42, 0.3, 0.42, 0.7, c, 1)).toBe(false);
  });

  it('distance to a segment is zero on it and grows off it', () => {
    expect(distToSegment(0.5, 0.5, 0.3, 0.5, 0.7, 0.5)).toBeCloseTo(0);
    expect(distToSegment(0.5, 0.6, 0.3, 0.5, 0.7, 0.5)).toBeCloseTo(0.1);
  });
});

describe('cutting', () => {
  it('a slow drift across a card does not cut; a real swing does', () => {
    const w = world();
    w.cards = [card()];
    // 0.2 screen heights in 0.5 s = 0.4 heights/s, well under CUT_SPEED
    expect(slice(w, 0.4, 0.5, 0.6, 0.5, 0.5)).toHaveLength(0);
    expect(w.cards).toHaveLength(1);
    expect(w.score).toBe(0);
    // the same distance in 0.05 s = 4 heights/s
    const cuts = slice(w, 0.4, 0.5, 0.6, 0.5, 0.05);
    expect(cuts).toHaveLength(1);
    expect(w.cards).toHaveLength(0);
    expect(w.cut).toBe(1);
    expect(w.score).toBe(POINTS);
  });

  it('the speed threshold is measured in screen heights, so the same hand motion cuts on a wide screen but not a square one', () => {
    // 0.15 of the screen width in 0.2 s. On a square screen that is 0.75 heights/s (too slow);
    // on a 2:1 screen the same motion covers 1.5 heights/s (fast enough).
    const square = world(1, 1), wide = world(1, 2);
    square.cards = [card({ x: 0.5, hw: 0.2 })];
    wide.cards = [card({ x: 0.5, hw: 0.2 })];
    expect(slice(square, 0.35, 0.5, 0.5, 0.5, 0.2)).toHaveLength(0);
    expect(slice(wide, 0.35, 0.5, 0.5, 0.5, 0.2)).toHaveLength(1);
  });

  it('cutting a worry scores, counts and tallies it', () => {
    const w = world();
    w.cards = [card({ text: '拖延', comfort: '先做五分钟' })];
    const [c] = slice(w, 0.3, 0.5, 0.7, 0.5, 0.05);
    expect(c.points).toBe(POINTS);
    expect(c.card.comfort).toBe('先做五分钟');
    expect(w.cut).toBe(1);
    expect(w.tally['拖延']).toBe(1);
    expect(topWorry(w)).toEqual({ word: '拖延', count: 1 });
  });

  it('cuts in quick succession build a combo and a rising multiplier', () => {
    const w = world();
    w.cards = [card({ x: 0.3 })];
    slice(w, 0.2, 0.5, 0.4, 0.5, 0.05);
    w.time += 0.4;
    w.cards = [card({ x: 0.6, id: 1000 })];
    slice(w, 0.5, 0.5, 0.7, 0.5, 0.05);
    expect(w.combo).toBe(2);
    expect(w.bestCombo).toBe(2);
    expect(w.score).toBe(POINTS + Math.round(POINTS * multiplier(2)));
  });

  it('a pause longer than the combo window starts the combo again', () => {
    const w = world();
    w.cards = [card({ x: 0.3 })];
    slice(w, 0.2, 0.5, 0.4, 0.5, 0.05);
    w.time += 5;
    w.cards = [card({ x: 0.6, id: 1000 })];
    slice(w, 0.5, 0.5, 0.7, 0.5, 0.05);
    expect(w.combo).toBe(1);
  });

  it('one swing through two cards cuts both', () => {
    const w = world();
    w.cards = [card({ x: 0.35, id: 1 }), card({ x: 0.65, id: 2 })];
    expect(slice(w, 0.2, 0.5, 0.8, 0.5, 0.05)).toHaveLength(2);
    expect(w.cut).toBe(2);
    expect(w.combo).toBe(2);
  });

  it('cutting a good thing costs points and the combo, and never goes below zero', () => {
    const w = world();
    w.cards = [card({ kind: 'good', text: 'offer', comfort: '' })];
    const [c] = slice(w, 0.3, 0.5, 0.7, 0.5, 0.05);
    expect(c.card.kind).toBe('good');
    expect(c.points).toBe(0); // nothing to lose yet
    expect(w.goodCut).toBe(1);
    expect(w.cut).toBe(0);
    expect(w.combo).toBe(0);
    w.score = 40;
    w.cards = [card({ kind: 'good', text: '好运', comfort: '', id: 1000 })];
    expect(slice(w, 0.3, 0.5, 0.7, 0.5, 0.05)[0].points).toBe(-GOOD_PENALTY);
    expect(w.score).toBe(40 - GOOD_PENALTY);
  });

  it('nothing is cut outside play', () => {
    const w = createWorld(1, ROUND_S, 1);
    w.cards = [card()];
    expect(slice(w, 0.3, 0.5, 0.7, 0.5, 0.05)).toHaveLength(0);
  });
});

describe('the round', () => {
  it('the same seed gives the same round', () => {
    const a = createWorld(42), b = createWorld(42);
    startRound(a); startRound(b);
    for (let i = 0; i < 600; i++) { step(a, 1 / 60); step(b, 1 / 60); }
    expect(a.cards.map((c) => [c.text, c.x, c.y])).toEqual(b.cards.map((c) => [c.text, c.x, c.y]));
  });

  it('cards rise from the bottom, peak in the upper half and fall back', () => {
    const w = createWorld(7);
    startRound(w);
    let peak = 1;
    for (let i = 0; i < 240; i++) {
      step(w, 1 / 60);
      for (const c of w.cards) if (c.y < peak) peak = c.y;
    }
    expect(peak).toBeLessThan(0.6);
    expect(peak).toBeGreaterThan(0.05);
  });

  it('a worry that falls off the bottom only clears the combo', () => {
    const w = world();
    w.combo = 3;
    w.cards = [card({ y: 1.2, vy: 0.5 })];
    step(w, 1 / 60);
    expect(w.cards).toHaveLength(0);
    expect(w.missed).toBe(1);
    expect(w.combo).toBe(0);
    expect(w.score).toBe(0);
  });

  it('the round ends on time', () => {
    const w = createWorld(1, 2);
    startRound(w);
    for (let i = 0; i < 130; i++) step(w, 1 / 60);
    expect(w.phase).toBe('results');
  });

  it('the opening is gentle and the end is busier', () => {
    const early = createWorld(5, ROUND_S), late = createWorld(5, ROUND_S);
    startRound(early); startRound(late);
    late.time = ROUND_S * 0.9;
    const count = (w: World, secs: number) => {
      let n = 0;
      for (let i = 0; i < secs * 60; i++) { step(w, 1 / 60); n = Math.max(n, w.cards.length); }
      return n;
    };
    expect(count(late, 6)).toBeGreaterThan(count(early, 6));
  });

  it('good things show up, but only some of the time', () => {
    const w = createWorld(11);
    startRound(w);
    let good = 0, worry = 0;
    for (let i = 0; i < 60 * 40; i++) {
      step(w, 1 / 60);
      for (const c of w.cards) { if (c.kind === 'good') good++; else worry++; }
      w.cards = [];
    }
    expect(good).toBeGreaterThan(0);
    expect(good).toBeLessThan(worry);
  });

  it('cards stay on screen, even on a narrow phone', () => {
    const w = createWorld(3, ROUND_S, 0.46);
    startRound(w);
    for (let i = 0; i < 60 * 20; i++) {
      step(w, 1 / 60);
      for (const c of w.cards) {
        expect(c.x - c.hw / w.aspect).toBeGreaterThan(-0.001);
        expect(c.x + c.hw / w.aspect).toBeLessThan(1.001);
      }
    }
  });

  it('every worry has a comfort line, and the closing line changes with the score', () => {
    const w = world();
    w.cards = [card()];
    slice(w, 0.3, 0.5, 0.7, 0.5, 0.05);
    expect(w.cards).toHaveLength(0);
    expect(closingLine(0)).not.toBe(closingLine(30));
  });
});

describe('cut speed threshold', () => {
  it('is a speed a seated person can reach with a small wave', () => {
    expect(CUT_SPEED).toBeGreaterThan(0.5);
    expect(CUT_SPEED).toBeLessThan(2);
  });
});

describe('the word bank', () => {
  it('has at least a thousand worries and a hundred good things, all distinct', async () => {
    const { WORRIES, GOOD_THINGS } = await import('../src/words');
    expect(WORRIES.length).toBeGreaterThanOrEqual(1000);
    expect(new Set(WORRIES.map((w) => w.word)).size).toBe(WORRIES.length);
    expect(GOOD_THINGS.length).toBeGreaterThanOrEqual(100);
    expect(new Set(GOOD_THINGS).size).toBe(GOOD_THINGS.length);
  });

  it('every worry has a comfort line to float up', async () => {
    const { THEMES, WORRIES } = await import('../src/words');
    for (const w of WORRIES) expect(THEMES[w.theme].comfort.length).toBeGreaterThan(0);
  });

  it('the shuffled bag shows every word once before repeating any', async () => {
    const { WORRIES } = await import('../src/words');
    const { mulberry32 } = await import('../src/rules');
    const { Bag } = await import('../src/words');
    const bag = new Bag(WORRIES, mulberry32(7));
    const first = Array.from({ length: WORRIES.length }, () => bag.next());
    expect(new Set(first).size).toBe(WORRIES.length);
  });

  it('the original fifteen worries are all still there', async () => {
    const { WORRIES } = await import('../src/words');
    const words = new Set(WORRIES.map((w) => w.word));
    for (const w of ['失眠', '失业', '焦虑', '内耗', '拖延', '熬夜', '加班', '孤独', '自我怀疑', '想太多', '被催婚', '没钱', '投简历没回音', '比较', '疲惫']) {
      expect(words.has(w), w).toBe(true);
    }
  });
});
