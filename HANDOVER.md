# Handover

Write this for a person, or a coding agent, who has never seen this project and none of the conversation behind it.
They should be able to run, understand, change and verify the game from this file and the README alone.

## Status

《切烦恼》is built on the open-source-hands starter and is playable end to end: title → 60-second round → results,
with camera, mouse and touch input, a bot, procedural sound and a mute button. It has **not** been played by a person
with a real webcam; everything below was verified with synthetic hands and Chromium's fake camera.

## What works, and how it was verified

All of this ran on 2026-12-17, macOS, headless Chrome with GPU (ANGLE/Metal), against `npm run dev`.

- **`npm test`: 27 tests pass.** They cover the cut geometry (segment through a card, segment that stops short,
  a fast blade jumping clean over a card between two frames, rotated cards), the speed threshold (slow drift does
  not cut, a real swing does; the same hand motion cuts on a 2:1 screen but not a square one), combo and multiplier,
  good-thing penalties, the round timer, difficulty ramp, cards staying on screen at phone aspect, and — through the
  real gesture engine, for both hands — that the index fingertip follows the path it was moved along.
- **`npm run build` passes** (type-check + Vite build; 49.9 kB JS, 19.7 kB gzipped).
- **`npm run capture`**: the bot plays a 20 s round through the real engine and cuts 24 worries, misses 1, cuts 0 good
  things, reaches a combo of 14, then the results button restarts the round. No console errors, no `GL_INVALID`.
  Screenshots were looked at.
- **`npm run capture -- mobile`** (390×844, DPR 2, touch): bot cuts 25, no errors. Screenshots were looked at.
- **`npm run camera-check`**: with Chromium's fake camera, clicking 开始 opens the camera, the picture is mirrored
  (`matrix(-1.18, 0, 0, 1.18, 0, 0)`), fills the screen, is dimmed and softened, and the round starts. With the camera
  denied, the same click still starts the round in pointer mode — it does not get stuck on the permission screen —
  and a fast mouse drag through a card cuts it.
- **`npm run fps`**: 60 fps, p50 16.7 ms, p95 16.7 ms, worst 16.8 ms at DPR 2, 0 `GL_INVALID`.
- **`npm run loud`**: p90 −29.4 dBFS, peak −10.1 dBFS (target p90 −27…−31, peak under −8).
- **`src/hand-gesture-kit/` is byte-identical to upstream `src/kit`** (`diff -rq` reports no differences). No kit code
  was changed: the engine already exposes all 21 landmarks and already One-Euro-smooths each of them, so the index
  fingertip (landmark 8) was available without any extension.

## Not verified

Said plainly:

- **A real webcam, by a person.** Everything ran on synthetic hands and a fake camera. In particular the feel of
  `CUT_SPEED` (how hard you have to swing) and how well the blade tracks a real finger at 30 fps are untested by hand.
- **Listening by ear.** Loudness was measured, but nobody has heard whether the whoosh and the cut sound pleasant.
- **Real phones, Safari and Firefox.** Only Chromium was run. `ctx.filter` is not used, and the frosted-glass effect
  is built from a downscale rather than `backdrop-filter`, so the main portability risk is low — but it is untested.
- **Window resizing live.** `resize` is wired to the scene, the input region and the rules' aspect, but no automated
  check resizes the window mid-round.

## Known problems and next steps

1. **Try it with a real webcam and tune `CUT_SPEED`.** This is the one thing that most affects how the game feels.
   1.1 screen heights per second is a guess from the bot's numbers, not from a person.
2. **The split follows the blade's direction, not always left/right.** The brief asked for left/right halves; cutting
   along the actual stroke looks right (a horizontal swipe splits a card into top and bottom, as a real cut would),
   so that is what was built. If left/right is wanted regardless of stroke direction, change `cutAngle` in
   `Scene.cut()` to `0`.
3. **Good things are told apart only by colour.** They are warmer, with a thin gold edge and a small star. That is
   enough on a pale background; check it against a real camera picture, which may be warmer or busier.
4. **The comfort line can be skipped** when several cuts land at once and there is no room above the cards. That is
   deliberate (better than printing two lines on top of each other) but it means a line occasionally goes missing.
5. **No hand preview.** The whole camera picture is the background, so the player sees their own hand; there is no
   separate skeleton overlay. A small `drawHand` overlay could help debugging, at the cost of clutter.

