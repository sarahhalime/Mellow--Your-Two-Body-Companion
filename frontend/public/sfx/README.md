# Drop-in meme sounds

Put audio files (mp3/wav/ogg) in this folder, then list them in `manifest.json`:

```json
[
  { "name": "VINE BOOM", "file": "vine-boom.mp3" },
  { "name": "BRUH 2", "file": "bruh2.mp3" }
]
```

- `name` — button label shown in the soundboard.
- `file` — filename in this folder (served at `/sfx/<file>`).

The soundboard fetches `manifest.json` on load and adds a button per entry,
next to the built-in synthesized sounds. No code changes needed.
