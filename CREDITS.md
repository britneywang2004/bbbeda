# Credits

| What | Licence | Source |
| --- | --- | --- |
| hand-gesture-kit (`src/hand-gesture-kit/`), the starter game, and the tools | MIT | https://github.com/abouchedidxcode/open-source-hands |
| MediaPipe Tasks Vision (`@mediapipe/tasks-vision`, pinned to 1.1.0) and the Hand Landmarker model (downloaded to `public/models/`) | Apache-2.0 | Google, https://github.com/google-ai-edge/mediapipe |
| Noto Sans SC (font, via `@fontsource/noto-sans-sc`) | SIL Open Font License 1.1 | Google / Adobe |
| Vite, Vitest, TypeScript, Playwright (development only) | MIT / Apache-2.0 | npm |

All sound is synthesised in the browser with the Web Audio API; there are no audio files. All visuals are drawn on a
canvas at runtime; there are no image files. The only assets shipped are the font above and MediaPipe's wasm and
model.

## Borrowed ideas

- **Cut detection and blade trail:** the general approach (a fingertip path tested against targets, a glowing trail
  behind it) follows the genre, and [Finger Ninja](https://github.com/ibrohim-ML/Fruit_Ninja) was read for reference.
  No code, art or audio from it was used; its fruit assets were deliberately not copied.
- **Three.js was removed.** The starter renders with it; this game uses Canvas 2D for crisp Chinese text, so three.js
  is no longer a dependency.