## Tuning knobs

| Constant | File | What it does |
| --- | --- | --- |
| `CUT_SPEED` | `src/rules.ts` | how fast the fingertip must move to cut, in screen heights per second |
| `COMBO_S` | `src/rules.ts` | how soon a cut must follow the last one to keep the combo |
| `GRAVITY`, `SPAWN_EVERY`, `GOOD_CHANCE` | `src/rules.ts` | card flight time, pacing, how often a good thing appears |
| `ZOOM` | `src/input.ts` | how much bigger than "cover" the camera picture is drawn (also in `style.css`) |
| `MAX_PARTICLES`, `TRAIL_S` | `src/scene.ts` | particle cap, blade trail lifetime |
| master gain (0.6) | `src/audio.ts` | overall loudness |

## Design decisions and why

- **The cut test uses the fingertip's continuous path, not a `swipe` event.** A swipe fires after the motion and
  carries no path, so it cannot say what the blade crossed. Each frame's segment (previous reading → this reading)
  is tested against every card, so a fast swing that jumps clean over a card between two frames still cuts it.
- **Speed is measured from the engine's own timestamps**, not the render clock. A camera delivers about 30
  detections a second while the screen refreshes at 60; using render `dt` would halve the measured speed.
- **No second smoothing filter.** The kit's engine already runs a One Euro filter on every landmark, so the
  fingertip is already de-jittered. The playbook warns that stacking another filter makes the cursor feel slow.
- **Canvas 2D instead of three.js.** The game's content is Chinese text on frosted cards; Canvas 2D rasterises text
  at device resolution, so it stays sharp at any DPR, and the whole scene is a few dozen rounded rectangles.
  Dropping three.js took the bundle from a 3D renderer to 50 kB of JS.
- **Frosted glass without `backdrop-filter`.** The camera picture is drawn into a 1/14-size off-screen buffer each
  frame (the downscale is the blur), and each card clips to its rounded rect and paints that buffer back, only over
  the area the card covers. Cheap, and it follows the card as it moves.
- **The blade trail is drawn in 10 bands of age.** Each band is one continuous path with butt caps, and bands meet end
  to end. Drawing every segment separately with round caps stacked into a string of beads; overlapping semi-transparent
  segments showed as bright joints. This was found by looking at screenshots, not by a failing test.
- **A falling worry only clears the combo.** No lives, no penalty: the brief asked for a healing mood.
- **Mouse, touch and bot hands are synthetic landmarks sent through the real engine**, so there is one input path and
  the bot exercises the code a player uses.

## Gotchas hit while building

- **`let prev` was used before its declaration.** `begin()` runs at module top level for `?bot=1` / `?autostart=1`,
  and it reset `prev`; the declaration sat below the call, so the page threw `Cannot access 'prev' before
  initialization` and rendered blank. `npm run build` does not catch this (it is a runtime TDZ error, not a type
  error). The symptom was a blank screenshot.
- **`-0`.** Cutting a good thing with a score of 0 produced `-0`, which fails `toBe(0)`.
- **A `say()` that avoided overlap by nudging sideways could still overlap.** It now compares against where each
  line is *drawn* (lines drift up as they age) and gives up rather than print over another line.
- **Comfort lines were unreadable as white text** on the pale no-camera background. They are dark ink with a white
  stroke now, which reads on both the wash and the camera picture.
- **The title screen showed game cards behind it.** Cards are no longer tossed outside a round in play.
- **Narrow screens need a smaller comfort line.** At 390 px wide the full size ran edge to edge; the size now scales
  with the aspect.

## Progress log

- 2026-12-17: started from the open-source-hands starter (`templates/game`). Confirmed the untouched starter runs:
  the bot caught 18 motes at 60 fps with no console errors.
- 2026-12-17: replaced `rules.ts`, `scene.ts`, `audio.ts`, `input.ts`, `bot.ts`, `main.ts`, `index.html`,
  `style.css`; removed `pinch.ts` and the three.js dependency; rewrote both test files; added `tools/camera-check.mjs`.
- 2026-12-17: verified — 27 unit tests, build, bot capture at desktop and phone size, fake-camera flow and the
  no-camera fallback, 60 fps at DPR 2, loudness in range. Screenshots reviewed and three visual problems fixed
  (blade trail beading, unreadable comfort lines, overlapping comfort lines).
