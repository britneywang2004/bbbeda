// Resize checks in headless Chrome: the game must survive the window changing size mid-round, at desktop and
// phone shapes, with a round still being played by the bot.
//   node tools/resize-check.mjs
// Needs the dev server running (npm run dev).
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'captures');
mkdirSync(out, { recursive: true });
const BASE = process.env.URL || 'http://localhost:5173/';
const gpu = process.platform === 'darwin' ? ['--use-gl=angle', '--use-angle=metal'] : ['--use-gl=angle'];

let failed = false;
const check = (ok, label, extra = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${extra ? '  ' + extra : ''}`);
  if (!ok) failed = true;
};

const browser = await chromium.launch({ args: [...gpu, '--ignore-gpu-blocklist', '--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' || /GL_INVALID/.test(m.text())) errors.push(m.text()); });

await page.goto(BASE + '?bot=1&mute=1&seed=9&round=60');
await page.waitForTimeout(4000);

const sizes = [[1440, 900], [800, 600], [390, 844], [1920, 1080], [600, 900], [1280, 720]];
for (const [w, h] of sizes) {
  await page.setViewportSize({ width: w, height: h });
  await page.waitForTimeout(1500);
  const s = await page.evaluate(() => {
    const c = document.getElementById('stage');
    const r = c.getBoundingClientRect();
    const g = window.__game;
    // every card's box must be inside the screen
    const bad = g.list.filter((k) => k.x - k.hw / (innerWidth / innerHeight) < -0.01 || k.x + k.hw / (innerWidth / innerHeight) > 1.01);
    return {
      cw: c.width, ch: c.height, cssW: Math.round(r.width), cssH: Math.round(r.height),
      dpr: g.dpr, phase: g.phase, cut: g.cut, cards: g.cards, bad: bad.length, fps: g.fps,
      hud: document.getElementById('hud').getBoundingClientRect().width,
    };
  });
  check(s.cssW === w && s.cssH === h, `${w}x${h}: the canvas fills the window`, `${s.cssW}x${s.cssH}`);
  check(s.cw === Math.round(w * s.dpr) && s.ch === Math.round(h * s.dpr), `${w}x${h}: the backing store follows DPR`, `${s.cw}x${s.ch} @${s.dpr}`);
  check(s.bad === 0, `${w}x${h}: every card is on screen`, `${s.cards} cards`);
  check(s.phase === 'play' && s.fps > 30, `${w}x${h}: still playing`, `cut ${s.cut}, ${s.fps} fps`);
  if (w === 390 || w === 1920) await page.screenshot({ path: join(out, `resize-${w}x${h}.png`) });
}

// a 0x0 window (a hidden pane) must not produce NaNs or throw
await page.setViewportSize({ width: 1, height: 1 });
await page.waitForTimeout(400);
await page.setViewportSize({ width: 1280, height: 800 });
await page.waitForTimeout(1200);
const after = await page.evaluate(() => ({ phase: window.__game.phase, cards: window.__game.cards, cut: window.__game.cut }));
check(after.phase === 'play' && Number.isFinite(after.cards), 'a 1x1 window in between does not break the round', JSON.stringify(after));

check(errors.length === 0, 'no console errors across the resizes', errors.join(' | '));
await browser.close();
console.log(failed ? 'FAILED' : 'OK: the game survives resizing');
process.exitCode = failed ? 1 : 0;
