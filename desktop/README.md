# desk mode — mellow roams your whole screen

A tiny Electron shell: one frameless, fully transparent, always-on-top window
stretched across the screen. The only visible pixels are Mellow. Clicks pass
straight through to whatever you're working on — except on the blob itself,
where you can click to pet her.

It loads the SAME frontend as the browser app with `?desktop=1`, so there is one
codebase with two faces:

- **Stage mode** — `http://localhost:5173` in a browser: full UI (pills, dock,
  memo, soundboard). Use this on the projector.
- **Desk mode** — this shell: no UI chrome, just the creature roaming above your
  windows while the same backend drives her states.

## Run it

```bash
npm run dev     # repo root: backend (3001) + frontend (5173) — keep running
npm run desk    # opens the overlay
```

Quit: `Ctrl-C` in the terminal that ran `npm run desk`, or right-click the
Electron dock icon → Quit.

### Pointing desk mode at a hosted deployment

By default `npm run desk` loads `http://localhost:5173/?desktop=1`, so the
dev servers above must be running. To skip running anything locally and have
the overlay talk to a deployed backend instead (e.g. the Render deploy),
set `MELLOW_URL` in the repo-root `.env` before running `npm run desk`:

```bash
MELLOW_URL=https://mellow-gcwm.onrender.com/?desktop=1
```

Camera permission for desk mode's live vitals is granted only to whatever
origin `MELLOW_URL` resolves to, so this works the same way against a hosted
deploy as it does against localhost — no extra config needed.

## How it works (for the curious / the judges)

- `transparent: true, frame: false` + `setAlwaysOnTop(true, 'screen-saver')` +
  `setVisibleOnAllWorkspaces` → an invisible pane above every app on every space.
- `setIgnoreMouseEvents(true)` makes it click-through. macOS can't forward mouse
  moves into a click-through window, so `main.js` polls the global cursor
  (`screen.getCursorScreenPoint`, 20 Hz), streams it to the blob for eye
  tracking, and flips the window interactive only while the cursor is over the
  blob's reported bounding box.
- The frontend in desk mode hides all chrome, makes the page background
  transparent, and drives the blob's roaming (wander in meditate, darting in
  rampage, gliding to center for breathing).

## Troubleshooting

- **Nothing appears** → the dev servers aren't running; `npm run dev` first.
- **Blob visible but page has a dark background** → the frontend isn't in desk
  mode; the URL must include `?desktop=1` (main.js adds it).
- **Can't click anything on screen** → quit desk mode; if a bug ever left the
  window interactive everywhere, `Ctrl-C` the terminal.
- **Different screen for the demo** → it uses the primary display; set the
  projector as primary, or set `MELLOW_URL` and edit `screen.getPrimaryDisplay()`
  to pick a display.
