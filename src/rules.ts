/**
 * The game's rules, with no DOM, no canvas and no camera, so they can be unit-tested and driven by the bot.
 *
 * Everything is in screen space: x 0..1 left to right, y 0..1 top to bottom. Distances are measured in screen
 * heights (x offsets are multiplied by the aspect), so a cut feels the same on a wide or a tall screen.
 *
 * 《切烦恼》: worry cards are tossed up from the bottom of the screen. The player swipes a blade (their index
 * fingertip) through them. A cut needs the blade to *travel fast enough* and the segment it travelled this frame
 * to cross the card. A few "good thing" cards are mixed in and must be left alone.
 */

import { Bag, GOOD_THINGS as GOOD_WORDS, THEMES, WORRIES as WORRY_LIST } from './words';

/** Re-exported so the rest of the game (and the tests) have one place to read the banks from. */
export { GOOD_WORDS as GOOD_THINGS, WORRY_LIST as WORRIES };

export const GOOD_HIT_TEXT = '这个别切！';

export type Phase = 'title' | 'play' | 'results';
export type Kind = 'worry' | 'good';

export interface Card {
  id: number;
  kind: Kind;
  /** The word on the card. */
  text: string;
  /** The comfort line that floats up when a worry is cut. */
  comfort: string;
  /** Centre, screen space. */
  x: number;
  y: number;
  /** Screen heights per second (vx is in screen widths per second). */
  vx: number;
  vy: number;
  /** Half extents in screen heights. */
  hw: number;
  hh: number;
  /** Rotation in radians, and how fast it turns. */
  rot: number;
  vrot: number;
  age: number;
  /** Palette index and size factor, so a card keeps its look for its whole life. */
  tint: number;
  scale: number;
}

export interface World {
  phase: Phase;
  /** Seconds into the current round. */
  time: number;
  roundS: number;
  score: number;
  /** Worries cut this round. */
  cut: number;
  /** Good things cut by mistake. */
  goodCut: number;
  /** Worries that fell off the bottom uncut. */
  missed: number;
  /** Cuts in a row, each within COMBO_S of the last. */
  combo: number;
  bestCombo: number;
  lastCutT: number;
  /** How many of each worry were cut, for "切得最多的烦恼". */
  tally: Record<string, number>;
  cards: Card[];
  nextId: number;
  spawnIn: number;
  /** Screen width / height, kept current by the renderer so cards fit a narrow phone. */
  aspect: number;
  rand: () => number;
  /** Shuffled bags, so a long round keeps finding new words instead of repeating the same few. */
  worryBag: Bag;
  goodBag: Bag;
}

/** One round lasts a minute. */
export const ROUND_S = 60;

/** Gravity, in screen heights per second squared. Gentle on purpose: cards hang in the air long enough to read. */
const GRAVITY = 1.05;

/**
 * The blade must move at least this fast to cut, in screen heights per second. Measured on the fingertip, so a
 * slow drift across a card does nothing: you have to actually swing. Tune this first if the game feels too
 * strict or too loose with a real webcam.
 */
export const CUT_SPEED = 1.1;

/** A cut this soon after the last one keeps the combo going. */
export const COMBO_S = 2.4;

/** Points for one worry, before the combo multiplier. */
export const POINTS = 10;
/** Points lost for cutting a good thing. The score never goes below zero. */
export const GOOD_PENALTY = 15;

/** Seconds between tosses at the start and at the end of a round. */
const SPAWN_EVERY: [number, number] = [1.5, 0.85];
/** Chance that a toss includes one good thing (never more than one per toss). */
const GOOD_CHANCE = 0.16;
/** Base font size in screen heights, before the card's own size factor. */
export const BASE_FONT = 0.05;

/** Small deterministic PRNG, so `?seed=` reproduces a round exactly in tests and captures. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createWorld(seed = Date.now(), roundS = ROUND_S, aspect = 16 / 9): World {
  const rand = mulberry32(seed);
  return {
    phase: 'title', time: 0, roundS, score: 0, cut: 0, goodCut: 0, missed: 0,
    combo: 0, bestCombo: 0, lastCutT: -99, tally: {}, cards: [], nextId: 1, spawnIn: 0, aspect,
    rand,
    worryBag: new Bag(WORRY_LIST, rand),
    goodBag: new Bag(GOOD_WORDS, rand),
  };
}

export function startRound(w: World) {
  w.phase = 'play';
  w.time = 0; w.score = 0; w.cut = 0; w.goodCut = 0; w.missed = 0;
  w.combo = 0; w.bestCombo = 0; w.lastCutT = -99; w.tally = {};
  w.cards = []; w.spawnIn = 0.5;
}

/** How far into the round we are, 0..1. Difficulty rides on this. */
export function progress(w: World): number {
  return Math.min(1, Math.max(0, w.time / w.roundS));
}

