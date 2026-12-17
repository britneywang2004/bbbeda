/**
 * Wiring: input → rules → scene and sound, plus the title / results screens and the test hooks.
 *
 * URL flags:
 *   ?bot=1        a synthetic player plays through the real gesture engine (implies autostart)
 *   ?autostart=1  skip the title (mouse mode)
 *   ?mute=1       no sound
 *   ?seed=N       reproducible round
 *   ?round=S      round length in seconds (short rounds for tests)
 *   ?speed=K      run the game K times faster (captures of a whole round)
 */
import '@fontsource/noto-sans-sc/chinese-simplified-400.css';
import '@fontsource/noto-sans-sc/chinese-simplified-500.css';
import './style.css';
import { Input } from './input';
import { Bot } from './bot';
import { Sound } from './audio';
import { Scene } from './scene';
import {
  CUT_SPEED, ROUND_S, closingLine, createWorld, multiplier, slice, startRound, step, topWorry,
} from './rules';

const q = new URLSearchParams(location.search);
const flag = (k: string) => q.get(k) === '1';
const BEST_KEY = 'qie-fannao.best';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const video = $<HTMLVideoElement>('cam');
const world = createWorld(Number(q.get('seed')) || Date.now(), Number(q.get('round')) || ROUND_S);
const scene = new Scene($<HTMLCanvasElement>('stage'), video);
const input = new Input(video, document.body);
const sound = new Sound();
// ?bot=2 plays with two hands, ?bot=1 with one
const botValue = q.get('bot');
const bot = botValue === '1' || botValue === '2' ? new Bot(botValue === '2' ? 2 : 1) : null;
const speed = Number(q.get('speed')) || 1;
sound.muted = flag('mute');

let best = 0;
try { best = Number(localStorage.getItem(BEST_KEY)) || 0; } catch { /* storage blocked: fine */ }

// ------------------------------------------------------------------ screens
function show(id: 'title' | 'results' | null) {
  for (const s of ['title', 'results']) $(s).classList.toggle('hidden', s !== id);
  $('hud').classList.toggle('hidden', id !== null);
  $('mute').classList.toggle('hidden', id === 'title');
}

function setMuted(m: boolean) {
  sound.setMuted(m);
  $('i-sound').classList.toggle('hidden', m);
  $('i-muted').classList.toggle('hidden', !m);
}

function begin() {
  sound.start();
  startRound(world);
  scene.clear();
  prev.clear();
  speeds.clear();
  show(null);
}

function finish() {
  sound.end();
  const isBest = world.score > best;
  if (isBest) { best = world.score; try { localStorage.setItem(BEST_KEY, String(best)); } catch { /* ignore */ } }
  $('r-cut').textContent = String(world.cut);
  $('r-line').textContent = `你今天切掉了 ${world.cut} 个烦恼`;
  $('r-score').textContent = String(world.score);
  $('r-combo').textContent = String(world.bestCombo);
  const top = topWorry(world);
  $('r-top').textContent = top ? `${top.word} ×${top.count}` : '—';
  $('r-best').textContent = `${closingLine(world.cut)}${isBest && world.score > 0 ? '  新的最高分。' : best > 0 ? `  最高分 ${best}。` : ''}`;
  show('results');
}

/**
 * Opens the camera and starts. If the camera is missing, blocked or denied, the game starts anyway with the
 * mouse / touch fallback: it must never get stuck on the permission screen.
 */
async function startWithCamera() {
  const btn = $<HTMLButtonElement>('b-cam');
  $('err').textContent = '';
  btn.disabled = true;
  btn.textContent = '正在打开摄像头…';
  sound.start();
  try {
    await input.startCamera();
    video.classList.add('on');
    begin();
  } catch (e) {
    input.setMode('pointer');
    begin();
    $('err').textContent = '';
    // say why, rather than silently changing the rules: on a phone over plain http the browser refuses the camera
    const insecure = !window.isSecureContext;
    toast(insecure ? '需要用 https 打开才能用摄像头，已切换成手指滑动' : '摄像头没打开，已切换成手指滑动');
  } finally {
    btn.disabled = false;
    btn.textContent = '挥手开始';
  }
}

let toastTimer = 0;
function toast(text: string) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.style.cssText = 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);padding:10px 18px;border-radius:999px;font-size:14px;background:rgba(255,255,255,.72);border:1px solid rgba(255,255,255,.9);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);color:#3d3a4d;pointer-events:none;transition:opacity .4s ease;opacity:0;white-space:nowrap;max-width:calc(100vw - 32px);overflow:hidden;text-overflow:ellipsis';
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.style.opacity = '1';
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { el!.style.opacity = '0'; }, 3600);
}

