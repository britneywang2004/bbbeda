/**
 * Every input source becomes the same thing: one blade, which is the index fingertip (landmark 8) in screen space.
 *
 *  - Camera: MediaPipe through the kit (`createHands`). The kit's engine already smooths every landmark with a
 *    One Euro filter, so the fingertip we read here is already de-jittered; we do not stack a second filter on top.
 *  - Mouse / touch: a synthetic hand (kit `syntheticHand`) is injected so that its index fingertip sits on the pointer.
 *  - Bot (`?bot=1`): src/bot.ts sets `bot` every frame and it is injected the same way.
 *
 * Pointer and bot hands are real synthetic landmarks fed through the real gesture engine, so the game reads them
 * exactly as it reads a camera hand, and the bot exercises the same code path a player does.
 *
 * The cut test uses the fingertip's continuous trajectory (previous sample → this sample), not a discrete swipe
 * event: swipes fire late and carry no path, so they cannot say *what* the blade crossed.
 */
import {
  createHands, fromScreen, toScreen, syntheticHand, SYNTHETIC_POSES,
  LANDMARK, type Hands, type HandInput, type Region, type Vec3,
} from './hand-gesture-kit';

/**
 * How much bigger than "cover" the camera picture is drawn. 1.18 means the screen shows roughly the middle 85% of
 * the camera image, so the edges of the screen are comfortably inside the frame. The CSS in style.css uses the
 * same number, so the blade lands on the finger the player sees.
 */
export const ZOOM = 1.18;

export type Mode = 'none' | 'camera' | 'pointer' | 'bot';

/** One fingertip reading. `t` is the engine's own timestamp in ms, so speeds are right even when the camera
 *  delivers 30 detections a second while the screen refreshes at 60. `id` is the engine's stable hand id, which
 *  is what lets two hands be tracked as two separate blades. */
export interface TipSample { id: number; x: number; y: number; t: number }

export class Input {
  readonly hands: Hands;
  mode: Mode = 'none';
  /** Set by the bot each frame: where each fingertip should be, screen 0..1. One entry per hand. */
  bot: { x: number; y: number }[] | { x: number; y: number } | null = null;
  /** Every tracked hand's landmarks (mirrored selfie space), for drawing. */
  landmarks: Vec3[][] = [];
  /** The camera image's width / height once the camera is running. */
  camAspect = 16 / 9;
  /** The part of the camera image that fills the screen. Recomputed on resize and when the camera starts. */
  region: Region = { x0: 0.1, x1: 0.9, y0: 0.06, y1: 0.86 };

  private latest = new Map<number, TipSample>();
  private lastT = new Map<number, number>();
  private ptr = { x: 0.5, y: 0.7, seen: false, touch: false };
  private seq = 0;

  constructor(private video: HTMLVideoElement, el: HTMLElement) {
    this.hands = createHands({
      video,
      config: { pose: { experimental: false } },
      // two hands, so the player can cut with both at once
      numHands: 2,
      // Ask for a sharp picture: the camera feed is the backdrop, shown at full size and unfiltered.
      camera: {
        audio: false,
        video: { facingMode: 'user', width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 } },
      },
      onFrame: (f) => {
        const next = new Map<number, TipSample>();
        this.landmarks = [];
        for (const h of f.hands) {
          this.landmarks.push(h.landmarks);
          const s = toScreen(h.landmarks[LANDMARK.INDEX_TIP], this.region);
          next.set(h.id, { id: h.id, x: s.x, y: s.y, t: f.t });
        }
        this.latest = next;
      },
    });
    const move = (e: PointerEvent) => {
      this.ptr.x = e.clientX / innerWidth; this.ptr.y = e.clientY / innerHeight;
      this.ptr.seen = true; this.ptr.touch = e.pointerType === 'touch';
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerdown', move);
    el.addEventListener('pointerup', move);
    el.addEventListener('pointercancel', move);
  }

  async startCamera() {
    await this.hands.startCamera();
    this.setMode('camera');
    this.camAspect = this.video.videoWidth && this.video.videoHeight ? this.video.videoWidth / this.video.videoHeight : 16 / 9;
    this.fitRegion();
  }

  setMode(m: Mode) {
    this.mode = m;
    this.hands.inject(m === 'camera' ? null : []);
  }

  /**
   * Works out which part of the camera image fills the screen, so the blade lands exactly on the finger the player
   * sees. The video is shown mirrored and "cover"-fitted; we also zoom it in a little (ZOOM), so the screen shows
   * only the middle of the camera image and nobody has to reach the edge of the frame to cut at the screen edge.
   */
  fitRegion() {
    const w = innerWidth, h = innerHeight;
    if (w < 2 || h < 2) return;
    const cam = this.camAspect, scr = w / h;
    // cover scale, then our extra zoom
    const scale = Math.max(scr / cam, 1) * ZOOM;
    // size of the whole camera image on screen, in screen heights
    const imgW = cam * scale, imgH = scale;
    const x0 = (imgW - scr) / 2 / imgW, y0 = (imgH - 1) / 2 / imgH;
    this.region = { x0, x1: x0 + scr / imgW, y0, y1: y0 + 1 / imgH };
  }

  /** Call once per render frame. Injects the pointer / bot hand when there is no camera. */
  update() {
    if (this.mode === 'camera') return;
    const out: HandInput[] = [];
    if (this.mode === 'pointer' && this.ptr.seen) {
      // on touch the hand floats a little above the finger, so the finger doesn't hide what it's reaching for
      out.push(this.synth(this.ptr.x, this.ptr.touch ? this.ptr.y - 0.06 : this.ptr.y));
    } else if (this.mode === 'bot' && this.bot) {
      // the bot may play one hand or two; each is a real synthetic hand with its own id
      const hands = Array.isArray(this.bot) ? this.bot : [this.bot];
      hands.forEach((b, i) => out.push(this.synth(b.x, b.y, i)));
    }
    this.hands.inject(out);
  }

  /**
   * The newest fingertip reading of every hand since the last call — one entry per hand that has a new engine
   * frame. An empty array means no hand is in the picture, or the camera has not delivered a new frame yet.
   * Call once per render frame; the returned samples are what the cut test and the blade trails are built from.
   */
  takeSamples(): TipSample[] {
    const out: TipSample[] = [];
    for (const s of this.latest.values()) {
      if (this.lastT.get(s.id) !== s.t) { out.push(s); this.seq++; }
      this.lastT.set(s.id, s.t);
    }
    // forget hands that have left the picture, so their ids do not pile up
    for (const id of this.lastT.keys()) if (!this.latest.has(id)) this.lastT.delete(id);
    return out;
  }

  /** How many samples have been taken (handy for tests). */
  get samples() { return this.seq; }

  /** The ids of the hands in the picture right now. */
  get handIds(): number[] { return [...this.latest.keys()]; }

  /**
   * A synthetic open hand whose index fingertip is exactly at screen point (sx, sy). `id` keeps the engine from
   * merging two hands that cross each other.
   */
  private synth(sx: number, sy: number, id = 0): HandInput {
    const c = fromScreen({ x: sx, y: sy }, this.region);
    const h = syntheticHand(c.x, c.y, SYNTHETIC_POSES.open, { scale: 0.17, aspect: this.camAspect });
    const tip = h.landmarks[LANDMARK.INDEX_TIP];
    const dx = c.x - tip.x, dy = c.y - tip.y;
    return { ...h, id, landmarks: h.landmarks.map((p) => ({ x: p.x + dx, y: p.y + dy, z: p.z })) };
  }
}
