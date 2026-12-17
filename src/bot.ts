/**
 * ?bot=1: a synthetic player. It steers a synthetic hand through the real gesture engine (see Input.bot), so
 * captures and tests show the game actually being played, through the same code path a player uses.
 *
 * It plays like a decent person: it picks a worry in the air, swings the fingertip straight through it, pauses a
 * moment (reaction time), then goes for the next one. It leaves good things alone, and it lets a few worries go
 * by on purpose, so captures show cards falling uncut.
 */
import { type Card, type World } from './rules';

/** Fingertip speed while swinging, screen heights per second. Comfortably above CUT_SPEED. */
const SWING_SPEED = 3.2;
/** Chance that a given card is never chased. Decided once per card, from its id, so a run is repeatable. */
const SKIP_EVERY = 7;
/** How far past the card's centre a swing ends, in screen heights. */
const PAST = 0.22;
/** Reaction time between two swings, seconds. */
const REST: [number, number] = [0.14, 0.34];

/** One bot hand: its own position, target and reaction time. */
class Hand {
  x: number;
  y: number;
  target: Card | null = null;
  rest = 0.5;
  constructor(x: number, y: number) { this.x = x; this.y = y; }
}

export class Bot {
  private hands: Hand[];
  private rand: () => number;

  /** `hands` is how many hands the bot plays with: 1 for a one-handed player, 2 for two. */
  constructor(hands = 1, seed = 12345) {
    this.hands = hands >= 2 ? [new Hand(0.3, 0.75), new Hand(0.7, 0.75)] : [new Hand(0.5, 0.75)];
    // a small deterministic PRNG so captures are repeatable
    let a = seed >>> 0;
    this.rand = () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  update(w: World, dt: number): { x: number; y: number }[] {
    if (w.phase !== 'play') {
      // on the results screen the bot just rests; a restart is driven by the capture script's click
      for (const h of this.hands) { h.target = null; h.rest = 0.5; }
      return this.out();
    }
    // with two hands, make sure they never chase the same card
    for (const h of this.hands) this.step(h, w, dt);
    return this.out();
  }

  private step(h: Hand, w: World, dt: number) {
    if (h.rest > 0) { h.rest -= dt; return; }

    // drop a target that has been cut or has fallen away
    if (h.target && !w.cards.includes(h.target)) h.target = null;
    if (!h.target) {
      h.target = this.pick(w, h);
      if (!h.target) return;
    }

    // swing straight through the card and a little past it, chasing the card as it moves.
    // Aiming past the centre (rather than at it) means the blade's path always crosses the whole card.
    const c = h.target;
    const dx = (c.x - h.x) * w.aspect, dy = c.y - h.y;
    const d = Math.hypot(dx, dy);
    if (d < 1e-4) { h.target = null; return; }
    const ax = c.x + ((dx / d) * PAST) / w.aspect, ay = c.y + (dy / d) * PAST;
    const ex = (ax - h.x) * w.aspect, ey = ay - h.y;
    const ed = Math.hypot(ex, ey);
    const step = SWING_SPEED * dt;
    if (ed <= step) {
      h.x = ax; h.y = ay;
      h.target = null;
      h.rest = REST[0] + this.rand() * (REST[1] - REST[0]);
    } else {
      h.x += ((ex / ed) * step) / w.aspect;
      h.y += (ey / ed) * step;
    }
  }

  /**
   * The most reachable worry in the air that the other hand is not already after. Good things are never
   * targeted, and every 7th worry is let go.
   */
  private pick(w: World, h: Hand): Card | null {
    const taken = new Set(this.hands.filter((o) => o !== h && o.target).map((o) => o.target!.id));
    let best: Card | null = null, bestD = Infinity;
    for (const c of w.cards) {
      if (c.kind !== 'worry' || c.y > 0.9 || c.y < 0.1) continue;
      if (c.id % SKIP_EVERY === 0 || taken.has(c.id)) continue;
      const d = Math.hypot((c.x - h.x) * w.aspect, c.y - h.y);
      if (d < bestD) { bestD = d; best = c; }
    }
    return best;
  }

  private out() { return this.hands.map((h) => ({ x: h.x, y: h.y })); }
}
