// Rampage audio — what plays when the blob rages.
//   'beep'     — the synthesized FAH blip. (The hardware buzzer also fires on
//                every RAMPAGE via the Pico serial 'R', independent of this.)
//   'brainrot' — shuffle a random enabled meme clip from public/sfx/.
// Mode + the enabled-track selection persist in localStorage (per browser),
// so no backend round-trip is needed just to make noise.
import { playFAH } from '../components/Soundboard.jsx'

const MODE_KEY = 'mellow.audioMode'
const ENABLED_KEY = 'mellow.brainrotEnabled'

export function getAudioMode() {
  // Default to brain-rot; only 'beep' if the user explicitly chose it.
  return localStorage.getItem(MODE_KEY) === 'beep' ? 'beep' : 'brainrot'
}
export function setAudioMode(mode) {
  localStorage.setItem(MODE_KEY, mode === 'brainrot' ? 'brainrot' : 'beep')
}

// Available clips come from public/sfx/manifest.json (same file the Soundboard
// reads). Cached after the first fetch.
let tracksCache = null
export async function loadTracks() {
  if (tracksCache) return tracksCache
  try {
    const res = await fetch('/sfx/manifest.json')
    const list = res.ok ? await res.json() : []
    tracksCache = Array.isArray(list) ? list.filter((e) => e && e.name && e.file) : []
  } catch {
    tracksCache = []
  }
  return tracksCache
}

// enabled = the set of filenames included in the shuffle.
// A missing key means "all tracks" (nothing has been unticked yet).
export function getEnabledSet() {
  try {
    const raw = localStorage.getItem(ENABLED_KEY)
    return raw ? new Set(JSON.parse(raw)) : null
  } catch {
    return null
  }
}
export function setEnabledSet(files) {
  localStorage.setItem(ENABLED_KEY, JSON.stringify([...files]))
}

function pool(tracks) {
  const enabled = getEnabledSet()
  return tracks.filter((t) => !enabled || enabled.has(t.file))
}

let lastFile = null
let current = null

function play(file) {
  try {
    if (current) current.pause()
    current = new Audio(`/sfx/${file}`)
    current.play().catch((e) => console.warn('[rampageAudio] play failed:', e))
  } catch (e) {
    console.warn('[rampageAudio]', e)
  }
}

/** Fire the rampage sound for the current mode. */
export async function playRampageSound() {
  if (getAudioMode() === 'beep') {
    playFAH()
    return
  }
  const clips = pool(await loadTracks())
  if (clips.length === 0) {
    playFAH() // brain-rot selected but no clips available → fall back to a beep
    return
  }
  // shuffle: random pick, avoid an immediate repeat when we can
  let pick = clips[Math.floor(Math.random() * clips.length)]
  if (clips.length > 1 && pick.file === lastFile) {
    pick = clips[(clips.indexOf(pick) + 1) % clips.length]
  }
  lastFile = pick.file
  play(pick.file)
}

/** Preview one clip (used by Settings). */
export function previewTrack(file) {
  play(file)
}
