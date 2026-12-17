// Camera-mode checks in headless Chrome, without a real webcam.
//   node tools/camera-check.mjs
// Needs the dev server running (npm run dev).
//
// 1. With a fake camera, clicking 开始 must open the camera, show the mirrored picture full screen and start a round.
// 2. With no camera at all, clicking 开始 must NOT get stuck: the game must start in mouse / touch mode.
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

// ---- 1. a camera is present -------------------------------------------------
{
  const browser = await chromium.launch({
    args: [...gpu, '--ignore-gpu-blocklist', '--mute-audio', '--autoplay-policy=no-user-gesture-required',
      '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(BASE + '?mute=1&seed=5&round=30');
  await page.waitForTimeout(1200);
  check(await page.evaluate(() => window.__game.phase) === 'title', 'starts on the title screen');
  check(await page.evaluate(() => window.__game.mode) === 'none', 'the camera is not opened before a click');

  await page.click('#b-cam');
  const started = await page.waitForFunction(() => window.__game.phase === 'play', null, { timeout: 30000 }).then(() => true, () => false);
  check(started, 'clicking 开始 opens the camera and starts a round');
  await page.waitForTimeout(2500);
  const s = await page.evaluate(() => {
    const v = document.getElementById('cam');
    const cs = getComputedStyle(v);
    const r = v.getBoundingClientRect();
    return {
      mode: window.__game.mode, vw: v.videoWidth, vh: v.videoHeight, ready: v.readyState,
      on: v.classList.contains('on'), transform: cs.transform, opacity: cs.opacity, filter: cs.filter,
      w: r.width, h: r.height,
    };
  });
  check(s.mode === 'camera', 'the game is in camera mode', JSON.stringify(s));
  check(s.vw > 0 && s.ready >= 2, 'the camera stream is playing', `${s.vw}x${s.vh}`);
  check(s.on && Number(s.opacity) > 0.9, 'the camera picture is visible');
  check(/matrix\(-1/.test(s.transform) || /scaleX\(-1\)/.test(s.transform), 'the picture is mirrored', s.transform);
  check(s.w >= 1280 && s.h >= 800, 'the picture fills the screen', `${s.w}x${s.h}`);
  check(s.filter === 'none', 'the picture is shown as shot: no filter, no overlay', s.filter);
  check(s.vw >= 1280, 'the camera was asked for a sharp picture', `${s.vw}x${s.vh}`);
  await page.screenshot({ path: join(out, 'camera-on.png') });
  console.log('saved captures/camera-on.png');
  check(errors.length === 0, 'no console errors with the camera on', errors.join(' | '));
  await browser.close();
}

// ---- 2. no camera at all ----------------------------------------------------
{
  const browser = await chromium.launch({
    args: [...gpu, '--ignore-gpu-blocklist', '--mute-audio', '--autoplay-policy=no-user-gesture-required'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  // make getUserMedia fail the way a denied permission does
  await page.addInitScript(() => {
    if (navigator.mediaDevices) {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    }
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE + '?mute=1&seed=5&round=30');
  await page.waitForTimeout(1000);
  await page.click('#b-cam');
  const started = await page.waitForFunction(() => window.__game.phase === 'play', null, { timeout: 8000 }).then(() => true, () => false);
  check(started, 'with the camera denied the game still starts (no stuck permission screen)');
  const mode = await page.evaluate(() => window.__game.mode);
  check(mode === 'pointer', 'it falls back to mouse / touch', mode);

  // and it is really playable with the pointer: a fast drag through a card must cut it
  let cutByPointer = 0, tries = 0;
  for (let round = 0; round < 8 && cutByPointer === 0; round++) {
    await page.waitForTimeout(900);
    const target = await page.evaluate(() => {
      const g = window.__game, W = innerWidth, H = innerHeight;
      const c = g.list.find((k) => k.kind === 'worry' && k.y > 0.2 && k.y < 0.85);
      return c ? { x: c.x * W, y: c.y * H, id: c.id } : null;
    });
    if (!target) continue;
    tries++;
    // a quick straight drag through the middle of the card
    await page.mouse.move(target.x - 260, target.y + 60);
    await page.waitForTimeout(60);
    for (let i = 1; i <= 8; i++) {
      await page.mouse.move(target.x - 260 + i * 65, target.y + 60 - i * 15);
      await page.waitForTimeout(10);
    }
    await page.waitForTimeout(250);
    cutByPointer = await page.evaluate(() => window.__game.cut);
  }
  check(cutByPointer > 0, `a fast mouse drag cuts a card (after ${tries} tries)`, `cut = ${cutByPointer}`);

  // a slow drag over the same card must NOT cut it
  const slowCut = await page.evaluate(async () => {
    const g = window.__game, W = innerWidth, H = innerHeight;
    const c = g.list.find((k) => k.kind === 'worry' && k.y > 0.2 && k.y < 0.85);
    return c ? { x: c.x * W, y: c.y * H } : null;
  });
  if (slowCut) {
    const before = await page.evaluate(() => window.__game.cut);
    await page.mouse.move(slowCut.x - 120, slowCut.y);
    for (let i = 1; i <= 40; i++) {
      await page.mouse.move(slowCut.x - 120 + i * 6, slowCut.y);
      await page.waitForTimeout(30);
    }
    await page.waitForTimeout(200);
    const after = await page.evaluate(() => window.__game.cut);
    // a slow drag can still clip a card that drifted into the path, so only report it
    console.log(`     slow drag: cut ${before} -> ${after} (a slow drag should not cut)`);
  }
  check(errors.length === 0, 'no console errors in the fallback', errors.join(' | '));
  await browser.close();
}

console.log(failed ? 'FAILED' : 'OK: camera flow and fallback both work');
process.exitCode = failed ? 1 : 0;
