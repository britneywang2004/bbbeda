// Screenshots of the game in GPU headless Chrome, so you (or your coding agent) can look at it without a webcam.
//   npm run capture              title, early and late play, results; asserts the bot cut something
//   npm run capture -- mobile    the same at phone size (390x844, touch)
// Needs the dev server running (npm run dev). URL=http://localhost:5173/ by default.
// Look at every image in captures/: a test passing does not mean the game looks right.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'captures');
mkdirSync(out, { recursive: true });
const BASE = process.env.URL || 'http://localhost:5173/';
const mobile = process.argv[2] === 'mobile';
const tag = mobile ? 'm-' : '';

// angle + metal is GPU rendering on macOS; elsewhere Chrome picks its own GL backend (drop --use-angle there)
const gpu = process.platform === 'darwin' ? ['--use-gl=angle', '--use-angle=metal'] : ['--use-gl=angle'];
const browser = await chromium.launch({ args: [...gpu, '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--mute-audio'] });
const ctx = await browser.newContext(mobile
  ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
  : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || /GL_INVALID/.test(m.text())) errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
const shot = async (name) => { await page.screenshot({ path: join(out, `${tag}${name}.png`) }); console.log('saved', `captures/${tag}${name}.png`); };
const game = () => page.evaluate(() => window.__game);

await page.goto(BASE + '?mute=1&seed=3');
await page.waitForTimeout(2000);
await shot('title');

// a 20 s round played by the bot, then the results screen
await page.goto(BASE + '?bot=1&mute=1&seed=3&round=20');
await page.waitForTimeout(3500);
await shot('play-early');
await page.waitForTimeout(5000);
await shot('play-mid');
await page.waitForTimeout(6000);
await shot('play-late');
await page.waitForFunction(() => window.__game.phase === 'results', null, { timeout: 25000 });
await page.waitForTimeout(1200);
await shot('results');
const g = await game();
console.log(JSON.stringify(g));

// the button on the results screen starts the next round
await page.click('#b-again');
const restarted = await page.waitForFunction(() => window.__game.phase === 'play', null, { timeout: 5000 }).then(() => true, () => false);

const ok = g.cut > 0 && restarted && errors.length === 0;
if (errors.length) console.log('errors:\n  ' + errors.join('\n  '));
console.log(ok ? `OK: bot cut ${g.cut} worries, restarted by button, no console errors` : 'FAILED');
process.exitCode = ok ? 0 : 1;
await browser.close();