$('b-cam').addEventListener('click', startWithCamera);
$('b-touch').addEventListener('click', () => { input.setMode('pointer'); sound.start(); begin(); });
$('b-again').addEventListener('click', () => { if (input.mode === 'none') input.setMode('pointer'); begin(); });
$('mute').addEventListener('click', () => setMuted(!sound.muted));
addEventListener('keydown', (e) => {
  if (e.code === 'Space' && world.phase !== 'play') {
    e.preventDefault();
    if (input.mode === 'none') input.setMode('pointer');
    begin();
  }
  if (e.key === 'm' || e.key === 'M') setMuted(!sound.muted);
});
addEventListener('resize', () => { scene.resize(); input.fitRegion(); world.aspect = scene.aspect; });
// the camera's own size arrives after the stream starts; refit once it is known
video.addEventListener('loadedmetadata', () => input.fitRegion());

// ------------------------------------------------------------------ loop
/**
 * Each hand's previous fingertip reading and current speed, keyed by the engine's hand id. A hand's blade is the
 * segment from its previous reading to this one, so two hands cut independently and at the same time.
 */
const prev = new Map<number, { x: number; y: number; t: number }>();
const speeds = new Map<number, number>();
let last = performance.now(), t = 0, fps = 60;

if (bot) input.setMode('bot');
if (bot || flag('autostart')) { if (input.mode === 'none') input.setMode('pointer'); begin(); }
else show('title');
setMuted(sound.muted);
world.aspect = scene.aspect;

function frame(now: number) {
  requestAnimationFrame(frame);
  const real = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (real > 0) fps += (1 / real - fps) * 0.05;
  const dt = real * speed;
  t += dt;

  if (bot) input.bot = bot.update(world, dt);
  input.update();

  // The cut test, once per hand: the segment that hand's fingertip travelled since its last reading, against
  // every card. `takeSamples` only returns a hand when it actually moved to a new engine frame, so with a 30 fps
  // camera the segment spans two render frames and the speed comes out right. Two hands give two blades, and a
  // card can be cut by whichever reaches it first.
  const samples = input.takeSamples();
  for (const s of samples) {
    const p = prev.get(s.id);
    if (p) {
      const sdt = Math.max(1e-3, (s.t - p.t) / 1000);
      const d = Math.hypot((s.x - p.x) * world.aspect, s.y - p.y);
      const speed = d / sdt;
      speeds.set(s.id, speed);
      if (speed >= CUT_SPEED) sound.whoosh(speed);
      scene.addTrail(s.id, s.x, s.y, t, speed);
      if (world.phase === 'play') {
        for (const c of slice(world, p.x, p.y, s.x, s.y, sdt)) {
          scene.cut(c, world.aspect);
          if (c.card.kind === 'worry') sound.slice(c.combo); else sound.nope();
        }
      }
    } else {
      speeds.set(s.id, 0);
      scene.addTrail(s.id, s.x, s.y, t, 0);
    }
    prev.set(s.id, { x: s.x, y: s.y, t: s.t });
  }
  // a hand that left the picture: drop its blade, so it does not draw a line back to where it was. Hands still
  // in the picture but with no new reading this frame keep their blade where it was.
  const live = new Set(input.handIds);
  for (const id of [...prev.keys()]) {
    if (!live.has(id)) { prev.delete(id); speeds.delete(id); scene.breakTrail(id); }
  }

  const before = world.phase;
  step(world, dt);
  if (before === 'play' && world.phase === 'results') finish();

  $('score').textContent = String(world.score);
  $('cut').textContent = String(world.cut);
  const combo = $('combo');
  combo.textContent = String(world.combo);
  combo.classList.toggle('hot', world.combo > 1);
  // the multiplier is a second, smaller figure; on a narrow screen there is no room for it
  $('mult').textContent = world.combo > 1 ? `×${multiplier(world.combo).toFixed(1)}` : '';
  const left = Math.ceil(world.roundS - world.time);
  const time = $('time');
  time.textContent = String(Math.max(0, left));
  time.classList.toggle('low', left <= 10 && world.phase === 'play');

  const tips = [...prev.entries()].map(([id, p]) => ({ id, x: p.x, y: p.y, speed: speeds.get(id) ?? 0 }));
  scene.render(world, tips, dt, t, input.mode === 'camera');
}
requestAnimationFrame(frame);

// ------------------------------------------------------------------ test hooks (Playwright reads these)
Object.defineProperty(window, '__game', {
  get: () => ({
    phase: world.phase, score: world.score, cut: world.cut, goodCut: world.goodCut, missed: world.missed,
    combo: world.combo, bestCombo: world.bestCombo, time: world.time, cards: world.cards.length,
    // where the cards are, so a script can steer a real pointer through one
    list: world.cards.map((c) => ({ id: c.id, kind: c.kind, text: c.text, x: c.x, y: c.y, hw: c.hw, hh: c.hh })),
    mode: input.mode, hands: prev.size,
    tips: [...prev.entries()].map(([id, p]) => ({ id, x: p.x, y: p.y, speed: speeds.get(id) ?? 0 })),
    fps: Math.round(fps), dpr: scene.pixelRatio, best, samples: input.samples,
  }),
});
