/**
 * The look: a Canvas 2D layer over the mirrored camera picture.
 *
 * Why Canvas 2D and not three.js: the game is Chinese text on frosted cards, and crisp text at any size is the
 * whole point. Canvas 2D renders text with the browser's own font rasteriser at device resolution, so the cards
 * stay sharp at any DPR, and the whole scene is a few dozen rounded rects per frame.
 *
 * Frosted glass without `backdrop-filter`: the camera picture is drawn once per frame into a tiny off-screen
 * buffer (which blurs it for free), and each card clips to its rounded rect and paints that buffer back over
 * itself. Cheap, and it looks like real glass.
 *
 * Rules work in screen space (0..1); this file only converts to pixels.
 */
import { GOOD_HIT_TEXT, type Card, type Cut, type World } from './rules';
import { ZOOM } from './input';

const TAU = Math.PI * 2;

/** Hard cap on live particles, so a frantic round can never sink the frame rate. */
export const MAX_PARTICLES = 160;
/** How long the blade trail lives, in seconds. */
const TRAIL_S = 0.3;
/** Trail points kept (older ones are dropped). */
const TRAIL_MAX = 40;
/** How far a comfort line drifts up over its life, in screen heights. */
const RISE = 0.09;

/**
 * Pastel card colours, picked from the reference illustration: sky blue, candy pink, fresh green, cream, lilac,
 * peach. [fill, edge, ink]. The fill is opaque enough to stay readable over an unfiltered camera picture.
 */
const TINTS: ReadonlyArray<[string, string, string]> = [
  ['rgba(206, 231, 250, 0.86)', 'rgba(255, 255, 255, 0.95)', '#2f4a66'],
  ['rgba(253, 214, 228, 0.86)', 'rgba(255, 255, 255, 0.95)', '#6b3350'],
  ['rgba(214, 240, 205, 0.86)', 'rgba(255, 255, 255, 0.95)', '#34573a'],
  ['rgba(252, 243, 205, 0.86)', 'rgba(255, 255, 255, 0.95)', '#5f4a22'],
  ['rgba(226, 218, 246, 0.86)', 'rgba(255, 255, 255, 0.95)', '#473a66'],
  ['rgba(255, 226, 208, 0.86)', 'rgba(255, 255, 255, 0.95)', '#6b3f2a'],
];
/** Good things are a warm sunshine yellow with a gold edge, so they can be told apart at a glance. */
const GOOD_TINT: [string, string, string] = ['rgba(255, 236, 170, 0.92)', 'rgba(240, 190, 96, 1)', '#6a4a12'];

export const FONT = "'Noto Sans SC', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif";

interface Half {
  card: Card;
  /** Centre in screen space. */
  x: number;
  y: number;
  vx: number;
  vy: number;
  rot: number;
  vrot: number;
  /** +1 / -1: which side of the cut this half is. */
  side: number;
  /** Cut direction in the card's own frame (radians). */
  cutAngle: number;
  life: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  life: number;
  max: number;
  color: string;
}

interface Floater {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  max: number;
  size: number;
}

interface TrailPoint { x: number; y: number; t: number; speed: number }

/** One blade: its own trail, so two hands draw two separate strokes. */
export interface Tip { id: number; x: number; y: number; speed: number }

/** A card that was cut by mistake and drifts away whole, with a little shake. */
interface Whole { card: Card; x: number; y: number; vy: number; life: number }

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + h, rr);
  g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}

export class Scene {
  readonly canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  /** The camera picture, drawn tiny so it comes out blurred. Painted back inside each card. */
  private frost: HTMLCanvasElement;
  private fg: CanvasRenderingContext2D;
  private halves: Half[] = [];
  private particles: Particle[] = [];
  private floaters: Floater[] = [];
  private wholes: Whole[] = [];
  private trails = new Map<number, TrailPoint[]>();
  private w = 1;
  private h = 1;
  private dpr = 1;
  aspect = 16 / 9;

