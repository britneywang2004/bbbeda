// The thing this game asks for is the index fingertip (landmark 8), read every frame. These tests push synthetic
// hands through the real gesture engine and check that what comes out is the fingertip's continuous position, in
// mirrored selfie space, for both hands — and that a swing's speed is measured from the path, not from an event.
import { describe, expect, it } from 'vitest';
import {
  GestureEngine, LANDMARK, fromScreen, syntheticHand, SYNTHETIC_POSES as P, toScreen, type Region,
} from '../src/hand-gesture-kit';
import { CUT_SPEED } from '../src/rules';

const REGION: Region = { x0: 0.1, x1: 0.9, y0: 0.06, y1: 0.86 };
const DT = 1000 / 30;
const ASPECT = 16 / 9;

interface Tip { x: number; y: number; t: number }

/** Feeds a hand moving along a straight line through the engine; returns the fingertip's screen position per frame. */
function sweep(from: { x: number; y: number }, to: { x: number; y: number }, frames: number, handedness: 'Left' | 'Right'): Tip[] {
  const e = new GestureEngine();
  const tips: Tip[] = [];
  for (let i = 0; i < frames; i++) {
    const u = frames > 1 ? i / (frames - 1) : 0;
    // the path is given in screen space, so convert to camera space the same way the game does
    const target = fromScreen({ x: from.x + (to.x - from.x) * u, y: from.y + (to.y - from.y) * u }, REGION);
    const h = syntheticHand(target.x, target.y, P.open, { handedness, scale: 0.17, aspect: ASPECT });
    // put the index fingertip exactly on the path
    const tip = h.landmarks[LANDMARK.INDEX_TIP];
    h.landmarks = h.landmarks.map((p) => ({ x: p.x + target.x - tip.x, y: p.y + target.y - tip.y, z: p.z }));
    const f = e.update([h], i * DT);
    if (f.hands[0]) {
      const s = toScreen(f.hands[0].landmarks[LANDMARK.INDEX_TIP], REGION);
      tips.push({ x: s.x, y: s.y, t: f.t });
    }
  }
  return tips;
}

/** Tip speed over the last step, in screen heights per second, measured the way the game measures it. */
function speed(tips: Tip[]): number {
  const a = tips.at(-2)!, b = tips.at(-1)!;
  return Math.hypot((b.x - a.x) * ASPECT, b.y - a.y) / ((b.t - a.t) / 1000);
}

describe('the fingertip blade', () => {
  for (const hand of ['Left', 'Right'] as const) {
    it(`${hand} hand: the fingertip follows the path it was moved along`, () => {
      const tips = sweep({ x: 0.2, y: 0.5 }, { x: 0.8, y: 0.5 }, 12, hand);
      expect(tips.length).toBe(12);
      // rightwards on screen is rightwards in the reading: the engine already mirrors for us
      for (let i = 1; i < tips.length; i++) expect(tips[i].x).toBeGreaterThan(tips[i - 1].x);
      // and it ends up near where it was sent (the engine's smoothing leaves a little lag)
      expect(tips.at(-1)!.x).toBeGreaterThan(0.6);
      expect(tips.at(-1)!.y).toBeCloseTo(0.5, 1);
    });
  }

  it('a brisk sweep reads as fast enough to cut, a slow drift does not', () => {
    // 0.6 of the width in 0.33 s on a 16:9 screen → about 3.2 screen heights per second
    const fast = sweep({ x: 0.2, y: 0.5 }, { x: 0.8, y: 0.5 }, 11, 'Right');
    // the same distance over 3.3 s → about 0.3 screen heights per second
    const slow = sweep({ x: 0.2, y: 0.5 }, { x: 0.8, y: 0.5 }, 100, 'Right');
    expect(speed(fast)).toBeGreaterThan(CUT_SPEED);
    expect(speed(slow)).toBeLessThan(CUT_SPEED);
  });

  it('a still hand stays put (the engine smooths jitter away)', () => {
    const tips = sweep({ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }, 20, 'Right');
    for (const p of tips) {
      expect(Math.abs(p.x - 0.5)).toBeLessThan(0.02);
      expect(Math.abs(p.y - 0.5)).toBeLessThan(0.02);
    }
  });

  it('the hand vanishing ends the readings', () => {
    const e = new GestureEngine();
    const h = syntheticHand(0.5, 0.5, P.open);
    expect(e.update([h], 0).hands).toHaveLength(1);
    // LOST_MS is 250 ms in the engine
    expect(e.update([], 400).hands).toHaveLength(0);
  });
});

describe('two hands at once', () => {
  it('two hands with their own ids stay two separate blades, even when they cross', () => {
    const e = new GestureEngine();
    const mk = (x: number, y: number, id: number) => {
      const h = syntheticHand(x, y, P.open, { scale: 0.17, aspect: ASPECT });
      const tip = h.landmarks[LANDMARK.INDEX_TIP];
      return { ...h, id, landmarks: h.landmarks.map((p) => ({ x: p.x + x - tip.x, y: p.y + y - tip.y, z: p.z })) };
    };
    // hand 0 moves right, hand 1 moves left, and they swap sides
    const a = fromScreen({ x: 0.2, y: 0.5 }, REGION), b = fromScreen({ x: 0.8, y: 0.5 }, REGION);
    e.update([mk(a.x, a.y, 0), mk(b.x, b.y, 1)], 0);
    const f = e.update([mk(b.x, b.y, 0), mk(a.x, a.y, 1)], 33);
    expect(f.hands).toHaveLength(2);
    const byId = new Map(f.hands.map((h) => [h.id, h]));
    // id 0 was sent to the right, so its fingertip must now be on the right
    expect(toScreen(byId.get(0)!.landmarks[LANDMARK.INDEX_TIP], REGION).x).toBeGreaterThan(0.5);
    expect(toScreen(byId.get(1)!.landmarks[LANDMARK.INDEX_TIP], REGION).x).toBeLessThan(0.5);
  });

  it('two fast hands in opposite directions are both still read as blades', () => {
    // the engine marks opposing fast hands as a two-hand gesture for its motion detectors; that must not stop
    // the game reading both fingertips, because the game never uses motion events
    const e = new GestureEngine();
    const mk = (x: number, y: number, id: number) => {
      const h = syntheticHand(x, y, P.open, { scale: 0.17, aspect: ASPECT });
      const tip = h.landmarks[LANDMARK.INDEX_TIP];
      return { ...h, id, landmarks: h.landmarks.map((p) => ({ x: p.x + x - tip.x, y: p.y + y - tip.y, z: p.z })) };
    };
    let last = e.update([], 0);
    for (let i = 0; i < 6; i++) {
      const u = i / 5;
      last = e.update([
        mk(0.25 + u * 0.5, 0.5, 0),
        mk(0.75 - u * 0.5, 0.5, 1),
      ], i * 33);
    }
    expect(last.hands).toHaveLength(2);
    for (const h of last.hands) expect(Number.isFinite(h.landmarks[LANDMARK.INDEX_TIP].x)).toBe(true);
  });
});