/** The combo multiplier: 1 for the first cut, +0.2 for each cut in a row, capped at 3. */
export function multiplier(combo: number): number {
  return 1 + Math.min(Math.max(combo - 1, 0), 10) * 0.2;
}

/** Card size in screen heights, from the length of the word. CJK glyphs are square, so this is a fair estimate. */
function cardSize(text: string, scale: number): { hw: number; hh: number } {
  const fs = BASE_FONT * scale;
  const chars = [...text].reduce((n, ch) => n + (ch.charCodeAt(0) > 255 ? 1 : 0.58), 0);
  const w = chars * fs + fs * 1.5;
  const h = fs * 2.3;
  return { hw: w / 2, hh: h / 2 };
}

/** Tosses `count` cards up from the bottom. They fan out so they rarely overlap each other. */
function toss(w: World, count: number) {
  const slot = w.rand();
  const goodIndex = w.rand() < GOOD_CHANCE ? Math.floor(w.rand() * count) : -1;
  for (let i = 0; i < count; i++) {
    const kind: Kind = i === goodIndex ? 'good' : 'worry';
    let text: string, comfort = '';
    if (kind === 'good') {
      text = GOOD_WORDS[w.goodBag.next()];
    } else {
      const worry = WORRY_LIST[w.worryBag.next()];
      text = worry.word;
      // a worry's comfort line comes from its theme; which of the theme's lines is up to chance
      const lines = THEMES[worry.theme].comfort;
      comfort = lines[Math.floor(w.rand() * lines.length)];
    }
    const scale = 0.85 + w.rand() * 0.4;
    const { hw, hh } = cardSize(text, scale);
    // keep the whole card on screen, even on a narrow phone
    const maxHalf = Math.min(0.46, (w.aspect * 0.5 - 0.02) / 1);
    const fit = hw > maxHalf ? maxHalf / hw : 1;
    // spread the tosses across the width, jittered
    const lane = (slot + i / count + (w.rand() - 0.5) * 0.18) % 1;
    const x = 0.1 + lane * 0.8;
    // rise to somewhere in the upper half, so the card is readable for a good second
    const apex = 0.2 + w.rand() * 0.32;
    const rise = 1.06 - apex;
    const vy = -Math.sqrt(2 * GRAVITY * rise);
    const flight = (-2 * vy) / GRAVITY;
    w.cards.push({
      id: w.nextId++, kind, text, comfort,
      x, y: 1.06 + hh,
      vx: ((0.5 - lane) * 0.16 + (w.rand() - 0.5) * 0.06) * (1 / Math.max(1, flight * 0.5)),
      vy,
      hw: hw * fit, hh: hh * fit,
      rot: (w.rand() - 0.5) * 0.3,
      vrot: (w.rand() - 0.5) * 0.9,
      age: 0, tint: Math.floor(w.rand() * 6), scale: scale * fit,
    });
  }
}

/** Advances the world by dt seconds. Cards already in the air keep flying on the title and results screens. */
export function step(w: World, dt: number) {
  if (w.phase === 'play') {
    w.time += dt;
    if (w.time >= w.roundS) { w.phase = 'results'; w.time = w.roundS; }
  }
  const k = progress(w);
  // only a round in play tosses new cards: behind the title and results cards they would just be clutter
  if (w.phase === 'play') {
    w.spawnIn -= dt;
    if (w.spawnIn <= 0) {
      // one card at a time early, then two, then two or three
      const count = k < 0.3 ? 1 : k < 0.62 ? (w.rand() < 0.5 ? 2 : 1) : 2 + (w.rand() < 0.5 ? 1 : 0);
      toss(w, count);
      const base = SPAWN_EVERY[0] + (SPAWN_EVERY[1] - SPAWN_EVERY[0]) * k;
      w.spawnIn = base * (0.8 + w.rand() * 0.4);
    }
  }
  for (const c of w.cards) {
    c.age += dt;
    c.vy += GRAVITY * dt;
    c.x += c.vx * dt;
    c.y += c.vy * dt;
    c.rot += c.vrot * dt;
    // bounce softly off the side walls instead of leaving the screen
    const lim = c.hw / w.aspect;
    if (c.x < lim) { c.x = lim; c.vx = Math.abs(c.vx) * 0.6; }
    else if (c.x > 1 - lim) { c.x = 1 - lim; c.vx = -Math.abs(c.vx) * 0.6; }
  }
  // a worry that falls off the bottom only clears the combo: no lives, no penalty
  const gone = w.cards.filter((c) => c.y - c.hh > 1.06 && c.vy > 0);
  for (const c of gone) if (c.kind === 'worry' && w.phase === 'play') { w.missed++; w.combo = 0; }
  w.cards = w.cards.filter((c) => !(c.y - c.hh > 1.06 && c.vy > 0));
}