  constructor(canvas: HTMLCanvasElement, private video: HTMLVideoElement) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d')!;
    this.frost = document.createElement('canvas');
    this.fg = this.frost.getContext('2d')!;
    this.resize();
  }

  /** Call on window resize. Ignores a 0x0 window (a hidden tab or pane), which would otherwise produce NaNs. */
  resize() {
    const w = innerWidth, h = innerHeight;
    if (w < 2 || h < 2) return;
    this.w = w; this.h = h; this.aspect = w / h;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = h + 'px';
    // the frost buffer is deliberately tiny: the upscale is what blurs it
    this.frost.width = Math.max(8, Math.round(w / 14));
    this.frost.height = Math.max(8, Math.round(h / 14));
  }

  get pixelRatio() { return this.dpr; }

  /** Forgets every transient effect (used when a round starts). */
  clear() {
    this.halves = []; this.particles = []; this.floaters = []; this.wholes = []; this.trails.clear();
  }

  /** Adds a blade point for one hand. `speed` is in screen heights per second and decides how bright it burns. */
  addTrail(id: number, x: number, y: number, t: number, speed: number) {
    let tr = this.trails.get(id);
    if (!tr) { tr = []; this.trails.set(id, tr); }
    tr.push({ x, y, t, speed });
    if (tr.length > TRAIL_MAX) tr.shift();
  }

  /** Drops a hand's trail, so its next point does not draw a line back to where the hand was. */
  breakTrail(id: number) { this.trails.delete(id); }

  /** Reacts to a cut: a worry splits in two and lets its comfort line go; a good thing drifts away with a warning. */
  cut(c: Cut, aspect: number) {
    const card = c.card;
    if (card.kind === 'good') {
      this.wholes.push({ card, x: card.x, y: card.y, vy: -0.1, life: 1 });
      this.say(card.x, card.y - card.hh - 0.055, GOOD_HIT_TEXT, '#c4553d', 1.5, this.lineSize() * 1.08);
      return;
    }
    const nx = -c.dir.y, ny = c.dir.x;
      for (const side of [1, -1]) {
        this.halves.push({
          card, x: card.x + (nx * side * 0.012) / aspect, y: card.y + ny * side * 0.012,
          vx: card.vx + nx * side * 0.26 + c.dir.x * 0.05,
          vy: card.vy * 0.4 + ny * side * 0.26 + c.dir.y * 0.05 - 0.08,
          rot: card.rot, vrot: card.vrot + side * (1.6 + Math.random() * 1.2),
          side, cutAngle: Math.atan2(c.dir.y, c.dir.x) - card.rot, life: 1,
        });
      }
    this.burst(card.x, card.y, card, aspect);
    this.say(card.x, card.y - card.hh - 0.055, card.comfort, '#5b4a7d', 1.9, this.lineSize());
  }

  /** Comfort lines shrink on a narrow screen, where the full size would run from edge to edge. */
  private lineSize(): number {
    return 0.046 * Math.min(1, Math.max(0.6, this.aspect / 1.25));
  }

  /** A ring of small motes thrown outwards from the cut. */
  private burst(x: number, y: number, card: Card, aspect: number) {
    const n = 16;
    for (let i = 0; i < n; i++) {
      if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
      const a = (i / n) * TAU + Math.random() * 0.3;
      const v = 0.22 + Math.random() * 0.2;
      this.particles.push({
        x: x + (Math.cos(a) * card.hw * 0.5) / aspect, y: y + Math.sin(a) * card.hh * 0.5,
        vx: (Math.cos(a) * v) / aspect, vy: Math.sin(a) * v,
        r: 0.005 + Math.random() * 0.006, life: 1, max: 0.55 + Math.random() * 0.35,
        // warm amber and white, so they read as sparks rather than specks on a pale background
        color: i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? '#ffb46b' : '#ff9ec4',
      });
    }
  }

  /**
   * A line of text that drifts up and fades. Two cuts close together would print their lines on top of each
   * other, so a new line is lifted clear of every line already in the air; if there is no room left above, it
   * is dropped rather than printed over another one.
   */
  private say(x: number, y: number, text: string, color: string, secs: number, size: number) {
    const half = (text.length * size * 0.5) / this.aspect;
    const px = Math.min(1 - half - 0.02, Math.max(half + 0.02, x));
    // Lines are compared by where they *started*, and must clear each other by a line height plus the whole
    // drift: an older line has already risen while a new one has not, so two lines that start a line height
    // apart still meet before the older one fades.
    const need = size * 1.7 + RISE;
    let py = Math.max(0.14, y);
    for (let pass = 0; pass < 6; pass++) {
      const clash = this.floaters.find((f) => {
        const fhalf = (f.text.length * f.size * 0.5) / this.aspect;
        return Math.abs(f.x - px) < half + fhalf && Math.abs(f.y - py) < need;
      });
      if (!clash) { this.floaters.push({ x: px, y: py, text, color, life: 1, max: secs, size }); return; }
      py = clash.y - need;
      if (py < 0.1) return; // no room above: skip this line rather than overlap
    }
  }

  private paintFrost(camera: boolean, t: number) {
    const g = this.fg, W = this.frost.width, H = this.frost.height;
    if (camera && this.video.readyState >= 2 && this.video.videoWidth) {
      // same cover + zoom + mirror as the video element's CSS, so the frost lines up with what is behind it
      const cam = this.video.videoWidth / this.video.videoHeight, scr = this.w / this.h;
      const s = Math.max(scr / cam, 1) * ZOOM;
      const iw = cam * s * H, ih = s * H;
      g.save();
      g.translate((W + iw) / 2, (H - ih) / 2);
      g.scale(-1, 1);
      g.drawImage(this.video, 0, 0, iw, ih);
      g.restore();
      return;
    }
    // no camera: a calm, breathing wash of soft colour
    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#9fd0f5');
    grad.addColorStop(0.55, '#cfe6f7');
    grad.addColorStop(1, '#fdf1dc');
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
    const blobs: [number, number, number, string][] = [
      [0.2, 0.24, 0.42, 'rgba(255, 255, 255, 0.75)'],
      [0.82, 0.18, 0.36, 'rgba(255, 255, 255, 0.7)'],
      [0.5, 0.62, 0.4, 'rgba(255, 232, 214, 0.5)'],
    ];
    blobs.forEach(([bx, by, br, col], i) => {
      const ox = Math.sin(t * 0.21 + i * 2.1) * 0.05, oy = Math.cos(t * 0.17 + i * 1.3) * 0.04;
      const rg = g.createRadialGradient((bx + ox) * W, (by + oy) * H, 0, (bx + ox) * W, (by + oy) * H, br * H);
      rg.addColorStop(0, col);
      rg.addColorStop(1, col.replace(/[\d.]+\)$/, '0)'));
      g.fillStyle = rg;
      g.fillRect(0, 0, W, H);
    });
  }

  /** One card, centred on the origin, unrotated. `alpha` fades the whole thing. */
  private drawCard(c: Card, alpha: number) {
    const g = this.g, H = this.h;
    const hw = c.hw * H, hh = c.hh * H;
    const tint = c.kind === 'good' ? GOOD_TINT : TINTS[c.tint % TINTS.length];
    const r = Math.min(hh * 0.62, hw * 0.5);
    g.save();
    g.globalAlpha = alpha;
    // a soft drop shadow, so the card floats off the picture (the camera picture is no longer dimmed, so the
    // card has to carry its own separation)
    g.save();
    g.shadowColor = 'rgba(48, 60, 96, 0.34)';
    g.shadowBlur = hh * 0.55;
    g.shadowOffsetY = hh * 0.14;
    g.fillStyle = 'rgba(255, 255, 255, 0.5)';
    roundRect(g, -hw, -hh, hw * 2, hh * 2, r);
    g.fill();
    g.restore();
    // the frosted backdrop, clipped to the card. It is painted in screen space (not in the card's rotated
    // frame), so the blur stays put while the card turns.
    g.save();
    roundRect(g, -hw, -hh, hw * 2, hh * 2, r);
    g.clip();
    const m = g.getTransform();
    g.setTransform(1, 0, 0, 1, 0, 0);
    // only the part of the frost buffer this card can cover, so a screen full of cards stays cheap
    const reach = Math.hypot(hw, hh) * m.a;
    const fw = this.frost.width, fh = this.frost.height;
    const sx = Math.max(0, ((m.e - reach) / this.canvas.width) * fw);
    const sy = Math.max(0, ((m.f - reach) / this.canvas.height) * fh);
    const ex = Math.min(fw, ((m.e + reach) / this.canvas.width) * fw);
    const ey = Math.min(fh, ((m.f + reach) / this.canvas.height) * fh);
    if (ex > sx && ey > sy) {
      g.drawImage(this.frost, sx, sy, ex - sx, ey - sy,
        (sx / fw) * this.canvas.width, (sy / fh) * this.canvas.height,
        ((ex - sx) / fw) * this.canvas.width, ((ey - sy) / fh) * this.canvas.height);
    }
    g.setTransform(m);
    g.fillStyle = tint[0];
    g.fillRect(-hw, -hh, hw * 2, hh * 2);
    // a gentle top-left sheen
    const sheen = g.createLinearGradient(0, -hh, 0, hh);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.45)');
    sheen.addColorStop(0.55, 'rgba(255, 255, 255, 0.05)');
    sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
    g.fillStyle = sheen;
    g.fillRect(-hw, -hh, hw * 2, hh * 2);
    g.restore();
    // the edge: a thick white outline, as in the reference illustration
    g.lineWidth = c.kind === 'good' ? 3.5 : 3;
    g.strokeStyle = tint[1];
    roundRect(g, -hw + 1.5, -hh + 1.5, hw * 2 - 3, hh * 2 - 3, r);
    g.stroke();
    if (c.kind === 'good') this.sparkle(hw - hh * 0.42, -hh + hh * 0.42, hh * 0.2, tint[2]);
    // the word, sized to the card and shrunk if it would not fit
    let fs = c.scale * 0.05 * H * 1.02;
    g.font = `700 ${fs}px ${FONT}`;
    const tw = g.measureText(c.text).width;
    const room = hw * 2 - hh * 0.9;
    if (tw > room) { fs *= room / tw; g.font = `700 ${fs}px ${FONT}`; }
    g.fillStyle = tint[2];
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(c.text, 0, fs * 0.04);
    g.restore();
  }

  /** A small four-point star, drawn as a line icon. */
  private sparkle(x: number, y: number, s: number, color: string) {
    const g = this.g;
    g.save();
    g.translate(x, y);
    g.fillStyle = color;
    g.globalAlpha *= 0.75;
    g.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU, rr = i % 2 === 0 ? s : s * 0.34;
      g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    g.closePath();
    g.fill();
    g.restore();
  }

  render(w: World, tips: readonly Tip[], dt: number, t: number, camera: boolean) {
    const g = this.g, W = this.w, H = this.h;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    this.paintFrost(camera, t);

    if (!camera) {
      // no camera: the wash is the background too (drawn large; it is all soft gradients, so it upscales cleanly)
      g.drawImage(this.frost, 0, 0, W, H);
    }
    // With the camera on, nothing is drawn over the picture: it is shown exactly as shot.

    // cards still in the air
    for (const c of w.cards) {
      g.save();
      g.translate(c.x * W, c.y * H);
      g.rotate(c.rot);
      // fade in as they rise out of the bottom edge
      const a = Math.min(1, c.age * 5);
      this.drawCard(c, a);
      g.restore();
    }

    // good things cut by mistake: they shake, then float away whole
    for (const q of this.wholes) {
      q.life -= dt / 1.1;
      q.y += q.vy * dt;
      const shake = Math.sin(q.life * 40) * 0.006 * q.life;
      g.save();
      g.translate((q.x + shake) * W, q.y * H);
      g.rotate(q.card.rot + Math.sin(q.life * 30) * 0.05 * q.life);
      this.drawCard(q.card, Math.max(0, Math.min(1, q.life * 1.6)));
      g.restore();
    }
    this.wholes = this.wholes.filter((q) => q.life > 0);

    // cut halves: each keeps one side of the cut line, spins, falls and fades
    for (const hf of this.halves) {
      hf.life -= dt / 0.95;
      hf.vy += 1.1 * dt;
      hf.x += hf.vx * dt; hf.y += hf.vy * dt; hf.rot += hf.vrot * dt;
      g.save();
      g.translate(hf.x * W, hf.y * H);
      g.rotate(hf.rot);
      g.rotate(hf.cutAngle);
      const BIG = H;
      g.beginPath();
      if (hf.side > 0) g.rect(0, -BIG, BIG, BIG * 2); else g.rect(-BIG, -BIG, BIG, BIG * 2);
      g.clip();
      g.rotate(-hf.cutAngle);
      this.drawCard(hf.card, Math.max(0, Math.min(1, hf.life * 1.5)));
      g.restore();
    }
    this.halves = this.halves.filter((hf) => hf.life > 0);

    // particles
    for (const p of this.particles) {
      p.life -= dt / p.max;
      p.vy += 0.35 * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
      const a = Math.max(0, p.life);
      g.globalAlpha = a;
      g.fillStyle = p.color;
      g.beginPath();
      g.arc(p.x * W, p.y * H, p.r * H * (0.6 + a * 0.6), 0, TAU);
      g.fill();
    }
    g.globalAlpha = 1;
    this.particles = this.particles.filter((p) => p.life > 0);

    // comfort lines and warnings. Dark ink on a soft white halo reads on a pale background and on the camera alike.
    for (const f of this.floaters) {
      f.life -= dt / f.max;
      const u = 1 - Math.max(0, f.life);
      const y = (f.y - u * RISE) * H;
      const a = Math.min(1, u * 6) * Math.min(1, f.life * 2.2);
      const fs = f.size * H;
      g.save();
      g.globalAlpha = Math.max(0, a);
      g.font = `700 ${fs}px ${FONT}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.lineJoin = 'round';
      g.lineWidth = fs * 0.42;
      g.strokeStyle = 'rgba(255, 255, 255, 0.95)';
      g.strokeText(f.text, f.x * W, y);
      g.fillStyle = f.color;
      g.fillText(f.text, f.x * W, y);
      g.restore();
    }
    this.floaters = this.floaters.filter((f) => f.life > 0);

    // The blade trails: a candy-pink halo with a white core, tapering towards the tail. Each hand has its own.
    const now = t;
    g.save();
    // The trail is drawn in a few bands of age. Each band is ONE continuous path (so there is no seam inside
    // it) and bands meet end to end with butt caps (so they never overlap, which with semi-transparent ink
    // would show as a string of beads). A handful of bands is enough for a smooth taper.
    g.lineCap = 'butt';
    g.lineJoin = 'round';
    const BANDS = 10;
    for (const [id, pts] of this.trails) {
      const kept = pts.filter((p) => now - p.t < TRAIL_S);
      if (kept.length) this.trails.set(id, kept); else this.trails.delete(id);
      const n = kept.length;
      if (n < 2) continue;
      for (let b = 0; b < BANDS; b++) {
        const i0 = Math.floor((b * (n - 1)) / BANDS), i1 = Math.floor(((b + 1) * (n - 1)) / BANDS);
        if (i1 <= i0) continue;
        // how fresh this band is: 1 at the fingertip, 0 at the tail
        const k = (b + 1) / BANDS;
        // a slow drift shows as a thin thread; a real swing burns wide and bright
        let sp = 0;
        for (let i = i0; i <= i1; i++) sp = Math.max(sp, kept[i].speed);
        const heat = Math.min(1, sp / 1.1);
        const alpha = k * k * (0.3 + heat * 0.7);
        const width = H * (0.004 + 0.018 * k * (0.35 + heat * 0.65));
        g.beginPath();
        g.moveTo(kept[i0].x * W, kept[i0].y * H);
        for (let i = i0 + 1; i <= i1; i++) g.lineTo(kept[i].x * W, kept[i].y * H);
        g.strokeStyle = `rgba(247, 140, 178, ${(alpha * 0.6).toFixed(3)})`;
        g.lineWidth = width * 3.4;
        g.stroke();
        g.strokeStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
        g.lineWidth = width;
        g.stroke();
      }
    }
    g.restore();

    // each fingertip: a small soft ring, so you can see where the blades are even when they are still
    for (const tip of tips) {
      const x = tip.x * W, y = tip.y * H;
      const heat = Math.min(1, tip.speed / 1.1);
      g.save();
      g.beginPath();
      g.arc(x, y, H * (0.012 + heat * 0.006), 0, TAU);
      g.fillStyle = `rgba(255, 255, 255, ${(0.75 + heat * 0.25).toFixed(2)})`;
      g.shadowColor = 'rgba(247, 140, 178, 0.95)';
      g.shadowBlur = H * 0.03;
      g.fill();
      g.restore();
    }
  }
}
