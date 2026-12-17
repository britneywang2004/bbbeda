/**
 * Procedural sound (no audio files): a soft whoosh when the blade swings, a crisp "tok" when a worry is cut, a
 * gentle low nudge when a good thing is cut by mistake, and a quiet pad underneath.
 *
 * Everything goes through one master gain and a gentle compressor, so loud moments can't clip.
 * Level target: p90 about -29 dBFS while playing (measure with `npm run loud`).
 */
const PENTA = [0, 2, 4, 7, 9];

export class Sound {
  ctx: AudioContext | null = null;
  muted = false;
  private master!: GainNode;
  private verb!: ConvolverNode;
  private noise!: AudioBuffer;
  /** Seconds since the last whoosh, so a held swing does not machine-gun. */
  private lastWhoosh = -1;

  /** Call from a click or key press (browsers block audio until then). Safe to call again. */
  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    try { this.ctx = new AudioContext(); } catch { return; }
    const ctx = this.ctx;
    this.master = new GainNode(ctx, { gain: this.muted ? 0 : 0.6 });
    this.master.connect(new DynamicsCompressorNode(ctx, { threshold: -16, ratio: 4 })).connect(ctx.destination);
    this.verb = new ConvolverNode(ctx, { buffer: this.impulse(2.4) });
    this.verb.connect(new GainNode(ctx, { gain: 0.3 })).connect(this.master);
    // one second of white noise, reused by every whoosh and every cut
    const n = Math.floor(ctx.sampleRate), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    this.noise = b;
  }

  private impulse(secs: number) {
    const ctx = this.ctx!, n = Math.floor(ctx.sampleRate * secs), b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3); }
    return b;
  }

  /**
   * The blade is moving fast enough to cut: a band of noise sweeping up and back down, like air past a blade.
   * `speed` is in screen heights per second; louder and brighter the faster the swing.
   */
  whoosh(speed: number) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    if (t - this.lastWhoosh < 0.16) return;
    this.lastWhoosh = t;
    const k = Math.min(1, Math.max(0, (speed - 1) / 3));
    const src = new AudioBufferSourceNode(ctx, { buffer: this.noise, loop: true });
    const bp = new BiquadFilterNode(ctx, { type: 'bandpass', Q: 1.1, frequency: 500 });
    bp.frequency.setValueAtTime(480 + k * 300, t);
    bp.frequency.exponentialRampToValueAtTime(1500 + k * 1400, t + 0.07);
    bp.frequency.exponentialRampToValueAtTime(600, t + 0.22);
    const g = new GainNode(ctx, { gain: 0 });
    g.gain.linearRampToValueAtTime(0.11 + k * 0.09, t + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t, Math.random() * 0.5);
    src.stop(t + 0.3);
  }

  /**
   * A worry is cut: a short bright click of noise plus a clean bell note. `combo` 1, 2, 3… climbs a pentatonic
   * scale, so a good run sounds like a little tune.
   */
  slice(combo: number) {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    // the crisp part: 40 ms of high-passed noise with a very fast decay
    const src = new AudioBufferSourceNode(ctx, { buffer: this.noise });
    const hp = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 3200, Q: 0.7 });
    const ng = new GainNode(ctx, { gain: 0 });
    ng.gain.linearRampToValueAtTime(0.26, t + 0.003);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
    src.connect(hp).connect(ng).connect(this.master);
    src.start(t, Math.random() * 0.8);
    src.stop(t + 0.08);

    // the musical part
    const step = Math.min(Math.max(combo - 1, 0), 9);
    const semis = PENTA[step % 5] + 12 * Math.floor(step / 5);
    const freq = 440 * Math.pow(2, (semis + 3) / 12);
    const g = new GainNode(ctx, { gain: 0 });
    g.connect(this.master); g.connect(this.verb);
    for (const [m2, a2, type] of [[1, 1, 'sine'], [2, 0.2, 'triangle'], [3.01, 0.07, 'sine']] as const) {
      const o = new OscillatorNode(ctx, { type, frequency: freq * m2 });
      o.connect(new GainNode(ctx, { gain: a2 })).connect(g);
      o.start(t); o.stop(t + 1.6);
    }
    g.gain.linearRampToValueAtTime(0.11, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
  }

  /** A good thing was cut: a soft, low, slightly hollow two-note nudge. Not a punishment, just a "hey". */
  nope() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    for (const [i, f] of [[0, 311], [1, 262]] as const) {
      const o = new OscillatorNode(ctx, { type: 'sine', frequency: f });
      const g = new GainNode(ctx, { gain: 0 });
      o.connect(g); g.connect(this.master); g.connect(this.verb);
      const at = t + i * 0.11;
      g.gain.linearRampToValueAtTime(0.13, at + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.34);
      o.start(at); o.stop(at + 0.38);
    }
  }

  /** The round is over: a low settling note, then a fifth above it. */
  end() {
    if (!this.ctx) return;
    const ctx = this.ctx, t = ctx.currentTime;
    for (const [i, f] of [[0, 220], [1, 330]] as const) {
      const o = new OscillatorNode(ctx, { type: 'sine', frequency: f });
      const g = new GainNode(ctx, { gain: 0 });
      o.connect(g); g.connect(this.master); g.connect(this.verb);
      const at = t + i * 0.22;
      g.gain.linearRampToValueAtTime(0.1, at + 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 2.6);
      o.start(at); o.stop(at + 2.7);
    }
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.6, this.ctx.currentTime, 0.05);
  }
}