/** Distance from a point to a segment, in screen heights. */
export function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 1e-12 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * Does the blade segment a→b cross this card? Both are in screen heights (x already multiplied by the aspect).
 * The card is a rotated box, so the segment is rotated into the card's own frame and tested against its half
 * extents. `pad` makes the hit generous, which matters because tracking jitters by a few thousandths.
 */
export function segmentHitsCard(
  ax: number, ay: number, bx: number, by: number, c: Card, aspect: number, pad = 0.012,
): boolean {
  const cx = c.x * aspect, cy = c.y;
  const cos = Math.cos(-c.rot), sin = Math.sin(-c.rot);
  const rot = (x: number, y: number) => {
    const dx = x - cx, dy = y - cy;
    return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
  };
  const p = rot(ax, ay), q = rot(bx, by);
  const hw = c.hw + pad, hh = c.hh + pad;
  // Liang–Barsky: clip the segment against the box, a hit is a non-empty clipped range
  let t0 = 0, t1 = 1;
  const dx = q.x - p.x, dy = q.y - p.y;
  const edges: [number, number][] = [[-dx, p.x + hw], [dx, hw - p.x], [-dy, p.y + hh], [dy, hh - p.y]];
  for (const [den, num] of edges) {
    if (Math.abs(den) < 1e-12) { if (num < 0) return false; continue; }
    const t = num / den;
    if (den < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
    else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t0 <= t1;
}

export interface Cut {
  card: Card;
  /** Unit direction the blade was travelling, in screen heights. */
  dir: { x: number; y: number };
  /** Points this cut earned (negative for a good thing). */
  points: number;
  /** The combo after this cut. */
  combo: number;
}

/**
 * The blade moved from (x0, y0) to (x1, y1) this frame, taking dt seconds.
 * Cuts every card the segment crosses, if the blade was moving fast enough. Only counts during play.
 */
export function slice(w: World, x0: number, y0: number, x1: number, y1: number, dt: number): Cut[] {
  if (w.phase !== 'play' || dt <= 0) return [];
  const aspect = w.aspect;
  const ax = x0 * aspect, ay = y0, bx = x1 * aspect, by = y1;
  const len = Math.hypot(bx - ax, by - ay);
  if (len / dt < CUT_SPEED) return [];
  const dir = len > 1e-9 ? { x: (bx - ax) / len, y: (by - ay) / len } : { x: 1, y: 0 };
  const hits = w.cards.filter((c) => segmentHitsCard(ax, ay, bx, by, c, aspect));
  if (!hits.length) return [];
  const out: Cut[] = [];
  for (const card of hits) {
    w.cards = w.cards.filter((c) => c !== card);
    if (card.kind === 'worry') {
      w.combo = w.time - w.lastCutT < COMBO_S ? w.combo + 1 : 1;
      w.lastCutT = w.time;
      if (w.combo > w.bestCombo) w.bestCombo = w.combo;
      const points = Math.round(POINTS * multiplier(w.combo));
      w.score += points;
      w.cut++;
      w.tally[card.text] = (w.tally[card.text] ?? 0) + 1;
      out.push({ card, dir, points, combo: w.combo });
    } else {
      // a good thing: lose points, lose the combo, and say so (`|| 0` turns -0 into 0)
      const points = -Math.min(GOOD_PENALTY, w.score) || 0;
      w.score += points;
      w.goodCut++;
      w.combo = 0;
      out.push({ card, dir, points, combo: 0 });
    }
  }
  return out;
}

/** The worry cut most often this round, or null if none were cut. */
export function topWorry(w: World): { word: string; count: number } | null {
  let best: { word: string; count: number } | null = null;
  for (const [word, count] of Object.entries(w.tally)) if (!best || count > best.count) best = { word, count };
  return best;
}

/** A closing line for the results screen, picked by how many worries went. */
export function closingLine(cut: number): string {
  if (cut === 0) return '没关系，烦恼还在，但你已经在这儿了。';
  if (cut < 8) return '切掉几个，就算轻了一点。';
  if (cut < 20) return '今天切掉的，够你睡个好觉了。';
  if (cut < 35) return '手起刀落，烦恼少了一大半。';
  return '这一分钟，你把自己照顾得挺好。';
}
